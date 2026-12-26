//! Regras Automáticas ("Quando X acontecer, faça Y") — 0% CPU quando nenhuma regra está ativa.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AutomationActions {
    #[serde(default)]
    pub env_mode: Option<String>, // "balanced" | "gamer" | "eco"
    #[serde(default)]
    pub awake_minutes: Option<u32>, // 0 = off, 30, 60, 120, 999999
    #[serde(default)]
    pub pause_wallpaper: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AutomationRule {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    /// "app_running" | "battery_below" | "after_hour"
    pub trigger_type: String,
    pub trigger_value: String,
    pub actions: AutomationActions,
}

pub struct AutomationsState {
    pub rules: Arc<Mutex<Vec<AutomationRule>>>,
    started: AtomicBool,
}

impl AutomationsState {
    pub fn new() -> Self {
        Self {
            rules: Arc::new(Mutex::new(load_rules())),
            started: AtomicBool::new(false),
        }
    }
}

fn rules_path() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("WhaleRocket").join("automations.json"))
}

fn load_rules() -> Vec<AutomationRule> {
    rules_path()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str::<Vec<AutomationRule>>(&raw).ok())
        .unwrap_or_default()
}

fn save_rules(rules: &[AutomationRule]) -> Result<(), String> {
    let p = rules_path().ok_or_else(|| "Pasta de configurações indisponível.".to_string())?;
    if let Some(parent) = p.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(rules)
        .map_err(|e| format!("Falha ao serializar regras: {}", e))?;
    crate::persistencia::write_atomic(&p, json).map_err(|e| format!("Falha ao salvar regras: {}", e))
}

