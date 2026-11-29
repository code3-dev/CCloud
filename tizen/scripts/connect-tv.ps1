# Connects sdb to a Samsung TV over the developer port (default 26101).
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts\connect-tv.ps1 -Ip 192.168.1.50
#   powershell -ExecutionPolicy Bypass -File scripts\connect-tv.ps1 -Disconnect -Ip 192.168.1.50
#
# Prerequisites on the TV: Developer Mode enabled and "Host PC IP" set to this computer.

[CmdletBinding()]
param(
    [string]$Ip,
    [int]$Port = 26101,
    [switch]$Disconnect
)

. "$PSScriptRoot\_common.ps1"

$address = Resolve-TvAddress -Ip $Ip
$endpoint = "${address}:${Port}"

if ($Disconnect) {
    Write-Step "Disconnecting $endpoint"
    & (Get-Sdb) disconnect $endpoint
    & (Get-Sdb) devices
    exit 0
}

Write-Step "Connecting to $endpoint"

$output = (& (Get-Sdb) connect $endpoint 2>&1) -join "`n"
Write-Host $output

if ($output -match 'connected to') {
    Write-Host ''
    Write-Host 'Waiting for the device to appear...' -ForegroundColor Cyan
    $devices = @()
    for ($attempt = 1; $attempt -le 10; $attempt++) {
        $devices = @(Get-ConnectedDevices)
        if ($devices.Count -ge 1) { break }
        Start-Sleep -Seconds 1
    }

    if ($devices.Count -ge 1) {
        Write-Host "Connected: $($devices -join '; ')" -ForegroundColor Green
        exit 0
    }

    Write-Host 'sdb connected but no device is listed yet.' -ForegroundColor Yellow
    Write-Host 'Confirm Developer Mode is On and that Host PC IP matches this PC, then reboot the TV.'
    exit 1
}

# Older sdb builds report "already connected" instead of "connected to".
if ($output -match 'already connected') {
    $devices = @(Get-ConnectedDevices)
    if ($devices.Count -ge 1) {
        Write-Host "Already connected: $($devices -join '; ')" -ForegroundColor Green
        exit 0
    }
}

Write-Host ''
Write-Host 'Connection failed.' -ForegroundColor Red
Write-Host '  - Verify the TV is in Developer Mode (Apps > 12345 > Developer Mode).'
Write-Host '  - Verify "Host PC IP" is set to this PC address.'
Write-Host '  - Reboot the TV after enabling Developer Mode.'
Write-Host '  - Confirm port 26101 is reachable:  Test-NetConnection <ip> -Port 26101'
exit 1

