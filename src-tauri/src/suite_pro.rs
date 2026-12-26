use serde::{Deserialize, Serialize};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/* ============================================================================
 * 1. WR AWAKE — Native Win32 SetThreadExecutionState (0% CPU, 100% reversible)
 * ========================================================================== */

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AwakeStatus {
    pub active: bool,
    pub keep_screen_on: bool,
    pub mode_label: String,
    pub expires_at_epoch_ms: Option<u64>,
}

/* ============================================================================
 * 2. MODOS DE AMBIENTE — Equilibrado / Gamer / Economia
 * ========================================================================== */

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentConfig {
    pub active_mode: String, // "balanced" | "gamer" | "eco"
    pub work_widget_preset_id: Option<String>,
    pub gamer_widget_preset_id: Option<String>,
    pub eco_widget_preset_id: Option<String>,
    #[serde(default)]
    pub windows_power_label: String,
    /// O modo Economia pausou o wallpaper (só então o Equilibrado volta a tocar).
    #[serde(default)]
    pub eco_paused_wallpaper: bool,
}

impl Default for EnvironmentConfig {
    fn default() -> Self {
        Self {
            active_mode: "balanced".to_string(),
            work_widget_preset_id: None,
            gamer_widget_preset_id: None,
            eco_widget_preset_id: None,
            windows_power_label: "Equilibrado".to_string(),
            eco_paused_wallpaper: false,
        }
    }
}

pub struct SuiteProState {
    pub awake: Arc<Mutex<AwakeStatus>>,
    awake_seq: Arc<AtomicU64>,
    awake_thread_running: Arc<AtomicBool>,
    pub env_config: Arc<Mutex<EnvironmentConfig>>,
    palette_opened_at_ms: Arc<AtomicU64>,
}

impl SuiteProState {
    pub fn new() -> Self {
        Self {
            awake: Arc::new(Mutex::new(AwakeStatus::default())),
            awake_seq: Arc::new(AtomicU64::new(0)),
            awake_thread_running: Arc::new(AtomicBool::new(false)),
            env_config: Arc::new(Mutex::new(load_env_config())),
            palette_opened_at_ms: Arc::new(AtomicU64::new(0)),
        }
    }

    pub fn shutdown(&self) {
        self.awake_seq.fetch_add(1, Ordering::SeqCst);
        self.awake_thread_running.store(false, Ordering::SeqCst);
        apply_win32_execution_state(false, false);
    }
}

use crate::cofre_bridge::now_ms;

fn env_config_path() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(PathBuf::from(appdata).join("WhaleRocket").join("environments.json"));
    }
    std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".whalerocket_environments.json"))
}

fn load_env_config() -> EnvironmentConfig {
    if let Some(p) = env_config_path() {
        if let Ok(raw) = std::fs::read_to_string(&p) {
            if let Ok(parsed) = serde_json::from_str::<EnvironmentConfig>(&raw) {
                return parsed;
            }
        }
    }
    EnvironmentConfig::default()
}

fn persist_env_config(cfg: &EnvironmentConfig) -> Result<(), String> {
    let p = env_config_path().ok_or_else(|| "Pasta de configurações indisponível.".to_string())?;
    if let Some(parent) = p.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Falha ao serializar modos: {}", e))?;
    crate::persistencia::write_atomic(&p, json).map_err(|e| format!("Falha ao salvar modos: {}", e))
}

#[cfg(target_os = "windows")]
fn apply_win32_execution_state(active: bool, keep_screen_on: bool) {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn SetThreadExecutionState(es_flags: u32) -> u32;
    }
    const ES_CONTINUOUS: u32 = 0x8000_0000;
    const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;
    const ES_DISPLAY_REQUIRED: u32 = 0x0000_0002;

    let flags = if !active {
        ES_CONTINUOUS
    } else if keep_screen_on {
        ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
    } else {
        ES_CONTINUOUS | ES_SYSTEM_REQUIRED
    };
    unsafe {
        let _ = SetThreadExecutionState(flags);
    }
}

#[cfg(not(target_os = "windows"))]
fn apply_win32_execution_state(_active: bool, _keep_screen_on: bool) {}

fn emit_awake_update(app: &tauri::AppHandle, st: &AwakeStatus) {
    if let Some(m) = app.get_webview_window("main") {
        let _ = m.emit("wr-awake-updated", st);
    }
    if let Some(t) = app.get_webview_window("tray-menu") {
        let _ = t.emit("wr-awake-updated", st);
    }
}

pub fn set_awake_mode_internal(
    app: &tauri::AppHandle,
    enabled: bool,
    duration_minutes: Option<u32>,
    keep_screen_on: bool,
) -> AwakeStatus {
    let state = app.state::<SuiteProState>();
    let seq = state.awake_seq.fetch_add(1, Ordering::SeqCst) + 1;

    let status = if !enabled {
        AwakeStatus {
            active: false,
            keep_screen_on: false,
            mode_label: "Desativado".to_string(),
            expires_at_epoch_ms: None,
        }
    } else {
        let (label, expires) = match duration_minutes {
            Some(m) if m > 0 => (
                if m >= 60 && m % 60 == 0 {
                    format!("{}h", m / 60)
                } else {
                    format!("{} min", m)
                },
                Some(now_ms() + (m as u64) * 60 * 1000),
            ),
            _ => ("Indefinido".to_string(), None),
        };
        AwakeStatus {
            active: true,
            keep_screen_on,
            mode_label: label,
            expires_at_epoch_ms: expires,
        }
    };

    if let Ok(mut g) = state.awake.lock() {
        *g = status.clone();
    }
    emit_awake_update(app, &status);

    // Maintain a single dedicated OS thread holding SetThreadExecutionState (required by Win32 per-thread semantics)
    let seq_arc = Arc::clone(&state.awake_seq);
    let awake_arc = Arc::clone(&state.awake);
    let app_clone = app.clone();
    let expires_opt = status.expires_at_epoch_ms;

    if enabled {
        std::thread::spawn(move || {
            apply_win32_execution_state(true, keep_screen_on);
            loop {
                std::thread::sleep(std::time::Duration::from_secs(15));
                if seq_arc.load(Ordering::SeqCst) != seq {
                    apply_win32_execution_state(false, false);
                    return;
                }
                if let Some(exp) = expires_opt {
                    if now_ms() >= exp {
                        apply_win32_execution_state(false, false);
                        let off = AwakeStatus {
                            active: false,
                            keep_screen_on: false,
                            mode_label: "Desativado".to_string(),
                            expires_at_epoch_ms: None,
                        };
                        if let Ok(mut g) = awake_arc.lock() {
                            *g = off.clone();
                        }
                        emit_awake_update(&app_clone, &off);
                        crate::show_tray_toast_public(
                            app_clone,
                            "WR Awake encerrado — economia de energia restaurada.",
                        );
                        return;
                    }
                }
                apply_win32_execution_state(true, keep_screen_on);
            }
        });
    } else {
        apply_win32_execution_state(false, false);
    }

    status
}

