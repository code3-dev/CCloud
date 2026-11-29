# Verifies that the local machine has everything needed to build, package and sideload CCloud.
#
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\check-environment.ps1
#
# Exits 0 when every required tool is present, 1 otherwise. Optional tools (a TV and a
# security profile) are reported but do not fail the check.

[CmdletBinding()]
param()

. "$PSScriptRoot\_common.ps1"

$failures = New-Object System.Collections.Generic.List[string]
$warnings = New-Object System.Collections.Generic.List[string]

function Report-Item {
    param([string]$Name, [bool]$Ok, [string]$Detail)
    if ($Ok) {
        Write-Host ("  [OK]   {0,-22} {1}" -f $Name, $Detail) -ForegroundColor Green
    } else {
        Write-Host ("  [FAIL] {0,-22} {1}" -f $Name, $Detail) -ForegroundColor Red
        $script:failures.Add("${Name}: $Detail")
    }
}

function Report-Optional {
    param([string]$Name, [bool]$Ok, [string]$Detail)
    if ($Ok) {
        Write-Host ("  [OK]   {0,-22} {1}" -f $Name, $Detail) -ForegroundColor Green
    } else {
        Write-Host ("  [--]   {0,-22} {1}" -f $Name, $Detail) -ForegroundColor Yellow
        $script:warnings.Add("${Name}: $Detail")
    }
}

Write-Step 'CCloud Tizen environment check'

# Node.js -------------------------------------------------------------------------------
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
    $nodeVersion = (& $node.Source --version).Trim()
    $major = [int](($nodeVersion.TrimStart('v').Split('.')[0]))
    Report-Item 'Node.js' ($major -ge 18) "$nodeVersion at $($node.Source)"
} else {
    Report-Item 'Node.js' $false 'not found on PATH (install Node.js 18+)'
}

# npm -----------------------------------------------------------------------------------
$npm = Get-Command npm -ErrorAction SilentlyContinue
if ($npm) {
    Report-Item 'npm' $true (& npm --version)
} else {
    Report-Item 'npm' $false 'not found on PATH'
}

# Project dependencies ------------------------------------------------------------------
$esbuild = Join-Path $RepoRoot 'node_modules\esbuild\package.json'
Report-Item 'npm dependencies' (Test-Path $esbuild) $(if (Test-Path $esbuild) { 'installed' } else { 'missing - run: npm install' })

# Tizen Studio --------------------------------------------------------------------------
$tizenCli = Join-Path (Get-TizenStudio) 'tools\ide\bin\tizen.bat'
if (Test-Path $tizenCli) {
    $version = (& $tizenCli version 2>&1) -join ' '
    Report-Item 'Tizen CLI' $true $version.Trim()
} else {
    Report-Item 'Tizen CLI' $false "not found at $tizenCli (install Tizen Studio or set TIZEN_STUDIO)"
}

# sdb -----------------------------------------------------------------------------------
$sdb = Join-Path (Get-TizenStudio) 'tools\sdb.exe'
Report-Item 'sdb' (Test-Path $sdb) $(if (Test-Path $sdb) { (& $sdb version 2>&1) -join ' ' } else { 'not found' })

# Author certificate --------------------------------------------------------------------
$authorCert = Join-Path $env:USERPROFILE '.tizen\author.p12'
if (-not (Test-Path $authorCert)) {
    # tizen certificate writes to the Tizen data directory, not the home directory.
    $authorCert = 'C:\tizen-studio-data\keystore\author\ccloudtv-author.p12'
}
Report-Optional 'Author certificate' (Test-Path $authorCert) $(if (Test-Path $authorCert) { $authorCert } else { 'missing - see INSTALL.md, certificate section' })

# Security profile ----------------------------------------------------------------------
if (Test-Path $tizenCli) {
    $hasProfile = Test-TizenProfile
    Report-Optional 'Security profile' $hasProfile $(if ($hasProfile) { $ProfileName } else { "missing - run scripts\package.ps1 to create it" })
} else {
    Report-Optional 'Security profile' $false 'Tizen CLI missing'
}

# Connected TV --------------------------------------------------------------------------
if (Test-Path $sdb) {
    $devices = @(Get-ConnectedDevices)
    Report-Optional 'Connected TV' ($devices.Count -ge 1) $(if ($devices.Count -ge 1) { ($devices -join '; ') } else { 'none - see scripts\discover-tv.ps1' })
} else {
    Report-Optional 'Connected TV' $false 'sdb missing'
}

Write-Host ''
if ($failures.Count -gt 0) {
    Write-Host "Environment is NOT ready. $($failures.Count) blocking problem(s):" -ForegroundColor Red
    foreach ($item in $failures) { Write-Host "  - $item" -ForegroundColor Red }
    exit 1
}

Write-Host 'Environment is ready to build.' -ForegroundColor Green
if ($warnings.Count -gt 0) {
    Write-Host "Optional items still missing:" -ForegroundColor Yellow
    foreach ($item in $warnings) { Write-Host "  - $item" -ForegroundColor Yellow }
}
exit 0

