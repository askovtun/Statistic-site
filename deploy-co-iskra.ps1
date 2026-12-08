# deploy-co-iskra.ps1
param(
    [string]$RemoteHost   = "CO-ISKRA.epicentrk.ua",
    [string]$BackendDest  = "C:\StatisticSite\backend",
    [string]$FrontendDest = "C:\inetpub\wwwroot\statistic-site",
    [string]$SiteHostname = "co-iskra.epicentrk.ua",
    [int]   $BackendPort  = 8000,
    [int]   $IISPort      = 80,
    [string]$IISSiteName  = "statistic-site",
    [string]$AppPoolName  = "StatisticSitePool",
    [string]$TaskName     = "StatisticBackend"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path $MyInvocation.MyCommand.Path
$Tmp  = "$Root\_deploy_tmp"
if (Test-Path $Tmp) { Remove-Item $Tmp -Recurse -Force }
New-Item -ItemType Directory -Path $Tmp -Force | Out-Null

# --- 1. PSSession ---
Write-Host "=== DEPLOY -> $RemoteHost ===" -ForegroundColor Cyan
Write-Host "[1/7] Connecting..."
$cred = Get-Credential -Message "Credentials for $RemoteHost"
$opts = New-PSSessionOption -SkipCACheck -SkipCNCheck
$s    = New-PSSession -ComputerName $RemoteHost -Credential $cred -SessionOption $opts
Write-Host "      Connected!" -ForegroundColor Green

# --- 2. Python ---
Write-Host "[2/7] Finding Python..."
$pythonPath = Invoke-Command -Session $s -ScriptBlock {
    # Шукаємо реальний Python (не Windows Store stub)
    $candidates = @(
        "C:\Python312\python.exe","C:\Python311\python.exe","C:\Python310\python.exe",
        "C:\Program Files\Python312\python.exe","C:\Program Files\Python311\python.exe",
        "C:\Program Files\Python310\python.exe",
        "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe",
        "$env:LOCALAPPDATA\Programs\Python\Python311\python.exe",
        "$env:LOCALAPPDATA\Programs\Python\Python310\python.exe"
    )
    foreach ($p in $candidates) {
        if ((Test-Path $p) -and ($p -notmatch "WindowsApps")) { return $p }
    }
    # Перевіряємо PATH, виключаємо stub
    try {
        $found = (Get-Command python -All -ErrorAction Stop | Where-Object { $_.Source -notmatch "WindowsApps" } | Select-Object -First 1).Source
        if ($found) { return $found }
    } catch {}
    return $null
}
if (-not $pythonPath) {
    Remove-PSSession $s
    throw "Python 3.10+ not found on $RemoteHost (Windows Store stub excluded). Install Python first."
}
Write-Host "      Python: $pythonPath" -ForegroundColor Green

# --- 3. Local config generation ---
Write-Host "[3/7] Generating config files..."

# web.config
$cspValue = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' http://" + $SiteHostname + ":" + $BackendPort + "; font-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self';"
$wcDoc = New-Object System.Xml.XmlDocument
$wcDoc.LoadXml(@'
<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <security>
      <requestFiltering>
        <denyUrlSequences>
          <add sequence=".env" />
        </denyUrlSequences>
        <fileExtensions>
          <add fileExtension=".env" allowed="false" />
        </fileExtensions>
      </requestFiltering>
    </security>
    <httpProtocol>
      <customHeaders>
        <add name="X-Frame-Options" value="SAMEORIGIN" />
        <add name="X-Content-Type-Options" value="nosniff" />
        <add name="X-XSS-Protection" value="1; mode=block" />
        <add name="Content-Security-Policy" value="PLACEHOLDER" />
      </customHeaders>
    </httpProtocol>
    <staticContent>
      <remove fileExtension=".svg" />
      <mimeMap fileExtension=".svg" mimeType="image/svg+xml" />
      <remove fileExtension=".woff2" />
      <mimeMap fileExtension=".woff2" mimeType="font/woff2" />
    </staticContent>
    <rewrite>
      <rules>
        <rule name="Block sensitive files" stopProcessing="true">
          <match url="^\.env" />
          <action type="CustomResponse" statusCode="404" />
        </rule>
        <rule name="React SPA" stopProcessing="true">
          <match url=".*" />
          <conditions logicalGrouping="MatchAll">
            <add input="{REQUEST_FILENAME}" matchType="IsFile" negate="true" />
            <add input="{REQUEST_FILENAME}" matchType="IsDirectory" negate="true" />
          </conditions>
          <action type="Rewrite" url="/index.html" />
        </rule>
      </rules>
    </rewrite>
    <defaultDocument>
      <files>
        <clear />
        <add value="index.html" />
      </files>
    </defaultDocument>
    <directoryBrowse enabled="false" />
  </system.webServer>
</configuration>
'@)
($wcDoc.SelectNodes("//add[@name='Content-Security-Policy']") | Select-Object -First 1).value = $cspValue
$wcDoc.Save("$Tmp\web.config")

# start_backend.ps1
$startLines = New-Object System.Collections.Generic.List[string]
$startLines.Add('$bd  = "' + $BackendDest + '"')
$startLines.Add('$log = "$bd\logs"')
$startLines.Add('if (-not (Test-Path $log)) { New-Item -ItemType Directory $log -Force | Out-Null }')
$startLines.Add('$ts  = Get-Date -Format "yyyy-MM-dd HH:mm:ss"')
$startLines.Add('Add-Content "$log\startup.log" "[$ts] Starting uvicorn..."')
$startLines.Add('$psi = New-Object System.Diagnostics.ProcessStartInfo')
$startLines.Add('$psi.FileName         = "' + $pythonPath + '"')
$startLines.Add('$psi.Arguments        = "-m uvicorn app.main:app --host 0.0.0.0 --port ' + $BackendPort + '"')
$startLines.Add('$psi.WorkingDirectory = $bd')
$startLines.Add('$psi.WindowStyle      = [System.Diagnostics.ProcessWindowStyle]::Hidden')
$startLines.Add('$psi.UseShellExecute  = $false')
$startLines.Add('$proc = [System.Diagnostics.Process]::Start($psi)')
$startLines.Add('$ts2  = Get-Date -Format "yyyy-MM-dd HH:mm:ss"')
$startLines.Add('Add-Content "$log\startup.log" "[$ts2] uvicorn PID=$($proc.Id) started."')
[System.IO.File]::WriteAllLines("$Tmp\start_backend.ps1", $startLines, [System.Text.Encoding]::UTF8)

Write-Host "      Config files ready" -ForegroundColor Green

# --- 4. Remote directories ---
Write-Host "[4/7] Creating remote directories..."
Invoke-Command -Session $s -ArgumentList @($BackendDest, "$BackendDest\logs", $FrontendDest) -ScriptBlock {
    param([string[]]$dirs)
    foreach ($d in $dirs) {
        if (-not (Test-Path $d)) { New-Item -ItemType Directory $d -Force | Out-Null }
        Write-Host ("  " + $d)
    }
}

# --- 5. Copy files ---
Write-Host "[5/7] Copying files..."

Write-Host "  frontend/dist -> $FrontendDest"
Get-ChildItem "$Root\frontend\dist" | ForEach-Object {
    Copy-Item $_.FullName -Destination $FrontendDest -Recurse -Force -ToSession $s
}
# NOTE: web.config comes from frontend/public/web.config (bundled into dist by Vite).
# It already contains the ARR proxy rule for /api/ → localhost:8000.
# Do NOT overwrite it with the script-generated one (which lacks the ARR proxy rule).

Write-Host "  backend/app -> $BackendDest"
Copy-Item "$Root\backend\app" -Destination $BackendDest -Recurse -Force -ToSession $s

Write-Host "  requirements.txt -> $BackendDest"
Copy-Item "$Root\backend\requirements.txt" -Destination $BackendDest -Force -ToSession $s

Write-Host "  start_backend.ps1 -> $BackendDest"
Copy-Item "$Tmp\start_backend.ps1" -Destination $BackendDest -Force -ToSession $s

if (Test-Path "$Root\backend\.env") {
    Write-Host "  .env -> $BackendDest"
    Copy-Item "$Root\backend\.env" -Destination $BackendDest -Force -ToSession $s
} else {
    Write-Warning "  .env not found — copy manually after deploy"
}
Write-Host "      Files copied" -ForegroundColor Green

# --- 6. pip install ---
Write-Host "[6/7] pip install requirements..."
Invoke-Command -Session $s -ArgumentList $pythonPath, $BackendDest -ScriptBlock {
    param([string]$py, [string]$bd)
    $out = & $py -m pip install -r "$bd\requirements.txt" --quiet 2>&1
    if ($LASTEXITCODE -eq 0) {
        Write-Host "      pip OK" -ForegroundColor Green
    } else {
        Write-Warning ("pip error: " + ($out -join "; "))
    }
}

# --- 7. IIS + Task Scheduler ---
Write-Host "[7/7] IIS and Task Scheduler..."
Invoke-Command -Session $s -ArgumentList $IISSiteName, $AppPoolName, $FrontendDest, $SiteHostname, $IISPort, $TaskName, $BackendDest -ScriptBlock {
    param([string]$site, [string]$pool, [string]$fe, [string]$host_, [int]$port, [string]$task, [string]$bd)

    Import-Module WebAdministration -ErrorAction SilentlyContinue

    # AppPool
    if (-not (Test-Path ("IIS:\AppPools\" + $pool))) {
        New-WebAppPool -Name $pool | Out-Null
        Set-ItemProperty ("IIS:\AppPools\" + $pool) processModel.identityType -Value 2
        Write-Host ("  AppPool '" + $pool + "' created")
    } else {
        Write-Host ("  AppPool '" + $pool + "' already exists")
    }

    # Website
    if (-not (Get-Website -Name $site -ErrorAction SilentlyContinue)) {
        New-Website -Name $site -PhysicalPath $fe -ApplicationPool $pool -Port $port -HostHeader $host_ | Out-Null
        Write-Host ("  Site '" + $site + "' -> http://" + $host_ + ":" + $port)
    } else {
        Set-ItemProperty ("IIS:\Sites\" + $site) physicalPath -Value $fe
        Write-Host ("  Site '" + $site + "' updated path")
    }
    Start-WebAppPool $pool -ErrorAction SilentlyContinue
    Start-Website    $site -ErrorAction SilentlyContinue
    Write-Host "  IIS OK" -ForegroundColor Green

    # Task Scheduler — stop task first, then kill any lingering uvicorn processes
    $ps  = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $psArg = "-NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$bd\start_backend.ps1`""
    $ex  = Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
    if ($ex) {
        Stop-ScheduledTask $task -ErrorAction SilentlyContinue
        Unregister-ScheduledTask $task -Confirm:$false
    }
    # Kill any uvicorn/Python process still holding the backend port so the new one can bind.
    # Stop-ScheduledTask only stops the PowerShell watchdog, not the uvicorn child it spawned.
    $portPids = (netstat -ano | findstr ":$($port) ") -replace '.*\s+(\d+)\s*$', '$1' | Select-Object -Unique
    foreach ($pid_ in $portPids) {
        if ($pid_ -match '^\d+$') {
            Stop-Process -Id ([int]$pid_) -Force -ErrorAction SilentlyContinue
            Write-Host ("  Killed old process PID=" + $pid_ + " on port " + $port)
        }
    }
    Start-Sleep -Milliseconds 500
    $action    = New-ScheduledTaskAction -Execute $ps -Argument $psArg
    $trigger   = New-ScheduledTaskTrigger -AtStartup
    $settings  = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero)
    $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
    Start-ScheduledTask $task
    Write-Host ("  Task '" + $task + "' started") -ForegroundColor Green
}

# --- Check backend ---
Write-Host "Waiting 5s for backend to start..."
Start-Sleep -Seconds 5
try {
    $health = Invoke-Command -Session $s -ArgumentList $BackendPort -ScriptBlock {
        param([int]$p)
        try {
            $r = Invoke-RestMethod "http://localhost:$p/api/health" -TimeoutSec 5
            return "OK: " + ($r | ConvertTo-Json -Compress)
        } catch { return "Not responding yet: $_" }
    }
    Write-Host ("  Backend health: " + $health) -ForegroundColor Green
} catch {
    Write-Warning "Could not check backend health"
}

Remove-PSSession $s
Remove-Item $Tmp -Recurse -Force

Write-Host ""
Write-Host "==================== DONE ====================" -ForegroundColor Green
Write-Host ("Site:    http://" + $SiteHostname)
Write-Host ("Backend: http://" + $SiteHostname + ":" + $BackendPort + "/api/health")
Write-Host ""
Write-Host "Make sure firewall allows ports 80 and $BackendPort" -ForegroundColor Yellow
Write-Host "URL Rewrite module: https://www.iis.net/downloads/microsoft/url-rewrite" -ForegroundColor Yellow