#[tauri::command]
pub fn get_awake_status(state: tauri::State<'_, SuiteProState>) -> AwakeStatus {
    state.awake.lock().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
pub fn set_awake_mode(
    app: tauri::AppHandle,
    enabled: bool,
    duration_minutes: Option<u32>,
    keep_screen_on: Option<bool>,
) -> AwakeStatus {
    let keep_screen = keep_screen_on.unwrap_or(true);
    let st = set_awake_mode_internal(&app, enabled, duration_minutes, keep_screen);
    if enabled {
        crate::show_tray_toast_public(
            app,
            &format!("WR Awake ativado ({}) — PC mantido acordado.", st.mode_label),
        );
    } else {
        crate::show_tray_toast_public(app, "WR Awake desativado.");
    }
    st
}

/* ============================================================================
 * 3. WR UPDATE — Critical Drivers Scanner + Windows Update Launcher
 * ========================================================================== */

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CriticalDriverInfo {
    pub category: String,     // "GPU" | "Rede" | "Áudio" | "Chipset" | "Armazenamento"
    pub device_name: String,
    pub provider: String,
    pub version: String,
    pub driver_date: String,  // "DD/MM/YYYY"
    pub age_days: u32,
    pub status: String,       // "ok" | "attention" | "outdated"
    pub vendor_url: Option<String>,
}

#[tauri::command]
pub async fn list_critical_drivers() -> Result<Vec<CriticalDriverInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<CriticalDriverInfo>, String> {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$now = Get-Date
$classes = @('Display','Net','MEDIA','System','SCSIAdapter','HDC','NVMe')
$raw = @(Get-CimInstance Win32_PnPSignedDriver | Where-Object {
  $_.IsSigned -eq $true -and $_.DeviceName -and $_.DriverVersion -and $_.DeviceClass -and ($classes -contains $_.DeviceClass)
})

$out = [System.Collections.Generic.List[object]]::new()
$seen = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)

foreach ($d in $raw) {
  $name = ([string]$d.DeviceName).Trim()
  $cls = ([string]$d.DeviceClass).Trim()
  $prov = if ($d.DriverProviderName) { ([string]$d.DriverProviderName).Trim() } else { 'Windows' }
  $ver = ([string]$d.DriverVersion).Trim()

  # Filter noisy virtual/generic system devices to focus only on critical hardware drivers
  if ($cls -eq 'System' -and $name -notmatch 'Chipset|PCI Express|SMBus|Management Engine|LPC|Platform|AMD PSP|AMD GPIO|Ryzen|Intel') { continue }
  if ($cls -eq 'Net' -and $name -match 'WAN Miniport|Kernel Debug|Loopback|Virtual|Hyper-V|Bluetooth Device|Filter') { continue }
  if ($name -match 'Microsoft Basic|Print Queue|Root Enumerator') { continue }

  $cat = switch ($cls) {
    'Display' { 'GPU' }
    'Net' { 'Rede' }
    'MEDIA' { 'Áudio' }
    'System' { 'Chipset' }
    default { 'Armazenamento' }
  }

  $key = "$cat|$name"
  if (-not $seen.Add($key)) { continue }

  $dateStr = '--'
  $ageDays = 0
  if ($d.DriverDate) {
    try {
      $dt = [datetime]$d.DriverDate
      $dateStr = $dt.ToString('dd/MM/yyyy')
      $ageDays = [int][math]::Max(0, ($now - $dt).TotalDays)
    } catch {}
  }

  $status = if ($cat -eq 'GPU' -and $ageDays -gt 365) { 'outdated' }
            elseif ($cat -eq 'GPU' -and $ageDays -gt 180) { 'attention' }
            elseif ($ageDays -gt 900) { 'outdated' }
            elseif ($ageDays -gt 450) { 'attention' }
            else { 'ok' }

  $vendorUrl = $null
  $combined = "$name $prov"
  if ($combined -match 'NVIDIA|GeForce|RTX|GTX') { $vendorUrl = 'https://www.nvidia.com/pt-br/drivers/' }
  elseif ($combined -match 'AMD|Radeon|Ryzen') { $vendorUrl = 'https://www.amd.com/pt/support/download/drivers.html' }
  elseif ($combined -match 'Intel') { $vendorUrl = 'https://www.intel.com.br/content/www/br/pt/support/detect.html' }
  elseif ($combined -match 'Realtek') { $vendorUrl = 'https://www.realtek.com/Download/Index' }

  $out.Add([PSCustomObject]@{
    category = $cat
    deviceName = $name
    provider = $prov
    version = $ver
    driverDate = $dateStr
    ageDays = $ageDays
    status = $status
    vendorUrl = $vendorUrl
  })
}

# Sort: GPU first, then Rede, Áudio, Armazenamento, Chipset; outdated first inside each
$catOrder = @{ 'GPU'=0; 'Rede'=1; 'Áudio'=2; 'Armazenamento'=3; 'Chipset'=4 }
$sorted = @($out | Sort-Object @{ Expression = { $catOrder[$_.category] } }, @{ Expression = { -$_.ageDays } } | Select-Object -First 24)

if ($sorted.Count -eq 0) { '[]' }
elseif ($sorted.Count -eq 1) { '[' + ($sorted[0] | ConvertTo-Json -Compress) + ']' }
else { $sorted | ConvertTo-Json -Compress }
"#;
        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao consultar drivers: {}", e))?;

        let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if raw.is_empty() || raw == "[]" {
            return Ok(Vec::new());
        }
        serde_json::from_str::<Vec<CriticalDriverInfo>>(&raw)
            .map_err(|e| format!("Falha ao interpretar lista de drivers: {}", e))
    })
    .await
    .map_err(|e| format!("Erro ao escanear drivers: {}", e))?
}

