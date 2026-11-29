# Packages and signs dist/ into artifacts/CCloud.wgt.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts\package.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\package.ps1 -SkipBuild
#   powershell -ExecutionPolicy Bypass -File scripts\package.ps1 -Unsigned
#
# Signing needs an author certificate and a Tizen security profile.
#   - Profile name:      $env:TIZEN_PROFILE, default "ccloud-tv"
#   - Author certificate: $env:CCLOUD_AUTHOR_CERT, default
#                         C:\tizen-studio-data\keystore\author\ccloudtv-author.p12
#   - Author password:    $env:CCLOUD_AUTHOR_PASSWORD, otherwise prompted once
#
# The script never writes the password to disk itself; the Tizen CLI keeps the
# generated .pwd files under the Tizen data directory.

[CmdletBinding()]
param(
    [switch]$SkipBuild,
    [switch]$Unsigned
)

. "$PSScriptRoot\_common.ps1"

function Get-AuthorCertificate {
    if ($env:CCLOUD_AUTHOR_CERT) {
        $candidate = $env:CCLOUD_AUTHOR_CERT
    } else {
        $candidate = 'C:\tizen-studio-data\keystore\author\ccloudtv-author.p12'
    }

    if (-not (Test-Path $candidate)) {
        throw @"
Author certificate not found: $candidate

Create one with Tizen Studio, or run:

  tizen certificate -a CCloudTV -f ccloudtv-author -p <password> ``
      -c IR -e dev@ccloud.tv -n "CCloud TV" -o CCloud -s Tehran -u TV

Then set CCLOUD_AUTHOR_CERT to the generated .p12 path.
"@
    }
    return (Resolve-Path $candidate).Path
}

function Read-PlainPassword {
    param([string]$Prompt)
    if ($env:CCLOUD_AUTHOR_PASSWORD) { return $env:CCLOUD_AUTHOR_PASSWORD }

    $secure = Read-Host -Prompt $Prompt -AsSecureString
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        return [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    } finally {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

function Ensure-SecurityProfile {
    if (Test-TizenProfile) {
        Write-Host "Security profile '$ProfileName' is ready." -ForegroundColor Green
        return
    }

    Write-Step "Creating security profile '$ProfileName'"
    $author = Get-AuthorCertificate
    $password = Read-PlainPassword 'Author certificate password'

    $profileArgs = @(
        'security-profiles', 'add',
        '-n', $ProfileName,
        '-a', $author,
        '-p', $password,
        '-f', '-A'
    )
    Invoke-Tizen @profileArgs

    Write-Host "Profile '$ProfileName' created and activated." -ForegroundColor Green
}

function Assert-SignedWidget {
    param([string]$Path)

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [System.IO.Compression.ZipFile]::OpenRead($Path)
    try {
        $names = @($archive.Entries | ForEach-Object { $_.FullName })
    } finally {
        $archive.Dispose()
    }

    $missing = @()
    foreach ($required in @('index.html', 'config.xml', 'author-signature.xml')) {
        if ($names -notcontains $required) { $missing += $required }
    }
    if ($missing.Count -gt 0) {
        throw "Widget $Path is missing: $($missing -join ', ')"
    }

    $hasDistributor = @($names | Where-Object { $_ -match '^signature\d+\.xml$' }).Count -gt 0
    Write-Host ("Contents OK: {0} files, distributor signature: {1}" -f $names.Count, $hasDistributor) -ForegroundColor Green
}

if (-not $SkipBuild) {
    & "$PSScriptRoot\build.ps1"
    if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
}

if (-not (Test-Path $DistDir)) {
    throw "dist/ does not exist. Run scripts\build.ps1 first."
}

New-Item -ItemType Directory -Force -Path $ArtifactDir | Out-Null

# Remove the previous artifact so a failed run can never leave a stale package behind.
if (Test-Path $WidgetFile) { Remove-Item $WidgetFile -Force }

if ($Unsigned) {
    Write-Step 'Creating an UNSIGNED widget archive (inspection only - TVs reject this)'
    $unsigned = Join-Path $ArtifactDir 'CCloud-unsigned.wgt'
    if (Test-Path $unsigned) { Remove-Item $unsigned -Force }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory($DistDir, $unsigned)
    Write-Host "Unsigned archive: $unsigned" -ForegroundColor Yellow
    exit 0
}

Ensure-SecurityProfile

Write-Step 'Packaging and signing'
$packageArgs = @(
    'package',
    '-t', 'wgt',
    '-s', $ProfileName,
    '-o', $ArtifactDir,
    '--', $DistDir
)
Invoke-Tizen @packageArgs

if (-not (Test-Path $WidgetFile)) {
    $newest = Get-ChildItem -File $ArtifactDir -Filter '*.wgt' |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
    if (-not $newest) { throw "Packaging reported success but no .wgt was produced in $ArtifactDir" }
    Copy-Item $newest.FullName $WidgetFile -Force
    if ($newest.FullName -ne $WidgetFile) { Remove-Item $newest.FullName -Force }
}

$bytes = (Get-Item $WidgetFile).Length
Write-Host ''
Write-Host ("Signed widget: {0} ({1:N0} bytes)" -f $WidgetFile, $bytes) -ForegroundColor Green
Assert-SignedWidget -Path $WidgetFile
