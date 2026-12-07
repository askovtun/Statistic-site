# setup-uvicorn-service.ps1
# Run as Administrator on CO-ISKRA to register uvicorn as a persistent Scheduled Task
# It will survive server reboots and session disconnects

$bd = "C:\StatisticSite\backend"

Write-Host "=== Setup Uvicorn as Windows Scheduled Task ===" -ForegroundColor Cyan

# 1. Kill existing uvicorn on port 8000
$line = netstat -ano | findstr ":8000.*LISTENING"
if ($line) {
    $parts = ($line -split "\s+") | Where-Object { $_ -match "^\d+$" }
    $procId = $parts | Select-Object -Last 1
    if ($procId) {
        Write-Host "Stopping existing uvicorn (PID $procId)..."
        Stop-Process -Id ([int]$procId) -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
    }
}

# 2. Register scheduled task
Write-Host "Registering scheduled task..."

$uvicorn = "C:\Program Files\Python312\Scripts\uvicorn.exe"

$action = New-ScheduledTaskAction `
    -Execute $uvicorn `
    -Argument "app.main:app --host 127.0.0.1 --port 8000" `
    -WorkingDirectory $bd

$triggers = @(
    $(New-ScheduledTaskTrigger -AtStartup)
)

$settings = New-ScheduledTaskSettingsSet `
    -ExecutionTimeLimit (New-TimeSpan -Hours 0) `
    -RestartCount 5 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew

$principal = New-ScheduledTaskPrincipal `
    -UserId "SYSTEM" `
    -LogonType ServiceAccount `
    -RunLevel Highest

Unregister-ScheduledTask -TaskName "StatisticSiteUvicorn" -Confirm:$false -ErrorAction SilentlyContinue

Register-ScheduledTask `
    -TaskName "StatisticSiteUvicorn" `
    -Action $action `
    -Trigger $triggers `
    -Settings $settings `
    -Principal $principal `
    -Description "Uvicorn backend for Statistic-site (port 8000)" | Out-Null

Write-Host "Task registered!" -ForegroundColor Green

# 3. Start it now
Write-Host "Starting task..."
Start-ScheduledTask -TaskName "StatisticSiteUvicorn"
Start-Sleep -Seconds 5

# 4. Verify
$portLine = netstat -ano | findstr ":8000.*LISTENING"
if ($portLine) {
    Write-Host "SUCCESS: Port 8000 is ACTIVE" -ForegroundColor Green
    Write-Host $portLine
} else {
    Write-Host "ERROR: Port 8000 not active - check uvicorn.log in $bd" -ForegroundColor Red
    Get-Content "$bd\uvicorn-err.log" -Tail 20 -ErrorAction SilentlyContinue
}

$taskState = (Get-ScheduledTask -TaskName "StatisticSiteUvicorn").State
Write-Host "Task state: $taskState"

Write-Host ""
Write-Host "Done! Uvicorn will now auto-start on every server reboot." -ForegroundColor Green
Write-Host "Check http://co-iskra.epicentrk.ua/api/health to verify."