#[tauri::command]
pub fn open_windows_update() -> Result<(), String> {
    Command::new("cmd.exe")
        .args(["/C", "start", "", "ms-settings:windowsupdate"])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Não foi possível abrir o Windows Update: {}", e))?;
    Ok(())
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PendingDriverUpdate {
    pub update_id: String,
    pub title: String,
    pub driver_class: String,
    pub manufacturer: String,
    pub version: String,
    pub size_mb: f64,
    pub source: String,       // "Windows Update (WHQL)" | "NVIDIA Oficial (WHQL)"
    pub install_kind: String, // "wua" | "vendor_exe"
    pub download_url: Option<String>,
    pub is_optional: bool,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DriverUpdatesScanResult {
    pub updates: Vec<PendingDriverUpdate>,
    pub detected_brands: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DriverInstallResult {
    pub installed_count: u32,
    pub failed_count: u32,
    pub reboot_required: bool,
    pub message: String,
}

#[tauri::command]
pub async fn scan_driver_updates() -> Result<DriverUpdatesScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<DriverUpdatesScanResult, String> {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

$updates = [System.Collections.Generic.List[object]]::new()
$brands = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)

# 1. Detect hardware brands present on this PC (NVIDIA, AMD, Intel)
$gpus = @(Get-CimInstance Win32_VideoController)
$cpus = @(Get-CimInstance Win32_Processor)
$nvidiaGpu = $null
foreach ($g in $gpus) {
  $n = [string]$g.Name
  if ($n -match 'NVIDIA|GeForce|RTX|GTX|Quadro') { $null = $brands.Add('NVIDIA'); if (-not $nvidiaGpu) { $nvidiaGpu = $g } }
  if ($n -match 'AMD|Radeon') { $null = $brands.Add('AMD') }
  if ($n -match 'Intel') { $null = $brands.Add('Intel') }
}
foreach ($c in $cpus) {
  $cn = [string]$c.Name
  if ($cn -match 'AMD|Ryzen|Athlon|Threadripper') { $null = $brands.Add('AMD') }
  if ($cn -match 'Intel') { $null = $brands.Add('Intel') }
}

# 2. Query Windows Update Agent COM API (official Microsoft WHQL catalog — all brands + optional drivers)
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $searcher = $session.CreateUpdateSearcher()
  $searcher.Online = $true
  $res = $searcher.Search("IsInstalled=0 and Type='Driver' and IsHidden=0")
  foreach ($u in $res.Updates) {
    $uid = [string]$u.Identity.UpdateID
    if (-not $uid) { continue }
    $sizeBytes = if ($u.MaxDownloadSize) { [double]$u.MaxDownloadSize } else { 0.0 }
    $sizeMb = [math]::Round($sizeBytes / 1MB, 1)
    $cls = if ($u.DriverClass) { [string]$u.DriverClass } else { 'Sistema' }
    $mfg = if ($u.DriverManufacturer) { [string]$u.DriverManufacturer } else { 'Microsoft WHQL' }
    $ver = if ($u.DriverVerDate) { ([datetime]$u.DriverVerDate).ToString('dd/MM/yyyy') } else { 'WHQL' }
    $isOpt = [bool]$u.BrowseOnly
    $updates.Add([PSCustomObject]@{
      updateId = $uid
      title = [string]$u.Title
      driverClass = $cls
      manufacturer = $mfg
      version = $ver
      sizeMb = $sizeMb
      source = 'Windows Update (WHQL)'
      installKind = 'wua'
      downloadUrl = $null
      isOptional = $isOpt
    })
  }
} catch {}

# 3. Official NVIDIA WHQL Stable API check (only if NVIDIA GeForce GPU is present)
if ($nvidiaGpu -and $nvidiaGpu.DriverVersion) {
  try {
    # Convert Windows version e.g. 32.0.15.6636 -> 566.36
    $digits = ($nvidiaGpu.DriverVersion -replace '\.', '')
    $curVerNum = 0.0
    if ($digits.Length -ge 5) {
      $last5 = $digits.Substring($digits.Length - 5)
      $curStr = $last5.Substring(0,3) + '.' + $last5.Substring(3,2)
      [double]::TryParse($curStr, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$curVerNum) | Out-Null
    }
    $isNotebook = $false
    $cs = Get-CimInstance Win32_SystemEnclosure | Select-Object -First 1
    if ($cs -and $cs.ChassisTypes) {
      foreach ($ct in $cs.ChassisTypes) { if ($ct -in @(8,9,10,11,14,30,31,32)) { $isNotebook = $true } }
    }
    $psid = if ($isNotebook) { 121 } else { 120 } # GeForce RTX/GTX series stable WHQL DCH
    $pfid = if ($isNotebook) { 945 } else { 933 }
    $apiUrl = "https://gfwsl.geforce.com/services_toolkit/services/com/nvidia/services/AjaxDriverService.php?func=DriverManualLookup&psid=$psid&pfid=$pfid&osID=57&languageCode=1046&isWHQL=1&beta=null&dltype=-1&dch=1&upCRD=null&qnf=0&sort1=0&numberOfResults=1"
    $resp = Invoke-RestMethod -Uri $apiUrl -TimeoutSec 8 -UseBasicParsing
    if ($resp -and $resp.IDS -and $resp.IDS.Count -gt 0) {
      $info = $resp.IDS[0].downloadInfo
      $latestStr = [string]$info.Version
      $dlUrl = [string]$info.DownloadURL
      $latestNum = 0.0
      [double]::TryParse($latestStr, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$latestNum) | Out-Null
      if ($latestNum -gt 0 -and ($curVerNum -eq 0 -or $latestNum -gt $curVerNum) -and $dlUrl -match '^https://(us|international)\.download\.nvidia\.com/') {
        $sizeVal = 0.0
        if ($info.DownloadURLFileSize) {
          $szClean = ([string]$info.DownloadURLFileSize) -replace '[^\d\.]', ''
          [double]::TryParse($szClean, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$sizeVal) | Out-Null
        }
        $updates.Insert(0, [PSCustomObject]@{
          updateId = "nvidia-whql-$latestStr"
          title = "NVIDIA GeForce Game Ready Driver $latestStr (WHQL Estável)"
          driverClass = 'GPU'
          manufacturer = 'NVIDIA'
          version = "$latestStr (Atual: $(if ($curVerNum -gt 0) { $curVerNum.ToString('0.00', [System.Globalization.CultureInfo]::InvariantCulture) } else { $nvidiaGpu.DriverVersion }))"
          sizeMb = $sizeVal
          source = 'NVIDIA Oficial (WHQL)'
          installKind = 'vendor_exe'
          downloadUrl = $dlUrl
          isOptional = $false
        })
      }
    }
  } catch {}
}

$result = [PSCustomObject]@{
  updates = @($updates)
  detectedBrands = @($brands)
}
$result | ConvertTo-Json -Depth 5 -Compress
"#;
        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao buscar atualizações de drivers: {}", e))?;

        let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if raw.is_empty() {
            return Ok(DriverUpdatesScanResult {
                updates: Vec::new(),
                detected_brands: Vec::new(),
            });
        }
        serde_json::from_str::<DriverUpdatesScanResult>(&raw)
            .map_err(|e| format!("Falha ao interpretar atualizações de drivers: {}", e))
    })
    .await
    .map_err(|e| format!("Erro ao buscar drivers: {}", e))?
}

