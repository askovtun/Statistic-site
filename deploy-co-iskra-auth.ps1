# deploy-co-iskra-auth.ps1 - deploy auth-enabled backend + frontend to CO-ISKRA
param(
    [string]$RemoteHost    = "CO-ISKRA.epicentrk.ua",
    [string]$FrontendDest  = "C:\inetpub\wwwroot\statistic-site",
    [string]$BackendDir    = "C:\statistic-site\backend",
    [string]$JwtSecret     = "",
    [string]$AdServer      = "ldap://dc.epicentrk.ua",
    [string]$AdDomain      = "epicentrk.ua",
    [string]$AdminUsers    = "a.kovtun"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path $MyInvocation.MyCommand.Path

# Generate random JWT secret if not provided
if (-not $JwtSecret) {
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $JwtSecret = [System.Convert]::ToBase64String($bytes)
    Write-Host "Generated JWT_SECRET: $JwtSecret" -ForegroundColor Yellow
    Write-Host "Save this secret - you will need it to invalidate all tokens if needed" -ForegroundColor Yellow
}

Write-Host "=== DEPLOY CO-ISKRA: auth-enabled build ===" -ForegroundColor Cyan

Write-Host "[1/6] Connecting to $RemoteHost..."
$cred = Get-Credential -Message "Windows admin for $RemoteHost"
$opts = New-PSSessionOption -SkipCACheck -SkipCNCheck
$s    = New-PSSession -ComputerName $RemoteHost -Credential $cred -SessionOption $opts
Write-Host "      Connected!" -ForegroundColor Green

Write-Host "[2/6] Copying backend files..."

$backendFiles = @(
    "app\config.py",
    "app\main.py",
    "app\services\db.py",
    "app\services\auth_service.py",
    "app\api\auth.py",
    "app\api\admin.py",
    "requirements.txt"
)

foreach ($rel in $backendFiles) {
    $src  = Join-Path "$Root\backend" $rel
    $dest = Join-Path $BackendDir     $rel
    if (Test-Path $src) {
        Copy-Item $src -Destination $dest -Force -ToSession $s
        Write-Host "  Copied: $rel" -ForegroundColor Green
    } else {
        Write-Warning "  Not found: $src"
    }
}

Write-Host "[3/6] Installing Python packages ldap3 and PyJWT..."
Invoke-Command -Session $s -ScriptBlock {
    param($bd)
    $pip = "$bd\venv\Scripts\pip.exe"
    if (-not (Test-Path $pip)) { $pip = "pip" }
    Write-Host "  pip: $pip"
    & $pip install ldap3 PyJWT 2>&1 | Write-Host
} -ArgumentList $BackendDir

Write-Host "[4/6] Updating .env with auth variables..."
$adServer2  = $AdServer
$adDomain2  = $AdDomain
$jwtSecret2 = $JwtSecret
$adminUsers2 = $AdminUsers

Invoke-Command -Session $s -ScriptBlock {
    param($bd, $adSrv, $adDom, $jwtSec, $admins)
    $envFile = "$bd\.env"
    if (-not (Test-Path $envFile)) {
        Write-Warning ".env not found at $envFile - skipping auth vars"
        return
    }
    $current = Get-Content $envFile -Raw -Encoding UTF8

    # Remove existing auth block
    $cleaned = $current -replace "(?ms)\r?\n# Auth \(AD.*?(\r?\n(?=\S)|\z)", "`n"

    $block = @"

# Auth (AD + JWT)
AD_SERVER=$adSrv
AD_DOMAIN=$adDom
AD_BASE_DN=DC=epicentrk,DC=ua
JWT_SECRET=$jwtSec
JWT_EXPIRE_HOURS=8
ADMIN_USERS=$admins
"@
    $updated = $cleaned.TrimEnd() + $block
    Set-Content $envFile -Value $updated -Encoding UTF8
    Write-Host "  .env updated with auth variables" -ForegroundColor Green
} -ArgumentList $BackendDir, $adServer2, $adDomain2, $jwtSecret2, $adminUsers2

Write-Host "[5/6] Restarting backend uvicorn..."
Invoke-Command -Session $s -ScriptBlock {
    param($bd)
    $portInfo = netstat -ano | Select-String ":8000.*LISTENING"
    if ($portInfo) {
        $pid_ = (($portInfo -split "\s+") | Where-Object { $_ -match "^\d+$" } | Select-Object -Last 1)
        if ($pid_) {
            Write-Host "  Killing PID $pid_ on port 8000..."
            Stop-Process -Id ([int]$pid_) -Force -ErrorAction SilentlyContinue
        }
    }
    Start-Sleep -Seconds 2

    $venv = "$bd\venv\Scripts\uvicorn.exe"
    if (-not (Test-Path $venv)) { $venv = "uvicorn" }
    Write-Host "  Starting uvicorn from $venv..."
    $logFile    = "$bd\uvicorn.log"
    $logFileErr = "$bd\uvicorn-err.log"
    Start-Process -FilePath $venv `
        -ArgumentList "app.main:app", "--host", "127.0.0.1", "--port", "8000" `
        -WorkingDirectory $bd `
        -RedirectStandardOutput $logFile `
        -RedirectStandardError  $logFileErr `
        -WindowStyle Hidden
    Start-Sleep -Seconds 3
    Write-Host "  Backend started. Log: $logFile" -ForegroundColor Green
} -ArgumentList $BackendDir

Write-Host "[6/6] Copying frontend dist and restarting IIS..."
Get-ChildItem "$Root\frontend\dist" | ForEach-Object {
    Copy-Item $_.FullName -Destination $FrontendDest -Recurse -Force -ToSession $s
}

Invoke-Command -Session $s -ScriptBlock { & iisreset /noforce 2>&1 | Write-Host }

Start-Sleep -Seconds 4
$ok = $false
try {
    $r = Invoke-WebRequest "http://co-iskra.epicentrk.ua/api/health" -UseBasicParsing -TimeoutSec 10
    if ($r.StatusCode -eq 200) {
        Write-Host "  /api/health -> $($r.StatusCode) OK" -ForegroundColor Green
        $ok = $true
    }
} catch {
    Write-Warning "  /api/health check failed: $_"
}

Remove-PSSession $s
Write-Host ""
Write-Host "==================== DONE ====================" -ForegroundColor Green
if ($ok) {
    Write-Host "Auth deployment complete. Visit http://co-iskra.epicentrk.ua" -ForegroundColor Green
    Write-Host "Login with AD credentials. Admin user: $AdminUsers" -ForegroundColor Green
} else {
    Write-Host "Backend may need manual start. Check uvicorn.log on server." -ForegroundColor Yellow
}
