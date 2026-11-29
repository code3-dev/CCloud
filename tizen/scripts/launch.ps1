# Launches the installed CCloud app on the TV.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts\launch.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\launch.ps1 -Serial 192.168.1.50:26101

[CmdletBinding()]
param(
    [string]$Serial = ''
)

. "$PSScriptRoot\_common.ps1"

$devices = @(Get-ConnectedDevices)
if ($devices.Count -eq 0 -and -not $Serial) {
    throw 'No TV is connected. Run scripts\connect-tv.ps1 first.'
}

Write-Step "Launching $AppId"

$arguments = @('run', '-p', $AppId)
if ($Serial) { $arguments += @('-s', $Serial) }

Invoke-Tizen @arguments

Write-Host ''
Write-Host 'Launch OK.' -ForegroundColor Green