#[tauri::command]
pub async fn install_windows_driver_updates(
    update_ids: Vec<String>,
    create_restore_point: bool,
) -> Result<DriverInstallResult, String> {
    if update_ids.is_empty() {
        return Err("Nenhum driver selecionado para instalação.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || -> Result<DriverInstallResult, String> {
        if create_restore_point {
            let _ = Command::new("powershell.exe")
                .args([
                    "-NoProfile",
                    "-Command",
                    "Checkpoint-Computer -Description 'Whale Rocket - Pre-Driver Update' -RestorePointType 'MODIFY_SETTINGS'",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }

        let ids_json = serde_json::to_string(&update_ids).unwrap_or_else(|_| "[]".to_string());
        let ids_escaped = ids_json.replace('\'', "''");
        let script = format!(
            r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$targetIds = @('{ids}' | ConvertFrom-Json)
$session = New-Object -ComObject Microsoft.Update.Session
$searcher = $session.CreateUpdateSearcher()
$searcher.Online = $true
$res = $searcher.Search("IsInstalled=0 and Type='Driver' and IsHidden=0")

$toInstall = New-Object -ComObject Microsoft.Update.UpdateColl
foreach ($u in $res.Updates) {{
  if ($targetIds -contains [string]$u.Identity.UpdateID) {{
    if (-not $u.EulaAccepted) {{ $u.AcceptEula() }}
    $null = $toInstall.Add($u)
  }}
}}

if ($toInstall.Count -eq 0) {{
  [PSCustomObject]@{{ installedCount=0; failedCount=0; rebootRequired=$false; message='Os drivers selecionados já estão atualizados.' }} | ConvertTo-Json -Compress
  exit 0
}}

$downloader = $session.CreateUpdateDownloader()
$downloader.Updates = $toInstall
$null = $downloader.Download()

$downloaded = New-Object -ComObject Microsoft.Update.UpdateColl
foreach ($u in $toInstall) {{
  if ($u.IsDownloaded) {{ $null = $downloaded.Add($u) }}
}}

if ($downloaded.Count -eq 0) {{
  [PSCustomObject]@{{ installedCount=0; failedCount=$toInstall.Count; rebootRequired=$false; message='Não foi possível baixar os drivers selecionados do Windows Update.' }} | ConvertTo-Json -Compress
  exit 0
}}

$installer = $session.CreateUpdateInstaller()
$installer.Updates = $downloaded
$instRes = $installer.Install()

$ok = 0; $fail = 0
for ($i = 0; $i -lt $downloaded.Count; $i++) {{
  $ur = $instRes.GetUpdateResult($i)
  if ($ur.ResultCode -eq 2 -or $ur.ResultCode -eq 3) {{ $ok++ }} else {{ $fail++ }}
}}

$msg = if ($ok -gt 0 -and $fail -eq 0) {{ "$ok driver(s) oficial(is) instalado(s) com sucesso!" }}
       elseif ($ok -gt 0) {{ "$ok instalado(s), $fail não pôde(puderam) ser aplicado(s)." }}
       else {{ "Não foi possível instalar automaticamente. Tente via Windows Update." }}

[PSCustomObject]@{{
  installedCount = $ok
  failedCount = $fail
  rebootRequired = [bool]$instRes.RebootRequired
  message = $msg
}} | ConvertTo-Json -Compress
"#,
            ids = ids_escaped
        );

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao executar instalador de drivers: {}", e))?;

        let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if raw.is_empty() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                "Não foi possível concluir a instalação de drivers via Windows Update.".to_string()
            } else {
                err
            });
        }
        serde_json::from_str::<DriverInstallResult>(&raw)
            .map_err(|e| format!("Falha ao interpretar resultado da instalação: {}", e))
    })
    .await
    .map_err(|e| format!("Erro ao instalar drivers: {}", e))?
}

