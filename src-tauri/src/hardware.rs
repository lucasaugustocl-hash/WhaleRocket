use serde::{Deserialize, Serialize};
use std::os::windows::process::CommandExt;
use std::process::Command;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CpuDetails {
    pub name: String,
    pub manufacturer: String,
    pub cores: u32,
    pub logical_processors: u32,
    pub base_clock_mhz: u32,
    pub max_clock_mhz: u32,
    pub socket: String,
    pub architecture: String,
    pub l2_cache_kb: u32,
    pub l3_cache_kb: u32,
    pub virtualization: bool,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GpuDetails {
    pub name: String,
    pub manufacturer: String,
    pub vram_bytes: u64,
    pub driver_version: String,
    pub driver_date: String,
    pub resolution: String,
    pub refresh_rate_hz: u32,
    pub video_processor: String,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RamModuleDetails {
    pub slot: String,
    pub manufacturer: String,
    pub capacity_bytes: u64,
    pub speed_mhz: u32,
    pub memory_type: String,
    pub part_number: String,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MotherboardDetails {
    pub manufacturer: String,
    pub product: String,
    pub version: String,
    pub serial_number: String,
    pub bios_vendor: String,
    pub bios_version: String,
    pub bios_date: String,
    pub os_caption: String,
    pub os_build: String,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PhysicalDiskDetails {
    pub model: String,
    pub media_type: String,
    pub bus_type: String,
    pub size_bytes: u64,
    pub health_status: String,
    pub serial_number: String,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NetworkAdapterDetails {
    pub name: String,
    pub mac_address: String,
    pub speed_mbps: u64,
    pub status: String,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ConnectedDeviceDetails {
    pub name: String,
    pub category: String,
    pub manufacturer: String,
    pub status: String,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MonitorDetails {
    pub name: String,
    pub manufacturer: String,
    pub resolution: String,
    #[serde(default)]
    pub max_resolution: String,
    pub refresh_rate_hz: u32,
    #[serde(default)]
    pub max_refresh_rate_hz: u32,
    pub is_primary: bool,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceDetails {
    pub name: String,
    pub manufacturer: String,
    pub device_type: String,
    pub status: String,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BatteryDetails {
    pub name: String,
    pub charge_percent: u32,
    pub status: String,
    pub design_capacity_mwh: u32,
    pub full_charge_capacity_mwh: u32,
    pub health_percent: Option<u32>,
    pub cycle_count: Option<u32>,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HardwareSpecs {
    pub cpu: CpuDetails,
    pub gpus: Vec<GpuDetails>,
    pub ram_modules: Vec<RamModuleDetails>,
    pub motherboard: MotherboardDetails,
    pub disks: Vec<PhysicalDiskDetails>,
    pub network: Vec<NetworkAdapterDetails>,
    #[serde(default)]
    pub connected_devices: Vec<ConnectedDeviceDetails>,
    #[serde(default)]
    pub monitors: Vec<MonitorDetails>,
    #[serde(default)]
    pub audio_devices: Vec<AudioDeviceDetails>,
    #[serde(default)]
    pub battery: Option<BatteryDetails>,
}

const HARDWARE_PS_SCRIPT: &str = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

function Map-Arch($code) {
  switch ($code) {
    0 { 'x86 (32-bit)' }
    5 { 'ARM' }
    9 { 'x64 (64-bit)' }
    12 { 'ARM64' }
    default { 'Desconhecida' }
  }
}

function Map-MemType($code) {
  switch ([int]$code) {
    20 { 'DDR' }
    21 { 'DDR2' }
    24 { 'DDR3' }
    26 { 'DDR4' }
    30 { 'LPDDR4' }
    34 { 'DDR5' }
    35 { 'LPDDR5' }
    default { 'DDR' }
  }
}

$cpuObj = Get-CimInstance Win32_Processor | Select-Object -First 1
$baseMhz = [uint32]($cpuObj.MaxClockSpeed)
$turboMhz = $baseMhz

# Read real Max/Turbo Speed from SMBIOS Type 4 (Processor Information)
$smbios = (Get-CimInstance -Namespace root/wmi -ClassName MSSmBios_RawSMBiosTables).SMBiosData
if ($smbios -and $smbios.Length -gt 24) {
  $idx = 0
  while ($idx -lt ($smbios.Length - 4)) {
    $sType = $smbios[$idx]
    $sLen = $smbios[$idx + 1]
    if ($sLen -lt 4) { break }
    if ($sType -eq 4 -and $sLen -ge 24 -and ($idx + 0x16) -le $smbios.Length) {
      $smMax = [BitConverter]::ToUInt16($smbios, $idx + 0x14)
      if ($smMax -gt $turboMhz -and $smMax -lt 10000) {
        $turboMhz = [uint32]$smMax
      }
    }
    $idx += $sLen
    while ($idx -lt ($smbios.Length - 1) -and -not ($smbios[$idx] -eq 0 -and $smbios[$idx + 1] -eq 0)) { $idx++ }
    $idx += 2
  }
}

$cpu = [ordered]@{
  name = ($cpuObj.Name -replace '\s+', ' ').Trim()
  manufacturer = [string]$cpuObj.Manufacturer
  cores = [uint32]($cpuObj.NumberOfCores)
  logicalProcessors = [uint32]($cpuObj.NumberOfLogicalProcessors)
  baseClockMhz = $baseMhz
  maxClockMhz = $turboMhz
  socket = [string]$cpuObj.SocketDesignation
  architecture = (Map-Arch $cpuObj.Architecture)
  l2CacheKb = [uint32]($cpuObj.L2CacheSize)
  l3CacheKb = [uint32]($cpuObj.L3CacheSize)
  virtualization = [bool]$cpuObj.VirtualizationFirmwareEnabled
}

# Read 64-bit GPU VRAM from registry to bypass WMI 4GB cap
$vramMap = @{}
Get-ItemProperty 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*' | ForEach-Object {
  $desc = $_.'DriverDesc'
  $qw = $_.'HardwareInformation.qwMemorySize'
  if ($desc -and $qw) {
    $vramMap[$desc.Trim().ToLower()] = [uint64]$qw
  }
}

$gpus = @()
Get-CimInstance Win32_VideoController | ForEach-Object {
  $gName = ([string]$_.Name).Trim()
  if (-not $gName) { return }
  $vram = [uint64]$_.AdapterRAM
  $key = $gName.ToLower()
  if ($vramMap.ContainsKey($key) -and $vramMap[$key] -gt $vram) {
    $vram = $vramMap[$key]
  }
  $res = if ($_.CurrentHorizontalResolution -and $_.CurrentVerticalResolution) {
    "$($_.CurrentHorizontalResolution) x $($_.CurrentVerticalResolution)"
  } else { '—' }
  $dDate = if ($_.DriverDate) { ([datetime]$_.DriverDate).ToString('dd/MM/yyyy') } else { '—' }
  $gpus += [ordered]@{
    name = $gName
    manufacturer = [string]$_.AdapterCompatibility
    vramBytes = $vram
    driverVersion = [string]$_.DriverVersion
    driverDate = $dDate
    resolution = $res
    refreshRateHz = [uint32]($_.CurrentRefreshRate)
    videoProcessor = ([string]$_.VideoProcessor).Trim()
  }
}

# Sort GPUs: Dedicated (0) > Integrated (1) > Virtual/Basic (2), tie-break by VRAM
if ($gpus.Count -gt 1) {
  $gpus = @($gpus | Sort-Object @{
    Expression = {
      if ($_.name -match 'Microsoft Basic|Virtual|Parsec|Citrix|VMware|Hyper-V|Remote|Indirect|Spacedesk') { 2 }
      elseif ($_.name -match 'NVIDIA|GeForce|RTX|GTX|Quadro|Tesla|Radeon\s+(RX|Pro|R9|R7|R5|HD\s*[5-9])|FirePro|Intel.*Arc') { 0 }
      else { 1 }
    }
  }, @{ Expression = { -([int64]$_.vramBytes) } })
}

$ramModules = @()
Get-CimInstance Win32_PhysicalMemory | ForEach-Object {
  $spdMhz = if ($_.ConfiguredClockSpeed) { [uint32]$_.ConfiguredClockSpeed } else { [uint32]$_.Speed }
  $ramModules += [ordered]@{
    slot = [string]$_.DeviceLocator
    manufacturer = ([string]$_.Manufacturer).Trim()
    capacityBytes = [uint64]$_.Capacity
    speedMhz = $spdMhz
    memoryType = (Map-MemType $_.SMBIOSMemoryType)
    partNumber = ([string]$_.PartNumber).Trim()
  }
}

$board = Get-CimInstance Win32_BaseBoard | Select-Object -First 1
$bios = Get-CimInstance Win32_BIOS | Select-Object -First 1
$os = Get-CimInstance Win32_OperatingSystem | Select-Object -First 1
$biosDate = if ($bios.ReleaseDate) { ([datetime]$bios.ReleaseDate).ToString('dd/MM/yyyy') } else { '—' }

$motherboard = [ordered]@{
  manufacturer = ([string]$board.Manufacturer).Trim()
  product = ([string]$board.Product).Trim()
  version = ([string]$board.Version).Trim()
  serialNumber = ([string]$board.SerialNumber).Trim()
  biosVendor = ([string]$bios.Manufacturer).Trim()
  biosVersion = ([string]$bios.SMBIOSBIOSVersion).Trim()
  biosDate = $biosDate
  osCaption = ([string]$os.Caption).Trim()
  osBuild = ([string]$os.BuildNumber).Trim()
}

$sysDriveLetter = if ($env:SystemDrive) { $env:SystemDrive.TrimEnd(':') } else { 'C' }
$osDiskNum = -1
try {
  $osPart = Get-Partition -DriveLetter $sysDriveLetter -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($osPart) { $osDiskNum = [int]$osPart.DiskNumber }
} catch {}

$disks = @()
$physDisks = Get-PhysicalDisk
if ($physDisks) {
  $sortedPhys = @($physDisks | Sort-Object @{
    Expression = { if ([int]$_.DeviceId -eq $osDiskNum) { 0 } else { 1 } }
  }, @{ Expression = { [int]$_.DeviceId } })
  $sortedPhys | ForEach-Object {
    $disks += [ordered]@{
      model = ([string]$_.FriendlyName).Trim()
      mediaType = [string]$_.MediaType
      busType = [string]$_.BusType
      sizeBytes = [uint64]$_.Size
      healthStatus = [string]$_.HealthStatus
      serialNumber = ([string]$_.SerialNumber).Trim()
    }
  }
} else {
  Get-CimInstance Win32_DiskDrive | Sort-Object @{
    Expression = { if ([int]$_.Index -eq $osDiskNum) { 0 } else { 1 } }
  }, @{ Expression = { [int]$_.Index } } | ForEach-Object {
    $disks += [ordered]@{
      model = ([string]$_.Model).Trim()
      mediaType = [string]$_.MediaType
      busType = [string]$_.InterfaceType
      sizeBytes = [uint64]$_.Size
      healthStatus = [string]$_.Status
      serialNumber = ([string]$_.SerialNumber).Trim()
    }
  }
}

$network = @()
Get-CimInstance Win32_NetworkAdapter | Where-Object { $_.PhysicalAdapter -eq $true -and $_.MACAddress } | ForEach-Object {
  $spd = if ($_.Speed) { [uint64]([math]::Round([double]$_.Speed / 1000000)) } else { [uint64]0 }
  $st = switch ([int]$_.NetConnectionStatus) {
    2 { 'Conectado' }
    7 { 'Desconectado' }
    default { 'Inativo' }
  }
  $network += [ordered]@{
    name = ([string]$_.Name).Trim()
    macAddress = [string]$_.MACAddress
    speedMbps = $spd
    status = $st
  }
}
if ($network.Count -gt 1) {
  $network = @($network | Sort-Object @{ Expression = { if ($_.status -eq 'Conectado') { 0 } else { 1 } } })
}

# Connected Devices (USB, Bluetooth, Keyboards/Mice, Cameras, Portable)
$connectedDevices = @()
$seenDev = @{}
$ignorePattern = 'Root Hub|Generic USB Hub|Composite Device|Host Controller|Bluetooth Enumerator|Bluetooth LE Enumerator|Enumerador Bluetooth|Enumerador LE Bluetooth|Device Identification Service|System Control|Consumer Control|Wireless Radio|HID-compliant vendor|Dispositivo de entrada USB|Hub USB|Controlador|Dispositivo compatível com HID|Perfil de Acesso|Perfil de Atributo|Serviço Pse|Serviço NAP|Serviço do Gateway|Serviço de |Transporte de Avrcp|Avrcp Transport|RFCOMM Protocol|Generic Access|Generic Attribute|Hands-Free|Microsoft Print to PDF|OneNote|Fax|XPS Document'

$printerOffline = @{}
Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue | ForEach-Object {
  if ($_.Name) {
    $printerOffline[$_.Name.Trim().ToLower()] = [bool]$_.WorkOffline
  }
}

$pnpList = Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object {
  $_.Class -in @('Keyboard','Mouse','Camera','Image','Bluetooth','USB','WPD','Printer') -and $_.FriendlyName
}
foreach ($dev in $pnpList) {
  $dName = ([string]$dev.FriendlyName).Trim()
  if (-not $dName -or $dName -match $ignorePattern) { continue }
  $cat = switch ($dev.Class) {
    'Keyboard' { 'Teclado & Mouse' }
    'Mouse' { 'Teclado & Mouse' }
    'Camera' { 'Câmera' }
    'Image' { 'Câmera' }
    'Bluetooth' { 'Bluetooth' }
    'USB' { 'USB' }
    'WPD' { 'USB' }
    'Printer' { 'Impressora' }
    default { 'Outros' }
  }

  # Determine REAL live connection state (especially for Bluetooth & Printers)
  $st = if ($dev.Status -eq 'OK') { 'Conectado' } else { 'Alerta' }
  if ($dev.Class -eq 'Bluetooth') {
    $connProp = Get-PnpDeviceProperty -InstanceId $dev.InstanceId -KeyName '{83DA6326-97A6-4088-9453-A1923F573B29} 15' -ErrorAction SilentlyContinue
    if ($connProp -and $null -ne $connProp.Data) {
      $st = if ([bool]$connProp.Data) { 'Conectado' } else { 'Desconectado' }
    }
  } elseif ($dev.Class -eq 'Printer') {
    $pKey = $dName.ToLower()
    if ($printerOffline.ContainsKey($pKey) -and $printerOffline[$pKey]) {
      $st = 'Desconectado'
    }
  }

  $dedupKey = "$cat|$($dName.ToLower())"
  if ($seenDev.ContainsKey($dedupKey)) {
    # Prefer 'Conectado' if duplicate instance exists
    if ($st -eq 'Conectado' -and $connectedDevices[$seenDev[$dedupKey]].status -ne 'Conectado') {
      $connectedDevices[$seenDev[$dedupKey]].status = 'Conectado'
    }
    continue
  }
  $seenDev[$dedupKey] = $connectedDevices.Count
  $mfr = if ($dev.Manufacturer) { ([string]$dev.Manufacturer).Trim() } else { 'Genérico' }
  $connectedDevices += [ordered]@{
    name = $dName
    category = $cat
    manufacturer = $mfr
    status = $st
  }
}

# Sort connected devices first, then disconnected/alerts
if ($connectedDevices.Count -gt 1) {
  $connectedDevices = @($connectedDevices | Sort-Object -Property @{
    Expression = { if ($_.status -eq 'Conectado') { 0 } elseif ($_.status -eq 'Desconectado') { 1 } else { 2 } }
  }, @{
    Expression = { $_.category }
  }, @{
    Expression = { $_.name }
  })
}

# Monitors & Displays (exact Win32 PnP DeviceID match + native & max modes per monitor)
$monitors = @()
$wmiMons = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorID -ErrorAction SilentlyContinue)
Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WrDisplayInfo {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra;
    public int dmFields; public int dmPositionX; public int dmPositionY;
    public int dmDisplayOrientation; public int dmDisplayFixedOutput;
    public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight;
    public int dmDisplayFlags; public int dmDisplayFrequency;
    public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType;
    public int dmReserved1; public int dmReserved2; public int dmPanningWidth; public int dmPanningHeight;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DISPLAY_DEVICE {
    public int cb;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
    public int StateFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern bool EnumDisplaySettingsW(string lpszDeviceName, int iModeNum, ref DEVMODE lpDevMode);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern bool EnumDisplayDevicesW(string lpDevice, uint iDevNum, ref DISPLAY_DEVICE lpDisplayDevice, uint dwFlags);
}
'@ -ErrorAction SilentlyContinue

function Map-EdidMfr([string]$code) {
  switch ($code.ToUpper()) {
    'GSM' { 'LG Electronics' }
    'LGD' { 'LG Display' }
    'BOE' { 'BOE Technology' }
    'SAM' { 'Samsung' }
    'SDC' { 'Samsung Display' }
    'DEL' { 'Dell' }
    'AOC' { 'AOC' }
    'ACR' { 'Acer' }
    'AUS' { 'ASUS' }
    'ACI' { 'ASUS' }
    'BNQ' { 'BenQ' }
    'MSI' { 'MSI' }
    'PHL' { 'Philips' }
    'LEN' { 'Lenovo' }
    'HWP' { 'HP' }
    'HPN' { 'HP' }
    'AUO' { 'AU Optronics' }
    'CMN' { 'Innolux' }
    'SHP' { 'Sharp' }
    'GIG' { 'Gigabyte' }
    'VSC' { 'ViewSonic' }
    default { if ($code) { $code } else { 'Padrão' } }
  }
}

$screens = @([System.Windows.Forms.Screen]::AllScreens)
for ($i = 0; $i -lt $screens.Count; $i++) {
  $sc = $screens[$i]
  $dd = New-Object WrDisplayInfo+DISPLAY_DEVICE
  $dd.cb = [Runtime.InteropServices.Marshal]::SizeOf($dd)
  $matched = $null
  if ([WrDisplayInfo]::EnumDisplayDevicesW($sc.DeviceName, 0, [ref]$dd, 1) -and $dd.DeviceID) {
    $idNorm = ($dd.DeviceID -replace '^\\\\\?\\', '' -replace '#\{.*$', '' -replace '#', '\').ToUpper()
    $matched = $wmiMons | Where-Object { $_.InstanceName -and $_.InstanceName.ToUpper().StartsWith($idNorm) } | Select-Object -First 1
  }

  $mName = ''
  $mMfrCode = ''
  if ($matched) {
    if ($matched.UserFriendlyName) {
      $mName = ([System.Text.Encoding]::ASCII.GetString(($matched.UserFriendlyName | Where-Object { $_ -ne 0 }))).Trim()
    }
    if ($matched.ManufacturerName) {
      $mMfrCode = ([System.Text.Encoding]::ASCII.GetString(($matched.ManufacturerName | Where-Object { $_ -ne 0 }))).Trim()
    }
  }

  $dm = New-Object WrDisplayInfo+DEVMODE
  $dm.dmSize = [Runtime.InteropServices.Marshal]::SizeOf($dm)
  $curW = $sc.Bounds.Width; $curH = $sc.Bounds.Height; $curHz = [uint32]0
  if ([WrDisplayInfo]::EnumDisplaySettingsW($sc.DeviceName, -1, [ref]$dm)) {
    if ($dm.dmPelsWidth -gt 0 -and $dm.dmPelsHeight -gt 0) {
      $curW = $dm.dmPelsWidth; $curH = $dm.dmPelsHeight
    }
    if ($dm.dmDisplayFrequency -gt 1) { $curHz = [uint32]$dm.dmDisplayFrequency }
  }
  $maxW = $curW; $maxH = $curH; $maxHz = $curHz
  $mIdx = 0
  while ([WrDisplayInfo]::EnumDisplaySettingsW($sc.DeviceName, $mIdx, [ref]$dm)) {
    if (([int64]$dm.dmPelsWidth * [int64]$dm.dmPelsHeight) -gt ([int64]$maxW * [int64]$maxH)) {
      $maxW = $dm.dmPelsWidth; $maxH = $dm.dmPelsHeight
    }
    if ($dm.dmDisplayFrequency -gt $maxHz) { $maxHz = [uint32]$dm.dmDisplayFrequency }
    $mIdx++
  }

  $isPrimary = [bool]$sc.Primary
  $mMfr = Map-EdidMfr $mMfrCode
  if (-not $mName) {
    if ($mMfrCode -in @('BOE','AUO','CMN','LGD','SDC','SHP')) {
      $mName = "Tela Integrada ($mMfrCode)"
    } else {
      $mName = if ($isPrimary) { 'Tela Principal' } else { "Monitor #$($i + 1)" }
    }
  }

  $monitors += [ordered]@{
    name = $mName
    manufacturer = $mMfr
    resolution = "$curW x $curH"
    maxResolution = "$maxW x $maxH"
    refreshRateHz = [uint32]$curHz
    maxRefreshRateHz = [uint32]$maxHz
    isPrimary = $isPrimary
  }
}

# Audio Devices (Outputs, Inputs, Sound Controllers)
$audioDevices = @()
$seenAudio = @{}
$endpoints = Get-PnpDevice -Class AudioEndpoint -PresentOnly -ErrorAction SilentlyContinue
foreach ($ep in $endpoints) {
  $aName = ([string]$ep.FriendlyName).Trim()
  if (-not $aName -or $seenAudio.ContainsKey($aName.ToLower())) { continue }
  $seenAudio[$aName.ToLower()] = $true
  $aType = if ($aName -match 'Microfone|Microphone|Mic|Input|Entrada|Line In') { 'Entrada' } else { 'Saída' }
  $aMfr = if ($ep.Manufacturer) { ([string]$ep.Manufacturer).Trim() } else { 'Áudio Windows' }
  $aSt = if ($ep.Status -eq 'OK') { 'Ativo' } else { 'Inativo' }
  $audioDevices += [ordered]@{
    name = $aName
    manufacturer = $aMfr
    deviceType = $aType
    status = $aSt
  }
}
Get-CimInstance Win32_SoundDevice -ErrorAction SilentlyContinue | ForEach-Object {
  $aName = ([string]$_.Name).Trim()
  if (-not $aName -or $seenAudio.ContainsKey($aName.ToLower())) { return }
  $seenAudio[$aName.ToLower()] = $true
  $audioDevices += [ordered]@{
    name = $aName
    manufacturer = if ($_.Manufacturer) { ([string]$_.Manufacturer).Trim() } else { 'Controlador' }
    deviceType = 'Controlador'
    status = if ($_.Status -eq 'OK') { 'Ativo' } else { 'Inativo' }
  }
}

# Battery & Health (Laptops)
$battery = $null
$batObj = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
if ($batObj) {
  $bStatus = switch ([int]$batObj.BatteryStatus) {
    1 { 'Na bateria' }
    2 { 'Na tomada' }
    3 { 'Completa' }
    4 { 'Baixa' }
    5 { 'Crítica' }
    6 { 'Carregando' }
    7 { 'Carregando (Alta)' }
    8 { 'Carregando (Baixa)' }
    9 { 'Carregando (Crítica)' }
    default { 'Ativa' }
  }
  $staticData = Get-CimInstance -Namespace root/wmi -ClassName BatteryStaticData -ErrorAction SilentlyContinue | Select-Object -First 1
  $fullData = Get-CimInstance -Namespace root/wmi -ClassName BatteryFullChargedCapacity -ErrorAction SilentlyContinue | Select-Object -First 1
  $cycleData = Get-CimInstance -Namespace root/wmi -ClassName BatteryCycleCount -ErrorAction SilentlyContinue | Select-Object -First 1

  $designCap = if ($staticData -and $staticData.DesignedCapacity) { [uint32]$staticData.DesignedCapacity } else { [uint32]0 }
  $fullCap = if ($fullData -and $fullData.FullChargedCapacity) { [uint32]$fullData.FullChargedCapacity } else { [uint32]0 }
  $healthPct = $null
  if ($designCap -gt 0 -and $fullCap -gt 0) {
    $pct = [math]::Round(([double]$fullCap / [double]$designCap) * 100)
    if ($pct -gt 100) { $pct = 100 }
    $healthPct = [uint32]$pct
  }
  $cycles = if ($cycleData -and $cycleData.CycleCount -gt 0) { [uint32]$cycleData.CycleCount } else { $null }

  $battery = [ordered]@{
    name = if ($batObj.Name) { ([string]$batObj.Name).Trim() } else { 'Bateria Interna' }
    chargePercent = [uint32]($batObj.EstimatedChargeRemaining)
    status = $bStatus
    designCapacityMwh = $designCap
    fullChargeCapacityMwh = $fullCap
    healthPercent = $healthPct
    cycleCount = $cycles
  }
}

$payload = [ordered]@{
  cpu = $cpu
  gpus = @($gpus)
  ramModules = @($ramModules)
  motherboard = $motherboard
  disks = @($disks)
  network = @($network)
  connectedDevices = @($connectedDevices)
  monitors = @($monitors)
  audioDevices = @($audioDevices)
  battery = $battery
}

$payload | ConvertTo-Json -Depth 5 -Compress
"#;

#[tauri::command]
pub async fn get_hardware_specs() -> Result<HardwareSpecs, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                HARDWARE_PS_SCRIPT,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao consultar hardware do sistema: {}", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if stdout.is_empty() {
            return Err("Não foi possível ler as especificações de hardware.".to_string());
        }

        serde_json::from_str::<HardwareSpecs>(&stdout)
            .map_err(|e| format!("Falha ao interpretar dados de hardware: {}", e))
    })
    .await
    .map_err(|e| format!("Erro interno ao consultar hardware: {}", e))?
}
