//! WR Sonar Insights — relatório de quedas do Windows, linha do tempo de saúde (30 dias),
//! alertas proativos e análise de espaço em disco.

use serde::{Deserialize, Serialize};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CrashEventItem {
    pub time_created: String,
    pub event_id: u32,
    pub source: String,
    pub category: String,
    pub summary: String,
    pub suggestion: String,
}

#[tauri::command]
pub async fn get_windows_crash_report(limit: Option<u32>) -> Result<Vec<CrashEventItem>, String> {
    let cap = limit.unwrap_or(15).clamp(1, 30);
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<CrashEventItem>, String> {
        let script = format!(
            r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$out = @()
$sys = Get-WinEvent -FilterHashtable @{{ LogName='System'; Id=41,1001,4101; Level=1,2,3 }} -MaxEvents {}
foreach ($e in $sys) {{
  $msg = ($e.Message -replace '\s+', ' ').Trim()
  if ($msg.Length -gt 240) {{ $msg = $msg.Substring(0, 240) }}
  $out += [PSCustomObject]@{{
    timeCreated = $e.TimeCreated.ToString('dd/MM HH:mm')
    eventId = [int]$e.Id
    source = [string]$e.ProviderName
    raw = $msg
  }}
}}
$app = Get-WinEvent -FilterHashtable @{{ LogName='Application'; Id=1000,1002; Level=2 }} -MaxEvents {}
foreach ($e in $app) {{
  $msg = ($e.Message -replace '\s+', ' ').Trim()
  if ($msg.Length -gt 240) {{ $msg = $msg.Substring(0, 240) }}
  $out += [PSCustomObject]@{{
    timeCreated = $e.TimeCreated.ToString('dd/MM HH:mm')
    eventId = [int]$e.Id
    source = [string]$e.ProviderName
    raw = $msg
  }}
}}
$out | ConvertTo-Json -Depth 3 -Compress
"#,
            cap, cap
        );
        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &script,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao consultar logs do Windows: {}", e))?;
        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if text.is_empty() {
            return Ok(Vec::new());
        }
        let val: serde_json::Value =
            serde_json::from_str(&text).unwrap_or(serde_json::Value::Array(Vec::new()));
        let arr = match val {
            serde_json::Value::Array(a) => a,
            obj @ serde_json::Value::Object(_) => vec![obj],
            _ => Vec::new(),
        };
        let mut items: Vec<CrashEventItem> = Vec::new();
        for v in arr {
            let eid = v["eventId"].as_u64().unwrap_or(0) as u32;
            let src = v["source"].as_str().unwrap_or("").to_string();
            let raw = v["raw"].as_str().unwrap_or("").to_string();
            let time = v["timeCreated"].as_str().unwrap_or("").to_string();
            let (cat, summary, suggestion) = match eid {
                41 => (
                    "Desligamento inesperado".to_string(),
                    "O PC foi desligado ou reiniciado sem encerramento normal (queda de energia, travamento ou fonte).".to_string(),
                    "Verifique temperatura, cabos/fonte e drivers de vídeo/chipset.".to_string(),
                ),
                1001 => (
                    "Tela Azul (BSOD)".to_string(),
                    "O Windows reiniciou após um erro crítico de sistema.".to_string(),
                    "Atualize drivers críticos no WR UpApps e teste estabilidade de RAM.".to_string(),
                ),
                4101 => (
                    "Driver de Vídeo".to_string(),
                    "O driver da placa de vídeo parou de responder e se recuperou.".to_string(),
                    "Atualize ou faça instalação limpa do driver NVIDIA/AMD/Intel.".to_string(),
                ),
                1000 => (
                    "Programa travou".to_string(),
                    format!("Falha inesperada em aplicativo: {}", raw),
                    "Atualize o programa afetado ou limpe o cache dele.".to_string(),
                ),
                1002 => (
                    "Programa parou de responder".to_string(),
                    format!("Aplicativo congelado e encerrado: {}", raw),
                    "Confira uso de RAM/SSD e atualizações pendentes.".to_string(),
                ),
                _ => (
                    "Evento do sistema".to_string(),
                    raw,
                    "Acompanhe caso o erro se repita.".to_string(),
                ),
            };
            items.push(CrashEventItem {
                time_created: time,
                event_id: eid,
                source: src,
                category: cat,
                summary,
                suggestion,
            });
        }
        items.truncate(cap as usize);
        Ok(items)
    })
    .await
    .map_err(|e| format!("Erro interno: {}", e))?
}

/* ---------------- Linha do tempo de saúde (últimos 30 dias) ---------------- */

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HealthSnapshot {
    pub day_key: String, // YYYY-MM-DD
    pub timestamp_secs: u64,
    pub ram_used_pct: f32,
    pub disk_free_pct: f32,
    pub process_count: usize,
    pub score: u32,
}

fn health_history_path() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("WhaleRocket").join("health_history.json"))
}

fn load_health_history() -> Vec<HealthSnapshot> {
    health_history_path()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str::<Vec<HealthSnapshot>>(&raw).ok())
        .unwrap_or_default()
}

fn save_health_history(items: &[HealthSnapshot]) {
    if let Some(p) = health_history_path() {
        if let Some(parent) = p.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(items) {
            let _ = std::fs::write(p, json);
        }
    }
}