#[tauri::command]
pub async fn download_and_run_official_driver(
    url: String,
    create_restore_point: bool,
) -> Result<String, String> {
    // Strict whitelist: ONLY official signed manufacturer CDN domains
    let allowed = url.starts_with("https://us.download.nvidia.com/")
        || url.starts_with("https://international.download.nvidia.com/")
        || url.starts_with("https://drivers.amd.com/")
        || url.starts_with("https://downloadmirror.intel.com/");
    if !allowed {
        return Err("URL bloqueada pela política de segurança: apenas servidores oficiais do fabricante são permitidos.".to_string());
    }

    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        if create_restore_point {
            let _ = Command::new("powershell.exe")
                .args([
                    "-NoProfile",
                    "-Command",
                    "Checkpoint-Computer -Description 'Whale Rocket - Pre-GPU Driver' -RestorePointType 'MODIFY_SETTINGS'",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }

        let safe_url = url.replace('\'', "''");
        let script = format!(
            r#"
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:TEMP 'WhaleRocketDrivers'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$fname = [System.IO.Path]::GetFileName(([uri]'{u}').AbsolutePath)
if (-not $fname -or -not $fname.EndsWith('.exe')) {{ $fname = 'official-driver-setup.exe' }}
$dest = Join-Path $dir $fname
Invoke-WebRequest -Uri '{u}' -OutFile $dest -UseBasicParsing
$sig = Get-AuthenticodeSignature -FilePath $dest
if ($sig.Status -ne 'Valid') {{
  Remove-Item -Force $dest -ErrorAction SilentlyContinue
  throw 'Assinatura digital do arquivo não é válida. Execução bloqueada por segurança.'
}}
Start-Process -FilePath $dest
Write-Output "OK:$fname"
"#,
            u = safe_url
        );

        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao baixar driver oficial: {}", e))?;

        if out.status.success() {
            Ok("Driver oficial verificado (assinatura digital válida) e instalador iniciado!".to_string())
        } else {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            Err(if err.is_empty() {
                "Não foi possível baixar o instalador oficial do fabricante.".to_string()
            } else {
                err
            })
        }
    })
    .await
    .map_err(|e| format!("Erro ao baixar driver: {}", e))?
}

/* ============================================================================
 * 4. MODOS DE AMBIENTE — Equilibrado / Gamer / Economia (Win11 Overlay + PowerCfg)
 * ========================================================================== */

#[cfg(target_os = "windows")]
#[repr(C)]
#[derive(Clone, Copy, PartialEq, Eq)]
struct WinGuid {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

#[cfg(target_os = "windows")]
const OVERLAY_ECO: WinGuid = WinGuid {
    // 961cc777-2547-4f9d-8174-7d86181b8a7a (Melhor eficiência de energia)
    data1: 0x961c_c777,
    data2: 0x2547,
    data3: 0x4f9d,
    data4: [0x81, 0x74, 0x7d, 0x86, 0x18, 0x1b, 0x8a, 0x7a],
};

#[cfg(target_os = "windows")]
const OVERLAY_BALANCED: WinGuid = WinGuid {
    // 00000000-0000-0000-0000-000000000000 (Equilibrado)
    data1: 0,
    data2: 0,
    data3: 0,
    data4: [0; 8],
};

#[cfg(target_os = "windows")]
const OVERLAY_PERFORMANCE: WinGuid = WinGuid {
    // ded574b5-45a0-4f42-8737-46345c09c238 (Melhor desempenho)
    data1: 0xded5_74b5,
    data2: 0x45a0,
    data3: 0x4f42,
    data4: [0x87, 0x37, 0x46, 0x34, 0x5c, 0x09, 0xc2, 0x38],
};

#[cfg(target_os = "windows")]
fn load_powrprof_proc(proc_name: &[u8]) -> Option<*const std::ffi::c_void> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LoadLibraryA(lp_lib_file_name: *const u8) -> isize;
        fn GetProcAddress(h_module: isize, lp_proc_name: *const u8) -> *const std::ffi::c_void;
    }
    unsafe {
        let h = LoadLibraryA(b"powrprof.dll\0".as_ptr());
        if h == 0 {
            return None;
        }
        let p = GetProcAddress(h, proc_name.as_ptr());
        if p.is_null() {
            None
        } else {
            Some(p)
        }
    }
}

