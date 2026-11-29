# Finds a Samsung TV on the local network (SSDP) and optionally connects sdb to it.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts\discover-tv.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\discover-tv.ps1 -Connect
#   powershell -ExecutionPolicy Bypass -File scripts\discover-tv.ps1 -Ip 192.168.1.50
#
# The TV must be in Developer Mode with "Host PC IP" pointing at this computer.
# Port 26101 is the Samsung developer (sdb) port.

[CmdletBinding()]
param(
    [string]$Ip,
    [int]$TimeoutSeconds = 4,
    [switch]$Connect
)

. "$PSScriptRoot\_common.ps1"

if ($Ip) {
    Write-Step "Using supplied address $Ip"
    if ($Connect) {
        & "$PSScriptRoot\connect-tv.ps1" -Ip $Ip
    } else {
        Write-Host "Run scripts\connect-tv.ps1 -Ip $Ip to connect."
    }
    exit 0
}

Write-Step "Searching for Samsung TVs (SSDP, ${TimeoutSeconds}s)"

$locations = @{}

function Send-Search {
    param([string]$Target)

    $message = @(
        'M-SEARCH * HTTP/1.1'
        'HOST: 239.255.255.250:1900'
        'MAN: "ssdp:discover"'
        'MX: 3'
        "ST: $Target"
        ''
        ''
    ) -join "`r`n"

    $bytes = [System.Text.Encoding]::ASCII.GetBytes($message)
    $client = New-Object System.Net.Sockets.UdpClient
    try {
        $client.Client.SetSocketOption(
            [System.Net.Sockets.SocketOptionLevel]::Socket,
            [System.Net.Sockets.SocketOptionName]::ReuseAddress,
            $true
        )
        $client.Client.Bind([System.Net.IPEndPoint]::new([System.Net.IPAddress]::Any, 0))
        $client.Client.ReceiveTimeout = 800
        $client.EnableBroadcast = $true

        $multicast = [System.Net.IPEndPoint]::new([System.Net.IPAddress]::Parse('239.255.255.250'), 1900)
        $broadcast = [System.Net.IPEndPoint]::new([System.Net.IPAddress]::Broadcast, 1900)
        foreach ($endpoint in @($multicast, $broadcast)) {
            try {
                [void]$client.Send($bytes, $bytes.Length, $endpoint)
            } catch {
                Write-Verbose "send to $($endpoint.Address) failed: $_"
            }
        }

        $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
        $remote = New-Object System.Net.IPEndPoint ([System.Net.IPAddress]::Any), 0
        while ((Get-Date) -lt $deadline) {
            try {
                $data = $client.Receive([ref]$remote)
            } catch {
                continue
            }
            $text = [System.Text.Encoding]::ASCII.GetString($data)
            # ssdp:all also returns PCs, routers and printers; keep only Samsung replies.
            if ($Target -eq 'ssdp:all' -and $text -notmatch '(?i)samsung') { continue }
            $locationMatch = [regex]::Match($text, '(?im)^LOCATION:\s*(\S+)\s*$')
            if (-not $locationMatch.Success) {
                $locationMatch = [regex]::Match($text, '(?im)^HOST:\s*(\S+)\s*$')
            }
            if ($locationMatch.Success) {
                $location = $locationMatch.Groups[1].Value
                $hostMatch = [regex]::Match($location, 'https?://([^/:]+)')
                if (-not $hostMatch.Success) { $hostMatch = [regex]::Match($location, '^([\d\.]+)') }
                if ($hostMatch.Success) {
                    $address = $hostMatch.Groups[1].Value
                    $server = [regex]::Match($text, '(?im)^SERVER:\s*(.+)$')
                    if (-not $locations.ContainsKey($address)) {
                        $locations[$address] = if ($server.Success) { $server.Groups[1].Value.Trim() } else { $Target }
                    }
                }
            }
        }
    } finally {
        $client.Close()
    }
}

Send-Search 'urn:samsung.com:device:RemoteControlReceiver:1'
Send-Search 'ssdp:all'

# Include anything sdb already knows about.
foreach ($device in Get-ConnectedDevices) {
    $match = [regex]::Match($device, '(\d+\.\d+\.\d+\.\d+)')
    if ($match.Success -and -not $locations.ContainsKey($match.Groups[1].Value)) {
        $locations[$match.Groups[1].Value] = 'sdb (already connected)'
    }
}

if ($locations.Count -eq 0) {
    Write-Host 'No TV was found automatically.' -ForegroundColor Yellow
    Write-Host ''
    Write-Host 'Checklist:'
    Write-Host '  1. TV and PC are on the same network (not guest Wi-Fi / not the 5 GHz isolation VLAN).'
    Write-Host '  2. On the TV: Settings > General > Network > Expert Settings > IP Settings.'
    Write-Host '  3. On the TV: Apps > (enter 12345) > Developer Mode = On, Host PC IP = this PC address.'
    Write-Host '  4. Reboot the TV completely (hold Power until the logo returns).'
    Write-Host '  5. Re-run with the TV address:  scripts\discover-tv.ps1 -Ip 192.168.x.x -Connect'
    exit 1
}

Write-Host ''
Write-Host 'Found:' -ForegroundColor Green
foreach ($entry in $locations.GetEnumerator() | Sort-Object Name) {
    Write-Host ("  {0,-16} {1}" -f $entry.Name, $entry.Value)
}

if ($Connect) {
    $first = ($locations.Keys | Sort-Object | Select-Object -First 1)
    Write-Host ''
    & "$PSScriptRoot\connect-tv.ps1" -Ip $first
} else {
    Write-Host ''
    Write-Host 'Connect with:  scripts\connect-tv.ps1 -Ip <address>'
}

exit 0
