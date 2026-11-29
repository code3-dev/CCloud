# Installs the signed widget on the connected TV.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Wgt artifacts\CCloud.wgt -Serial 192.168.1.50:26101

[CmdletBinding()]
param(
    [string]$Wgt = '',
    [string]$Serial = ''
)

. "$PSScriptRoot\_common.ps1"

if (-not $Wgt) { $Wgt = $WidgetFile }
if (-not (Test-Path $Wgt)) {
    throw "Widget not found: $Wgt`nRun scripts\package.ps1 first."
}
$Wgt = (Resolve-Path $Wgt).Path

$devices = @(Get-ConnectedDevices)
if ($devices.Count -eq 0 -and -not $Serial) {
    throw @"
No TV is connected.

  1. Enable Developer Mode on the TV (Apps > 12345 > Developer Mode > On).
  2. Set "Host PC IP" to this computer's address and reboot the TV.
  3. Connect:  scripts\connect-tv.ps1 -Ip <tv-address>
"@
}

Write-Step "Installing $(Split-Path -Leaf $Wgt)"

$arguments = @('install', '-n', $Wgt)
if ($Serial) { $arguments += @('-s', $Serial) }

Invoke-Tizen @arguments

Write-Host ''
Write-Host 'Install OK.' -ForegroundColor Green

