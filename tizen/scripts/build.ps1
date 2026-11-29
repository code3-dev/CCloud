# Builds the CCloud Tizen widget into dist/.
#
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\build.ps1

[CmdletBinding()]
param()

. "$PSScriptRoot\_common.ps1"

Write-Step 'Building CCloud (esbuild, target chrome76)'

Push-Location $RepoRoot
try {
    & npm run build
    if ($LASTEXITCODE -ne 0) {
        throw "npm run build failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}

if (-not (Test-Path (Join-Path $DistDir 'index.html'))) {
    throw "Build finished but $DistDir\index.html is missing."
}

$size = (Get-ChildItem -Recurse -File $DistDir | Measure-Object -Property Length -Sum).Sum
Write-Host ''
Write-Host ("Build OK: {0} ({1:N0} bytes)" -f $DistDir, $size) -ForegroundColor Green
