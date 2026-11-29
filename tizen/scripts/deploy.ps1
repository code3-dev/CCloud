# One-shot delivery: build, package, install and launch on the connected TV.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1 -SkipBuild
#
# If no TV is connected the script stops after packaging and explains how to
# connect one, so the signed artifact is still produced.

[CmdletBinding()]
param(
    [switch]$SkipBuild,
    [string]$Serial = ''
)

. "$PSScriptRoot\_common.ps1"

$packageParams = @{}
if ($SkipBuild) { $packageParams['SkipBuild'] = $true }
& "$PSScriptRoot\package.ps1" @packageParams
if ($LASTEXITCODE -ne 0) { throw 'Packaging failed.' }

$devices = @(Get-ConnectedDevices)
if ($devices.Count -eq 0 -and -not $Serial) {
    Write-Host ''
    Write-Host 'A signed widget was produced, but no TV is connected.' -ForegroundColor Yellow
    Write-Host 'Nothing was installed or launched.'
    Write-Host 'Connect a TV with scripts\connect-tv.ps1 -Ip <address>, then re-run this script.'
    exit 0
}

$installParams = @{}
if ($Serial) { $installParams['Serial'] = $Serial }
& "$PSScriptRoot\install.ps1" @installParams
if ($LASTEXITCODE -ne 0) { throw 'Install failed.' }

$launchParams = @{}
if ($Serial) { $launchParams['Serial'] = $Serial }
& "$PSScriptRoot\launch.ps1" @launchParams
if ($LASTEXITCODE -ne 0) { throw 'Launch failed.' }

Write-Host ''
Write-Host 'Deployment complete.' -ForegroundColor Green

