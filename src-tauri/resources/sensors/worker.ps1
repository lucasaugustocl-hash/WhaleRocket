param(
  [Parameter(Mandatory = $true)]
  [string]$DllPath
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

$sensorDir = Split-Path -Parent $DllPath
Get-ChildItem -Path $sensorDir -Filter *.dll -ErrorAction SilentlyContinue | ForEach-Object { Unblock-File -Path $_.FullName -ErrorAction SilentlyContinue }

# Dependências da LibreHardwareMonitorLib 0.9.x (a pasta da DLL não entra no caminho de busca do PowerShell).
foreach ($dep in 'System.Buffers', 'System.Numerics.Vectors', 'System.Runtime.CompilerServices.Unsafe', 'System.Memory', 'HidSharp', 'BlackSharp.Core', 'DiskInfoToolkit') {
  $depPath = Join-Path $sensorDir "$dep.dll"
  if (Test-Path -LiteralPath $depPath) {
    try { [void][Reflection.Assembly]::LoadFrom($depPath) } catch { }
  }
}

$libLoaded = $false
try {
  Add-Type -Path $DllPath -ErrorAction Stop
  $libLoaded = $true
} catch { }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

# Contexto da máquina, lido uma única vez (usado só para explicar por que uma leitura não existe).
$cpuInfo = Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1
$cpuNameFallback = if ($cpuInfo) { ([string]$cpuInfo.Name).Trim() } else { '' }
$cpuVendor = if ($cpuInfo) { [string]$cpuInfo.Manufacturer } else { '' }
$sysModel = [string](Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue | Select-Object -First 1).Model
$isVm = $sysModel -match 'Virtual|VMware|VirtualBox|KVM|QEMU|Hyper-V'
$pawnInstalled = $false
if ($libLoaded) {
  try { $pawnInstalled = [bool][LibreHardwareMonitor.PawnIo.PawnIo]::IsInstalled } catch { }
}

$comp = $null
if ($libLoaded) {
  try {
    $comp = New-Object LibreHardwareMonitor.Hardware.Computer
    $comp.IsCpuEnabled = $true
    $comp.IsGpuEnabled = $true
    $comp.IsStorageEnabled = $true
    $comp.IsMotherboardEnabled = $true   # Super I/O / EC: temperatura da CPU quando o MSR não está acessível
    $comp.Open()
  } catch {
    # Se a placa-mãe travar a abertura, segue sem ela (CPU, GPU e discos continuam).
    try {
      $comp = New-Object LibreHardwareMonitor.Hardware.Computer
      $comp.IsCpuEnabled = $true
      $comp.IsGpuEnabled = $true
      $comp.IsStorageEnabled = $true
      $comp.Open()
    } catch { $comp = $null }
  }
}

# Track session min/max for fallback sensors
$sessionMin = @{}
$sessionMax = @{}

function Update-Range([string]$key, [double]$val) {
  if (-not $sessionMin.ContainsKey($key) -or $val -lt $sessionMin[$key]) { $sessionMin[$key] = $val }
  if (-not $sessionMax.ContainsKey($key) -or $val -gt $sessionMax[$key]) { $sessionMax[$key] = $val }
  return @($sessionMin[$key], $sessionMax[$key])
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ($line -eq 'quit') { break }

  $cpuName = ''
  $cpuPkg = $null
  $cpuSource = $null
  $cpuClockMhz = $null
  $cpuCoreClocks = @()
  $cpuCores = @()
  $gpus = @()
  $disks = @()
  $mbCpu = $null
  $mbCpuRank = 99
  $notes = @()

  foreach ($hw in $comp.Hardware) {
    $hw.Update()
    foreach ($sub in $hw.SubHardware) { $sub.Update() }

    $ht = [string]$hw.HardwareType
    if ($ht -eq 'Motherboard') {
      # Super I/O (Nuvoton, ITE, Fintek...) e controladores embarcados: só sensores de temperatura da CPU.
      foreach ($sub in $hw.SubHardware) {
        foreach ($s in $sub.Sensors) {
          if ($null -eq $s.Value -or [string]$s.SensorType -ne 'Temperature') { continue }
          $sName = ([string]$s.Name).Trim()
          $v = [double]$s.Value
          if ($v -le 5 -or $v -ge 125) { continue }
          $rank = if ($sName -match '^CPU Package$|^CPU \(PECI\)$') { 0 }
                  elseif ($sName -match '^CPU$|^CPUTIN$|^CPU Core$|^CPU Temperature$') { 1 }
                  elseif ($sName -match '^CPU') { 2 } else { 99 }
          if ($rank -lt $mbCpuRank) { $mbCpuRank = $rank; $mbCpu = [math]::Round($v, 1) }
        }
      }
    } elseif ($ht -eq 'Cpu') {
      $cpuName = ([string]$hw.Name).Trim()
      foreach ($s in $hw.Sensors) {
        if ($null -eq $s.Value) { continue }
        $st = [string]$s.SensorType
        $sName = ([string]$s.Name).Trim()
        if ($st -eq 'Temperature') {
          $val = [math]::Round([double]$s.Value, 1)
          $minV = if ($null -ne $s.Min) { [math]::Round([double]$s.Min, 1) } else { $val }
          $maxV = if ($null -ne $s.Max) { [math]::Round([double]$s.Max, 1) } else { $val }
          if ($sName -match 'Core \(Tctl/Tdie\)|Package|Tdie|Tctl|Core Max' -and $null -eq $cpuPkg) {
            $cpuPkg = $val
          } elseif ($sName -notmatch 'Distance|TjMax') {
            $cpuCores += [ordered]@{
              name = $sName
              valueC = $val
              minC = $minV
              maxC = $maxV
            }
          }
        } elseif ($st -eq 'Clock' -and $sName -notmatch 'Bus|Fabric|FCLK|UCLK|SoC|Memory|Uncore') {
          $clk = [double]$s.Value
          if ($clk -gt 200 -and $clk -lt 9000) {
            $cpuCoreClocks += $clk
          }
        }
      }
      if ($cpuCoreClocks.Count -gt 0) {
        $avgClk = ($cpuCoreClocks | Measure-Object -Average).Average
        $cpuClockMhz = [uint64][math]::Round($avgClk)
      }
      if ($null -eq $cpuPkg -and $cpuCores.Count -gt 0) {
        $cpuPkg = ($cpuCores | Measure-Object -Property valueC -Maximum).Maximum
      }
      if ($null -ne $cpuPkg) { $cpuSource = 'sensor-cpu' }
    } elseif ($ht -like 'Gpu*') {
      $coreT = $null
      $fallbackT = $null
      $hotT = $null
      $pwr = $null
      $fallbackPwr = $null
      $load = $null
      $fallbackLoad = $null
      $gpuClk = $null
      foreach ($s in $hw.Sensors) {
        if ($null -eq $s.Value) { continue }
        $st = [string]$s.SensorType
        $sn = [string]$s.Name
        if ($st -eq 'Temperature') {
          $v = [math]::Round([double]$s.Value, 1)
          if ($sn -match 'Hot Spot|Hotspot|Junction') { $hotT = $v }
          elseif ($sn -match 'Core|Edge') { $coreT = $v }
          elseif ($null -eq $fallbackT -and $sn -notmatch 'VR|Memory|Mem|SoC') { $fallbackT = $v }
        } elseif ($st -eq 'Power') {
          $pv = [math]::Round([double]$s.Value, 1)
          if ($sn -match 'Package|Total|Board|Core' -and $null -eq $pwr) { $pwr = $pv }
          elseif ($null -eq $fallbackPwr) { $fallbackPwr = $pv }
        } elseif ($st -eq 'Load') {
          $lv = [math]::Round([double]$s.Value, 1)
          if ($sn -match 'GPU Core|Core' -and $null -eq $load) { $load = $lv }
          elseif ($sn -match 'D3D 3D' -and $null -eq $fallbackLoad) { $fallbackLoad = $lv }
        } elseif ($st -eq 'Clock' -and $sn -match 'Core' -and $sn -notmatch 'Memory|Mem|SoC' -and $null -eq $gpuClk) {
          $cVal = [double]$s.Value
          if ($cVal -gt 50 -and $cVal -lt 5000) {
            $gpuClk = [uint64][math]::Round($cVal)
          }
        }
      }
      if ($null -eq $coreT) { $coreT = $fallbackT }
      if ($null -eq $pwr) { $pwr = $fallbackPwr }
      if ($null -eq $load) { $load = $fallbackLoad }
      if ($null -ne $coreT -or $null -ne $hotT -or $null -ne $pwr -or $null -ne $gpuClk) {
        $gpus += [ordered]@{
          name = ([string]$hw.Name).Trim()
          coreTempC = $coreT
          hotspotTempC = $hotT
          powerWatts = $pwr
          loadPercent = $load
          clockMhz = $gpuClk
        }
      }
    } elseif ($ht -eq 'Storage') {
      foreach ($s in $hw.Sensors) {
        if ([string]$s.SensorType -eq 'Temperature' -and $null -ne $s.Value) {
          $val = [math]::Round([double]$s.Value, 1)
          $minV = if ($null -ne $s.Min) { [math]::Round([double]$s.Min, 1) } else { $val }
          $maxV = if ($null -ne $s.Max) { [math]::Round([double]$s.Max, 1) } else { $val }
          $disks += [ordered]@{
            name = ([string]$hw.Name).Trim()
            valueC = $val
            minC = $minV
            maxC = $maxV
          }
          break
        }
      }
    }
  }

  # Fallback 0 (CPU): sensor "CPU" da placa-mãe (Super I/O / EC) quando o sensor interno da CPU não responde
  if ($null -eq $cpuPkg -and $null -ne $mbCpu) {
    $cpuPkg = $mbCpu
    $cpuSource = 'placa-mae'
  }

  # Fallback 1 (CPU): Windows Thermal Zone performance counters (works even with HVCI/Core Isolation enabled)
  if ($null -eq $cpuPkg) {
    $tzCounters = Get-CimInstance -Namespace root\cimv2 -ClassName Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction SilentlyContinue
    if ($tzCounters) {
      $idx = 0
      foreach ($tz in $tzCounters) {
        # HighPrecisionTemperature vem em décimos de Kelvin (mais preciso); Temperature em Kelvin inteiro.
        $kelvin = $null
        if ($null -ne $tz.HighPrecisionTemperature -and [double]$tz.HighPrecisionTemperature -gt 2000) { $kelvin = [double]$tz.HighPrecisionTemperature / 10.0 }
        elseif ($null -ne $tz.Temperature -and [double]$tz.Temperature -gt 200) { $kelvin = [double]$tz.Temperature }
        if ($null -ne $kelvin) {
          $c = [math]::Round(($kelvin - 273.15), 1)
          if ($c -gt 5 -and $c -lt 125) {
            if ($null -eq $cpuPkg) { $cpuPkg = $c; $cpuSource = 'zona-termica' }
            $idx++
            $label = if ($tz.Name) { "Zona Térmica ($($tz.Name))" } else { "Zona Térmica #$idx" }
            $range = Update-Range $label $c
            $cpuCores += [ordered]@{
              name = $label
              valueC = $c
              minC = $range[0]
              maxC = $range[1]
            }
          }
        }
      }
    }
  }

  # Fallback 2 (CPU): WMI MSAcpi_ThermalZoneTemperature (requires Admin)
  if ($null -eq $cpuPkg -and $isAdmin) {
    $acpiZones = Get-CimInstance -Namespace root\wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue
    if ($acpiZones) {
      $idx = 0
      foreach ($z in $acpiZones) {
        if ($null -ne $z.CurrentTemperature -and [double]$z.CurrentTemperature -gt 2000) {
          $c = [math]::Round((([double]$z.CurrentTemperature / 10.0) - 273.15), 1)
          if ($c -gt 5 -and $c -lt 125) {
            if ($null -eq $cpuPkg) { $cpuPkg = $c; $cpuSource = 'acpi' }
            $idx++
            $label = "Sensor ACPI #$idx"
            $range = Update-Range $label $c
            $cpuCores += [ordered]@{
              name = $label
              valueC = $c
              minC = $range[0]
              maxC = $range[1]
            }
          }
        }
      }
    }
  }

  # Fallback (GPU): nvidia-smi when no GPU returned a temperature from LibreHardwareMonitor
  $hasGpuTemp = $false
  foreach ($g in $gpus) {
    if ($null -ne $g.coreTempC) { $hasGpuTemp = $true; break }
  }
  if (-not $hasGpuTemp) {
    $nvOut = & nvidia-smi --query-gpu=name,temperature.gpu,power.draw,utilization.gpu --format=csv,noheader,nounits 2>$null
    if ($nvOut) {
      foreach ($row in @($nvOut)) {
        $parts = ([string]$row).Split(',')
        if ($parts.Length -ge 2) {
          $gName = $parts[0].Trim()
          $gTemp = $null; $gPwr = $null; $gLoad = $null
          [double]$tmp = 0
          if ([double]::TryParse($parts[1].Trim(), [Globalization.CultureInfo]::InvariantCulture, [ref]$tmp)) { $gTemp = [math]::Round($tmp, 1) }
          if ($parts.Length -ge 3 -and [double]::TryParse($parts[2].Trim(), [Globalization.CultureInfo]::InvariantCulture, [ref]$tmp)) { $gPwr = [math]::Round($tmp, 1) }
          if ($parts.Length -ge 4 -and [double]::TryParse($parts[3].Trim(), [Globalization.CultureInfo]::InvariantCulture, [ref]$tmp)) { $gLoad = [math]::Round($tmp, 1) }
          if ($null -ne $gTemp) {
            $gpus += [ordered]@{
              name = $gName
              coreTempC = $gTemp
              hotspotTempC = $null
              powerWatts = $gPwr
              loadPercent = $gLoad
            }
          }
        }
      }
    }
  }

  # Prioritize Dedicated GPUs (NVIDIA / AMD Radeon RX / Intel Arc) first, then GPUs with temperature readings
  if ($gpus.Count -gt 1) {
    $gpus = @($gpus | Sort-Object -Property @{
      Expression = {
        if ($_.name -match 'NVIDIA|GeForce|RTX|GTX|Quadro|Radeon\s+(RX|Pro|VII|W\d|R9|R7)|RX\s+\d|FirePro|Intel.*Arc') { 0 }
        elseif ($_.name -match 'Radeon|AMD|Intel|Iris|UHD|HD Graphics|Vega') { 1 }
        else { 2 }
      }
    }, @{
      Expression = { if ($null -ne $_.coreTempC) { 0 } else { 1 } }
    })
  }

  # Fallback (Storage): Windows Storage Reliability Counters (NVMe/SATA)
  if ($disks.Count -eq 0) {
    $physDisks = Get-CimInstance -Namespace root\Microsoft\Windows\Storage -ClassName MSFT_PhysicalDisk -ErrorAction SilentlyContinue
    if ($physDisks) {
      foreach ($pd in $physDisks) {
        $rc = $pd | Get-CimAssociatedInstance -ResultClassName MSFT_StorageReliabilityCounter -ErrorAction SilentlyContinue
        if ($rc -and $null -ne $rc.Temperature -and [double]$rc.Temperature -gt 0 -and [double]$rc.Temperature -lt 110) {
          $val = [math]::Round([double]$rc.Temperature, 1)
          $dName = ([string]$pd.FriendlyName).Trim()
          if (-not $dName) { $dName = "Unidade de Disco" }
          $range = Update-Range "disk:$dName" $val
          $disks += [ordered]@{
            name = $dName
            valueC = $val
            minC = $range[0]
            maxC = $range[1]
          }
        }
      }
    }
  }

  # Fallback (CPU Clock): Windows Task Manager formula (BaseMhz * % Processor Performance / 100)
  if ($null -eq $cpuClockMhz) {
    if ($null -eq $script:cachedBaseMhz) {
      $script:cachedBaseMhz = [double]((Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1).MaxClockSpeed)
    }
    if ($script:cachedBaseMhz -gt 0) {
      $pi = Get-CimInstance Win32_PerfFormattedData_Counters_ProcessorInformation -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq '_Total' } | Select-Object -First 1
      if ($pi -and [double]$pi.PercentProcessorPerformance -gt 0) {
        $cpuClockMhz = [uint64][math]::Round($script:cachedBaseMhz * ([double]$pi.PercentProcessorPerformance / 100.0))
      } else {
        $cpuClockMhz = [uint64][math]::Round($script:cachedBaseMhz)
      }
    }
  }

  if (-not $cpuName) { $cpuName = $cpuNameFallback }

  # Diagnóstico (códigos tratados pela tela de Temperaturas): por que a CPU não tem leitura exata?
  if (-not $libLoaded) { $notes += 'lib-falhou' }
  if ($cpuSource -ne 'sensor-cpu') {
    if ($isVm) { $notes += 'maquina-virtual' }
    elseif (-not $isAdmin) { $notes += 'sem-admin' }
    elseif ($libLoaded -and -not $pawnInstalled -and $cpuVendor -match 'Intel|AMD') { $notes += 'pawnio-ausente' }
    elseif ($libLoaded -and $null -eq $cpuPkg) { $notes += 'driver-bloqueado' }
    if ($null -eq $cpuPkg) { $notes += 'sem-sensor-cpu' }
    elseif ($cpuSource -eq 'zona-termica' -or $cpuSource -eq 'acpi') { $notes += 'estimativa-acpi' }
  }

  $out = [ordered]@{
    isElevated = [bool]$isAdmin
    cpuName = $cpuName
    cpuSource = $cpuSource
    notes = @($notes)
    cpuPackageC = $cpuPkg
    cpuClockMhz = $cpuClockMhz
    cpuCores = @($cpuCores)
    gpus = @($gpus)
    disks = @($disks)
  }
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Depth 5 -Compress))
  [Console]::Out.Flush()
}

$comp.Close()
