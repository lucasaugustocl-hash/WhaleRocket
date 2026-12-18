use serde::{Deserialize, Serialize};
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use sysinfo::{Disks, Networks, ProcessesToUpdate, System};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Default, Clone)]
struct GpuTelemetryCache {
    has_nvidia_smi: Option<bool>,
    name: Option<String>,
    usage_percent: Option<f32>,
    memory_used_mb: Option<u64>,
    memory_total_mb: Option<u64>,
    clock_mhz: Option<u64>,
    last_refresh: Option<Instant>,
    refreshing: bool,
}

#[derive(Default, Clone)]
struct DiskActivityCache {
    active_percent: Option<f32>,
    read_bytes_per_sec: Option<u64>,
    write_bytes_per_sec: Option<u64>,
    last_refresh: Option<Instant>,
    refreshing: bool,
}

pub struct SystemState {
    pub sys: Arc<Mutex<System>>,
    pub disks: Arc<Mutex<Disks>>,
    pub networks: Arc<Mutex<(Networks, Instant)>>,
    gpu_cache: Arc<Mutex<GpuTelemetryCache>>,
    disk_activity_cache: Arc<Mutex<DiskActivityCache>>,
}

impl SystemState {
    pub fn new() -> Self {
        let mut sys = System::new().expect("Falha ao inicializar telemetria do sistema");
        sys.refresh_cpu_usage();
        sys.refresh_cpu_frequency();
        sys.refresh_memory();
        let disks =
            Disks::new_with_refreshed_list().expect("Falha ao inicializar lista de discos");
        let networks = Networks::new_with_refreshed_list()
            .expect("Falha ao inicializar interfaces de rede");
        Self {
            sys: Arc::new(Mutex::new(sys)),
            disks: Arc::new(Mutex::new(disks)),
            networks: Arc::new(Mutex::new((networks, Instant::now()))),
            gpu_cache: Arc::new(Mutex::new(GpuTelemetryCache::default())),
            disk_activity_cache: Arc::new(Mutex::new(DiskActivityCache::default())),
        }
    }
}

/// Fast native Windows CPU clock reader via powrprof!CallNtPowerInformation(ProcessorInformation).
/// Zero subprocesses, <0.05ms latency, returns average active CurrentMhz across logical processors.
#[cfg(target_os = "windows")]
fn query_windows_cpu_clock_mhz(core_count: usize) -> Option<u64> {
    use std::ffi::c_void;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct ProcessorPowerInformation {
        number: u32,
        max_mhz: u32,
        current_mhz: u32,
        mhz_limit: u32,
        max_idle_state: u32,
        current_idle_state: u32,
    }

    #[link(name = "powrprof")]
    unsafe extern "system" {
        fn CallNtPowerInformation(
            information_level: i32,
            input_buffer: *const c_void,
            input_buffer_length: u32,
            output_buffer: *mut c_void,
            output_buffer_length: u32,
        ) -> i32;
    }

    const PROCESSOR_INFORMATION: i32 = 11;
    let count = core_count.max(1);
    let mut infos = vec![ProcessorPowerInformation::default(); count];
    let byte_len = (count * std::mem::size_of::<ProcessorPowerInformation>()) as u32;

    let status = unsafe {
        CallNtPowerInformation(
            PROCESSOR_INFORMATION,
            std::ptr::null(),
            0,
            infos.as_mut_ptr() as *mut c_void,
            byte_len,
        )
    };
    if status != 0 {
        return None;
    }

    let valid: Vec<u64> = infos
        .iter()
        .map(|i| if i.current_mhz > 0 { i.current_mhz as u64 } else { i.max_mhz as u64 })
        .filter(|&v| v > 0)
        .collect();

    if valid.is_empty() {
        None
    } else {
        Some(valid.iter().sum::<u64>() / valid.len() as u64)
    }
}

