# Streams the TV log (sdb dlog) so app errors and AVPlay failures are visible.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts\logs.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\logs.ps1 -Filter CCloud
#   powershell -ExecutionPolicy Bypass -File scripts\logs.ps1 -Clear
#
# Press Ctrl+C to stop streaming.

[CmdletBinding()]
param(
    [string]$Filter = '',
    [string]$Serial = '',
    [switch]$Clear
)

. "$PSScriptRoot\_common.ps1"

$devices = @(Get-ConnectedDevices)
if ($devices.Count -eq 0 -and -not $Serial) {
    throw 'No TV is connected. Run scripts\connect-tv.ps1 first.'
}

$prefix = @()
if ($Serial) { $prefix += @('-s', $Serial) }

if ($Clear) {
    Write-Step 'Clearing the TV log buffer'
    & (Get-Sdb) @prefix 'dlog' '-c'
    exit 0
}

Write-Step 'Streaming TV logs (Ctrl+C to stop)'
$arguments = $prefix + @('dlog')
if ($Filter) { $arguments += $Filter }

& (Get-Sdb) @arguments