#[cfg(target_os = "windows")]
fn set_win11_power_overlay(mode: &str) {
    let target = match mode {
        "gamer" => &OVERLAY_PERFORMANCE,
        "eco" => &OVERLAY_ECO,
        _ => &OVERLAY_BALANCED,
    };
    if let Some(proc_ptr) = load_powrprof_proc(b"PowerSetActiveOverlayScheme\0") {
        unsafe {
            let func: unsafe extern "system" fn(*const WinGuid) -> u32 =
                std::mem::transmute(proc_ptr);
            let _ = func(target as *const WinGuid);
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn set_win11_power_overlay(_mode: &str) {}

pub(crate) fn read_power_overlay() -> Option<[u8; 16]> {
    let proc_ptr = load_powrprof_proc(b"PowerGetEffectiveOverlayScheme\0")?;
    let mut raw = [0u8; 16];
    let res = unsafe {
        let func: unsafe extern "system" fn(*mut u8) -> u32 = std::mem::transmute(proc_ptr);
        func(raw.as_mut_ptr())
    };
    (res == 0).then_some(raw)
}

pub(crate) fn write_power_overlay(value: [u8; 16]) -> bool {
    let Some(proc_ptr) = load_powrprof_proc(b"PowerSetActiveOverlayScheme\0") else { return false };
    // A função recebe o GUID inteiro; os bytes já estão no formato do Windows.
    let guid = WinGuid {
        data1: u32::from_le_bytes([value[0], value[1], value[2], value[3]]),
        data2: u16::from_le_bytes([value[4], value[5]]),
        data3: u16::from_le_bytes([value[6], value[7]]),
        data4: [value[8], value[9], value[10], value[11], value[12], value[13], value[14], value[15]],
    };
    unsafe {
        let func: unsafe extern "system" fn(*const WinGuid) -> u32 = std::mem::transmute(proc_ptr);
        func(&guid as *const WinGuid) == 0
    }
}

#[cfg(target_os = "windows")]
fn detect_real_windows_power_mode() -> (&'static str, String) {
    // 1. Check classic active scheme via powercfg /getactivescheme
    let mut scheme_guid = String::new();
    let mut scheme_name = String::new();
    if let Ok(out) = Command::new("powercfg.exe")
        .arg("/getactivescheme")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        let txt = String::from_utf8_lossy(&out.stdout).to_string();
        if let Some(after) = txt.split(':').nth(1) {
            let trimmed = after.trim();
            let mut parts = trimmed.splitn(2, ' ');
            scheme_guid = parts.next().unwrap_or("").trim().to_ascii_lowercase();
            scheme_name = parts
                .next()
                .unwrap_or("")
                .trim()
                .trim_start_matches('(')
                .trim_end_matches(')')
                .to_string();
        }
    }

    // High Performance / Ultimate Performance classic scheme
    if scheme_guid == "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c"
        || scheme_guid == "e9a42b02-d5df-448d-aa00-03f14749eb61"
    {
        return (
            "gamer",
            if scheme_name.is_empty() {
                "Alto Desempenho".to_string()
            } else {
                scheme_name
            },
        );
    }

    // Classic Power Saver scheme
    if scheme_guid == "a1841308-3541-4fab-bc81-f71556f20b4a" {
        return (
            "eco",
            if scheme_name.is_empty() {
                "Economia de Energia".to_string()
            } else {
                scheme_name
            },
        );
    }

    // 2. On Windows 11 Modern Standby (Balanced base scheme), inspect the real Power Mode Overlay
    if let Some(proc_ptr) = load_powrprof_proc(b"PowerGetEffectiveOverlayScheme\0") {
        let mut overlay = OVERLAY_BALANCED;
        let res = unsafe {
            let func: unsafe extern "system" fn(*mut WinGuid) -> u32 =
                std::mem::transmute(proc_ptr);
            func(&mut overlay as *mut WinGuid)
        };
        if res == 0 {
            if overlay == OVERLAY_PERFORMANCE {
                return ("gamer", "Melhor Desempenho (Windows)".to_string());
            }
            if overlay == OVERLAY_ECO {
                return ("eco", "Melhor Eficiência (Windows)".to_string());
            }
        }
    }

    ("balanced", "Equilibrado (Windows)".to_string())
}

#[cfg(not(target_os = "windows"))]
fn detect_real_windows_power_mode() -> (&'static str, String) {
    ("balanced", "Equilibrado".to_string())
}

fn apply_classic_power_plan_if_available(mode: &str) {
    let target_guids: &[&str] = match mode {
        "gamer" => &[
            "e9a42b02-d5df-448d-aa00-03f14749eb61", // Ultimate Performance
            "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c", // High Performance
            "381b4222-f694-41f0-9685-ff5bb260df2e", // Balanced (Modern Standby base)
        ],
        "eco" => &[
            "a1841308-3541-4fab-bc81-f71556f20b4a", // Power Saver
            "381b4222-f694-41f0-9685-ff5bb260df2e", // Balanced (Modern Standby base)
        ],
        _ => &[
            "381b4222-f694-41f0-9685-ff5bb260df2e", // Balanced
        ],
    };

    let available = Command::new("powercfg.exe")
        .arg("/list")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_ascii_lowercase())
        .unwrap_or_default();

    for guid in target_guids {
        if available.contains(guid) {
            let _ = Command::new("powercfg.exe")
                .args(["/setactive", guid])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
            break;
        }
    }
}

#[tauri::command]
pub async fn get_environment_config(app: tauri::AppHandle) -> EnvironmentConfig {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<SuiteProState>();
        let mut cfg = state.env_config.lock().map(|g| g.clone()).unwrap_or_default();
        let (real_mode, real_label) = detect_real_windows_power_mode();

        // Also reflect if WR Gaming Mode is currently active
        let gaming_active = app
            .state::<crate::gaming::GamingStudioState>()
            .session
            .lock()
            .map(|s| s.active)
            .unwrap_or(false);

        cfg.active_mode = if gaming_active {
            "gamer".to_string()
        } else {
            real_mode.to_string()
        };
        cfg.windows_power_label = real_label;
        if let Ok(mut g) = state.env_config.lock() {
            *g = cfg.clone();
        }
        cfg
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub fn save_environment_config(
    state: tauri::State<'_, SuiteProState>,
    mut config: EnvironmentConfig,
) -> Result<EnvironmentConfig, String> {
    if config.active_mode == "work" {
        config.active_mode = "balanced".to_string();
    }
    if let Ok(g) = state.env_config.lock() {
        config.eco_paused_wallpaper = g.eco_paused_wallpaper;
    }
    persist_env_config(&config)?;
    if let Ok(mut g) = state.env_config.lock() {
        *g = config.clone();
    }
    Ok(config)
}

#[tauri::command]
pub async fn apply_environment_mode(
    app: tauri::AppHandle,
    mode: String,
) -> Result<EnvironmentConfig, String> {
    let app_clone = app.clone();
    let mode_norm = match mode.as_str() {
        "gamer" => "gamer".to_string(),
        "eco" => "eco".to_string(),
        _ => "balanced".to_string(),
    };

    let cfg = tauri::async_runtime::spawn_blocking(move || -> Result<EnvironmentConfig, String> {
        let pro_state = app_clone.state::<SuiteProState>();
        let mut cfg = pro_state
            .env_config
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();

        match mode_norm.as_str() {
            "gamer" => {
                // Se estava em Economia com wallpaper pausado pelo ambiente, retoma e avisa a janela principal.
                if cfg.eco_paused_wallpaper {
                    let wp_state = app_clone.state::<crate::wallpaper::WallpaperStudioState>();
                    if let Ok(mut wp_cfg) = wp_state.config.lock() {
                        wp_cfg.paused_manually = false;
                        for (label, w) in app_clone.webview_windows() {
                            if crate::wallpaper::is_wallpaper_window(&label) || label == "main" {
                                let _ = w.emit("wr-wallpaper-config-updated", &*wp_cfg);
                            }
                        }
                    }
                    cfg.eco_paused_wallpaper = false;
                }
                // A energia é ligada (e depois desfeita) pelo próprio Modo Gamer; propaga erro real.
                let g_state = app_clone.state::<crate::gaming::GamingStudioState>();
                crate::gaming::activate_gaming_mode_internal(&app_clone, &g_state, None)?;
                crate::show_tray_toast_public(
                    app_clone.clone(),
                    "Modo Gamer ativado (Melhor Desempenho + Boost).",
                );
            }
            "eco" => {
                let g_state = app_clone.state::<crate::gaming::GamingStudioState>();
                let _ = crate::gaming::deactivate_gaming_mode_internal(&app_clone, &g_state, false);
                crate::power_boost::forget();
                apply_classic_power_plan_if_available("eco");
                set_win11_power_overlay("eco");
                // Pause Rocket Wallpaper to save GPU/battery and sync main UI too
                let wp_state = app_clone.state::<crate::wallpaper::WallpaperStudioState>();
                if let Ok(mut wp_cfg) = wp_state.config.lock() {
                    cfg.eco_paused_wallpaper |= !wp_cfg.paused_manually;
                    wp_cfg.paused_manually = true;
                    for (label, w) in app_clone.webview_windows() {
                        if crate::wallpaper::is_wallpaper_window(&label) || label == "main" {
                            let _ = w.emit("wr-wallpaper-config-updated", &*wp_cfg);
                        }
                    }
                }
                crate::show_tray_toast_public(
                    app_clone.clone(),
                    "Modo Economia ativado (Melhor Eficiência + Wallpaper pausado).",
                );
            }
            _ => {
                // Balanced mode: Windows Balanced power + disable Gaming Mode + resume wallpaper
                let g_state = app_clone.state::<crate::gaming::GamingStudioState>();
                let _ = crate::gaming::deactivate_gaming_mode_internal(&app_clone, &g_state, false);
                crate::power_boost::forget();
                apply_classic_power_plan_if_available("balanced");
                set_win11_power_overlay("balanced");
                let wp_state = app_clone.state::<crate::wallpaper::WallpaperStudioState>();
                if cfg.eco_paused_wallpaper {
                    if let Ok(mut wp_cfg) = wp_state.config.lock() {
                        wp_cfg.paused_manually = false;
                        for (label, w) in app_clone.webview_windows() {
                            if crate::wallpaper::is_wallpaper_window(&label) || label == "main" {
                                let _ = w.emit("wr-wallpaper-config-updated", &*wp_cfg);
                            }
                        }
                    }
                    cfg.eco_paused_wallpaper = false;
                }
                crate::show_tray_toast_public(
                    app_clone.clone(),
                    "Modo Equilibrado ativado (Energia Equilibrada do Windows).",
                );
            }
        }

        let (_, real_label) = detect_real_windows_power_mode();
        cfg.active_mode = mode_norm.clone();
        cfg.windows_power_label = real_label;
        let _ = persist_env_config(&cfg);
        if let Ok(mut g) = pro_state.env_config.lock() {
            *g = cfg.clone();
        }
        if let Some(m) = app_clone.get_webview_window("main") {
            let _ = m.emit("wr-environment-updated", &cfg);
        }
        if let Some(t) = app_clone.get_webview_window("tray-menu") {
            let _ = t.emit("wr-environment-updated", &cfg);
        }
        Ok(cfg)
    })
    .await
    .map_err(|e| format!("Erro ao aplicar modo de ambiente: {}", e))??;

    // Apply linked widget layout preset if configured
    let preset_opt = match cfg.active_mode.as_str() {
        "gamer" => cfg.gamer_widget_preset_id.clone(),
        "eco" => cfg.eco_widget_preset_id.clone(),
        _ => cfg.work_widget_preset_id.clone(),
    };
    if let Some(pid) = preset_opt {
        let w_state = app.state::<crate::widgets::WidgetStudioState>();
        let _ = crate::widgets::apply_widget_layout_preset(app.clone(), w_state, pid).await;
    }

    Ok(cfg)
}

/* ============================================================================
 * 5. WR PALETTE — Global Quick Command Launcher (Ctrl+Alt+Space)
 * ========================================================================== */

fn position_palette_window(win: &tauri::WebviewWindow) {
    let w = 640.0_f64;
    let h = 500.0_f64;
    let _ = win.set_size(LogicalSize::new(w, h));

    #[cfg(target_os = "windows")]
    {
        #[repr(C)]
        struct Point {
            x: i32,
            y: i32,
        }
        #[repr(C)]
        struct Rect {
            left: i32,
            top: i32,
            right: i32,
            bottom: i32,
        }
        #[repr(C)]
        struct MonitorInfo {
            cb_size: u32,
            rc_monitor: Rect,
            rc_work: Rect,
            dw_flags: u32,
        }
        #[link(name = "user32")]
        unsafe extern "system" {
            fn GetCursorPos(pt: *mut Point) -> i32;
            fn MonitorFromPoint(pt: Point, dw_flags: u32) -> isize;
            fn GetMonitorInfoW(h_mon: isize, lpmi: *mut MonitorInfo) -> i32;
        }
        const MONITOR_DEFAULTTONEAREST: u32 = 2;

        let mut pt = Point { x: 0, y: 0 };
        if unsafe { GetCursorPos(&mut pt) } != 0 {
            let hmon = unsafe { MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST) };
            if hmon != 0 {
                let mut mi = MonitorInfo {
                    cb_size: std::mem::size_of::<MonitorInfo>() as u32,
                    rc_monitor: Rect { left: 0, top: 0, right: 0, bottom: 0 },
                    rc_work: Rect { left: 0, top: 0, right: 0, bottom: 0 },
                    dw_flags: 0,
                };
                if unsafe { GetMonitorInfoW(hmon, &mut mi) } != 0 {
                    let scale = win.scale_factor().unwrap_or(1.0);
                    let pw = (w * scale) as i32;
                    let ph = (h * scale) as i32;
                    let mw = mi.rc_work.right - mi.rc_work.left;
                    let mh = mi.rc_work.bottom - mi.rc_work.top;
                    let x = mi.rc_work.left + ((mw - pw) / 2).max(16);
                    let y = mi.rc_work.top + ((mh - ph) / 4).max(36);
                    let _ = win.set_position(PhysicalPosition::new(x, y));
                    return;
                }
            }
        }
    }

    if let Ok(Some(mon)) = win.primary_monitor() {
        let pos = mon.position();
        let sz = mon.size();
        let scale = mon.scale_factor();
        let pw = (w * scale) as i32;
        let x = pos.x + ((sz.width as i32 - pw) / 2).max(20);
        let y = pos.y + (sz.height as i32 / 6).max(64);
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
}

fn build_palette_window(app: &tauri::AppHandle, visible: bool) -> Option<tauri::WebviewWindow> {
    if let Some(existing) = app.get_webview_window("wr-palette") {
        return Some(existing);
    }
    let opened_at = Arc::clone(&app.state::<SuiteProState>().palette_opened_at_ms);
    let win = WebviewWindowBuilder::new(
        app,
        "wr-palette",
        WebviewUrl::App("index.html".into()),
    )
    .title("WR Palette")
    .inner_size(640.0, 500.0)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .visible(visible)
    .focused(visible)
    .build()
    .ok()?;

    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;
        #[link(name = "dwmapi")]
        unsafe extern "system" {
            fn DwmSetWindowAttribute(hwnd: isize, attr: u32, val: *const c_void, sz: u32) -> i32;
        }
        if let Ok(hwnd) = win.hwnd() {
            let round: u32 = 2; // DWMWCP_ROUND
            let color_none: u32 = 0xFFFF_FFFE;
            unsafe {
                let _ = DwmSetWindowAttribute(hwnd.0 as isize, 33, &round as *const u32 as *const c_void, 4);
                let _ = DwmSetWindowAttribute(hwnd.0 as isize, 34, &color_none as *const u32 as *const c_void, 4);
            }
        }
        crate::apply_theme_vibrancy(&win, "dark", "balanced");
    }

    position_palette_window(&win);
    let win_clone = win.clone();
    win.on_window_event(move |ev| {
        if let WindowEvent::Focused(false) = ev {
            // Grace period of 450ms so initial WebView/Windows focus transition never closes it immediately
            let opened = opened_at.load(Ordering::SeqCst);
            if now_ms().saturating_sub(opened) > 450 {
                let _ = win_clone.hide();
            }
        }
    });

    Some(win)
}

pub fn prewarm_wr_palette(app: &tauri::AppHandle) {
    let _ = build_palette_window(app, false);
}

static PREV_FG_HWND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

pub fn get_prev_fg_hwnd() -> isize {
    PREV_FG_HWND.load(Ordering::SeqCst)
}

pub fn toggle_wr_palette_internal(app: &tauri::AppHandle) {
    let state = app.state::<SuiteProState>();
    let Some(win) = build_palette_window(app, false) else {
        return;
    };

    if win.is_visible().unwrap_or(false) {
        let _ = win.hide();
        return;
    }

    #[cfg(target_os = "windows")]
    {
        #[link(name = "user32")]
        unsafe extern "system" {
            fn GetForegroundWindow() -> isize;
        }
        let fg = unsafe { GetForegroundWindow() };
        let self_hwnd = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
        if fg != 0 && fg != self_hwnd {
            PREV_FG_HWND.store(fg, Ordering::SeqCst);
        }
    }

    state.palette_opened_at_ms.store(now_ms(), Ordering::SeqCst);
    position_palette_window(&win);
    let _ = win.emit("wr-palette-opened", serde_json::json!({}));
    let _ = win.show();
    let _ = win.set_focus();
    #[cfg(target_os = "windows")]
    {
        #[link(name = "user32")]
        unsafe extern "system" {
            fn AllowSetForegroundWindow(dw_process_id: u32) -> i32;
            fn SetForegroundWindow(hwnd: isize) -> i32;
        }
        if let Ok(hwnd) = win.hwnd() {
            unsafe {
                let _ = AllowSetForegroundWindow(0xFFFF_FFFF);
                let _ = SetForegroundWindow(hwnd.0 as isize);
            }
        }
    }
}

#[tauri::command]
pub async fn toggle_wr_palette(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        toggle_wr_palette_internal(&app);
    });
}

#[tauri::command]
pub fn hide_wr_palette(app: tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("wr-palette") {
        let _ = win.hide();
    }
}