#[cfg(not(target_os = "windows"))]
fn query_windows_cpu_clock_mhz(_core_count: usize) -> Option<u64> {
    None
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskInfo {
    pub name: String,
    pub mount_point: String,
    pub file_system: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub used_bytes: u64,
    pub usage_percent: f32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessSummary {
    pub pid: u32,
    pub name: String,
    pub memory_bytes: u64,
    pub cpu_percent: f32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemOverview {
    pub hostname: String,
    pub os_name: String,
    pub os_version: String,
    pub uptime_seconds: u64,
    pub cpu_brand: String,
    pub cpu_cores: usize,
    pub cpu_usage_percent: f32,
    pub cpu_clock_mhz: Option<u64>,
    pub total_memory_bytes: u64,
    pub used_memory_bytes: u64,
    pub memory_usage_percent: f32,
    pub gpu_name: Option<String>,
    pub gpu_usage_percent: Option<f32>,
    pub gpu_memory_used_mb: Option<u64>,
    pub gpu_memory_total_mb: Option<u64>,
    pub gpu_clock_mhz: Option<u64>,
    pub disk_active_percent: Option<f32>,
    pub disk_read_bytes_per_sec: Option<u64>,
    pub disk_write_bytes_per_sec: Option<u64>,
    pub net_rx_bytes_per_sec: u64,
    pub net_tx_bytes_per_sec: u64,
    pub disks: Vec<DiskInfo>,
    pub top_processes: Vec<ProcessSummary>,
}

fn query_nvidia_gpu() -> (Option<String>, Option<f32>, Option<u64>, Option<u64>, Option<u64>) {
    let output = Command::new("nvidia-smi")
        .args([
            "--query-gpu=name,utilization.gpu,memory.used,memory.total,clocks.current.graphics",
            "--format=csv,noheader,nounits",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    let Ok(out) = output else {
        return (None, None, None, None, None);
    };
    if !out.status.success() {
        return (None, None, None, None, None);
    }

    let stdout = String::from_utf8_lossy(&out.stdout);
    let Some(first_line) = stdout.lines().next() else {
        return (None, None, None, None, None);
    };

    let parts: Vec<&str> = first_line.split(',').map(|s| s.trim()).collect();
    if parts.len() < 4 {
        return (None, None, None, None, None);
    }

    let name = Some(parts[0].to_string());
    let usage = parts[1].parse::<f32>().ok();
    let mem_used = parts[2].parse::<u64>().ok();
    let mem_total = parts[3].parse::<u64>().ok();
    let clock_mhz = parts.get(4).and_then(|s| s.parse::<u64>().ok());
    (name, usage, mem_used, mem_total, clock_mhz)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UniversalGpuSample {
    name: Option<String>,
    usage_percent: Option<f32>,
    memory_used_mb: Option<u64>,
    memory_total_mb: Option<u64>,
}

/// Universal Windows GPU telemetry (AMD Radeon, Intel Arc, Intel UHD/Iris Xe, NVIDIA fallback).
/// Always prioritizes Dedicated GPUs over Integrated GPUs when multiple adapters exist.
fn query_windows_universal_gpu() -> (Option<String>, Option<f32>, Option<u64>, Option<u64>) {
    let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

# 1. Read 64-bit VRAM sizes from Display Class registry (fixes 4 GB WMI AdapterRAM cap)
$regVram = @{}
$regBase = 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'
if (Test-Path $regBase) {
  Get-ChildItem $regBase -ErrorAction SilentlyContinue | ForEach-Object {
    $props = Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue
    if ($props -and $props.'DriverDesc') {
      $desc = ([string]$props.'DriverDesc').Trim()
      $qw = $props.'HardwareInformation.qwMemorySize'
      $dw = $props.'HardwareInformation.MemorySize'
      $bytes = 0L
      if ($qw -is [int64] -or $qw -is [uint64]) { $bytes = [int64]$qw }
      elseif ($dw -is [byte[]] -and $dw.Length -ge 4) { $bytes = [BitConverter]::ToUInt32($dw, 0) }
      elseif ($dw -is [int32] -or $dw -is [int64]) { $bytes = [int64]$dw }
      if ($bytes -gt 0 -and (-not $regVram.ContainsKey($desc) -or $bytes -gt $regVram[$desc])) {
        $regVram[$desc] = $bytes
      }
    }
  }
}

# 2. Rank all video controllers: Dedicated (0) > Integrated (1) > Virtual/Basic (2)
$controllers = @(Get-CimInstance Win32_VideoController | Where-Object { $_.Name } | ForEach-Object {
  $n = ([string]$_.Name).Trim()
  $vramBytes = if ($regVram.ContainsKey($n)) { [int64]$regVram[$n] } elseif ($_.AdapterRAM) { [int64]$_.AdapterRAM } else { 0L }
  $tier = 1
  if ($n -match 'Microsoft Basic|Virtual|Parsec|Citrix|VMware|Hyper-V|Remote|Indirect|Spacedesk') {
    $tier = 2
  } elseif ($n -match 'NVIDIA|GeForce|RTX|GTX|Quadro|Tesla|Radeon\s+(RX|Pro|VII|W\d|R9|R7|R5|HD\s*[5-9])|RX\s+\d|FirePro|Intel.*Arc') {
    $tier = 0
  } elseif ($n -match 'Radeon|AMD|Intel|Iris|UHD|HD Graphics|Vega') {
    $tier = 1
  }
  [PSCustomObject]@{
    Name = $n
    Tier = $tier
    VramMb = [uint64][math]::Round($vramBytes / 1MB)
  }
} | Sort-Object @{ Expression = { $_.Tier } }, @{ Expression = { -$_.VramMb } })

$primary = $controllers | Select-Object -First 1
if (-not $primary) {
  '{"name":null,"usagePercent":null,"memoryUsedMb":null,"memoryTotalMb":null}'
  exit
}

# 3. Read Windows Task Manager GPU Performance Counters (AdapterMemory + GPUEngine)
$memCounters = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory)
$engCounters = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine)

$targetLuid = $null
$usedMb = $null
$totalMb = if ($primary.VramMb -gt 0) { [uint64]$primary.VramMb } else { $null }

if ($memCounters.Count -gt 0) {
  # If primary is dedicated (tier 0), pick the adapter with highest DedicatedUsage; else highest TotalCommitted/SharedUsage
  $pickedMem = if ($primary.Tier -eq 0) {
    $memCounters | Sort-Object @{ Expression = { [int64]$_.DedicatedUsage }; Descending = $true }, @{ Expression = { [int64]$_.TotalCommitted }; Descending = $true } | Select-Object -First 1
  } else {
    $memCounters | Sort-Object @{ Expression = { [int64]$_.TotalCommitted }; Descending = $true }, @{ Expression = { [int64]$_.SharedUsage }; Descending = $true } | Select-Object -First 1
  }

  if ($pickedMem) {
    if ($pickedMem.Name -match '(luid_0x[0-9a-fA-F]+_0x[0-9a-fA-F]+)') {
      $targetLuid = $Matches[1]
    }
    $dedBytes = [int64]$pickedMem.DedicatedUsage
    $shrBytes = [int64]$pickedMem.SharedUsage
    $usedBytes = if ($primary.Tier -eq 0 -and $dedBytes -gt 0) { $dedBytes } elseif ($dedBytes -gt 0) { $dedBytes } else { $shrBytes }
    if ($usedBytes -ge 0) {
      $usedMb = [uint64][math]::Round($usedBytes / 1MB)
    }
  }
}

$usagePct = $null
if ($engCounters.Count -gt 0) {
  $filtered = if ($targetLuid) {
    @($engCounters | Where-Object { $_.Name -like "*$targetLuid*" })
  } else {
    $engCounters
  }
  if ($filtered.Count -eq 0) { $filtered = $engCounters }

  # Group by engine type (3D, Copy, VideoDecode, Compute, etc.) and take the max busy engine (Task Manager formula)
  $byType = @{}
  foreach ($e in $filtered) {
    $val = [double]$e.UtilizationPercentage
    if ($val -le 0) { continue }
    $engType = '3D'
    if ($e.Name -match 'engtype_([^_]+)') { $engType = $Matches[1] }
    if (-not $byType.ContainsKey($engType)) { $byType[$engType] = 0.0 }
    $byType[$engType] += $val
  }
  $maxVal = 0.0
  foreach ($k in $byType.Keys) {
    if ($byType[$k] -gt $maxVal) { $maxVal = $byType[$k] }
  }
  $usagePct = [math]::Round([math]::Min(100.0, [math]::Max(0.0, $maxVal)), 1)
}

[ordered]@{
  name = $primary.Name
  usagePercent = $usagePct
  memoryUsedMb = $usedMb
  memoryTotalMb = $totalMb
} | ConvertTo-Json -Compress
"#;

    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    let Ok(out) = output else {
        return (None, None, None, None);
    };
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if stdout.is_empty() {
        return (None, None, None, None);
    }

    match serde_json::from_str::<UniversalGpuSample>(&stdout) {
        Ok(s) => (s.name, s.usage_percent, s.memory_used_mb, s.memory_total_mb),
        Err(_) => (None, None, None, None),
    }
}

fn query_primary_gpu(
    cache: &Arc<Mutex<GpuTelemetryCache>>,
) -> (Option<String>, Option<f32>, Option<u64>, Option<u64>, Option<u64>) {
    let known_nv = cache.lock().ok().and_then(|g| g.has_nvidia_smi);

    // Fast path: dedicated NVIDIA GPU via nvidia-smi (~15ms)
    if known_nv != Some(false) {
        let nv = query_nvidia_gpu();
        if nv.0.is_some() {
            if let Ok(mut g) = cache.lock() {
                g.has_nvidia_smi = Some(true);
                g.name = nv.0.clone();
                g.usage_percent = nv.1;
                g.memory_used_mb = nv.2;
                g.memory_total_mb = nv.3;
                g.clock_mhz = nv.4;
                g.last_refresh = Some(Instant::now());
            }
            return nv;
        }
        if let Ok(mut g) = cache.lock() {
            g.has_nvidia_smi = Some(false);
        }
    }

    // Universal path: AMD Radeon, Intel Arc, Intel UHD/Iris Xe, AMD Integrated, etc.
    let (needs_sync, needs_async, snapshot) = {
        let Ok(mut g) = cache.lock() else {
            return (None, None, None, None, None);
        };
        let is_first = g.last_refresh.is_none();
        let is_stale = g
            .last_refresh
            .map(|t| t.elapsed().as_millis() >= 1800)
            .unwrap_or(true);
        let snap = (
            g.name.clone(),
            g.usage_percent,
            g.memory_used_mb,
            g.memory_total_mb,
            g.clock_mhz,
        );
        if is_first && !g.refreshing {
            g.refreshing = true;
            (true, false, snap)
        } else if is_stale && !g.refreshing {
            g.refreshing = true;
            (false, true, snap)
        } else {
            (false, false, snap)
        }
    };

    if needs_sync {
        let sample = query_windows_universal_gpu();
        if let Ok(mut g) = cache.lock() {
            g.name = sample.0.clone();
            g.usage_percent = sample.1;
            g.memory_used_mb = sample.2;
            g.memory_total_mb = sample.3;
            g.last_refresh = Some(Instant::now());
            g.refreshing = false;
        }
        return (sample.0, sample.1, sample.2, sample.3, None);
    }

    if needs_async {
        let cache_clone = Arc::clone(cache);
        std::thread::spawn(move || {
            let sample = query_windows_universal_gpu();
            if let Ok(mut g) = cache_clone.lock() {
                if sample.0.is_some() {
                    g.name = sample.0;
                }
                g.usage_percent = sample.1;
                g.memory_used_mb = sample.2;
                if sample.3.is_some() {
                    g.memory_total_mb = sample.3;
                }
                g.last_refresh = Some(Instant::now());
                g.refreshing = false;
            }
        });
    }

    snapshot
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiskActivitySample {
    active_percent: Option<f32>,
    read_bytes_per_sec: Option<u64>,
    write_bytes_per_sec: Option<u64>,
}

/// Universal Windows Disk Activity telemetry (% Disk Time + Read/Write throughput) for SystemDrive.
fn query_windows_disk_activity() -> (Option<f32>, Option<u64>, Option<u64>) {
    let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$sysDrive = if ($env:SystemDrive) { $env:SystemDrive.Trim().ToUpper() } else { 'C:' }
$all = @(Get-CimInstance Win32_PerfFormattedData_PerfDisk_LogicalDisk)
$target = $all | Where-Object { $_.Name -and $_.Name.ToUpper() -eq $sysDrive } | Select-Object -First 1
if (-not $target) {
  $target = $all | Where-Object { $_.Name -eq '_Total' } | Select-Object -First 1
}
if (-not $target) {
  '{"activePercent":null,"readBytesPerSec":null,"writeBytesPerSec":null}'
  exit
}
$rawPct = if ($null -ne $target.PercentIdleTime) { 100.0 - [double]$target.PercentIdleTime } else { [double]$target.PercentDiskTime }
if ($rawPct -lt 0) { $rawPct = 0 }
if ($rawPct -gt 100) { $rawPct = 100 }
[ordered]@{
  activePercent = [math]::Round($rawPct, 1)
  readBytesPerSec = [uint64]$target.DiskReadBytesPersec
  writeBytesPerSec = [uint64]$target.DiskWriteBytesPersec
} | ConvertTo-Json -Compress
"#;

    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    let Ok(out) = output else {
        return (None, None, None);
    };
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if stdout.is_empty() {
        return (None, None, None);
    }

    match serde_json::from_str::<DiskActivitySample>(&stdout) {
        Ok(s) => (s.active_percent, s.read_bytes_per_sec, s.write_bytes_per_sec),
        Err(_) => (None, None, None),
    }
}

fn query_primary_disk_activity(
    cache: &Arc<Mutex<DiskActivityCache>>,
) -> (Option<f32>, Option<u64>, Option<u64>) {
    let (needs_sync, needs_async, snapshot) = {
        let Ok(mut g) = cache.lock() else {
            return (None, None, None);
        };
        let is_first = g.last_refresh.is_none();
        let is_stale = g
            .last_refresh
            .map(|t| t.elapsed().as_millis() >= 1800)
            .unwrap_or(true);
        let snap = (
            g.active_percent,
            g.read_bytes_per_sec,
            g.write_bytes_per_sec,
        );
        if is_first && !g.refreshing {
            g.refreshing = true;
            (true, false, snap)
        } else if is_stale && !g.refreshing {
            g.refreshing = true;
            (false, true, snap)
        } else {
            (false, false, snap)
        }
    };

    if needs_sync {
        let sample = query_windows_disk_activity();
        if let Ok(mut g) = cache.lock() {
            g.active_percent = sample.0;
            g.read_bytes_per_sec = sample.1;
            g.write_bytes_per_sec = sample.2;
            g.last_refresh = Some(Instant::now());
            g.refreshing = false;
        }
        return sample;
    }

    if needs_async {
        let cache_clone = Arc::clone(cache);
        std::thread::spawn(move || {
            let sample = query_windows_disk_activity();
            if let Ok(mut g) = cache_clone.lock() {
                g.active_percent = sample.0;
                g.read_bytes_per_sec = sample.1;
                g.write_bytes_per_sec = sample.2;
                g.last_refresh = Some(Instant::now());
                g.refreshing = false;
            }
        });
    }

    snapshot
}

#[tauri::command]
pub async fn get_system_overview(
    state: tauri::State<'_, SystemState>,
) -> Result<SystemOverview, String> {
    let sys_arc = Arc::clone(&state.sys);
    let disks_arc = Arc::clone(&state.disks);
    let networks_arc = Arc::clone(&state.networks);
    let gpu_cache = Arc::clone(&state.gpu_cache);
    let disk_activity_cache = Arc::clone(&state.disk_activity_cache);

    tauri::async_runtime::spawn_blocking(move || -> Result<SystemOverview, String> {
        let mut sys = sys_arc
            .lock()
            .map_err(|_| "Falha ao acessar estado do sistema".to_string())?;
        let mut disks_guard = disks_arc
            .lock()
            .map_err(|_| "Falha ao acessar discos".to_string())?;

        sys.refresh_cpu_usage();
        sys.refresh_cpu_frequency();
        sys.refresh_memory();
        sys.refresh_processes(ProcessesToUpdate::All, true);
        disks_guard.refresh(true);

        let cpu_usage_percent = sys.global_cpu_usage();
        let cpu_brand = sys
            .cpus()
            .first()
            .map(|c| c.brand().trim().to_string())
            .unwrap_or_else(|| "Processador".to_string());
        let cpu_cores = sys.cpus().len();
        let cpu_clock_mhz = query_windows_cpu_clock_mhz(cpu_cores).or_else(|| {
            let freqs: Vec<u64> = sys
                .cpus()
                .iter()
                .map(|c| c.frequency())
                .filter(|f| *f > 0)
                .collect();
            if freqs.is_empty() {
                None
            } else {
                Some(freqs.iter().sum::<u64>() / freqs.len() as u64)
            }
        });

        let total_memory_bytes = sys.total_memory();
        let used_memory_bytes = sys.used_memory();
        let memory_usage_percent = if total_memory_bytes > 0 {
            (used_memory_bytes as f32 / total_memory_bytes as f32) * 100.0
        } else {
            0.0
        };

        let system_drive = std::env::var("SystemDrive")
            .unwrap_or_else(|_| "C:".to_string())
            .to_ascii_uppercase();

        let mut disks: Vec<DiskInfo> = disks_guard
            .iter()
            .filter(|d| d.total_space() > 0)
            .map(|d| {
                let total = d.total_space();
                let available = d.available_space();
                let used = total.saturating_sub(available);
                let usage_percent = if total > 0 {
                    (used as f32 / total as f32) * 100.0
                } else {
                    0.0
                };
                DiskInfo {
                    name: d.name().to_string_lossy().to_string(),
                    mount_point: d.mount_point().to_string_lossy().to_string(),
                    file_system: d.file_system().to_string_lossy().to_string(),
                    total_bytes: total,
                    available_bytes: available,
                    used_bytes: used,
                    usage_percent,
                }
            })
            .collect();

        // Always place the OS system drive (e.g. C:\) first, then sort remaining drives alphabetically
        disks.sort_by(|a, b| {
            let a_sys = a.mount_point.to_ascii_uppercase().starts_with(&system_drive);
            let b_sys = b.mount_point.to_ascii_uppercase().starts_with(&system_drive);
            b_sys
                .cmp(&a_sys)
                .then_with(|| a.mount_point.cmp(&b.mount_point))
        });

        let core_div = (cpu_cores as f32).max(1.0);
        let mut processes: Vec<ProcessSummary> = sys
            .processes()
            .iter()
            .map(|(pid, proc_)| ProcessSummary {
                pid: pid.as_u32(),
                name: proc_.name().to_string_lossy().to_string(),
                memory_bytes: proc_.memory(),
                cpu_percent: (proc_.cpu_usage() / core_div).clamp(0.0, 100.0),
            })
            .collect();

        processes.sort_by(|a, b| b.memory_bytes.cmp(&a.memory_bytes));
        processes.truncate(5);

        drop(sys);
        drop(disks_guard);

        let (gpu_name, gpu_usage_percent, gpu_memory_used_mb, gpu_memory_total_mb, gpu_clock_mhz) =
            query_primary_gpu(&gpu_cache);
        let (disk_active_percent, disk_read_bytes_per_sec, disk_write_bytes_per_sec) =
            query_primary_disk_activity(&disk_activity_cache);

        let (net_rx_bytes_per_sec, net_tx_bytes_per_sec) = {
            if let Ok(mut net_guard) = networks_arc.lock() {
                let (ref mut networks, ref mut last_ts) = *net_guard;
                let elapsed_secs = last_ts.elapsed().as_secs_f64().max(0.25);
                networks.refresh(true);
                *last_ts = Instant::now();
                let mut rx_total: u64 = 0;
                let mut tx_total: u64 = 0;
                for (iface, data) in networks.iter() {
                    let lower = iface.to_string_lossy().to_ascii_lowercase();
                    if lower.contains("loopback")
                        || lower.contains("teredo")
                        || lower.contains("isatap")
                        || lower.contains("pseudo")
                        || lower.contains("vethernet")
                    {
                        continue;
                    }
                    rx_total = rx_total.saturating_add(data.received());
                    tx_total = tx_total.saturating_add(data.transmitted());
                }
                (
                    (rx_total as f64 / elapsed_secs).round() as u64,
                    (tx_total as f64 / elapsed_secs).round() as u64,
                )
            } else {
                (0, 0)
            }
        };

        Ok(SystemOverview {
            hostname: System::host_name().unwrap_or_else(|_| "PC".to_string()),
            os_name: System::name().unwrap_or_else(|_| "Windows".to_string()),
            os_version: System::os_version().unwrap_or_default(),
            uptime_seconds: System::uptime().unwrap_or(0),
            cpu_brand,
            cpu_cores,
            cpu_usage_percent,
            cpu_clock_mhz,
            total_memory_bytes,
            used_memory_bytes,
            memory_usage_percent,
            gpu_name,
            gpu_usage_percent,
            gpu_memory_used_mb,
            gpu_memory_total_mb,
            gpu_clock_mhz,
            disk_active_percent,
            disk_read_bytes_per_sec,
            disk_write_bytes_per_sec,
            net_rx_bytes_per_sec,
            net_tx_bytes_per_sec,
            disks,
            top_processes: processes,
        })
    })
    .await
    .map_err(|e| format!("Erro ao coletar telemetria: {}", e))?
}
