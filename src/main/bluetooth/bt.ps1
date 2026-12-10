# NexTerm Bluetooth helper (WinRT). ASCII only: PowerShell 5.1 decodes BOM-less files as ANSI.
#   bt.ps1 -Mode scan     -Seconds 8          nearby + paired devices (JSON array)
#   bt.ps1 -Mode known                        paired/remembered devices only
#   bt.ps1 -Mode comports                     Bluetooth SPP serial ports
#   bt.ps1 -Mode pair     -Id <aepId> [-Pin 1234]
#   bt.ps1 -Mode services -Id <aepId>         GATT services/characteristics of a BLE device
param(
  [string]$Mode = 'scan',
  [int]$Seconds = 8,
  [string]$Id = '',
  [string]$Pin = ''
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]

function Await($op, $type) {
    $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
    if (-not $t.Wait(20000)) { throw 'winrt timeout' }
    $t.Result
}

[Windows.Devices.Bluetooth.BluetoothDevice, Windows.Devices.Bluetooth, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Bluetooth.BluetoothLEDevice, Windows.Devices.Bluetooth, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Bluetooth.GenericAttributeProfile.GattDeviceService, Windows.Devices.Bluetooth, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DeviceInformation, Windows.Devices.Enumeration, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DeviceInformationKind, Windows.Devices.Enumeration, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DevicePairingKinds, Windows.Devices.Enumeration, ContentType = WindowsRuntime] | Out-Null

$BT_EP = [Windows.Devices.Enumeration.DeviceInformationKind]::AssociationEndpoint
$SCRIPT:found = @{}

function Get-Mac([string]$aepId) {
    $m = [regex]::Match($aepId, '#([0-9A-Fa-f]{12})$')
    if ($m.Success) { return $m.Groups[1].Value.ToUpper() }
    return ''
}

function Add-Device($di) {
    $mac = Get-Mac $di.Id
    $key = if ($mac) { $mac } else { $di.Id }
    $paired = $false
    $canPair = $false
    try { $paired = $di.Pairing.IsPaired } catch {}
    try { $canPair = $di.Pairing.CanPair } catch {}
    $kind = 'classic'
    if ($di.Id -like 'BluetoothLE*') { $kind = 'ble' }
    $rssi = $null
    try {
        if ($di.Properties -and $di.Properties.ContainsKey('System.Devices.Aep.SignalStrength')) {
            $rssi = [int]$di.Properties['System.Devices.Aep.SignalStrength']
        }
    } catch {}
    $addrType = ''
    try {
        if ($di.Properties -and $di.Properties.ContainsKey('System.Devices.Aep.Bluetooth.AddressType')) {
            $addrType = [string]$di.Properties['System.Devices.Aep.Bluetooth.AddressType']
        }
    } catch {}
    $existing = $null
    if ($SCRIPT:found.ContainsKey($key)) { $existing = $SCRIPT:found[$key] }
    $name = $di.Name
    if (-not $name -and $existing) { $name = $existing.name }
    $useKind = $kind
    if ($existing -and $existing.kind -eq 'classic') { $useKind = 'classic' }
    $SCRIPT:found[$key] = [pscustomobject]@{
        id      = $di.Id
        mac     = $mac
        name    = $name
        kind    = $useKind
        paired  = $paired
        canPair = $canPair
        rssi    = $rssi
        addrType = $addrType
    }
}

function Get-Selectors([bool]$onlyPaired) {
    $s = @()
    if ($onlyPaired) {
        $s += [Windows.Devices.Bluetooth.BluetoothDevice]::GetDeviceSelectorFromPairingState($true)
        $s += [Windows.Devices.Bluetooth.BluetoothLEDevice]::GetDeviceSelectorFromPairingState($true)
    } else {
        $s += [Windows.Devices.Bluetooth.BluetoothDevice]::GetDeviceSelectorFromPairingState($true)
        $s += [Windows.Devices.Bluetooth.BluetoothDevice]::GetDeviceSelectorFromPairingState($false)
        $s += [Windows.Devices.Bluetooth.BluetoothLEDevice]::GetDeviceSelectorFromPairingState($true)
        $s += [Windows.Devices.Bluetooth.BluetoothLEDevice]::GetDeviceSelectorFromPairingState($false)
    }
    return $s
}

function Invoke-Snapshot {
    foreach ($sel in (Get-Selectors $true)) {
        try {
            $list = Await ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($sel)) ([Windows.Devices.Enumeration.DeviceInformationCollection])
            foreach ($d in $list) { Add-Device $d }
        } catch {}
        try {
            $list = Await ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($sel, $null, $BT_EP)) ([Windows.Devices.Enumeration.DeviceInformationCollection])
            foreach ($d in $list) { Add-Device $d }
        } catch {}
    }
}

function Emit-Device($d) {
    # streaming protocol: one JSON object per line, "done" at the end
    try { [Console]::Out.WriteLine(($d | ConvertTo-Json -Compress)) } catch {}
}

function Exit-Now() {
    # WinRT watchers keep the runspace alive for minutes at exit; this helper is one-shot,
    # so flush and terminate instead of waiting for cleanup.
    try { [Console]::Out.Flush() } catch {}
    [Environment]::Exit(0)
}