#[tauri::command]
pub fn get_automation_rules(state: tauri::State<'_, AutomationsState>) -> Vec<AutomationRule> {
    state
        .rules
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn save_automation_rules(
    app: tauri::AppHandle,
    state: tauri::State<'_, AutomationsState>,
    rules: Vec<AutomationRule>,
) -> Result<Vec<AutomationRule>, String> {
    save_rules(&rules)?;
    if let Ok(mut g) = state.rules.lock() {
        *g = rules.clone();
    }
    if let Some(m) = app.get_webview_window("main") {
        let _ = m.emit("wr-automations-updated", &rules);
    }
    Ok(rules)
}

#[cfg(target_os = "windows")]
fn read_battery_pct() -> Option<u8> {
    #[repr(C)]
    struct SystemPowerStatus {
        ac_line_status: u8,
        battery_flag: u8,
        battery_life_percent: u8,
        system_status_flag: u8,
        battery_life_time: u32,
        battery_full_life_time: u32,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetSystemPowerStatus(lp_status: *mut SystemPowerStatus) -> i32;
    }
    let mut ps = SystemPowerStatus {
        ac_line_status: 1,
        battery_flag: 0,
        battery_life_percent: 255,
        system_status_flag: 0,
        battery_life_time: 0,
        battery_full_life_time: 0,
    };
    if unsafe { GetSystemPowerStatus(&mut ps) } != 0
        && ps.ac_line_status == 0
        && ps.battery_life_percent <= 100
    {
        return Some(ps.battery_life_percent);
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn read_battery_pct() -> Option<u8> {
    None
}

#[cfg(target_os = "windows")]
fn local_hour() -> u32 {
    #[repr(C)]
    struct SystemTimeWin {
        year: u16,
        month: u16,
        day_of_week: u16,
        day: u16,
        hour: u16,
        minute: u16,
        second: u16,
        milliseconds: u16,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetLocalTime(lp_system_time: *mut SystemTimeWin);
    }
    let mut st = SystemTimeWin {
        year: 0,
        month: 0,
        day_of_week: 0,
        day: 0,
        hour: 12,
        minute: 0,
        second: 0,
        milliseconds: 0,
    };
    unsafe { GetLocalTime(&mut st) };
    st.hour as u32
}

#[cfg(not(target_os = "windows"))]
fn local_hour() -> u32 {
    12
}

pub fn start_automations_watcher(app: tauri::AppHandle) {
    let state = app.state::<AutomationsState>();
    if state.started.swap(true, Ordering::SeqCst) {
        return;
    }
    let rules_arc = Arc::clone(&state.rules);
    std::thread::spawn(move || {
        use std::collections::HashSet;
        use sysinfo::{ProcessesToUpdate, System};
        let mut active_rules: HashSet<String> = HashSet::new();
        let Ok(mut sys) = System::new() else {
            return;
        };

        loop {
            std::thread::sleep(std::time::Duration::from_secs(6));
            let rules = match rules_arc.lock() {
                Ok(g) => g.clone(),
                Err(_) => continue,
            };
            let enabled: Vec<AutomationRule> = rules.into_iter().filter(|r| r.enabled).collect();
            if enabled.is_empty() {
                active_rules.clear();
                continue;
            }

            let needs_proc = enabled.iter().any(|r| r.trigger_type == "app_running");
            if needs_proc {
                sys.refresh_processes(ProcessesToUpdate::All, true);
            }
            let bat = if enabled.iter().any(|r| r.trigger_type == "battery_below") {
                read_battery_pct()
            } else {
                None
            };
            let hour = local_hour();

            for rule in &enabled {
                let matched = match rule.trigger_type.as_str() {
                    "app_running" => {
                        let needle = rule.trigger_value.trim().to_ascii_lowercase();
                        !needle.is_empty()
                            && sys.processes().values().any(|p| {
                                p.name()
                                    .to_string_lossy()
                                    .to_ascii_lowercase()
                                    .contains(&needle)
                            })
                    }
                    "battery_below" => {
                        let threshold = rule.trigger_value.trim().parse::<u8>().unwrap_or(20);
                        bat.map(|b| b <= threshold).unwrap_or(false)
                    }
                    "after_hour" => {
                        let target_h = rule.trigger_value.trim().parse::<u32>().unwrap_or(22);
                        hour >= target_h || hour < 6
                    }
                    _ => false,
                };

                if matched && active_rules.insert(rule.id.clone()) {
                    if let Some(ref mode) = rule.actions.env_mode {
                        let app_c = app.clone();
                        let mode_c = mode.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = crate::suite_pro::apply_environment_mode(app_c.clone(), mode_c).await;
                        });
                    }
                    if let Some(pause_wp) = rule.actions.pause_wallpaper {
                        let wp_st = app.state::<crate::wallpaper::WallpaperStudioState>();
                        if let Ok(mut wp_cfg) = wp_st.config.lock() {
                            if wp_cfg.paused_manually != pause_wp {
                                wp_cfg.paused_manually = pause_wp;
                                for (label, w) in app.webview_windows() {
                                    if crate::wallpaper::is_wallpaper_window(&label) {
                                        let _ = w.emit("wr-wallpaper-config-updated", &*wp_cfg);
                                    }
                                }
                            }
                        }
                    }
                    crate::show_tray_toast_public(
                        app.clone(),
                        &format!("Regra automática ativada: {}", rule.name),
                    );
                } else if !matched {
                    active_rules.remove(&rule.id);
                }
            }
        }
    });
}

/* ---------------- WR Connect — Deck de Atalhos Personalizável ---------------- */

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ConnectDeckTile {
    pub id: String,
    pub label: String,
    /// "lock" | "gamer_on" | "gamer_off" | "mute" | "media_play" | "clean" | "live_photo" | "live_video"
    pub action: String,
}

fn deck_path() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("WhaleRocket").join("connect_deck.json"))
}

fn default_deck() -> Vec<ConnectDeckTile> {
    vec![
        ConnectDeckTile { id: "d-lock".into(), label: "Bloquear PC".into(), action: "lock".into() },
        ConnectDeckTile { id: "d-gamer".into(), label: "Modo Gamer".into(), action: "gamer_on".into() },
        ConnectDeckTile { id: "d-mute".into(), label: "Mutar Áudio".into(), action: "mute".into() },
        ConnectDeckTile { id: "d-media".into(), label: "Play / Pause".into(), action: "media_play".into() },
        ConnectDeckTile { id: "d-clean".into(), label: "Limpeza Rocket".into(), action: "clean".into() },
        ConnectDeckTile { id: "d-photo".into(), label: "Print WR Live".into(), action: "live_photo".into() },
    ]
}

#[tauri::command]
pub fn get_connect_deck() -> Vec<ConnectDeckTile> {
    deck_path()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str::<Vec<ConnectDeckTile>>(&raw).ok())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(default_deck)
}

#[tauri::command]
pub fn save_connect_deck(tiles: Vec<ConnectDeckTile>) -> Result<Vec<ConnectDeckTile>, String> {
    let p = deck_path().ok_or_else(|| "Pasta de configurações indisponível.".to_string())?;
    if let Some(parent) = p.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(&tiles)
        .map_err(|e| format!("Falha ao serializar deck: {}", e))?;
    crate::persistencia::write_atomic(&p, json).map_err(|e| format!("Falha ao salvar deck: {}", e))?;
    Ok(tiles)
}