fn today_key() -> String {
    let secs = now_secs();
    let days = secs / 86_400;
    format!("d-{}", days)
}

#[tauri::command]
pub fn record_health_snapshot(
    ram_used_pct: f32,
    disk_free_pct: f32,
    process_count: usize,
    score: u32,
) -> Vec<HealthSnapshot> {
    let mut list = load_health_history();
    let key = today_key();
    let snap = HealthSnapshot {
        day_key: key.clone(),
        timestamp_secs: now_secs(),
        ram_used_pct,
        disk_free_pct,
        process_count,
        score: score.min(100),
    };
    if let Some(existing) = list.iter_mut().find(|s| s.day_key == key) {
        *existing = snap;
    } else {
        list.push(snap);
    }
    if list.len() > 30 {
        let start = list.len() - 30;
        list = list.split_off(start);
    }
    save_health_history(&list);
    list
}

#[tauri::command]
pub fn get_health_timeline(days: Option<u32>) -> Vec<HealthSnapshot> {
    let cap = days.unwrap_or(30).clamp(1, 30) as usize;
    let list = load_health_history();
    if list.len() <= cap {
        list
    } else {
        list[list.len() - cap..].to_vec()
    }
}

/* ---------------- Espaço em Disco Visual (Pastas mais pesadas) ---------------- */

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DiskFolderUsage {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub percent: f32,
}

#[tauri::command]
pub async fn scan_disk_usage(root_path: Option<String>) -> Result<Vec<DiskFolderUsage>, String> {
    let root = root_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| std::env::var("USERPROFILE").ok())
        .unwrap_or_else(|| "C:\\".to_string());
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<DiskFolderUsage>, String> {
        let base = PathBuf::from(&root);
        if !base.exists() {
            return Err("Pasta não encontrada.".to_string());
        }
        let mut results: Vec<(String, String, u64)> = Vec::new();
        let read_dir =
            std::fs::read_dir(&base).map_err(|e| format!("Não foi possível ler a pasta: {}", e))?;
        for entry in read_dir.flatten() {
            let p = entry.path();
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("?")
                .to_string();
            let mut total: u64 = 0;
            if p.is_dir() {
                for w in walkdir::WalkDir::new(&p)
                    .max_depth(3)
                    .follow_links(false)
                    .into_iter()
                    .flatten()
                {
                    if w.file_type().is_file() {
                        total = total.saturating_add(w.metadata().map(|m| m.len()).unwrap_or(0));
                    }
                }
            } else {
                total = entry.metadata().map(|m| m.len()).unwrap_or(0);
            }
            if total > 0 {
                results.push((name, p.to_string_lossy().to_string(), total));
            }
        }
        results.sort_by(|a, b| b.2.cmp(&a.2));
        results.truncate(15);
        let grand_total: u64 = results.iter().map(|r| r.2).sum::<u64>().max(1);
        Ok(results
            .into_iter()
            .map(|(name, path, size_bytes)| DiskFolderUsage {
                name,
                path,
                size_bytes,
                percent: ((size_bytes as f64 / grand_total as f64) * 1000.0).round() as f32 / 10.0,
            })
            .collect())
    })
    .await
    .map_err(|e| format!("Erro na análise de disco: {}", e))?
}

/* ---------------- Alertas Proativos (SSD / RAM) ---------------- */

static ALERT_WATCHER_STARTED: AtomicBool = AtomicBool::new(false);

pub fn start_proactive_alerts_watcher(app: tauri::AppHandle) {
    if ALERT_WATCHER_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        use sysinfo::{Disks, System};
        let mut last_ssd_warn = 0u64;
        let mut last_ram_warn = 0u64;
        let cooldown = 30 * 60; // 30 minutos entre avisos iguais

        loop {
            std::thread::sleep(std::time::Duration::from_secs(60));
            let now = now_secs();

            // SSD < 10% livre
            if now.saturating_sub(last_ssd_warn) >= cooldown {
                if let Ok(disks) = Disks::new_with_refreshed_list() {
                    for d in &disks {
                        let total = d.total_space();
                        let avail = d.available_space();
                        if total >= 20_000_000_000 && (avail as f64 / total as f64) < 0.10 {
                            last_ssd_warn = now;
                            let pct = ((avail as f64 / total as f64) * 100.0).round();
                            let mp = d.mount_point().to_string_lossy();
                            crate::show_tray_toast_public(
                                app.clone(),
                                &format!(
                                    "Alerta de espaço: disco {} com apenas {}% livre.",
                                    mp, pct
                                ),
                            );
                            break;
                        }
                    }
                }
            }

            // RAM > 92% em uso
            if now.saturating_sub(last_ram_warn) >= cooldown {
                if let Ok(mut sys) = System::new() {
                    sys.refresh_memory();
                    let total = sys.total_memory();
                    let used = sys.used_memory();
                    if total > 0 && (used as f64 / total as f64) >= 0.92 {
                        last_ram_warn = now;
                        let pct = ((used as f64 / total as f64) * 100.0).round();
                        crate::show_tray_toast_public(
                            app.clone(),
                            &format!("Alerta de memória: RAM em {}% de uso.", pct),
                        );
                    }
                }
            }
        }
    });
}
