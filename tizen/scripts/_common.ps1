# Shared helpers for the CCloud Tizen build and deployment scripts.
# Dot-source from the other scripts:  . "$PSScriptRoot\_common.ps1"
#
# All paths can be overridden with environment variables:
#   TIZEN_STUDIO   Samsung Tizen Studio installation (default C:\tizen-studio)
#   TIZEN_PROFILE  security profile name (default ccloud-tv)
#   TV_IP          default TV address for connect/install/launch scripts

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:RepoRoot = Split-Path -Parent $PSScriptRoot
$script:DistDir = Join-Path $script:RepoRoot 'dist'
$script:ArtifactDir = Join-Path $script:RepoRoot 'artifacts'
$script:ProfileName = if ($env:TIZEN_PROFILE) { $env:TIZEN_PROFILE } else { 'ccloud-tv' }
$script:WidgetFile = Join-Path $script:ArtifactDir 'CCloud.wgt'
$script:AppId = 'ccloudtv01.ccloud'
$script:SdbPort = 26101

function Get-TizenStudio {
    if ($env:TIZEN_STUDIO) { return $env:TIZEN_STUDIO }
    return 'C:\tizen-studio'
}

function Get-TizenCli {
    $path = Join-Path (Get-TizenStudio) 'tools\ide\bin\tizen.bat'
    if (-not (Test-Path $path)) {
        throw "Tizen CLI was not found at $path. Install Tizen Studio or set TIZEN_STUDIO."
    }
    return $path
}

function Get-Sdb {
    $path = Join-Path (Get-TizenStudio) 'tools\sdb.exe'
    if (-not (Test-Path $path)) {
        throw "sdb was not found at $path. Install Tizen Studio or set TIZEN_STUDIO."
    }
    return $path
}

function Get-NodeCli {
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) { throw 'Node.js was not found on PATH. Install Node.js 18 or newer.' }
    return $node.Source
}

# Runs the Tizen CLI and fails the script when the command exits non-zero.
function Invoke-Tizen {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Arguments)
    & (Get-TizenCli) @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "tizen $($Arguments -join ' ') failed with exit code $LASTEXITCODE"
    }
}

# Runs sdb and returns its combined output; fails on a non-zero exit code.
function Invoke-Sdb {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Arguments)
    $output = & (Get-Sdb) @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "sdb $($Arguments -join ' ') failed with exit code $LASTEXITCODE`n$output"
    }
    return $output
}

function Test-TizenProfile {
    $list = & (Get-TizenCli) security-profiles list 2>&1
    return [bool]($list | Select-String -SimpleMatch $script:ProfileName)
}

function Get-ConnectedDevices {
    $lines = & (Get-Sdb) devices 2>&1
    return @($lines | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+:(\d+)\s+device' })
}

function Resolve-TvAddress {
    param([string]$Ip)
    if ($Ip) { return $Ip }
    if ($env:TV_IP) { return $env:TV_IP }
    $devices = @(Get-ConnectedDevices)
    if ($devices.Count -ge 1) {
        $match = [regex]::Match($devices[0], '(\d+\.\d+\.\d+\.\d+)')
        if ($match.Success) { return $match.Groups[1].Value }
    }
    throw 'No TV address was supplied. Pass -Ip <address>, set TV_IP, or run scripts\discover-tv.ps1 first.'
}

function Write-Step {
    param([string]$Message)
    Write-Host ''
    Write-Host "==> $Message" -ForegroundColor Cyan
}

