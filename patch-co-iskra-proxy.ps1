# patch-co-iskra-proxy.ps1
param(
    [string]$RemoteHost   = "CO-ISKRA.epicentrk.ua",
    [string]$FrontendDest = "C:\inetpub\wwwroot\statistic-site",
    [int]   $BackendPort  = 8000
)

$ErrorActionPreference = "Stop"
$Root = Split-Path $MyInvocation.MyCommand.Path

Write-Host "=== PATCH CO-ISKRA: ARR reverse proxy ===" -ForegroundColor Cyan

Write-Host "[1/5] Connecting..."
$cred = Get-Credential -Message "Windows admin for $RemoteHost"
$opts = New-PSSessionOption -SkipCACheck -SkipCNCheck
$s    = New-PSSession -ComputerName $RemoteHost -Credential $cred -SessionOption $opts
Write-Host "      Connected!" -ForegroundColor Green

Write-Host "[2/5] Install ARR + enable proxy..."
Invoke-Command -Session $s -ScriptBlock {
    $arrDll = "$env:SystemRoot\System32\inetsrv\ARRHelper.dll"
    if (-not (Test-Path $arrDll)) {
        Write-Host "  ARR not found, installing..."
        $webpi = "C:\Program Files\Microsoft\Web Platform Installer\WebpiCmd.exe"
        if (Test-Path $webpi) {
            Write-Host "  Using WebPI..."
            & $webpi /Install /Products:ARR30 /AcceptEula /SuppressReboot 2>&1 | Write-Host
        } else {
            Write-Host "  Downloading ARR MSI..."
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            $page = Invoke-WebRequest "https://www.iis.net/downloads/microsoft/application-request-routing" -UseBasicParsing -TimeoutSec 30
            $link = ($page.Links | Where-Object { $_.href -match "requestRouter.*amd64.*\.msi" } | Select-Object -First 1).href
            if (-not $link) {
                $link = ($page.Links | Where-Object { $_.href -match "\.msi" -and ($_.href -match "amd64|x64") } | Select-Object -First 1).href
            }
            if ($link) {
                if ($link -notmatch "^https?://") { $link = "https://www.iis.net$link" }
                Write-Host "  Downloading: $link"
                $msi = "$env:TEMP\arr.msi"
                Invoke-WebRequest $link -OutFile $msi -UseBasicParsing -TimeoutSec 120
                $p = Start-Process msiexec -ArgumentList "/quiet /norestart /i `"$msi`"" -Wait -PassThru
                Write-Host "  MSI exit code: $($p.ExitCode)"
            } else {
                Write-Warning "  MSI link not found. Install ARR manually from iis.net/downloads then re-run."
            }
        }
    } else {
        Write-Host "  ARR already installed." -ForegroundColor Green
    }

    Write-Host "  Enabling IIS proxy..."
    Import-Module WebAdministration -ErrorAction SilentlyContinue
    try {
        Set-WebConfigurationProperty -Filter "system.webServer/proxy" -Name "enabled" -Value $true -PSPath "MACHINE/WEBROOT/APPHOST" -ErrorAction Stop
        Write-Host "  Proxy: ENABLED" -ForegroundColor Green
    } catch {
        Write-Warning "  Proxy enable failed: $_"
        Write-Warning "  Manual: IIS Manager -> server level -> Application Request Routing Cache -> Server Proxy Settings -> Enable proxy"
    }
}

Write-Host "[3/5] Copying frontend dist..."
Get-ChildItem "$Root\frontend\dist" | ForEach-Object {
    Copy-Item $_.FullName -Destination $FrontendDest -Recurse -Force -ToSession $s
}
Write-Host "      Done." -ForegroundColor Green

Write-Host "[4/5] Restarting IIS..."
Invoke-Command -Session $s -ScriptBlock { & iisreset /noforce 2>&1 | Write-Host }
Write-Host "      Done." -ForegroundColor Green

Write-Host "[5/5] Checking proxy..."
Start-Sleep -Seconds 3
$ok = $false
try {
    $r = Invoke-WebRequest "http://co-iskra.epicentrk.ua/api/health" -UseBasicParsing -TimeoutSec 10
    if ($r.StatusCode -eq 200) {
        Write-Host "      http://co-iskra.epicentrk.ua/api/health -> $($r.StatusCode) OK" -ForegroundColor Green
        $ok = $true
    }
} catch {
    Write-Warning "      Proxy check failed: $_"
}

Remove-PSSession $s
Write-Host ""
Write-Host "==================== DONE ====================" -ForegroundColor Green
if ($ok) {
    Write-Host "Proxy works! Browser uses port 80 for API." -ForegroundColor Green
} else {
    Write-Host "ARR proxy not responding on port 80." -ForegroundColor Yellow
    Write-Host "Check: IIS Manager -> server -> ARR Cache -> Server Proxy Settings -> Enable proxy" -ForegroundColor Yellow
}
