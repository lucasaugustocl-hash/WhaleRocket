use serde::{Deserialize, Serialize};
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::time::Instant;
use sysinfo::{ProcessesToUpdate, System};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DiskHealthItem {
    pub friendly_name: String,
    pub media_type: String,
    pub bus_type: String,
    pub health_status: String,
    pub wear_percent: Option<u32>,
    pub life_remaining_percent: Option<u32>,
    pub temperature_c: Option<i32>,
    pub power_on_hours: Option<u64>,
    pub size_gb: f64,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BatteryHealthInfo {
    pub name: String,
    pub status: String,
    pub charge_percent: u32,
    pub design_capacity_mwh: Option<u64>,
    pub full_charge_capacity_mwh: Option<u64>,
    pub health_percent: Option<u32>,
    pub cycle_count: Option<u32>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StorageAndBatteryHealth {
    pub disks: Vec<DiskHealthItem>,
    pub battery: Option<BatteryHealthInfo>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DiskBenchmarkResult {
    pub drive: String,
    pub write_mb_s: f64,
    pub read_mb_s: f64,
    pub sample_mb: u32,
    pub rating: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ActiveConnectionItem {
    pub process_name: String,
    pub pid: u32,
    pub local_address: String,
    pub local_port: u16,
    pub remote_address: String,
    pub remote_port: u16,
    pub state: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledTaskItem {
    pub task_name: String,
    pub task_path: String,
    pub author: String,
    pub state: String,
    pub enabled: bool,
    pub command: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundServiceItem {
    pub name: String,
    pub display_name: String,
    pub state: String,
    pub start_mode: String,
    pub path_name: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundAuditSnapshot {
    pub tasks: Vec<ScheduledTaskItem>,
    pub services: Vec<BackgroundServiceItem>,
}

#[tauri::command]
pub async fn get_storage_and_battery_health() -> Result<StorageAndBatteryHealth, String> {
    tauri::async_runtime::spawn_blocking(|| -> Result<StorageAndBatteryHealth, String> {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

$disksOut = @()
$physDisks = @(Get-PhysicalDisk)
foreach ($d in $physDisks) {
  $rel = $null
  try { $rel = $d | Get-StorageReliabilityCounter } catch {}
  $wear = if ($rel -and $null -ne $rel.Wear -and $rel.Wear -ge 0 -and $rel.Wear -le 100) { [int]$rel.Wear } else { $null }
  $life = if ($null -ne $wear) { [int](100 - $wear) } else { $null }
  $temp = if ($rel -and $null -ne $rel.Temperature -and $rel.Temperature -gt 0 -and $rel.Temperature -lt 120) { [int]$rel.Temperature } else { $null }
  $hours = if ($rel -and $null -ne $rel.PowerOnHours -and $rel.PowerOnHours -gt 0) { [uint64]$rel.PowerOnHours } else { $null }
  $healthLabel = switch ([string]$d.HealthStatus) {
    'Healthy' { 'Saudável' }
    'Warning' { 'Atenção' }
    'Unhealthy' { 'Crítico' }
    default { [string]$d.HealthStatus }
  }
  $mediaLabel = if ($d.BusType -eq 'NVMe') { 'NVMe SSD' } elseif ($d.MediaType -eq 'SSD') { 'SSD' } elseif ($d.MediaType -eq 'HDD') { 'HD (HDD)' } else { [string]$d.MediaType }
  $disksOut += [ordered]@{
    friendlyName = [string]$d.FriendlyName
    mediaType = $mediaLabel
    busType = [string]$d.BusType
    healthStatus = $healthLabel
    wearPercent = $wear
    lifeRemainingPercent = $life
    temperatureC = $temp
    powerOnHours = $hours
    sizeGb = [math]::Round(([double]$d.Size) / 1GB, 1)
  }
}

$battOut = $null
$batt = Get-CimInstance Win32_Battery | Select-Object -First 1
if ($batt) {
  $staticData = Get-CimInstance -Namespace root/wmi -ClassName BatteryStaticData | Select-Object -First 1
  $fullData = Get-CimInstance -Namespace root/wmi -ClassName BatteryFullChargedCapacity | Select-Object -First 1
  $cycleData = Get-CimInstance -Namespace root/wmi -ClassName BatteryCycleCount | Select-Object -First 1

  $designCap = if ($staticData -and $staticData.DesignedCapacity -gt 0) { [uint64]$staticData.DesignedCapacity } else { $null }
  $fullCap = if ($fullData -and $fullData.FullChargedCapacity -gt 0) { [uint64]$fullData.FullChargedCapacity } else { $null }
  $healthPct = if ($designCap -and $fullCap) { [int][math]::Min(100, [math]::Round(($fullCap / $designCap) * 100)) } else { $null }
  $cycles = if ($cycleData -and $cycleData.CycleCount -gt 0) { [int]$cycleData.CycleCount } else { $null }
  $statusLabel = switch ([int]$batt.BatteryStatus) {
    1 { 'Na bateria' }
    2 { 'Conectada na tomada' }
    3 { 'Totalmente carregada' }
    6 { 'Carregando' }
    7 { 'Carregando (alta)' }
    8 { 'Carregando (baixa)' }
    default { 'Ativa' }
  }
  $battOut = [ordered]@{
    name = [string]$batt.Name
    status = $statusLabel
    chargePercent = [int]$batt.EstimatedChargeRemaining
    designCapacityMwh = $designCap
    fullChargeCapacityMwh = $fullCap
    healthPercent = $healthPct
    cycleCount = $cycles
  }
}

[ordered]@{
  disks = $disksOut
  battery = $battOut
} | ConvertTo-Json -Depth 4 -Compress
"#;

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao consultar saúde do disco/bateria: {}", e))?;

        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if stdout.is_empty() {
            return Ok(StorageAndBatteryHealth {
                disks: Vec::new(),
                battery: None,
            });
        }

        serde_json::from_str::<StorageAndBatteryHealth>(&stdout)
            .map_err(|e| format!("Falha ao interpretar dados de saúde: {}", e))
    })
    .await
    .map_err(|e| format!("Erro interno na leitura de saúde: {}", e))?
}

#[tauri::command]
pub async fn run_disk_benchmark(drive_letter: Option<String>) -> Result<DiskBenchmarkResult, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<DiskBenchmarkResult, String> {
        let sys_drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string());
        let raw_drive = drive_letter
            .unwrap_or_else(|| sys_drive.clone())
            .trim()
            .to_string();
        let clean_drive = if raw_drive.len() >= 2 && raw_drive.as_bytes()[1] == b':' {
            raw_drive[..2].to_ascii_uppercase()
        } else {
            sys_drive.to_ascii_uppercase()
        };

        // Use %TEMP% on system drive or root temp file on secondary drive
        let bench_path = if clean_drive.eq_ignore_ascii_case(&sys_drive) {
            std::env::temp_dir().join(format!("wr_bench_{}.tmp", std::process::id()))
        } else {
            std::path::PathBuf::from(format!("{}\\wr_bench_{}.tmp", clean_drive, std::process::id()))
        };

        const SAMPLE_MB: usize = 96;
        const CHUNK_SIZE: usize = 1024 * 1024; // 1 MB
        let mut buffer = vec![0xA5u8; CHUNK_SIZE];
        // Slight non-zero pattern to prevent filesystem zero-compression shortcuts
        for (i, b) in buffer.iter_mut().enumerate() {
            *b = ((i * 31 + 17) & 0xFF) as u8;
        }

        // 1. Sequential Write Benchmark
        let write_start = Instant::now();
        {
            let mut f = OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .open(&bench_path)
                .map_err(|e| format!("Não foi possível testar a unidade {} ({})", clean_drive, e))?;
            for _ in 0..SAMPLE_MB {
                f.write_all(&buffer)
                    .map_err(|e| format!("Erro durante teste de escrita: {}", e))?;
            }
            let _ = f.sync_all();
        }
        let write_secs = write_start.elapsed().as_secs_f64().max(0.01);
        let write_mb_s = (SAMPLE_MB as f64) / write_secs;

        // 2. Sequential Read Benchmark
        let read_start = Instant::now();
        {
            let mut f = File::open(&bench_path)
                .map_err(|e| format!("Erro ao abrir arquivo de teste para leitura: {}", e))?;
            let mut total_read = 0usize;
            loop {
                let n = f
                    .read(&mut buffer)
                    .map_err(|e| format!("Erro durante teste de leitura: {}", e))?;
                if n == 0 {
                    break;
                }
                total_read += n;
            }
            if total_read == 0 {
                let _ = std::fs::remove_file(&bench_path);
                return Err("Leitura retornou 0 bytes.".to_string());
            }
        }
        let read_secs = read_start.elapsed().as_secs_f64().max(0.01);
        let read_mb_s = (SAMPLE_MB as f64) / read_secs;

        let _ = std::fs::remove_file(&bench_path);

        let rating = if read_mb_s >= 1500.0 && write_mb_s >= 800.0 {
            "Ultra Rápido (NVMe)"
        } else if read_mb_s >= 450.0 && write_mb_s >= 300.0 {
            "Rápido (SSD)"
        } else if read_mb_s >= 180.0 {
            "Moderado"
        } else {
            "Lento (HD ou Disco Ocupado)"
        };

        Ok(DiskBenchmarkResult {
            drive: format!("{}\\", clean_drive),
            write_mb_s: (write_mb_s * 10.0).round() / 10.0,
            read_mb_s: (read_mb_s * 10.0).round() / 10.0,
            sample_mb: SAMPLE_MB as u32,
            rating: rating.to_string(),
        })
    })
    .await
    .map_err(|e| format!("Erro interno no benchmark de disco: {}", e))?
}

#[tauri::command]
pub async fn list_active_connections() -> Result<Vec<ActiveConnectionItem>, String> {
    tauri::async_runtime::spawn_blocking(|| -> Result<Vec<ActiveConnectionItem>, String> {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$procMap = @{}
Get-Process | ForEach-Object { $procMap[$_.Id] = $_.ProcessName }
$conns = @(Get-NetTCPConnection | Where-Object {
  $_.State -in @('Established','Listen','SynSent','CloseWait') -and
  $_.RemoteAddress -ne '::' -and $_.RemoteAddress -ne '0.0.0.0' -and
  $_.RemoteAddress -ne '127.0.0.1' -and $_.RemoteAddress -ne '::1'
} | Select-Object -First 80 | ForEach-Object {
  $pidVal = [int]$_.OwningProcess
  $pName = if ($procMap.ContainsKey($pidVal)) { $procMap[$pidVal] } else { "PID $pidVal" }
  $stLabel = switch ([string]$_.State) {
    'Established' { 'Conectado' }
    'Listen' { 'Escutando' }
    'SynSent' { 'Conectando' }
    'CloseWait' { 'Encerrando' }
    default { [string]$_.State }
  }
  [ordered]@{
    processName = $pName
    pid = $pidVal
    localAddress = [string]$_.LocalAddress
    localPort = [int]$_.LocalPort
    remoteAddress = [string]$_.RemoteAddress
    remotePort = [int]$_.RemotePort
    state = $stLabel
  }
})
ConvertTo-Json -InputObject $conns -Depth 3 -Compress
"#;

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao listar conexões ativas: {}", e))?;

        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if stdout.is_empty() || stdout == "null" {
            return Ok(Vec::new());
        }

        serde_json::from_str::<Vec<ActiveConnectionItem>>(&stdout)
            .map_err(|e| format!("Falha ao ler conexões: {}", e))
    })
    .await
    .map_err(|e| format!("Erro interno ao listar conexões: {}", e))?
}

#[tauri::command]
pub async fn list_scheduled_tasks_and_services() -> Result<BackgroundAuditSnapshot, String> {
    tauri::async_runtime::spawn_blocking(|| -> Result<BackgroundAuditSnapshot, String> {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

$tasksOut = @(Get-ScheduledTask | Where-Object {
  $_.TaskPath -notlike '\Microsoft\*' -and $_.TaskName
} | Select-Object -First 60 | ForEach-Object {
  $cmd = ''
  if ($_.Actions -and $_.Actions.Count -gt 0) {
    $cmd = [string]$_.Actions[0].Execute
  }
  $st = [string]$_.State
  $enabled = ($st -ne 'Disabled')
  $stPt = switch ($st) {
    'Ready' { 'Pronta' }
    'Running' { 'Em execução' }
    'Disabled' { 'Desativada' }
    default { $st }
  }
  [ordered]@{
    taskName = [string]$_.TaskName
    taskPath = [string]$_.TaskPath
    author = if ($_.Author) { [string]$_.Author } else { 'Sistema / Terceiro' }
    state = $stPt
    enabled = $enabled
    command = $cmd
  }
})

$servicesOut = @(Get-CimInstance Win32_Service | Where-Object {
  $_.PathName -and
  $_.PathName -notlike '*\Windows\System32\*' -and
  $_.PathName -notlike '*\Windows\SysWOW64\*' -and
  $_.State -eq 'Running'
} | Select-Object -First 60 | ForEach-Object {
  [ordered]@{
    name = [string]$_.Name
    displayName = [string]$_.DisplayName
    state = 'Em execução'
    startMode = switch ([string]$_.StartMode) {
      'Auto' { 'Automático' }
      'Manual' { 'Manual' }
      'Disabled' { 'Desativado' }
      default { [string]$_.StartMode }
    }
    pathName = [string]$_.PathName
  }
})

[ordered]@{
  tasks = $tasksOut
  services = $servicesOut
} | ConvertTo-Json -Depth 4 -Compress
"#;

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao listar tarefas e serviços: {}", e))?;

        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if stdout.is_empty() {
            return Ok(BackgroundAuditSnapshot {
                tasks: Vec::new(),
                services: Vec::new(),
            });
        }

        serde_json::from_str::<BackgroundAuditSnapshot>(&stdout)
            .map_err(|e| format!("Falha ao interpretar tarefas e serviços: {}", e))
    })
    .await
    .map_err(|e| format!("Erro interno ao consultar tarefas e serviços: {}", e))?
}

#[tauri::command]
pub async fn toggle_scheduled_task(
    task_name: String,
    task_path: String,
    enable: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let name_esc = task_name.replace('\'', "''");
        let path_esc = task_path.replace('\'', "''");
        let cmd = if enable {
            format!(
                "Enable-ScheduledTask -TaskName '{}' -TaskPath '{}' -ErrorAction Stop | Out-Null",
                name_esc, path_esc
            )
        } else {
            format!(
                "Disable-ScheduledTask -TaskName '{}' -TaskPath '{}' -ErrorAction Stop | Out-Null",
                name_esc, path_esc
            )
        };

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &cmd])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao alterar tarefa agendada: {}", e))?;

        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                "Não foi possível alterar esta tarefa agendada.".to_string()
            } else {
                err
            });
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Erro interno ao alterar tarefa: {}", e))?
}

#[tauri::command]
pub fn check_matching_running_app(app_names: Vec<String>) -> Option<String> {
    if app_names.is_empty() {
        return None;
    }
    let targets: Vec<String> = app_names
        .into_iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    if targets.is_empty() {
        return None;
    }

    let Ok(mut sys) = System::new() else {
        return None;
    };
    sys.refresh_processes(ProcessesToUpdate::All, true);
    for proc_ in sys.processes().values() {
        let pname = proc_.name().to_string_lossy().to_ascii_lowercase();
        for t in &targets {
            if pname == *t || pname.trim_end_matches(".exe") == t.trim_end_matches(".exe") {
                return Some(proc_.name().to_string_lossy().to_string());
            }
        }
    }
    None
}