function Invoke-Scan([int]$sec) {
    # Streams every device found as a single JSON line so the parent (Node) can keep partial
    # results even if this process has to be killed at the deadline. No -Action blocks (they run
    # in a separate scope) and no Watcher.Stop() (it blocks for a long time on classic inquiry).
    $watchers = @()
    foreach ($sel in (Get-Selectors $false)) {
        try { $watchers += [Windows.Devices.Enumeration.DeviceInformation]::CreateWatcher($sel, $null, $BT_EP) } catch {}
    }
    foreach ($w in $watchers) {
        try {
            Register-ObjectEvent -InputObject $w -EventName Added | Out-Null
            Register-ObjectEvent -InputObject $w -EventName Updated | Out-Null
            $w.Start()
        } catch {}
    }
    $deadline = (Get-Date).AddSeconds($sec)
    while ((Get-Date) -lt $deadline) {
        $e = Wait-Event -Timeout 200
        $guard = 0
        while ($null -ne $e -and $guard -lt 200) {
            $guard++
            try {
                if ($e.SourceEventArgs -and $e.SourceEventArgs.DeviceInformation) {
                    $di = $e.SourceEventArgs.DeviceInformation
                    $mac = Get-Mac $di.Id
                    $key = if ($mac) { $mac } else { $di.Id }
                    if (-not $SCRIPT:found.ContainsKey($key)) {
                        Add-Device $di
                        Emit-Device $SCRIPT:found[$key]
                    }
                }
            } catch {}
            Remove-Event -EventIdentifier $e.EventIdentifier -ErrorAction SilentlyContinue
            $e = Wait-Event -Timeout 0
        }
    }
    [Console]::Out.WriteLine('{"done":true}')
}

function Invoke-ComPorts {
    $out = @()
    try {
        foreach ($d in (Get-PnpDevice -Class Ports -ErrorAction SilentlyContinue)) {
            if ($d.InstanceId -like 'BTHENUM*') {
                $m = [regex]::Match($d.FriendlyName, '\((COM\d+)\)')
                $m2 = [regex]::Match($d.InstanceId, 'DEV_([0-9A-Fa-f]{12})')
                $out += [pscustomobject]@{
                    instanceId = $d.InstanceId
                    name       = $d.FriendlyName
                    status     = [string]$d.Status
                    comPort    = $(if ($m.Success) { $m.Groups[1].Value } else { '' })
                    mac        = $(if ($m2.Success) { $m2.Groups[1].Value.ToUpper() } else { '' })
                }
            }
        }
    } catch {}
    return $out
}

function Invoke-Pair([string]$aepId, [string]$pin) {
    $di = Await ([Windows.Devices.Enumeration.DeviceInformation]::CreateFromIdAsync($aepId, $null, $BT_EP)) ([Windows.Devices.Enumeration.DeviceInformation])
    if ($null -eq $di) { throw 'device not found' }
    if ($di.Pairing.IsPaired) { return @([pscustomobject]@{ ok = $true; status = 'already paired' }) }
    if ($pin) {
        $custom = $di.Pairing.Custom
        $res = Await ($custom.PairUsingPasswordAsync($pin)) ([Windows.Devices.Enumeration.DevicePairingResult])
    } else {
        $res = Await ($di.Pairing.PairAsync()) ([Windows.Devices.Enumeration.DevicePairingResult])
    }
    return @([pscustomobject]@{ ok = ($res.Status -eq 'Paired'); status = [string]$res.Status })
}

function Invoke-Services([string]$aepId) {
    $dev = Await ([Windows.Devices.Bluetooth.BluetoothLEDevice]::FromIdAsync($aepId)) ([Windows.Devices.Bluetooth.BluetoothLEDevice])
    if ($null -eq $dev) { throw 'bluetooth LE device not found' }
    $res = Await ($dev.GetGattServicesAsync()) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattDeviceServicesResult])
    $out = @()
    foreach ($s in $res.Services) {
        $chars = @()
        try {
            $cr = Await ($s.GetCharacteristicsAsync()) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattCharacteristicsResult])
            foreach ($c in $cr.Characteristics) {
                $chars += [pscustomobject]@{ uuid = [string]$c.Uuid; props = [string]$c.CharacteristicProperties }
            }
        } catch {}
        $out += [pscustomobject]@{ uuid = [string]$s.Uuid; characteristics = $chars }
    }
    try { $dev.Dispose() } catch {}
    return $out
}

function Invoke-Radio {
    [Windows.Devices.Radios.Radio, Windows.Devices.Radios, ContentType = WindowsRuntime] | Out-Null
    $sel = [Windows.Devices.Radios.Radio]::GetDeviceSelector()
    $out = @()
    try {
        $list = Await ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($sel)) ([Windows.Devices.Enumeration.DeviceInformationCollection])
        foreach ($d in $list) {
            $r = Await ([Windows.Devices.Radios.Radio]::FromIdAsync($d.Id)) ([Windows.Devices.Radios.Radio])
            $out += [pscustomobject]@{ name = $r.Name; kind = [string]$r.Kind; state = [string]$r.State }
        }
    } catch {}
    return $out
}

$result = $null
$streamed = $false
switch ($Mode) {
    'scan' { Invoke-Scan $Seconds; $streamed = $true }
    'known' { Invoke-Snapshot; $result = $SCRIPT:found.Values }
    'comports' { $result = Invoke-ComPorts }
    'pair' { $result = Invoke-Pair $Id $Pin }
    'services' { $result = Invoke-Services $Id }
    'radio' { $result = Invoke-Radio }
    default { throw ('unknown mode ' + $Mode) }
}
if (-not $streamed) {
    if ($null -eq $result) { $result = @() }
    [Console]::Out.WriteLine((ConvertTo-Json -InputObject @($result) -Depth 5 -Compress))
}
Exit-Now
