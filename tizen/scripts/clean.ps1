# Removes generated build output.
#
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\clean.ps1

[CmdletBinding()]
param(
    [switch]$All
)

. "$PSScriptRoot\_common.ps1"

foreach ($dir in @($DistDir, $ArtifactDir)) {
    if (Test-Path $dir) {
        Remove-Item -Recurse -Force $dir
        Write-Host "Removed $dir"
    }
}

if ($All -and (Test-Path (Join-Path $RepoRoot 'node_modules'))) {
    Remove-Item -Recurse -Force (Join-Path $RepoRoot 'node_modules')
    Write-Host 'Removed node_modules'
}

Write-Host 'Clean OK.' -ForegroundColor Green
