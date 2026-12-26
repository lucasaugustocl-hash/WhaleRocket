use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub const ALL_WIDGET_IDS: &[&str] = &[
    "monitor-all",
    "cpu-card",
    "gpu-card",
    "ram-card",
    "disk-card",
    "network-graph",
    "sonar-score",
    "quick-actions",
    "clock-hero",
    "weather-card",
    "notes-card",
    "timers-card",
    "calendar-card",
    "uptime-battery",
    "app-shortcuts",
    "gamer-mode",
    "quick-cleaner",
    "net-ping",
    "audio-mixer",
    "power-controls",
    "calculator-card",
    "win-tools",
    "clipboard-card",
    "media-controls",
    "currency-card",
    "countdown-card",
    "gamer-hud-pad",
];

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppShortcutItem {
    pub id: String,
    pub name: String,
    pub target: String,
}

fn default_true() -> bool {
    true
}

fn default_app_shortcuts() -> Vec<AppShortcutItem> {
    vec![
        AppShortcutItem {
            id: "sc-1".to_string(),
            name: "Navegador".to_string(),
            target: "msedge.exe".to_string(),
        },
        AppShortcutItem {
            id: "sc-2".to_string(),
            name: "Explorador".to_string(),
            target: "explorer.exe".to_string(),
        },
        AppShortcutItem {
            id: "sc-3".to_string(),
            name: "Calculadora".to_string(),
            target: "calc.exe".to_string(),
        },
    ]
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistItem {
    pub id: String,
    pub text: String,
    pub done: bool,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WidgetInstanceConfig {
    pub id: String,
    pub enabled: bool,
    pub x: i32,
    pub y: i32,
    pub always_on_top: bool,
    pub variant: Option<String>,
    #[serde(default)]
    pub width: Option<f64>,
    #[serde(default)]
    pub height: Option<f64>,
}

fn default_opacity_pct() -> u32 {
    88
}

fn default_world_clock_tz() -> String {
    "Europe/Lisbon".to_string()
}

fn default_countdown_title() -> String {
    "Próxima Meta".to_string()
}

fn default_countdown_date() -> String {
    "2026-12-31".to_string()
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WidgetLayoutPreset {
    pub id: String,
    pub name: String,
    pub widgets: Vec<WidgetInstanceConfig>,
}

fn default_widget_skin() -> String {
    "glass".to_string()
}

/// Estilo visual dos widgets; um valor que o app não conhece volta para o Vidro.
fn widget_skin<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let s = String::deserialize(d)?;
    Ok(if matches!(s.as_str(), "glass" | "gamer" | "blocks") { s } else { default_widget_skin() })
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WidgetsStoreConfig {
    #[serde(default = "default_true")]
    pub master_enabled: bool,
    pub locked: bool,
    pub style_preset: String, // "app" | "minimal" | "dark" | "purple" | "light" | "ocean" | "professional" | "futuristic" | "carbon" | "emerald" | "sunset" | "aurora"
    #[serde(default = "default_widget_skin", deserialize_with = "widget_skin")]
    pub widget_skin: String, // "glass" | "gamer" | "blocks"
    #[serde(default = "default_opacity_pct")]
    pub opacity_pct: u32, // 15..=100
    #[serde(default)]
    pub no_background: bool,
    pub hidden_all: bool,
    pub weather_city: String,
    pub notes_text: String,
    pub notes_mode: String, // "checklist" | "text"
    pub checklist_items: Vec<ChecklistItem>,
    #[serde(default = "default_app_shortcuts")]
    pub app_shortcuts: Vec<AppShortcutItem>,
    #[serde(default = "default_world_clock_tz")]
    pub world_clock_tz: String,
    #[serde(default = "default_countdown_title")]
    pub countdown_title: String,
    #[serde(default = "default_countdown_date")]
    pub countdown_date: String,
    #[serde(default)]
    pub layout_presets: Vec<WidgetLayoutPreset>,
    pub widgets: Vec<WidgetInstanceConfig>,
}

impl Default for WidgetsStoreConfig {
    fn default() -> Self {
        Self {
            master_enabled: true,
            locked: false,
            style_preset: "app".to_string(),
            widget_skin: default_widget_skin(),
            opacity_pct: 88,
            no_background: false,
            hidden_all: false,
            weather_city: "São Paulo".to_string(),
            notes_text: "Anotações rápidas na área de trabalho...".to_string(),
            notes_mode: "checklist".to_string(),
            checklist_items: vec![
                ChecklistItem {
                    id: "1".to_string(),
                    text: "Revisar saúde no WR Sonar".to_string(),
                    done: false,
                },
                ChecklistItem {
                    id: "2".to_string(),
                    text: "Fazer limpeza rápida de cache".to_string(),
                    done: false,
                },
            ],
            app_shortcuts: default_app_shortcuts(),
            world_clock_tz: default_world_clock_tz(),
            countdown_title: default_countdown_title(),
            countdown_date: default_countdown_date(),
            layout_presets: Vec::new(),
            widgets: Vec::new(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct WidgetTelemetryPayload {
    pub cpu_usage: f32,
    pub cpu_temp: Option<f32>,
    pub cpu_cores: usize,
    #[serde(default)]
    pub cpu_name: Option<String>,
    #[serde(default)]
    pub cpu_clock_mhz: Option<u64>,
    pub gpu_usage: Option<f32>,
    pub gpu_temp: Option<f32>,
    pub gpu_name: Option<String>,
    #[serde(default)]
    pub gpu_memory_used_mb: Option<f64>,
    #[serde(default)]
    pub gpu_memory_total_mb: Option<f64>,
    #[serde(default)]
    pub gpu_clock_mhz: Option<u64>,
    pub ram_used_gb: f64,
    pub ram_total_gb: f64,
    pub ram_usage_pct: f32,
    pub disk_used_gb: f64,
    pub disk_total_gb: f64,
    pub disk_usage_pct: f32,
    pub disk_temp: Option<f32>,
    pub disk_activity_pct: Option<f32>,
    pub disk_read_mbps: Option<f64>,
    pub disk_write_mbps: Option<f64>,
    pub net_rx_bps: u64,
    pub net_tx_bps: u64,
    pub uptime_seconds: u64,
    pub sonar_score: u32,
    pub sonar_status: String,
    pub battery_pct: Option<u32>,
    pub battery_charging: Option<bool>,
    pub has_battery: bool,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HourlyWeather {
    pub hour_label: String,
    pub temp_c: i32,
    pub code: i32,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DailyWeather {
    pub day_label: String,
    pub min_c: i32,
    pub max_c: i32,
    pub code: i32,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WeatherSnapshot {
    pub city: String,
    pub temperature_c: i32,
    pub apparent_c: i32,
    pub condition_label: String,
    pub condition_code: i32,
    pub min_c: i32,
    pub max_c: i32,
    pub hourly: Vec<HourlyWeather>,
    #[serde(default)]
    pub daily: Vec<DailyWeather>,
    pub fetched_at_epoch_ms: u64,
}

pub struct WidgetStudioState {
    pub config: Mutex<WidgetsStoreConfig>,
    pub latest_telemetry: Mutex<WidgetTelemetryPayload>,
    pub weather_cache: Mutex<HashMap<String, WeatherSnapshot>>,
}

impl WidgetStudioState {
    pub fn new() -> Self {
        let loaded = load_widgets_config_from_disk();
        Self {
            config: Mutex::new(loaded),
            latest_telemetry: Mutex::new(WidgetTelemetryPayload::default()),
            weather_cache: Mutex::new(HashMap::new()),
        }
    }
}

fn widgets_config_path() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(PathBuf::from(appdata).join("WhaleRocket").join("widgets.json"));
    }
    std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".whalerocket_widgets.json"))
}

fn load_widgets_config_from_disk() -> WidgetsStoreConfig {
    if let Some(path) = widgets_config_path() {
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(parsed) = serde_json::from_str::<WidgetsStoreConfig>(&raw) {
                return parsed;
            }
        }
    }
    WidgetsStoreConfig::default()
}

fn persist_widgets_config_to_disk(cfg: &WidgetsStoreConfig) -> Result<(), String> {
    let path = widgets_config_path()
        .ok_or_else(|| "Não foi possível localizar a pasta de configurações.".to_string())?;
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Falha ao serializar widgets: {}", e))?;
    crate::persistencia::write_atomic(&path, json).map_err(|e| format!("Falha ao salvar widgets: {}", e))
}

/// Uniform width (300px) across ALL widgets so they align cleanly in neat columns/grids on the desktop.
pub fn widget_dimensions(widget_id: &str, variant: Option<&str>) -> (f64, f64) {
    match widget_id {
        "monitor-all" => match variant {
            Some("minimal") => (340.0, 96.0),
            Some("rings") => (320.0, 152.0),
            _ => (300.0, 164.0),
        },
        "notes-card" | "clipboard-card" => (300.0, 224.0),
        "calendar-card" => match variant {
            Some("day-hero") => (220.0, 184.0),
            Some("week-strip") => (340.0, 118.0),
            Some("year-progress") => (300.0, 134.0),
            Some("minimal-date") => (260.0, 108.0),
            _ => (300.0, 224.0),
        },
        "clock-hero" => match variant {
            Some("wide") => (360.0, 108.0),
            Some("world") => (320.0, 156.0),
            Some("flip") => (300.0, 152.0),
            _ => (300.0, 164.0),
        },
        "weather-card" => match variant {
            Some("compact") => (300.0, 108.0),
            Some("daily5") => (320.0, 204.0),
            _ => (300.0, 164.0),
        },
        "gamer-mode" => match variant {
            Some("pill") => (300.0, 94.0),
            Some("compact") => (300.0, 134.0),
            _ => (300.0, 192.0),
        },
        "env-modes" => match variant {
            Some("minimal") => (300.0, 96.0),
            Some("cards") => (320.0, 156.0),
            _ => (320.0, 128.0),
        },
        "quick-actions" | "win-tools" => (300.0, 192.0),
        "audio-mixer" => (300.0, 204.0),
        "gamer-hud-pad" => (300.0, 188.0),
        "power-controls" => (300.0, 212.0),
        "calculator-card" => (268.0, 312.0),
        "media-controls" => match variant {
            Some("card-center") => (280.0, 164.0),
            Some("pill") => (320.0, 86.0),
            _ => (300.0, 118.0),
        },
        "currency-card" => (300.0, 148.0),
        "countdown-card" => (300.0, 140.0),
        "app-shortcuts" => match variant {
            Some("3") => (300.0, 126.0),
            _ => (300.0, 192.0),
        },
        "uptime-battery" => (300.0, 112.0),
        _ => (300.0, 164.0),
    }
}

fn default_slot_position(app: &tauri::AppHandle, index: usize, w: f64, h: f64) -> (i32, i32) {
    let col = (index % 3) as i32;
    let row = (index / 3) as i32;
    if let Some(main_win) = app.get_webview_window("main") {
        if let Ok(Some(mon)) = main_win.primary_monitor() {
            let m_pos = mon.position();
            let m_size = mon.size();
            let scale = mon.scale_factor();
            let right_edge = m_pos.x + m_size.width as i32;
            let phys_w = (w * scale) as i32;
            let phys_h = (h * scale) as i32;
            let gap = (18.0 * scale) as i32;
            let margin_right = (28.0 * scale) as i32;
            let margin_top = (28.0 * scale) as i32;

            let x = (right_edge - margin_right - phys_w - col * (phys_w + gap)).max(m_pos.x + 20);
            let y = (m_pos.y + margin_top + row * (phys_h + gap))
                .min(m_pos.y + m_size.height as i32 - phys_h - (64.0 * scale) as i32)
                .max(m_pos.y + 20);
            return (x, y);
        }
    }
    (40 + col * 340, 40 + row * 200)
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct WindowPos {
    hwnd: isize,
    hwnd_insert_after: isize,
    x: i32,
    y: i32,
    cx: i32,
    cy: i32,
    flags: u32,
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn desktop_widget_pin_subclass(
    hwnd: isize,
    msg: u32,
    w_param: usize,
    l_param: isize,
    _uid_subclass: usize,
    _dw_ref_data: usize,
) -> isize {
    #[link(name = "comctl32")]
    unsafe extern "system" {
        fn DefSubclassProc(hwnd: isize, msg: u32, w_param: usize, l_param: isize) -> isize;
    }
    const WM_WINDOWPOSCHANGING: u32 = 0x0046;
    const HWND_BOTTOM: isize = 1;
    const SWP_NOZORDER: u32 = 0x0004;

    unsafe {
        if msg == WM_WINDOWPOSCHANGING && l_param != 0 {
            let wp = l_param as *mut WindowPos;
            if ((*wp).flags & SWP_NOZORDER) == 0 {
                (*wp).hwnd_insert_after = HWND_BOTTOM;
            }
        }
        DefSubclassProc(hwnd, msg, w_param, l_param)
    }
}

#[cfg(target_os = "windows")]
pub fn configure_desktop_widget_hwnd(window: &tauri::WebviewWindow, always_on_top: bool) {
    use std::ffi::c_void;

    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: isize,
            dwattribute: u32,
            pvattribute: *const c_void,
            cbattribute: u32,
        ) -> i32;
    }

    #[link(name = "comctl32")]
    unsafe extern "system" {
        fn SetWindowSubclass(
            hwnd: isize,
            pfn_subclass: unsafe extern "system" fn(isize, u32, usize, isize, usize, usize) -> isize,
            uid_subclass: usize,
            dw_ref_data: usize,
        ) -> i32;
        fn RemoveWindowSubclass(
            hwnd: isize,
            pfn_subclass: unsafe extern "system" fn(isize, u32, usize, isize, usize, usize) -> isize,
            uid_subclass: usize,
        ) -> i32;
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetWindowLongW(hwnd: isize, n_index: i32) -> i32;
        fn SetWindowLongW(hwnd: isize, n_index: i32, dw_new_long: i32) -> i32;
        fn SetWindowPos(
            hwnd: isize,
            hwnd_insert_after: isize,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            u_flags: u32,
        ) -> i32;
    }

    const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWCP_DONOTROUND: u32 = 1;
    const DWMWA_COLOR_NONE: u32 = 0xFFFF_FFFE;

    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TOOLWINDOW: i32 = 0x0000_0080;
    const WS_EX_APPWINDOW: i32 = 0x0004_0000;
    const WS_EX_NOACTIVATE: i32 = 0x0800_0000;

    const HWND_TOPMOST: isize = -1;
    const HWND_NOTOPMOST: isize = -2;
    const HWND_BOTTOM: isize = 1;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_FRAMECHANGED: u32 = 0x0020;
    const SWP_SHOWWINDOW: u32 = 0x0040;
    const SUBCLASS_ID: usize = 0x5752_4457; // "WRDW"

    if let Ok(hwnd) = window.hwnd() {
        let h = hwnd.0 as isize;
        unsafe {
            // 1. Remove Windows 11 DWM border & corner frame so CSS border-radius is razor-clean
            let _ = DwmSetWindowAttribute(
                h,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &DWMWCP_DONOTROUND as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );
            let _ = DwmSetWindowAttribute(
                h,
                DWMWA_BORDER_COLOR,
                &DWMWA_COLOR_NONE as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );

            // 2. Hide from Alt+Tab using WS_EX_TOOLWINDOW; avoid focus stealing when pinned to desktop
            let ex_style = GetWindowLongW(h, GWL_EXSTYLE);
            let next_style = if always_on_top {
                (ex_style | WS_EX_TOOLWINDOW) & !(WS_EX_APPWINDOW | WS_EX_NOACTIVATE)
            } else {
                (ex_style | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) & !WS_EX_APPWINDOW
            };
            if next_style != ex_style {
                let _ = SetWindowLongW(h, GWL_EXSTYLE, next_style);
            }

            // 3. Enforce true desktop bottom Z-order via WM_WINDOWPOSCHANGING subclass when not always_on_top
            if always_on_top {
                let _ = RemoveWindowSubclass(h, desktop_widget_pin_subclass, SUBCLASS_ID);
                let _ = SetWindowPos(
                    h,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
                );
            } else {
                let _ = SetWindowSubclass(h, desktop_widget_pin_subclass, SUBCLASS_ID, 0);
                let _ = SetWindowPos(
                    h,
                    HWND_NOTOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
                let _ = SetWindowPos(
                    h,
                    HWND_BOTTOM,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn configure_desktop_widget_hwnd(_window: &tauri::WebviewWindow, _always_on_top: bool) {}

fn open_or_update_widget_window(
    app: &tauri::AppHandle,
    inst: &WidgetInstanceConfig,
    hidden_all: bool,
) -> Result<(), String> {
    let label = format!("widget-{}", inst.id);
    let (base_w, base_h) = widget_dimensions(&inst.id, inst.variant.as_deref());
    let w = inst.width.unwrap_or(base_w).clamp(220.0, 560.0);
    let h = inst.height.unwrap_or(base_h).clamp(100.0, 440.0);

    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.set_resizable(true);
        let _ = existing.set_size(LogicalSize::new(w, h));
        let _ = existing.set_position(PhysicalPosition::new(inst.x, inst.y));
        let _ = existing.set_resizable(false);
        let _ = existing.set_always_on_top(inst.always_on_top);
        configure_desktop_widget_hwnd(&existing, inst.always_on_top);
        if hidden_all {
            let _ = existing.hide();
        } else {
            #[cfg(target_os = "windows")]
            if let Ok(hwnd) = existing.hwnd() {
                #[link(name = "user32")]
                unsafe extern "system" {
                    fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
                }
                unsafe {
                    let _ = ShowWindow(hwnd.0 as isize, 4); // SW_SHOWNOACTIVATE
                }
            }
            #[cfg(not(target_os = "windows"))]
            let _ = existing.show();
            configure_desktop_widget_hwnd(&existing, inst.always_on_top);
        }
        return Ok(());
    }

    let win = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title(format!("Rocket Widget - {}", inst.id))
        .inner_size(w, h)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(inst.always_on_top)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .visible(!hidden_all)
        .build()
        .map_err(|e| format!("Não foi possível abrir o widget {}: {}", inst.id, e))?;

    let _ = win.set_position(PhysicalPosition::new(inst.x, inst.y));
    configure_desktop_widget_hwnd(&win, inst.always_on_top);
    Ok(())
}

fn emit_config_to_widgets(app: &tauri::AppHandle, cfg: &WidgetsStoreConfig) {
    for (label, win) in app.webview_windows() {
        if label.starts_with("widget-") || label == "main" {
            let _ = win.emit("wr-widgets-config-updated", cfg);
        }
    }
}

pub fn restore_enabled_widgets_internal(app: &tauri::AppHandle) {
    let cfg = {
        let state = app.state::<WidgetStudioState>();
        state
            .config
            .lock()
            .map(|c| c.clone())
            .unwrap_or_default()
    };

    if !cfg.master_enabled {
        return;
    }

    for inst in &cfg.widgets {
        if inst.enabled {
            let _ = open_or_update_widget_window(app, inst, cfg.hidden_all);
        }
    }
}

#[tauri::command]
pub fn get_widgets_config(state: tauri::State<'_, WidgetStudioState>) -> WidgetsStoreConfig {
    state
        .config
        .lock()
        .map(|c| c.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn save_widgets_config(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    config: WidgetsStoreConfig,
) -> Result<WidgetsStoreConfig, String> {
    persist_widgets_config_to_disk(&config)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = config.clone();
    }
    emit_config_to_widgets(&app, &config);
    Ok(config)
}

#[tauri::command]
pub async fn toggle_desktop_widget(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    widget_id: String,
    enabled: bool,
) -> Result<WidgetsStoreConfig, String> {
    if !ALL_WIDGET_IDS.contains(&widget_id.as_str()) {
        return Err("Widget não reconhecido.".to_string());
    }

    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração de widgets.".to_string())?
        .clone();

    let enabled_count = cfg.widgets.iter().filter(|w| w.enabled).count();
    let (w, h) = widget_dimensions(&widget_id, None);

    let inst = if let Some(existing) = cfg.widgets.iter_mut().find(|x| x.id == widget_id) {
        existing.enabled = enabled;
        existing.clone()
    } else {
        let (x, y) = default_slot_position(&app, enabled_count, w, h);
        let created = WidgetInstanceConfig {
            id: widget_id.clone(),
            enabled,
            x,
            y,
            always_on_top: false,
            variant: if widget_id == "clock-hero" {
                Some("oval".to_string())
            } else {
                None
            },
            width: None,
            height: None,
        };
        cfg.widgets.push(created.clone());
        created
    };

    if enabled {
        cfg.master_enabled = true;
        cfg.hidden_all = false;
        open_or_update_widget_window(&app, &inst, false)?;
    } else {
        let label = format!("widget-{}", widget_id);
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.close();
        }
    }

    persist_widgets_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    emit_config_to_widgets(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn set_widget_position(
    _app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    widget_id: String,
    x: i32,
    y: i32,
) -> Result<(), String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();

    let mut updated_pin: Option<bool> = None;
    if let Some(inst) = cfg.widgets.iter_mut().find(|w| w.id == widget_id) {
        inst.x = x;
        inst.y = y;
        updated_pin = Some(inst.always_on_top);
    }
    if updated_pin.is_some() {
        let _ = persist_widgets_config_to_disk(&cfg);
        if let Ok(mut guard) = state.config.lock() {
            *guard = cfg.clone();
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn set_widget_size(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    widget_id: String,
    width: f64,
    height: f64,
    persist: bool,
) -> Result<(), String> {
    let clamped_w = width.clamp(220.0, 560.0).round();
    let clamped_h = height.clamp(100.0, 440.0).round();
    let label = format!("widget-{}", widget_id);
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.set_resizable(true);
        let _ = win.set_size(LogicalSize::new(clamped_w, clamped_h));
        let _ = win.set_resizable(false);
    }
    if persist {
        let mut cfg = state
            .config
            .lock()
            .map_err(|_| "Falha ao acessar configuração.".to_string())?
            .clone();
        if let Some(inst) = cfg.widgets.iter_mut().find(|w| w.id == widget_id) {
            inst.width = Some(clamped_w);
            inst.height = Some(clamped_h);
        }
        let _ = persist_widgets_config_to_disk(&cfg);
        if let Ok(mut guard) = state.config.lock() {
            *guard = cfg.clone();
        }
        emit_config_to_widgets(&app, &cfg);
    }
    Ok(())
}

#[tauri::command]
pub async fn reset_widget_size(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    widget_id: String,
) -> Result<WidgetsStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();
    let mut target_dims: Option<(f64, f64)> = None;
    if let Some(inst) = cfg.widgets.iter_mut().find(|w| w.id == widget_id) {
        inst.width = None;
        inst.height = None;
        target_dims = Some(widget_dimensions(&inst.id, inst.variant.as_deref()));
    }
    if let Some((w, h)) = target_dims {
        let label = format!("widget-{}", widget_id);
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.set_resizable(true);
            let _ = win.set_size(LogicalSize::new(w, h));
            let _ = win.set_resizable(false);
        }
    }
    persist_widgets_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    emit_config_to_widgets(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub async fn set_widget_pin_top(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    widget_id: String,
    always_on_top: bool,
) -> Result<WidgetsStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();

    if let Some(inst) = cfg.widgets.iter_mut().find(|w| w.id == widget_id) {
        inst.always_on_top = always_on_top;
        let label = format!("widget-{}", widget_id);
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.set_always_on_top(always_on_top);
            configure_desktop_widget_hwnd(&win, always_on_top);
        }
    }

    persist_widgets_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    emit_config_to_widgets(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub async fn set_widget_variant(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    widget_id: String,
    variant: String,
) -> Result<WidgetsStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();

    let updated = if let Some(inst) = cfg.widgets.iter_mut().find(|w| w.id == widget_id) {
        inst.variant = Some(variant);
        Some(inst.clone())
    } else {
        let (w, h) = widget_dimensions(&widget_id, Some(&variant));
        let (x, y) = default_slot_position(&app, cfg.widgets.len(), w, h);
        let created = WidgetInstanceConfig {
            id: widget_id.clone(),
            enabled: false,
            x,
            y,
            always_on_top: false,
            variant: Some(variant),
            width: None,
            height: None,
        };
        cfg.widgets.push(created.clone());
        Some(created)
    };

    if let Some(inst) = updated {
        if inst.enabled {
            let _ = open_or_update_widget_window(&app, &inst, cfg.hidden_all);
        }
    }

    persist_widgets_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    emit_config_to_widgets(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub async fn set_all_widgets_visibility(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    hidden: bool,
) -> Result<WidgetsStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();
    cfg.hidden_all = hidden;

    for inst in &cfg.widgets {
        if !inst.enabled {
            continue;
        }
        let label = format!("widget-{}", inst.id);
        if let Some(win) = app.get_webview_window(&label) {
            if hidden {
                let _ = win.hide();
            } else {
                let _ = win.show();
                configure_desktop_widget_hwnd(&win, inst.always_on_top);
            }
        } else if !hidden {
            let _ = open_or_update_widget_window(&app, inst, false);
        }
    }

    persist_widgets_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    emit_config_to_widgets(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub async fn reset_widgets_positions(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
) -> Result<WidgetsStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();

    let mut slot_idx = 0usize;
    for inst in &mut cfg.widgets {
        if !inst.enabled {
            continue;
        }
        let (w, h) = widget_dimensions(&inst.id, inst.variant.as_deref());
        let (x, y) = default_slot_position(&app, slot_idx, w, h);
        inst.x = x;
        inst.y = y;
        slot_idx += 1;
        let _ = open_or_update_widget_window(&app, inst, cfg.hidden_all);
    }

    persist_widgets_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    emit_config_to_widgets(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn broadcast_widget_telemetry(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    payload: WidgetTelemetryPayload,
) {
    if let Ok(mut guard) = state.latest_telemetry.lock() {
        *guard = payload.clone();
    }
    // Push-only: only emit to currently open desktop widget windows, reactive wallpaper & gaming overlay
    for (label, win) in app.webview_windows() {
        if label.starts_with("widget-")
            || crate::wallpaper::is_wallpaper_window(&label)
            || (label == "wr-gaming-overlay" && win.is_visible().unwrap_or(false))
        {
            let _ = win.emit("wr-widget-telemetry", &payload);
        }
    }
}

#[tauri::command]
pub fn get_latest_widget_telemetry(
    state: tauri::State<'_, WidgetStudioState>,
) -> WidgetTelemetryPayload {
    state
        .latest_telemetry
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default()
}

fn wmo_code_to_pt(code: i32) -> &'static str {
    match code {
        0 => "Céu limpo",
        1 => "Predom. limpo",
        2 => "Parcial. nublado",
        3 => "Nublado",
        45 | 48 => "Neblina",
        51 | 53 | 55 => "Garoa",
        61 | 63 | 65 => "Chuva",
        71 | 73 | 75 => "Neve",
        80 | 81 | 82 => "Pancadas",
        95 | 96 | 99 => "Tempestade",
        _ => "Tempo instável",
    }
}

fn url_encode_simple(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn curl_get_json(url: &str) -> Result<serde_json::Value, String> {
    let output = Command::new("curl.exe")
        .args(["-s", "-L", "--max-time", "12", url])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Falha ao consultar clima: {}", e))?;
    if !output.status.success() {
        return Err("Sem resposta do serviço de clima.".to_string());
    }
    let text = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str::<serde_json::Value>(text.trim())
        .map_err(|_| "Resposta inválida do serviço de clima.".to_string())
}

fn current_temperature(current: &serde_json::Value) -> Result<i32, String> {
    current
        .get("temperature_2m")
        .and_then(|v| v.as_f64())
        .map(|t| t.round() as i32)
        .ok_or_else(|| "Dados atuais de clima indisponíveis.".to_string())
}

#[tauri::command]
pub async fn fetch_widget_weather(
    state: tauri::State<'_, WidgetStudioState>,
    city: String,
    force: Option<bool>,
) -> Result<WeatherSnapshot, String> {
    let clean_city = if city.trim().is_empty() {
        "São Paulo".to_string()
    } else {
        city.trim().to_string()
    };
    let cache_key = clean_city.to_lowercase();
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    // 20-minute cache to keep network & CPU usage near zero
    if !force.unwrap_or(false) {
        if let Ok(cache) = state.weather_cache.lock() {
            if let Some(hit) = cache.get(&cache_key) {
                if now_ms.saturating_sub(hit.fetched_at_epoch_ms) < 20 * 60 * 1000 {
                    return Ok(hit.clone());
                }
            }
        }
    }

    let city_for_thread = clean_city.clone();
    let snapshot = tauri::async_runtime::spawn_blocking(move || -> Result<WeatherSnapshot, String> {
        let geo_url = format!(
            "https://geocoding-api.open-meteo.com/v1/search?name={}&count=1&language=pt&format=json",
            url_encode_simple(&city_for_thread)
        );
        let geo_json = curl_get_json(&geo_url)?;
        let first = geo_json
            .get("results")
            .and_then(|r| r.as_array())
            .and_then(|arr| arr.first())
            .ok_or_else(|| format!("Cidade '{}' não encontrada.", city_for_thread))?;

        let lat = first.get("latitude").and_then(|v| v.as_f64()).unwrap_or(-23.55);
        let lon = first.get("longitude").and_then(|v| v.as_f64()).unwrap_or(-46.63);
        let resolved_name = first
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or(&city_for_thread)
            .to_string();

        let fc_url = format!(
            "https://api.open-meteo.com/v1/forecast?latitude={:.4}&longitude={:.4}&current=temperature_2m,apparent_temperature,weather_code&hourly=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=5",
            lat, lon
        );
        let fc = curl_get_json(&fc_url)?;

        let current = fc.get("current").ok_or("Dados atuais de clima indisponíveis.")?;
        let temp_c = current_temperature(current)?;
        let apparent_c = current
            .get("apparent_temperature")
            .and_then(|v| v.as_f64())
            .unwrap_or(temp_c as f64)
            .round() as i32;
        let cond_code = current
            .get("weather_code")
            .and_then(|v| v.as_i64())
            .unwrap_or(0) as i32;
        let current_time = current
            .get("time")
            .and_then(|v| v.as_str())
            .unwrap_or("");

        let min_c = fc
            .get("daily")
            .and_then(|d| d.get("temperature_2m_min"))
            .and_then(|a| a.as_array())
            .and_then(|a| a.first())
            .and_then(|v| v.as_f64())
            .unwrap_or((temp_c - 3) as f64)
            .round() as i32;
        let max_c = fc
            .get("daily")
            .and_then(|d| d.get("temperature_2m_max"))
            .and_then(|a| a.as_array())
            .and_then(|a| a.first())
            .and_then(|v| v.as_f64())
            .unwrap_or((temp_c + 4) as f64)
            .round() as i32;

        let mut hourly_out = Vec::new();
        if let (Some(times), Some(temps), Some(codes)) = (
            fc.get("hourly").and_then(|h| h.get("time")).and_then(|a| a.as_array()),
            fc.get("hourly").and_then(|h| h.get("temperature_2m")).and_then(|a| a.as_array()),
            fc.get("hourly").and_then(|h| h.get("weather_code")).and_then(|a| a.as_array()),
        ) {
            let start_idx = times
                .iter()
                .position(|t| t.as_str().unwrap_or("") >= current_time)
                .unwrap_or(0);
            for offset in 1..=4 {
                let idx = start_idx + offset;
                if idx < times.len() && idx < temps.len() && idx < codes.len() {
                    let raw_t = times[idx].as_str().unwrap_or("");
                    let hour_label = raw_t
                        .split('T')
                        .nth(1)
                        .unwrap_or("12:00")
                        .to_string();
                    hourly_out.push(HourlyWeather {
                        hour_label,
                        temp_c: temps[idx].as_f64().unwrap_or(temp_c as f64).round() as i32,
                        code: codes[idx].as_i64().unwrap_or(cond_code as i64) as i32,
                    });
                }
            }
        }

        let mut daily_out = Vec::new();
        if let (Some(d_times), Some(d_mins), Some(d_maxs), Some(d_codes)) = (
            fc.get("daily").and_then(|d| d.get("time")).and_then(|a| a.as_array()),
            fc.get("daily").and_then(|d| d.get("temperature_2m_min")).and_then(|a| a.as_array()),
            fc.get("daily").and_then(|d| d.get("temperature_2m_max")).and_then(|a| a.as_array()),
            fc.get("daily").and_then(|d| d.get("weather_code")).and_then(|a| a.as_array()),
        ) {
            let len = d_times.len().min(d_mins.len()).min(d_maxs.len()).min(d_codes.len()).min(5);
            for i in 0..len {
                let raw_date = d_times[i].as_str().unwrap_or("");
                let label = if i == 0 {
                    "Hoje".to_string()
                } else if raw_date.len() >= 10 {
                    format!("{}/{}", &raw_date[8..10], &raw_date[5..7])
                } else {
                    format!("D+{}", i)
                };
                daily_out.push(DailyWeather {
                    day_label: label,
                    min_c: d_mins[i].as_f64().unwrap_or(min_c as f64).round() as i32,
                    max_c: d_maxs[i].as_f64().unwrap_or(max_c as f64).round() as i32,
                    code: d_codes[i].as_i64().unwrap_or(cond_code as i64) as i32,
                });
            }
        }

        Ok(WeatherSnapshot {
            city: resolved_name,
            temperature_c: temp_c,
            apparent_c,
            condition_label: wmo_code_to_pt(cond_code).to_string(),
            condition_code: cond_code,
            min_c,
            max_c,
            hourly: hourly_out,
            daily: daily_out,
            fetched_at_epoch_ms: now_ms,
        })
    })
    .await
    .map_err(|e| format!("Erro interno no clima: {}", e))??;

    if let Ok(mut cache) = state.weather_cache.lock() {
        cache.insert(cache_key, snapshot.clone());
    }

    Ok(snapshot)
}

#[tauri::command]
pub async fn set_widgets_master_enabled(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    enabled: bool,
) -> Result<WidgetsStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();
    cfg.master_enabled = enabled;

    if !enabled {
        // Close all widget WebView windows immediately to free 100% of their RAM
        for (label, win) in app.webview_windows() {
            if label.starts_with("widget-") {
                let _ = win.close();
            }
        }
    } else {
        cfg.hidden_all = false;
        for inst in &cfg.widgets {
            if inst.enabled {
                let _ = open_or_update_widget_window(&app, inst, false);
            }
        }
    }

    persist_widgets_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    emit_config_to_widgets(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub async fn remove_all_widgets(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
) -> Result<WidgetsStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();

    for inst in &mut cfg.widgets {
        inst.enabled = false;
    }
    for (label, win) in app.webview_windows() {
        if label.starts_with("widget-") {
            let _ = win.close();
        }
    }

    persist_widgets_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    emit_config_to_widgets(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn launch_shortcut_app(target: String) -> Result<(), String> {
    let clean = target.trim();
    if clean.is_empty() {
        return Err("Caminho do aplicativo vazio.".to_string());
    }
    Command::new("cmd.exe")
        .args(["/C", "start", "", clean])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Não foi possível abrir o aplicativo: {}", e))?;
    Ok(())
}

#[tauri::command]
pub async fn pick_shortcut_executable() -> Result<Option<(String, String)>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<(String, String)>, String> {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'Manual'
$owner.Location = New-Object System.Drawing.Point(-32000, -32000)
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.ShowInTaskbar = $false
$owner.Show()
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'Escolher aplicativo para o widget de Atalhos'
$dlg.Filter = 'Aplicativos e Atalhos (*.exe;*.lnk)|*.exe;*.lnk'
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) {
  $name = [System.IO.Path]::GetFileNameWithoutExtension($dlg.FileName)
  [Console]::Out.Write($name + '|' + $dlg.FileName)
}
"#;
        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao abrir seletor: {}", e))?;
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if let Some((name, path)) = text.split_once('|') {
            if !path.is_empty() {
                return Ok(Some((name.to_string(), path.to_string())));
            }
        }
        Ok(None)
    })
    .await
    .map_err(|e| format!("Erro ao escolher aplicativo: {}", e))?
}

/* ============================================================================
 * Windows Power, Utilities, Media Keys, Currency Rates & Widget Layout Presets
 * ========================================================================== */

#[tauri::command]
pub fn run_windows_power_action(action: String, delay_minutes: Option<u32>) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        match action.as_str() {
            "lock" => {
                #[link(name = "user32")]
                unsafe extern "system" {
                    fn LockWorkStation() -> i32;
                }
                unsafe {
                    let _ = LockWorkStation();
                }
                return Ok("Tela bloqueada.".to_string());
            }
            "sleep" => {
                #[link(name = "powrprof")]
                unsafe extern "system" {
                    fn SetSuspendState(hibernate: u8, force_critical: u8, disable_wake: u8) -> u8;
                }
                std::thread::spawn(|| {
                    std::thread::sleep(std::time::Duration::from_millis(250));
                    unsafe {
                        let _ = SetSuspendState(0, 0, 0);
                    }
                });
                return Ok("Suspendendo o computador...".to_string());
            }
            "hibernate" => {
                #[link(name = "powrprof")]
                unsafe extern "system" {
                    fn SetSuspendState(hibernate: u8, force_critical: u8, disable_wake: u8) -> u8;
                }
                std::thread::spawn(|| {
                    std::thread::sleep(std::time::Duration::from_millis(250));
                    unsafe {
                        let _ = SetSuspendState(1, 0, 0);
                    }
                });
                return Ok("Hibernando o computador...".to_string());
            }
            "shutdown" => {
                let secs = delay_minutes.unwrap_or(0).saturating_mul(60);
                let mut cmd = Command::new("shutdown.exe");
                cmd.args(["/s", "/t", &secs.to_string()])
                    .creation_flags(CREATE_NO_WINDOW);
                if secs > 0 {
                    if !cmd.status().map(|s| s.success()).unwrap_or(false) {
                        return Err("Não foi possível agendar. Já existe um desligamento marcado?".to_string());
                    }
                } else {
                    let _ = cmd.spawn();
                }
                return Ok(if secs > 0 {
                    format!("Desligamento agendado para {} min.", delay_minutes.unwrap_or(0))
                } else {
                    "Desligando o computador...".to_string()
                });
            }
            "restart" => {
                let secs = delay_minutes.unwrap_or(0).saturating_mul(60);
                let _ = Command::new("shutdown.exe")
                    .args(["/r", "/t", &secs.to_string()])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn();
                return Ok("Reiniciando o computador...".to_string());
            }
            "cancel_shutdown" => {
                let _ = Command::new("shutdown.exe")
                    .args(["/a"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn();
                return Ok("Desligamento agendado cancelado.".to_string());
            }
            _ => return Err("Ação de energia desconhecida.".to_string()),
        }
    }
    #[cfg(not(target_os = "windows"))]
    Err("Recurso disponível apenas no Windows.".to_string())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RecycleBinInfo {
    pub items: u64,
    pub bytes: u64,
}

/// Só consulta a Lixeira (todas as unidades); não apaga nada.
fn query_recycle_bin() -> Result<RecycleBinInfo, String> {
    #[cfg(target_os = "windows")]
    {
        #[repr(C)]
        struct ShQueryRbInfo {
            cb_size: u32,
            size: i64,
            num_items: i64,
        }
        #[link(name = "shell32")]
        unsafe extern "system" {
            fn SHQueryRecycleBinW(root: *const u16, info: *mut ShQueryRbInfo) -> i32;
        }
        let mut info = ShQueryRbInfo {
            cb_size: std::mem::size_of::<ShQueryRbInfo>() as u32,
            size: 0,
            num_items: 0,
        };
        let hr = unsafe { SHQueryRecycleBinW(std::ptr::null(), &mut info) };
        if hr != 0 {
            return Err("Não foi possível consultar a Lixeira.".to_string());
        }
        return Ok(RecycleBinInfo {
            items: info.num_items.max(0) as u64,
            bytes: info.size.max(0) as u64,
        });
    }
    #[cfg(not(target_os = "windows"))]
    Err("Recurso disponível apenas no Windows.".to_string())
}

#[tauri::command]
pub async fn get_recycle_bin_info() -> Result<RecycleBinInfo, String> {
    tauri::async_runtime::spawn_blocking(query_recycle_bin)
        .await
        .map_err(|e| format!("Erro ao consultar a Lixeira: {}", e))?
}

#[tauri::command]
pub fn open_windows_utility(tool: String) -> Result<(), String> {
    if tool == "terminal" {
        if Command::new("wt.exe")
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .is_ok()
        {
            return Ok(());
        }
    }
    let (cmd, args): (&str, &[&str]) = match tool.as_str() {
        "taskmgr" => ("taskmgr.exe", &[]),
        "explorer" => ("explorer.exe", &[]),
        "settings" => ("cmd.exe", &["/C", "start", "", "ms-settings:"]),
        "notepad" => ("notepad.exe", &[]),
        "terminal" => ("cmd.exe", &["/C", "start", "", "powershell.exe"]),
        "calc" => ("calc.exe", &[]),
        _ => return Err("Utilitário desconhecido.".to_string()),
    };
    Command::new(cmd)
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Falha ao abrir utilitário: {}", e))?;
    Ok(())
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct MediaSessionInfo {
    pub has_session: bool,
    pub title: String,
    pub artist: String,
    pub is_playing: bool,
    #[serde(default)]
    pub position_ms: u64,
    #[serde(default)]
    pub duration_ms: u64,
    /// Capa como data URL. Vem vazia quando o widget já tem a capa desta faixa.
    #[serde(default)]
    pub art: Option<String>,
}

/// `known_key` é "título|artista" da capa que o widget já tem, para não relê-la a cada consulta.
#[tauri::command]
pub async fn get_current_media_info(known_key: Option<String>) -> MediaSessionInfo {
    #[cfg(target_os = "windows")]
    {
        let res = tauri::async_runtime::spawn_blocking(move || -> MediaSessionInfo {
            let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(1500) | Out-Null
  return $netTask.Result
}
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$sess = if ($mgr) { $mgr.GetCurrentSession() } else { $null }
if (-not $sess) {
  '{"hasSession":false,"title":"","artist":"","isPlaying":false}'
  exit
}
$props = Await ($sess.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
$pb = $sess.GetPlaybackInfo()
$isPlaying = ($pb -and [string]$pb.PlaybackStatus -eq 'Playing')
$pos = 0; $dur = 0
$tl = $sess.GetTimelineProperties()
if ($tl) {
  $dur = [math]::Max(0, ($tl.EndTime - $tl.StartTime).TotalMilliseconds)
  $pos = $tl.Position.TotalMilliseconds
  if ($isPlaying -and $tl.LastUpdatedTime.Year -gt 2000) { $pos += ([DateTimeOffset]::Now - $tl.LastUpdatedTime).TotalMilliseconds }
  $pos = [math]::Max(0, [math]::Min($pos, $dur))
}
$art = $null
if ($props -and $props.Thumbnail -and (([string]$props.Title + '|' + [string]$props.Artist) -ne $env:WR_ART_KEY)) {
  [Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null
  $stream = Await ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
  if ($stream) {
    [Windows.Storage.Streams.IInputStream,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null
    $toNet = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [type[]]@([Windows.Storage.Streams.IInputStream]))
    $net = $toNet.Invoke($null, @($stream))
    $mem = New-Object System.IO.MemoryStream
    $buf = New-Object byte[] 65536
    while ($mem.Length -lt 1500000 -and ($n = $net.Read($buf, 0, $buf.Length)) -gt 0) { $mem.Write($buf, 0, $n) }
    $b = $mem.ToArray()
    if ($b.Length -gt 0 -and $b.Length -lt 1500000) {
      $mime = if ($b[0] -eq 0xFF) { 'image/jpeg' } else { 'image/png' }
      $art = 'data:' + $mime + ';base64,' + [Convert]::ToBase64String($b)
    }
  }
}
[ordered]@{
  positionMs = [long]$pos
  durationMs = [long]$dur
  art = $art
  hasSession = $true
  title = if ($props -and $props.Title) { [string]$props.Title } else { '' }
  artist = if ($props -and $props.Artist) { [string]$props.Artist } else { '' }
  isPlaying = [bool]$isPlaying
} | ConvertTo-Json -Compress
"#;
            let out = Command::new("powershell.exe")
                .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
                .env("WR_ART_KEY", known_key.unwrap_or_default())
                .creation_flags(CREATE_NO_WINDOW)
                .output();
            if let Ok(o) = out {
                let raw = String::from_utf8_lossy(&o.stdout).trim().to_string();
                if let Ok(parsed) = serde_json::from_str::<MediaSessionInfo>(&raw) {
                    return parsed;
                }
            }
            MediaSessionInfo::default()
        })
        .await;
        return res.unwrap_or_default();
    }
    #[cfg(not(target_os = "windows"))]
    MediaSessionInfo::default()
}

#[tauri::command]
pub fn send_media_key(action: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        #[repr(C)]
        struct KeybdInput {
            w_vk: u16,
            w_scan: u16,
            dw_flags: u32,
            time: u32,
            dw_extra_info: usize,
        }
        #[repr(C)]
        struct Input {
            r#type: u32,
            ki: KeybdInput,
            _pad: [u8; 8], // Ensure sizeof(INPUT) == 40 bytes on x64 (matches MOUSEINPUT union size)
        }
        #[link(name = "user32")]
        unsafe extern "system" {
            fn MapVirtualKeyW(u_code: u32, u_map_type: u32) -> u32;
            fn SendInput(c_inputs: u32, p_inputs: *const core::ffi::c_void, cb_size: i32) -> u32;
        }
        const INPUT_KEYBOARD: u32 = 1;
        const KEYEVENTF_EXTENDEDKEY: u32 = 0x0001;
        const KEYEVENTF_KEYUP: u32 = 0x0002;
        let vk: u16 = match action.as_str() {
            "prev" => 0xB1,       // VK_MEDIA_PREV_TRACK
            "play_pause" => 0xB3, // VK_MEDIA_PLAY_PAUSE
            "next" => 0xB0,       // VK_MEDIA_NEXT_TRACK
            "stop" => 0xB2,       // VK_MEDIA_STOP
            "volume_mute" => 0xAD, // VK_VOLUME_MUTE
            "volume_down" => 0xAE, // VK_VOLUME_DOWN
            "volume_up" => 0xAF,   // VK_VOLUME_UP
            _ => return Err("Ação de mídia inválida.".to_string()),
        };
        unsafe {
            let scan = MapVirtualKeyW(vk as u32, 0) as u16;
            let inputs = [
                Input {
                    r#type: INPUT_KEYBOARD,
                    ki: KeybdInput {
                        w_vk: vk,
                        w_scan: scan,
                        dw_flags: KEYEVENTF_EXTENDEDKEY,
                        time: 0,
                        dw_extra_info: 0,
                    },
                    _pad: [0; 8],
                },
                Input {
                    r#type: INPUT_KEYBOARD,
                    ki: KeybdInput {
                        w_vk: vk,
                        w_scan: scan,
                        dw_flags: KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP,
                        time: 0,
                        dw_extra_info: 0,
                    },
                    _pad: [0; 8],
                },
            ];
            let _ = SendInput(
                2,
                inputs.as_ptr() as *const core::ffi::c_void,
                std::mem::size_of::<Input>() as i32,
            );
        }
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    Err("Apenas Windows.".to_string())
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CurrencyQuote {
    pub code: String,
    pub label: String,
    pub bid_brl: f64,
    pub pct_change: f64,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CurrencySnapshot {
    pub quotes: Vec<CurrencyQuote>,
    pub fetched_at_epoch_ms: u64,
}

static CURRENCY_CACHE: std::sync::OnceLock<Mutex<Option<CurrencySnapshot>>> =
    std::sync::OnceLock::new();

#[tauri::command]
pub async fn fetch_currency_rates(force_refresh: Option<bool>) -> Result<CurrencySnapshot, String> {
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let cache = CURRENCY_CACHE.get_or_init(|| Mutex::new(None));
    if !force_refresh.unwrap_or(false) {
        if let Ok(g) = cache.lock() {
            if let Some(ref snap) = *g {
                if now_ms.saturating_sub(snap.fetched_at_epoch_ms) < 15 * 60 * 1000 {
                    return Ok(snap.clone());
                }
            }
        }
    }

    let snap = tauri::async_runtime::spawn_blocking(move || -> Result<CurrencySnapshot, String> {
        let json = curl_get_json("https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,BTC-BRL")?;
        let mut quotes = Vec::new();
        for (key, code, label) in [
            ("USDBRL", "USD", "Dólar"),
            ("EURBRL", "EUR", "Euro"),
            ("BTCBRL", "BTC", "Bitcoin"),
        ] {
            if let Some(obj) = json.get(key) {
                let bid = obj
                    .get("bid")
                    .and_then(|v| v.as_str())
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(0.0);
                let pct = obj
                    .get("pctChange")
                    .and_then(|v| v.as_str())
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(0.0);
                if bid > 0.0 {
                    quotes.push(CurrencyQuote {
                        code: code.to_string(),
                        label: label.to_string(),
                        bid_brl: bid,
                        pct_change: pct,
                    });
                }
            }
        }
        if quotes.is_empty() {
            return Err("Cotações indisponíveis no momento.".to_string());
        }
        Ok(CurrencySnapshot {
            quotes,
            fetched_at_epoch_ms: now_ms,
        })
    })
    .await
    .map_err(|e| format!("Erro ao consultar cotações: {}", e))??;

    if let Ok(mut g) = cache.lock() {
        *g = Some(snap.clone());
    }
    Ok(snap)
}

#[tauri::command]
pub async fn save_widget_layout_preset(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    name: String,
) -> Result<WidgetsStoreConfig, String> {
    let clean = name.trim().to_string();
    if clean.is_empty() {
        return Err("Informe um nome para o perfil.".to_string());
    }
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();
    let id = format!(
        "preset-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );
    let enabled_widgets: Vec<WidgetInstanceConfig> = cfg
        .widgets
        .iter()
        .filter(|w| w.enabled)
        .cloned()
        .collect();
    cfg.layout_presets.retain(|p| !p.name.eq_ignore_ascii_case(&clean));
    cfg.layout_presets.push(WidgetLayoutPreset {
        id,
        name: clean,
        widgets: enabled_widgets,
    });
    persist_widgets_config_to_disk(&cfg)?;
    if let Ok(mut g) = state.config.lock() {
        *g = cfg.clone();
    }
    emit_config_to_widgets(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub async fn apply_widget_layout_preset(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    preset_id: String,
) -> Result<WidgetsStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();
    let preset = cfg
        .layout_presets
        .iter()
        .find(|p| p.id == preset_id)
        .cloned()
        .ok_or_else(|| "Perfil não encontrado.".to_string())?;

    // Close all currently open widget windows
    for (label, win) in app.webview_windows() {
        if label.starts_with("widget-") {
            let _ = win.close();
        }
    }

    for inst in &mut cfg.widgets {
        inst.enabled = false;
    }
    for pw in preset.widgets {
        if let Some(existing) = cfg.widgets.iter_mut().find(|w| w.id == pw.id) {
            *existing = pw.clone();
            existing.enabled = true;
        } else {
            let mut copy = pw.clone();
            copy.enabled = true;
            cfg.widgets.push(copy);
        }
    }
    cfg.master_enabled = true;
    cfg.hidden_all = false;

    for inst in &cfg.widgets {
        if inst.enabled {
            let _ = open_or_update_widget_window(&app, inst, false);
        }
    }

    persist_widgets_config_to_disk(&cfg)?;
    if let Ok(mut g) = state.config.lock() {
        *g = cfg.clone();
    }
    emit_config_to_widgets(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub async fn delete_widget_layout_preset(
    app: tauri::AppHandle,
    state: tauri::State<'_, WidgetStudioState>,
    preset_id: String,
) -> Result<WidgetsStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();
    cfg.layout_presets.retain(|p| p.id != preset_id);
    persist_widgets_config_to_disk(&cfg)?;
    if let Ok(mut g) = state.config.lock() {
        *g = cfg.clone();
    }
    emit_config_to_widgets(&app, &cfg);
    Ok(cfg)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn carregar_com(skin: Option<&str>) -> WidgetsStoreConfig {
        let mut v = serde_json::to_value(WidgetsStoreConfig::default()).unwrap();
        let obj = v.as_object_mut().unwrap();
        match skin {
            Some(s) => obj.insert("widgetSkin".into(), s.into()),
            None => obj.remove("widgetSkin"),
        };
        obj.insert("weatherCity".into(), "Lisboa".into());
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn configuracao_antiga_abre_com_o_estilo_vidro_e_sem_perder_nada() {
        let cfg = carregar_com(None);
        assert_eq!(cfg.widget_skin, "glass");
        assert_eq!(cfg.weather_city, "Lisboa");
    }

    #[test]
    fn o_estilo_escolhido_e_gravado() {
        for skin in ["glass", "gamer", "blocks"] {
            let cfg = carregar_com(Some(skin));
            assert_eq!(serde_json::to_value(&cfg).unwrap()["widgetSkin"], skin);
        }
    }

    #[test]
    fn estilo_desconhecido_volta_para_vidro() {
        assert_eq!(carregar_com(Some("neon")).widget_skin, "glass");
    }
    #[test]
    fn clima_sem_temperatura_e_erro_e_nao_um_numero_inventado() {
        let vazio = serde_json::json!({});
        assert!(current_temperature(&vazio).is_err());
        let ok = serde_json::json!({ "temperature_2m": 21.6 });
        assert_eq!(current_temperature(&ok).unwrap(), 22);
    }

    #[test]
    fn midia_sem_capa_nem_tempo_continua_valida() {
        let m: MediaSessionInfo = serde_json::from_str(
            r#"{"hasSession":true,"title":"a","artist":"b","isPlaying":true}"#,
        )
        .unwrap();
        assert_eq!(m.position_ms, 0);
        assert_eq!(m.duration_ms, 0);
        assert!(m.art.is_none());
    }

    #[test]
    fn consulta_a_lixeira_sem_apagar_nada() {
        assert!(query_recycle_bin().is_ok());
    }
}
