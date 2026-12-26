use serde::{Deserialize, Serialize};
use crate::power_boost;
use crate::tweaks::{self, Hive, RegBackup, RegData};
use std::collections::VecDeque;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn default_true() -> bool {
    true
}

fn default_overlay_opacity() -> u8 {
    88
}

fn default_overlay_font_family() -> String {
    "mono".to_string()
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GamingOverlayConfig {
    pub enabled: bool,
    pub layout: String,    // "vertical" | "horizontal" | "minimal"
    pub position: String,  // "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-right"
    pub theme: String,     // "app" | "afterburner" | "esports" | "stealth" | "cyber"
    pub font_size: String, // "xxs" | "xs" | "sm" | "md" | "lg" | "xl" | "xxl" | "xxxl"
    #[serde(default = "default_overlay_font_family")]
    pub font_family: String, // "mono" | "sans" | "tech" | "condensed" | "classic"
    #[serde(default = "default_overlay_opacity")]
    pub opacity_pct: u8, // 20..100
    pub hide_in_capture: bool,
    pub show_fps: bool,
    pub show_lows: bool,
    pub show_frametime_graph: bool,
    pub show_gpu: bool,
    #[serde(default = "default_true")]
    pub show_gpu_graph: bool,
    #[serde(default)]
    pub show_gpu_clock: bool,
    #[serde(default = "default_true")]
    pub show_vram: bool,
    pub show_cpu: bool,
    #[serde(default = "default_true")]
    pub show_cpu_graph: bool,
    #[serde(default)]
    pub show_cpu_clock: bool,
    pub show_ram: bool,
    #[serde(default = "default_true")]
    pub show_ram_graph: bool,
    #[serde(default = "default_true")]
    pub show_hardware_names: bool,
    pub show_clock: bool,
}

impl Default for GamingOverlayConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            layout: "vertical".to_string(),
            position: "top-left".to_string(),
            theme: "app".to_string(),
            font_size: "md".to_string(),
            font_family: "mono".to_string(),
            opacity_pct: 88,
            hide_in_capture: false,
            show_fps: true,
            show_lows: true,
            show_frametime_graph: true,
            show_gpu: true,
            show_gpu_graph: true,
            show_gpu_clock: false,
            show_vram: true,
            show_cpu: true,
            show_cpu_graph: true,
            show_cpu_clock: false,
            show_ram: true,
            show_ram_graph: true,
            show_hardware_names: true,
            show_clock: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MonitoredGame {
    pub name: String,
    pub exe_name: String,
    pub exe_path: String,
    pub source: String,
    pub icon_data_url: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GameScanResult {
    pub config: GamingStoreConfig,
    pub added_count: usize,
    pub total_found: usize,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GamingStoreConfig {
    pub profile: String, // "light" | "turbo" | "extreme"
    pub auto_detect_games: bool,
    pub auto_show_overlay_in_game: bool,
    pub silence_notifications: bool,
    pub pause_wallpaper: bool,
    pub pause_heavy_services: bool,
    pub boost_game_priority: bool,
    pub disable_game_bar_capture: bool,
    #[serde(default)]
    pub high_performance_gpu: bool,
    pub game_processes: Vec<String>,
    #[serde(default)]
    pub monitored_games: Vec<MonitoredGame>,
    #[serde(default)]
    pub has_scanned_games: bool,
    pub kill_apps_in_extreme: Vec<String>,
    pub overlay: GamingOverlayConfig,
}

impl Default for GamingStoreConfig {
    fn default() -> Self {
        Self {
            profile: "turbo".to_string(),
            auto_detect_games: true,
            auto_show_overlay_in_game: false,
            silence_notifications: true,
            pause_wallpaper: true,
            pause_heavy_services: true,
            boost_game_priority: true,
            disable_game_bar_capture: true,
            high_performance_gpu: false,
            game_processes: Vec::new(),
            monitored_games: Vec::new(),
            has_scanned_games: false,
            kill_apps_in_extreme: vec![
                "chrome.exe".to_string(),
                "msedge.exe".to_string(),
                "opera.exe".to_string(),
                "spotify.exe".to_string(),
            ],
            overlay: GamingOverlayConfig::default(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct GamingSessionStatus {
    pub active: bool,
    pub active_game_name: Option<String>,
    pub started_at_epoch_ms: u64,
    pub ram_freed_mb: u64,
    pub applied_actions: Vec<String>,
    pub peak_cpu_temp: f32,
    pub peak_gpu_temp: f32,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FpsMetricsSnapshot {
    pub fps: f32,
    pub avg_fps: f32,
    pub one_pct_low: f32,
    pub zero_one_pct_low: f32,
    pub frametime_ms: f32,
    pub frametime_history: Vec<f32>,
    pub foreground_exe: Option<String>,
    pub etw_active: bool,
}

impl Default for FpsMetricsSnapshot {
    fn default() -> Self {
        Self {
            fps: 0.0,
            avg_fps: 0.0,
            one_pct_low: 0.0,
            zero_one_pct_low: 0.0,
            frametime_ms: 0.0,
            frametime_history: Vec::new(),
            foreground_exe: None,
            etw_active: false,
        }
    }
}

#[derive(Serialize, Deserialize, Default)]
struct RestoreSnapshot {
    /// Só em arquivos de versões anteriores.
    #[serde(default)]
    previous_power_guid: Option<String>,
    #[serde(default)]
    paused_services: Vec<String>,
    /// Só em arquivos de versões anteriores.
    #[serde(default)]
    previous_toasts_val: Option<u32>,
    #[serde(default)]
    registry: Vec<RegBackup>,
    #[serde(default)]
    efficiency_apps: Vec<String>,
    #[serde(default)]
    wallpaper_paused_by_app: bool,
}

fn restore_snapshot_path() -> Option<PathBuf> {
    gaming_config_path().map(|p| p.with_file_name("gaming_restore.json"))
}

/// Grava o estado anterior em disco: se o app cair com o Modo Gamer ativo,
/// a próxima abertura desfaz as alterações (plano de energia, serviços, notificações).
fn persist_restore_snapshot(snap: &RestoreSnapshot) {
    if let (Some(path), Ok(json)) = (restore_snapshot_path(), serde_json::to_string(snap)) {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(path, json);
    }
}

fn clear_restore_snapshot() {
    if let Some(path) = restore_snapshot_path() {
        let _ = std::fs::remove_file(path);
    }
}

fn apply_restore_snapshot(r: &RestoreSnapshot) {
    if let Some(ref guid) = r.previous_power_guid {
        let _ = set_power_guid(guid);
    }
    if let Some(previous) = r.previous_toasts_val {
        set_windows_toasts_enabled(previous != 0);
    }
    tweaks::restore(&r.registry);
    tweaks::set_efficiency_mode_by_name(&r.efficiency_apps, false);
    if !r.paused_services.is_empty() {
        resume_background_services(&r.paused_services);
    }
}

/// Antes de desinstalar: devolve tudo o que um Modo Gamer interrompido deixou alterado.
pub fn restore_on_uninstall() {
    if let Some(snap) = restore_snapshot_path()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str::<RestoreSnapshot>(&raw).ok())
    {
        apply_restore_snapshot(&snap);
        clear_restore_snapshot();
    }
    power_boost::recover();
    apply_gpu_preferences(&GamingStoreConfig::default());
}

fn apply_gpu_preferences(cfg: &GamingStoreConfig) {
    let Some(file) = gaming_config_path().map(|p| p.with_file_name("gpu_prefs.json")) else { return };
    let ours: Vec<String> = std::fs::read_to_string(&file)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    let wanted: Vec<String> = if cfg.high_performance_gpu {
        cfg.monitored_games
            .iter()
            .map(|g| g.exe_path.clone())
            .filter(|p| p.to_lowercase().ends_with(".exe") && std::path::Path::new(p).is_file())
            .collect()
    } else {
        Vec::new()
    };
    if wanted.is_empty() && ours.is_empty() {
        return;
    }
    let kept = tweaks::sync_gpu_preferences(tweaks::GPU_PREFERENCES_KEY, &wanted, &ours);
    if let Ok(json) = serde_json::to_string(&kept) {
        let _ = std::fs::write(file, json);
    }
}

/// Na abertura do app: se sobrou um snapshot de uma sessão que não terminou
/// (crash, queda de energia, processo encerrado), restaura o Windows ao normal.
fn recover_interrupted_gaming_session() {
    let Some(path) = restore_snapshot_path() else { return };
    let Ok(raw) = std::fs::read_to_string(&path) else { return };
    // Apaga antes de restaurar: uma nova sessão que gravar o arquivo depois não é perdida.
    let _ = std::fs::remove_file(&path);
    if let Ok(snap) = serde_json::from_str::<RestoreSnapshot>(&raw) {
        // Restaurar chama powercfg/net.exe (lento): fora da thread de inicialização.
        std::thread::spawn(move || apply_restore_snapshot(&snap));
    }
}

pub struct GamingStudioState {
    pub config: Arc<Mutex<GamingStoreConfig>>,
    pub session: Arc<Mutex<GamingSessionStatus>>,
    restore_snap: Arc<Mutex<Option<RestoreSnapshot>>>,
    pub fps_snapshot: Arc<Mutex<FpsMetricsSnapshot>>,
    pub etw_running: Arc<AtomicBool>,
    pub bg_started: AtomicBool,
}

impl GamingStudioState {
    pub fn new() -> Self {
        Self {
            config: Arc::new(Mutex::new(load_gaming_config_from_disk())),
            session: Arc::new(Mutex::new(GamingSessionStatus::default())),
            restore_snap: Arc::new(Mutex::new(None)),
            fps_snapshot: Arc::new(Mutex::new(FpsMetricsSnapshot::default())),
            etw_running: Arc::new(AtomicBool::new(false)),
            bg_started: AtomicBool::new(false),
        }
    }
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn gaming_config_path() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(PathBuf::from(appdata).join("WhaleRocket").join("gaming.json"));
    }
    std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".whalerocket_gaming.json"))
}

fn load_gaming_config_from_disk() -> GamingStoreConfig {
    if let Some(path) = gaming_config_path() {
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(parsed) = serde_json::from_str::<GamingStoreConfig>(&raw) {
                return parsed;
            }
        }
    }
    GamingStoreConfig::default()
}

fn persist_gaming_config(cfg: &GamingStoreConfig) -> Result<(), String> {
    let path = gaming_config_path()
        .ok_or_else(|| "Não foi possível localizar a pasta de configurações.".to_string())?;
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Falha ao serializar WR Gaming: {}", e))?;
    crate::persistencia::write_atomic(&path, json).map_err(|e| format!("Falha ao salvar WR Gaming: {}", e))
}

/* ============================================================================
 * Native Win32 Click-Through Overlay Window (MSI Afterburner style + Whale Rocket)
 * ========================================================================== */

fn overlay_dimensions(cfg: &GamingOverlayConfig) -> (f64, f64) {
    let scale: f64 = match cfg.font_size.as_str() {
        "xxs" => 0.74,
        "xs" => 0.84,
        "sm" => 0.92,
        "lg" => 1.14,
        "xl" => 1.28,
        "xxl" => 1.48,
        "xxxl" => 1.7,
        _ => 1.0,
    };
    let (base_w, base_h): (f64, f64) = match cfg.layout.as_str() {
        "horizontal" => {
            let mut w: f64 = 560.0;
            if cfg.show_vram {
                w += 78.0;
            }
            if cfg.show_hardware_names {
                w += 110.0;
            }
            (w.clamp(480.0, 820.0), 46.0)
        }
        "minimal" => (232.0, 54.0),
        _ => {
            // vertical Afterburner layout adapts height to enabled rows
            let mut rows: f64 = 1.0; // header / FPS
            if cfg.show_hardware_names {
                rows += 1.0;
            }
            if cfg.show_lows {
                rows += 0.9;
            }
            if cfg.show_frametime_graph {
                rows += 1.9;
            }
            if cfg.show_gpu {
                rows += 1.2;
            }
            if cfg.show_gpu_graph {
                rows += 0.9;
            }
            if cfg.show_vram {
                rows += 0.9;
            }
            if cfg.show_cpu {
                rows += 1.2;
            }
            if cfg.show_cpu_graph {
                rows += 0.9;
            }
            if cfg.show_ram {
                rows += 1.0;
            }
            if cfg.show_ram_graph {
                rows += 0.9;
            }
            if cfg.show_clock {
                rows += 0.85;
            }
            (282.0, (54.0 + rows * 24.0).clamp(120.0, 520.0))
        }
    };
    ((base_w * scale).round(), (base_h * scale).round())
}

#[cfg(target_os = "windows")]
fn configure_gaming_overlay_hwnd(window: &tauri::WebviewWindow, hide_in_capture: bool) {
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
        fn SetWindowDisplayAffinity(hwnd: isize, dw_affinity: u32) -> i32;
    }

    const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWCP_DONOTROUND: u32 = 1;
    const DWMWA_COLOR_NONE: u32 = 0xFFFF_FFFE;

    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TOPMOST: i32 = 0x0000_0008;
    const WS_EX_TRANSPARENT: i32 = 0x0000_0020;
    const WS_EX_TOOLWINDOW: i32 = 0x0000_0080;
    const WS_EX_LAYERED: i32 = 0x0008_0000;
    const WS_EX_NOACTIVATE: i32 = 0x0800_0000;
    const WS_EX_APPWINDOW: i32 = 0x0004_0000;

    const HWND_TOPMOST: isize = -1;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_FRAMECHANGED: u32 = 0x0020;

    const WDA_NONE: u32 = 0x0000_0000;
    const WDA_EXCLUDEFROMCAPTURE: u32 = 0x0000_0011;

    if let Ok(hwnd) = window.hwnd() {
        let h = hwnd.0 as isize;
        unsafe {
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

            // 100% click-through, always topmost (compatible with Discord Overlay & Borderless games), never steals focus, hidden from Alt+Tab
            let ex = GetWindowLongW(h, GWL_EXSTYLE);
            let next = (ex
                | WS_EX_TOPMOST
                | WS_EX_LAYERED
                | WS_EX_TRANSPARENT
                | WS_EX_TOOLWINDOW
                | WS_EX_NOACTIVATE)
                & !WS_EX_APPWINDOW;
            if next != ex {
                let _ = SetWindowLongW(h, GWL_EXSTYLE, next);
            }

            let _ = SetWindowPos(
                h,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                // Sem SWP_SHOWWINDOW: quem chama decide se mostra (e nunca com ativação).
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );

            let affinity = if hide_in_capture {
                WDA_EXCLUDEFROMCAPTURE
            } else {
                WDA_NONE
            };
            let _ = SetWindowDisplayAffinity(h, affinity);
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn configure_gaming_overlay_hwnd(_window: &tauri::WebviewWindow, _hide_in_capture: bool) {}

/// Monitor (em pixels físicos) onde o overlay deve aparecer.
struct OverlayMonitor {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    scale: f64,
    /// A janela em primeiro plano cobre o monitor inteiro (jogo em tela cheia/sem bordas).
    fullscreen: bool,
}

/// Retângulo do monitor da janela em primeiro plano (x, y, largura, altura, cobre tudo?).
#[cfg(target_os = "windows")]
fn foreground_monitor_rect() -> Option<(i32, i32, i32, i32, bool)> {
    #[repr(C)]
    #[derive(Clone, Copy, Default)]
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
        fn GetForegroundWindow() -> isize;
        fn GetWindowRect(hwnd: isize, rect: *mut Rect) -> i32;
        fn MonitorFromWindow(hwnd: isize, flags: u32) -> isize;
        fn GetMonitorInfoW(hmon: isize, info: *mut MonitorInfo) -> i32;
    }
    const MONITOR_DEFAULTTONEAREST: u32 = 2;

    unsafe {
        let fg = GetForegroundWindow();
        if fg == 0 {
            return None;
        }
        let hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        if hmon == 0 {
            return None;
        }
        let mut info = MonitorInfo {
            cb_size: std::mem::size_of::<MonitorInfo>() as u32,
            rc_monitor: Rect::default(),
            rc_work: Rect::default(),
            dw_flags: 0,
        };
        if GetMonitorInfoW(hmon, &mut info) == 0 {
            return None;
        }
        let m = info.rc_monitor;
        let mut wr = Rect::default();
        let covers = GetWindowRect(fg, &mut wr) != 0
            && wr.left <= m.left
            && wr.top <= m.top
            && wr.right >= m.right
            && wr.bottom >= m.bottom;
        Some((m.left, m.top, m.right - m.left, m.bottom - m.top, covers))
    }
}

/// Monitor em que o overlay está "preso" (o do jogo).
#[cfg(target_os = "windows")]
#[derive(Clone, Copy)]
struct OverlayAnchor {
    rect: (i32, i32, i32, i32),
    fullscreen: bool,
    /// 2 = jogo cadastrado; 1 = outro app em tela cheia; 0 = tela em uso ao ligar o overlay.
    strength: u8,
    pid: u32,
}

#[cfg(target_os = "windows")]
static OVERLAY_ANCHOR: Mutex<Option<OverlayAnchor>> = Mutex::new(None);

/// Programas que ocupam a tela inteira sem serem jogos: nunca "puxam" o overlay para a tela deles.
#[cfg(target_os = "windows")]
const NOT_GAME_PROCESSES: &[&str] = &[
    "explorer.exe", "chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe",
    "vivaldi.exe", "vlc.exe", "discord.exe", "searchhost.exe", "startmenuexperiencehost.exe",
    "shellexperiencehost.exe", "lockapp.exe", "applicationframehost.exe", "msedgewebview2.exe",
];

#[cfg(target_os = "windows")]
fn process_is_alive(pid: u32) -> bool {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> isize;
        fn GetExitCodeProcess(process: isize, code: *mut u32) -> i32;
        fn CloseHandle(handle: isize) -> i32;
        fn GetLastError() -> u32;
    }
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const STILL_ACTIVE: u32 = 259;
    const ERROR_INVALID_PARAMETER: u32 = 87;
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h == 0 {
            // Acesso negado (jogo protegido por anti-cheat) ainda significa "rodando".
            return GetLastError() != ERROR_INVALID_PARAMETER;
        }
        let mut code = 0u32;
        let ok = GetExitCodeProcess(h, &mut code) != 0;
        let _ = CloseHandle(h);
        !ok || code == STILL_ACTIVE
    }
}

#[cfg(target_os = "windows")]
fn foreground_has_caption() -> bool {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetForegroundWindow() -> isize;
        fn GetWindowLongW(hwnd: isize, index: i32) -> i32;
    }
    const GWL_STYLE: i32 = -16;
    const WS_CAPTION: i32 = 0x00C0_0000;
    unsafe { GetWindowLongW(GetForegroundWindow(), GWL_STYLE) & WS_CAPTION == WS_CAPTION }
}

/// Monitor do jogo (x, y, largura, altura, tela cheia?). Só troca quando um jogo (ou outro app em
/// tela cheia de prioridade igual ou maior) aparece: alternar para o navegador em outra tela não
/// leva o overlay junto. Desligar e ligar o overlay escolhe a tela de novo.
#[cfg(target_os = "windows")]
fn anchored_monitor_rect(win: &tauri::WebviewWindow) -> Option<(i32, i32, i32, i32, bool)> {
    let foreground = foreground_monitor_rect();
    // try_lock: algumas chamadas já podem estar com a configuração travada.
    let state = win.app_handle().state::<GamingStudioState>();
    let (enabled, monitored_games) = match state.config.try_lock() {
        Ok(c) => (
            c.overlay.enabled,
            c.monitored_games
                .iter()
                .map(|g| g.exe_name.to_ascii_lowercase())
                .collect::<Vec<_>>(),
        ),
        Err(_) => (false, Vec::new()),
    };

    // Consultar ANTES de travar: a lista de monitores depende da thread principal, que também
    // pode estar esperando este mesmo cadeado (evita travamento).
    let monitors = win.available_monitors();

    let Ok(mut anchor) = OVERLAY_ANCHOR.lock() else {
        return foreground;
    };

    // Monitor desconectado desde que foi escolhido: esquece.
    if let (Some(a), Ok(list)) = (*anchor, monitors) {
        if !list
            .iter()
            .any(|m| m.position().x == a.rect.0 && m.position().y == a.rect.1)
        {
            *anchor = None;
        }
    }

    // Com o overlay desligado (estacionado) nada é memorizado.
    if enabled {
        if let Some((x, y, w, h, covers)) = foreground {
            let (pid, exe) = get_foreground_pid_and_name();
            let exe = exe.unwrap_or_default().to_ascii_lowercase();
            let strength = if pid == 0 || pid == std::process::id() {
                0
            } else if monitored_games.iter().any(|g| *g == exe) {
                2
            } else if covers
                && !foreground_has_caption()
                && !NOT_GAME_PROCESSES.contains(&exe.as_str())
            {
                // Janela comum maximizada tem barra de título; jogo em tela cheia não.
                1
            } else {
                0
            };
            let replace = match *anchor {
                None => true,
                // Só troca por um candidato mais forte, pelo próprio jogo (se mudar de tela) ou
                // quando o jogo anterior já fechou.
                Some(a) => {
                    strength > 0
                        && (strength > a.strength
                            || pid == a.pid
                            || (a.pid != 0 && !process_is_alive(a.pid)))
                }
            };
            if replace {
                *anchor = Some(OverlayAnchor {
                    rect: (x, y, w, h),
                    fullscreen: covers,
                    strength,
                    pid,
                });
            }
        }
    }

    match *anchor {
        Some(a) => Some((a.rect.0, a.rect.1, a.rect.2, a.rect.3, a.fullscreen)),
        None => foreground,
    }
}

fn overlay_target_monitor(win: &tauri::WebviewWindow) -> Option<OverlayMonitor> {
    #[cfg(target_os = "windows")]
    if let Some((x, y, w, h, fullscreen)) = anchored_monitor_rect(win) {
        let scale = win
            .available_monitors()
            .ok()
            .and_then(|list| {
                list.into_iter()
                    .find(|m| m.position().x == x && m.position().y == y)
                    .map(|m| m.scale_factor())
            })
            .or_else(|| win.scale_factor().ok())
            .unwrap_or(1.0);
        return Some(OverlayMonitor { x, y, w, h, scale, fullscreen });
    }
    let mon = win
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| win.current_monitor().ok().flatten())?;
    Some(OverlayMonitor {
        x: mon.position().x,
        y: mon.position().y,
        w: mon.size().width as i32,
        h: mon.size().height as i32,
        scale: mon.scale_factor(),
        fullscreen: false,
    })
}

/// Canto da tela em pixels físicos para a janela do overlay (pw × ph físicos).
fn overlay_origin(m: &OverlayMonitor, position: &str, pw: i32, ph: i32) -> (i32, i32) {
    let margin = (18.0 * m.scale).round() as i32;
    // Em tela cheia não existe barra de tarefas: não reserva espaço extra embaixo.
    let bottom_pad = if m.fullscreen {
        margin
    } else {
        (58.0 * m.scale).round() as i32
    };
    match position {
        "top-center" => (m.x + (m.w - pw) / 2, m.y + margin),
        "top-right" => (m.x + m.w - pw - margin, m.y + margin),
        "bottom-left" => (m.x + margin, m.y + m.h - ph - bottom_pad),
        "bottom-right" => (m.x + m.w - pw - margin, m.y + m.h - ph - bottom_pad),
        _ => (m.x + margin, m.y + margin), // top-left
    }
}

fn position_gaming_overlay(ov: &tauri::WebviewWindow, cfg: &GamingOverlayConfig, w: f64, h: f64) {
    if let Some(m) = overlay_target_monitor(ov) {
        let pw = (w * m.scale).round() as i32;
        let ph = (h * m.scale).round() as i32;
        let (x, y) = overlay_origin(&m, cfg.position.as_str(), pw, ph);
        let _ = ov.set_position(PhysicalPosition::new(x, y));
    }
}

/// Há um jogo Direct3D em tela cheia EXCLUSIVA em primeiro plano? Nesse modo o Windows minimiza
/// o jogo assim que qualquer outra janela aparece por cima, então o overlay não pode ser mostrado.
#[cfg(target_os = "windows")]
fn exclusive_fullscreen_active() -> bool {
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn SHQueryUserNotificationState(state: *mut i32) -> i32;
    }
    const QUNS_RUNNING_D3D_FULL_SCREEN: i32 = 3;
    let mut state: i32 = 0;
    let hr = unsafe { SHQueryUserNotificationState(&mut state) };
    LAST_QUNS_STATE.store(if hr == 0 { state } else { -1 }, Ordering::Relaxed);
    hr == 0 && state == QUNS_RUNNING_D3D_FULL_SCREEN
}

/// Último valor de `SHQueryUserNotificationState` (2 = app em tela cheia, 3 = Direct3D exclusivo).
static LAST_QUNS_STATE: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(0);

#[cfg(not(target_os = "windows"))]
fn exclusive_fullscreen_active() -> bool {
    false
}

/// Verdadeiro enquanto o overlay está escondido por causa de um jogo em tela cheia exclusiva.
static OVERLAY_HIDDEN_BY_EXCLUSIVE: AtomicBool = AtomicBool::new(false);

/// Diário do overlay em `%APPDATA%\WhaleRocket\overlay.log` (limitado a ~200 KB), para entender
/// o que acontece dentro de um jogo sem precisar reproduzir aqui.
fn overlay_log(msg: &str) {
    let Some(path) = gaming_config_path().map(|p| p.with_file_name("overlay.log")) else {
        return;
    };
    if std::fs::metadata(&path).map(|m| m.len() > 200_000).unwrap_or(false) {
        let _ = std::fs::remove_file(&path);
    }
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "[{}] {}", now_epoch_ms(), msg);
    }
}

#[cfg(target_os = "windows")]
fn foreground_hwnd_value() -> isize {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetForegroundWindow() -> isize;
    }
    unsafe { GetForegroundWindow() }
}

/// Posição "estacionada": a janela do overlay continua existindo e visível para o Windows, só
/// que fora de qualquer monitor. Uma janela NOVA aparecendo sobre um jogo em tela cheia faz o
/// Windows minimizar o jogo; uma janela que já existia e apenas se move, não.
const OVERLAY_PARK: i32 = -32000;

/// Move o overlay (sem ativar, sempre topmost) e garante que ele esteja "visível" ao Windows.
#[cfg(target_os = "windows")]
fn place_overlay_hwnd(win: &tauri::WebviewWindow, x: i32, y: i32) {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn IsWindowVisible(hwnd: isize) -> i32;
        fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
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
    if let Ok(hwnd) = win.hwnd() {
        let h = hwnd.0 as isize;
        unsafe {
            if IsWindowVisible(h) == 0 {
                let _ = ShowWindow(h, 4); // SW_SHOWNOACTIVATE
            }
            // HWND_TOPMOST; SWP_NOSIZE | SWP_NOACTIVATE
            let _ = SetWindowPos(h, -1, x, y, 0, 0, 0x0001 | 0x0010);
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn place_overlay_hwnd(win: &tauri::WebviewWindow, x: i32, y: i32) {
    let _ = win.set_position(PhysicalPosition::new(x, y));
}

/// "Desliga" o overlay sem destruir nem esconder a janela: só a leva para fora da tela.
fn park_overlay(win: &tauri::WebviewWindow) {
    place_overlay_hwnd(win, OVERLAY_PARK, OVERLAY_PARK);
}

/// Coloca o overlay no canto configurado (sem ativar nem tirar o foco do jogo). Se o jogo estiver
/// em tela cheia exclusiva, mantém estacionado e avisa a interface.
fn place_overlay_no_activate(
    app: &tauri::AppHandle,
    win: &tauri::WebviewWindow,
    ov_cfg: &GamingOverlayConfig,
) {
    let blocked = exclusive_fullscreen_active();
    let was_blocked = OVERLAY_HIDDEN_BY_EXCLUSIVE.swap(blocked, Ordering::Relaxed);
    if blocked != was_blocked {
        let _ = app.emit("wr-gaming-overlay-blocked", blocked);
    }
    #[cfg(target_os = "windows")]
    let fg_before = foreground_hwnd_value();
    let (x, y) = if blocked {
        (OVERLAY_PARK, OVERLAY_PARK)
    } else if let (Some(m), Ok(size)) = (overlay_target_monitor(win), win.outer_size()) {
        overlay_origin(&m, ov_cfg.position.as_str(), size.width as i32, size.height as i32)
    } else {
        (OVERLAY_PARK, OVERLAY_PARK)
    };
    place_overlay_hwnd(win, x, y);
    #[cfg(target_os = "windows")]
    {
        let (_, fg_exe) = get_foreground_pid_and_name();
        overlay_log(&format!(
            "posicionar overlay em ({}, {}): estado_tela_cheia={} bloqueado={} primeiro_plano={:?} \
             foco_mudou={}",
            x,
            y,
            LAST_QUNS_STATE.load(Ordering::Relaxed),
            blocked,
            fg_exe,
            fg_before != foreground_hwnd_value()
        ));
    }
}

/// Mantém o overlay acima de jogos em tela cheia/sem bordas e no monitor do jogo,
/// sem `SWP_SHOWWINDOW` nem reconfigurar estilos (evita piscar).
#[cfg(target_os = "windows")]
fn refresh_overlay_topmost(app: &tauri::AppHandle, ov: &tauri::WebviewWindow, cfg: &GamingOverlayConfig) {
    // Entrou/saiu de um jogo em tela cheia exclusiva: estaciona/devolve o overlay sem ativar nada.
    let blocked = exclusive_fullscreen_active();
    if blocked != OVERLAY_HIDDEN_BY_EXCLUSIVE.load(Ordering::Relaxed) {
        place_overlay_no_activate(app, ov, cfg);
    }
    if blocked {
        return;
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn IsWindowVisible(hwnd: isize) -> i32;
        fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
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
    const HWND_TOPMOST: isize = -1;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;

    let Ok(hwnd) = ov.hwnd() else { return };
    let h = hwnd.0 as isize;

    let mut flags = SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOMOVE;
    let (mut x, mut y) = (0, 0);
    if let (Some(m), Ok(size), Ok(cur)) = (
        overlay_target_monitor(ov),
        ov.outer_size(),
        ov.outer_position(),
    ) {
        let (nx, ny) = overlay_origin(&m, cfg.position.as_str(), size.width as i32, size.height as i32);
        if nx != cur.x || ny != cur.y {
            x = nx;
            y = ny;
            flags &= !SWP_NOMOVE;
        }
    }
    unsafe {
        if IsWindowVisible(h) == 0 {
            let _ = ShowWindow(h, 4); // SW_SHOWNOACTIVATE
        }
        let _ = SetWindowPos(h, HWND_TOPMOST, x, y, 0, 0, flags);
    }
}

/// Cria a janela do overlay ESCONDIDA (uma única vez) com todos os estilos "sem ativação /
/// ferramenta / topmost" já aplicados. Criar o WebView dentro de um jogo é o que mais arrisca
/// roubar o foco, por isso isso também roda no início do app (pré-aquecimento).
fn ensure_overlay_window(
    app: &tauri::AppHandle,
    ov_cfg: &GamingOverlayConfig,
) -> Result<tauri::WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window("wr-gaming-overlay") {
        return Ok(existing);
    }
    let (w, h) = overlay_dimensions(ov_cfg);
    overlay_log("criando janela do overlay (escondida)");
    let win = WebviewWindowBuilder::new(
        app,
        "wr-gaming-overlay",
        WebviewUrl::App("index.html".into()),
    )
    .title("WR Gaming Overlay")
    .inner_size(w, h)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .focused(false)
    .visible(false)
    .build()
    .map_err(|e| format!("Não foi possível abrir o WR Gaming Overlay: {}", e))?;

    let _ = win.set_ignore_cursor_events(true);
    configure_gaming_overlay_hwnd(&win, ov_cfg.hide_in_capture);
    // Nasce estacionada (fora da tela) e já visível: daqui em diante o overlay só se MOVE.
    park_overlay(&win);
    overlay_log("overlay criado e estacionado fora da tela");
    Ok(win)
}

fn sync_gaming_overlay_window(
    app: &tauri::AppHandle,
    state: &GamingStudioState,
    ov_cfg: &GamingOverlayConfig,
) -> Result<(), String> {
    if !ov_cfg.enabled {
        // Não destrói nem esconde: só estaciona fora da tela. Ligar de novo (inclusive dentro de
        // um jogo) apenas move uma janela que já existe.
        if let Some(w) = app.get_webview_window("wr-gaming-overlay") {
            park_overlay(&w);
        }
        OVERLAY_HIDDEN_BY_EXCLUSIVE.store(false, Ordering::Relaxed);
        // Ao ligar de novo, a tela do jogo é escolhida outra vez.
        #[cfg(target_os = "windows")]
        if let Ok(mut anchor) = OVERLAY_ANCHOR.lock() {
            *anchor = None;
        }
        overlay_log("overlay desligado (estacionado fora da tela)");
        // Stop ETW FPS session when neither overlay nor gaming mode is active
        let mode_active = state
            .session
            .lock()
            .map(|s| s.active)
            .unwrap_or(false);
        if !mode_active {
            stop_etw_fps_session(state);
        }
        return Ok(());
    }

    let win = ensure_overlay_window(app, ov_cfg)?;
    let _ = win.set_ignore_cursor_events(true);
    configure_gaming_overlay_hwnd(&win, ov_cfg.hide_in_capture);
    // O tamanho real vem do frontend (mede o HUD e chama `resize_gaming_overlay`). Aqui só
    // move a janela para o canto configurado, com o tamanho atual.
    place_overlay_no_activate(app, &win, ov_cfg);

    ensure_etw_fps_session(app.clone(), state);
    Ok(())
}

/* ============================================================================
 * Passive ETW DXGI Frame Presentation Monitor (100% Anti-Cheat Safe, Zero DLL)
 * ========================================================================== */

#[cfg(target_os = "windows")]
fn get_foreground_pid_and_name() -> (u32, Option<String>) {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetForegroundWindow() -> isize;
        fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
        fn QueryFullProcessImageNameW(
            h_process: isize,
            dw_flags: u32,
            lp_exe_name: *mut u16,
            lpdw_size: *mut u32,
        ) -> i32;
        fn CloseHandle(h_object: isize) -> i32;
    }
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;

    let fg = unsafe { GetForegroundWindow() };
    if fg == 0 {
        return (0, None);
    }
    let mut pid: u32 = 0;
    unsafe { GetWindowThreadProcessId(fg, &mut pid) };
    if pid == 0 {
        return (0, None);
    }

    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle == 0 {
        return (pid, None);
    }
    let mut buf = [0u16; 520];
    let mut len = buf.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut len) };
    unsafe { CloseHandle(handle) };
    if ok != 0 && len > 0 {
        let full = String::from_utf16_lossy(&buf[..len as usize]);
        let exe = PathBuf::from(full)
            .file_name()
            .and_then(|s| s.to_str())
            .map(|s| s.to_string());
        return (pid, exe);
    }
    (pid, None)
}

#[cfg(not(target_os = "windows"))]
fn get_foreground_pid_and_name() -> (u32, Option<String>) {
    (0, None)
}

static ETW_FRAME_STORE: std::sync::OnceLock<Mutex<EtwFrameAccumulator>> = std::sync::OnceLock::new();
static ETW_SESSION_ACTIVE: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "windows")]
fn query_qpc_frequency() -> f64 {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn QueryPerformanceFrequency(lp_frequency: *mut i64) -> i32;
    }
    let mut freq: i64 = 0;
    unsafe {
        if QueryPerformanceFrequency(&mut freq) != 0 && freq > 0 {
            return freq as f64;
        }
    }
    10_000_000.0
}

#[cfg(not(target_os = "windows"))]
fn query_qpc_frequency() -> f64 {
    10_000_000.0
}

#[cfg(target_os = "windows")]
fn get_process_exe_name_by_pid(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
        fn QueryFullProcessImageNameW(
            h_process: isize,
            dw_flags: u32,
            lp_exe_name: *mut u16,
            lpdw_size: *mut u32,
        ) -> i32;
        fn CloseHandle(h_object: isize) -> i32;
    }
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle == 0 {
            return None;
        }
        let mut buf = [0u16; 520];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut len);
        CloseHandle(handle);
        if ok != 0 && len > 0 {
            let full = String::from_utf16_lossy(&buf[..len as usize]);
            return PathBuf::from(full)
                .file_name()
                .and_then(|s| s.to_str())
                .map(|s| s.to_string());
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn get_process_exe_name_by_pid(_pid: u32) -> Option<String> {
    None
}

fn is_system_shell_process(exe_name: &str) -> bool {
    matches!(
        exe_name.to_ascii_lowercase().as_str(),
        "dwm.exe"
            | "explorer.exe"
            | "csrss.exe"
            | "whalerocket.exe"
            | "whale rocket suite.exe"
            | "searchhost.exe"
            | "shellexperiencehost.exe"
            | "startmenuexperiencehost.exe"
            | "textinputhost.exe"
            | "applicationframehost.exe"
            | "lockapp.exe"
            | "systemsettings.exe"
            | "msedgewebview2.exe"
    )
}

struct PidFrameBucket {
    /// Hardware QPC timestamp (from ETW EventHeader.TimeStamp) of the last Present event
    last_qpc: Option<i64>,
    /// QPC timestamps of recent Present events (for exact 1-second sliding-window FPS like RTSS/PresentMon)
    recent_qpc: VecDeque<i64>,
    /// Exact inter-frame deltas in ms computed from hardware QPC timestamps (immune to ETW buffer batching!)
    recent_ms: VecDeque<f32>,
    all_ms: VecDeque<f32>,
    last_event_at: Instant,
    last_primary_at: Option<Instant>,
    exe_name: Option<String>,
    exe_checked: bool,
}

impl PidFrameBucket {
    fn new(now: Instant, qpc: i64, is_primary: bool) -> Self {
        let mut recent_qpc = VecDeque::with_capacity(300);
        if qpc > 0 {
            recent_qpc.push_back(qpc);
        }
        Self {
            last_qpc: if qpc > 0 { Some(qpc) } else { None },
            recent_qpc,
            recent_ms: VecDeque::with_capacity(180),
            all_ms: VecDeque::with_capacity(600),
            last_event_at: now,
            last_primary_at: if is_primary { Some(now) } else { None },
            exe_name: None,
            exe_checked: false,
        }
    }

    fn push_present(&mut self, now: Instant, qpc: i64, qpc_freq: f64, is_primary: bool) {
        if is_primary {
            self.last_primary_at = Some(now);
        } else if let Some(lp) = self.last_primary_at {
            // Avoid double-counting when both DXGI/D3D9 and DxgKrnl fire for the same PID
            if now.duration_since(lp).as_millis() < 800 {
                return;
            }
        }
        self.last_event_at = now;

        if qpc <= 0 {
            return;
        }

        if let Some(prev_qpc) = self.last_qpc {
            if qpc > prev_qpc {
                let dt_ms = ((qpc - prev_qpc) as f64 * 1000.0 / qpc_freq) as f32;
                // Accept 0.3ms (~3300 FPS) to 250ms (4 FPS); ignore duplicate sub-0.3ms kernel sub-events
                if (0.3..=250.0).contains(&dt_ms) {
                    if self.recent_ms.len() >= 180 {
                        self.recent_ms.pop_front();
                    }
                    self.recent_ms.push_back(dt_ms);
                    if self.all_ms.len() >= 600 {
                        self.all_ms.pop_front();
                    }
                    self.all_ms.push_back(dt_ms);
                    self.recent_qpc.push_back(qpc);
                    self.last_qpc = Some(qpc);
                } else if dt_ms > 250.0 {
                    // Gap after pause/loading screen — reset reference QPC cleanly
                    self.last_qpc = Some(qpc);
                    self.recent_qpc.push_back(qpc);
                }
            }
        } else {
            self.last_qpc = Some(qpc);
            self.recent_qpc.push_back(qpc);
        }

        // Keep only last 0.40s of QPC timestamps for near-instantaneous RTSS-like FPS response
        let window_ticks = (qpc_freq * 0.40) as i64;
        while let Some(&front) = self.recent_qpc.front() {
            if qpc.saturating_sub(front) > window_ticks {
                self.recent_qpc.pop_front();
            } else {
                break;
            }
        }
    }
}

struct EtwFrameAccumulator {
    my_pid: u32,
    qpc_freq: f64,
    buckets: std::collections::HashMap<u32, PidFrameBucket>,
    last_gc: Instant,
}

impl EtwFrameAccumulator {
    fn new() -> Self {
        Self {
            my_pid: std::process::id(),
            qpc_freq: query_qpc_frequency(),
            buckets: std::collections::HashMap::new(),
            last_gc: Instant::now(),
        }
    }

    fn record_present(&mut self, pid: u32, qpc_timestamp: i64, is_primary: bool) {
        if pid == 0 || pid == self.my_pid {
            return;
        }
        let now = Instant::now();
        let freq = self.qpc_freq;
        if let Some(bucket) = self.buckets.get_mut(&pid) {
            bucket.push_present(now, qpc_timestamp, freq, is_primary);
        } else {
            self.buckets
                .insert(pid, PidFrameBucket::new(now, qpc_timestamp, is_primary));
        }

        if self.last_gc.elapsed().as_secs() >= 4 {
            self.buckets.retain(|_, b| b.last_event_at.elapsed().as_secs() < 5);
            self.last_gc = now;
        }
    }

    fn compute_snapshot(&mut self, fg_pid: u32, fg_exe: Option<String>, etw_active: bool) -> FpsMetricsSnapshot {
        // Resolve exe names lazily for active buckets so we never pick dwm.exe / shell processes
        for (&pid, bucket) in self.buckets.iter_mut() {
            if !bucket.exe_checked {
                bucket.exe_name = get_process_exe_name_by_pid(pid);
                bucket.exe_checked = true;
            }
        }

        let fg_is_shell = fg_exe
            .as_deref()
            .map(is_system_shell_process)
            .unwrap_or(false);

        // 1. Strictly prefer the foreground window's PID when it is actively presenting frames
        let chosen_pid = if fg_pid != 0
            && fg_pid != self.my_pid
            && !fg_is_shell
            && self
                .buckets
                .get(&fg_pid)
                .map(|b| !b.recent_ms.is_empty() && b.last_event_at.elapsed().as_millis() <= 2000)
                .unwrap_or(false)
        {
            Some(fg_pid)
        } else {
            // 2. Fallback only to real non-system processes (never dwm.exe / explorer.exe / webview2!)
            self.buckets
                .iter()
                .filter(|(pid, b)| {
                    **pid != self.my_pid
                        && b.recent_ms.len() >= 4
                        && b.last_event_at.elapsed().as_millis() <= 2000
                        && !b
                            .exe_name
                            .as_deref()
                            .map(is_system_shell_process)
                            .unwrap_or(true)
                })
                .max_by_key(|(_, b)| b.recent_qpc.len())
                .map(|(pid, _)| *pid)
        };

        let Some(pid) = chosen_pid else {
            return FpsMetricsSnapshot {
                foreground_exe: fg_exe,
                etw_active,
                ..Default::default()
            };
        };

        let Some(bucket) = self.buckets.get(&pid) else {
            return FpsMetricsSnapshot {
                foreground_exe: fg_exe,
                etw_active,
                ..Default::default()
            };
        };

        // RTSS / PresentMon style FPS: exact frame count over the QPC window span
        let fps = if bucket.recent_qpc.len() >= 2 {
            let first = *bucket.recent_qpc.front().unwrap();
            let last = *bucket.recent_qpc.back().unwrap();
            let span_secs = (last - first) as f64 / self.qpc_freq;
            if span_secs > 0.05 {
                (((bucket.recent_qpc.len() - 1) as f64 / span_secs) as f32).min(999.0)
            } else {
                let avg = bucket.recent_ms.iter().sum::<f32>() / bucket.recent_ms.len() as f32;
                if avg > 0.1 { (1000.0 / avg).min(999.0) } else { 0.0 }
            }
        } else {
            let avg = bucket.recent_ms.iter().sum::<f32>() / bucket.recent_ms.len().max(1) as f32;
            if avg > 0.1 { (1000.0 / avg).min(999.0) } else { 0.0 }
        };

        let all_sum: f32 = bucket.all_ms.iter().sum();
        let avg_fps = if !bucket.all_ms.is_empty() && all_sum > 0.1 {
            (1000.0 / (all_sum / bucket.all_ms.len() as f32)).min(999.0)
        } else {
            fps
        };

        let mut sorted: Vec<f32> = bucket.all_ms.iter().copied().collect();
        sorted.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));

        let n1 = ((sorted.len() as f32 * 0.01).ceil() as usize).max(1);
        let avg_worst_1 = sorted.iter().take(n1).sum::<f32>() / n1 as f32;
        let one_pct_low = if avg_worst_1 > 0.1 {
            (1000.0 / avg_worst_1).min(fps)
        } else {
            fps
        };

        let n01 = ((sorted.len() as f32 * 0.001).ceil() as usize).max(1);
        let avg_worst_01 = sorted.iter().take(n01).sum::<f32>() / n01 as f32;
        let zero_one_pct_low = if avg_worst_01 > 0.1 {
            (1000.0 / avg_worst_01).min(one_pct_low)
        } else {
            one_pct_low
        };

        let avg_recent_ms = if fps > 0.1 { 1000.0 / fps } else { 0.0 };
        let frametime_ms = *bucket.recent_ms.back().unwrap_or(&avg_recent_ms);
        let history_len = bucket.recent_ms.len();
        let skip = history_len.saturating_sub(36);
        let frametime_history: Vec<f32> = bucket.recent_ms.iter().skip(skip).copied().collect();

        let effective_exe = if pid == fg_pid {
            fg_exe
        } else {
            bucket.exe_name.clone().or(fg_exe)
        };

        FpsMetricsSnapshot {
            fps,
            avg_fps,
            one_pct_low,
            zero_one_pct_low,
            frametime_ms,
            frametime_history,
            foreground_exe: effective_exe,
            etw_active,
        }
    }
}

#[cfg(target_os = "windows")]
fn run_dxgi_etw_listener(running: Arc<AtomicBool>) {
    use std::ffi::c_void;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    #[repr(C)]
    struct WnodeHeader {
        buffer_size: u32,
        provider_id: u32,
        historical_context: u64,
        timestamp: i64,
        guid: Guid,
        client_context: u32,
        flags: u32,
    }

    #[repr(C)]
    struct EventTraceProperties {
        wnode: WnodeHeader,
        buffer_size: u32,
        minimum_buffers: u32,
        maximum_buffers: u32,
        maximum_file_size: u32,
        log_file_mode: u32,
        flush_timer: u32,
        enable_flags: u32,
        age_limit: i32,
        number_of_buffers: u32,
        free_buffers: u32,
        events_lost: u32,
        buffers_written: u32,
        log_buffers_lost: u32,
        real_time_buffers_lost: u32,
        logger_thread_id: isize,
        log_file_name_offset: u32,
        logger_name_offset: u32,
    }

    #[repr(C)]
    struct EventHeader {
        size: u16,
        header_type: u16,
        flags: u16,
        event_property: u16,
        thread_id: u32,
        process_id: u32,
        timestamp: i64,
        provider_id: Guid,
        event_descriptor_id: u16,
        event_descriptor_version: u8,
        event_descriptor_channel: u8,
        event_descriptor_level: u8,
        event_descriptor_opcode: u8,
        event_descriptor_task: u16,
        event_descriptor_keyword: u64,
        kernel_time: u32,
        user_time: u32,
        activity_id: Guid,
    }

    #[repr(C)]
    struct EventRecord {
        event_header: EventHeader,
    }

    #[repr(C)]
    struct EventTraceLogfileW {
        log_file_name: *mut u16,
        logger_name: *mut u16,
        current_time: i64,
        buffers_read: u32,
        mode: u32,
        // Exact x64 Windows SDK sizes: EVENT_TRACE = 88 bytes, TRACE_LOGFILE_HEADER = 280 bytes
        current_event_pad: [u8; 88],
        logfile_header_pad: [u8; 280],
        buffer_callback: Option<unsafe extern "system" fn(*mut c_void) -> u32>,
        buffer_size: u32,
        filled: u32,
        events_lost: u32,
        event_record_callback: Option<unsafe extern "system" fn(*mut EventRecord)>,
        is_kernel_trace: u32,
        context: *mut c_void,
    }

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn StartTraceW(
            trace_handle: *mut u64,
            instance_name: *const u16,
            properties: *mut EventTraceProperties,
        ) -> u32;
        fn ControlTraceW(
            trace_handle: u64,
            instance_name: *const u16,
            properties: *mut EventTraceProperties,
            control_code: u32,
        ) -> u32;
        fn EnableTraceEx2(
            trace_handle: u64,
            provider_id: *const Guid,
            control_code: u32,
            level: u8,
            match_any_keyword: u64,
            match_all_keyword: u64,
            timeout: u32,
            enable_parameters: *const c_void,
        ) -> u32;
        fn OpenTraceW(logfile: *mut EventTraceLogfileW) -> u64;
        fn ProcessTrace(
            handle_array: *const u64,
            handle_count: u32,
            start_time: *const i64,
            end_time: *const i64,
        ) -> u32;
        fn CloseTrace(trace_handle: u64) -> u32;
    }

    // Microsoft-Windows-DXGI {CA11C036-0102-4A2D-A6AD-F03CFED5D3C9}
    const DXGI_GUID: Guid = Guid {
        data1: 0xCA11C036,
        data2: 0x0102,
        data3: 0x4A2D,
        data4: [0xA6, 0xAD, 0xF0, 0x3C, 0xFE, 0xD5, 0xD3, 0xC9],
    };

    // Microsoft-Windows-D3D9 {783ACA0A-790E-4D7F-8451-AA850511C6B9}
    const D3D9_GUID: Guid = Guid {
        data1: 0x783ACA0A,
        data2: 0x790E,
        data3: 0x4D7F,
        data4: [0x84, 0x51, 0xAA, 0x85, 0x05, 0x11, 0xC6, 0xB9],
    };

    // Microsoft-Windows-DxgKrnl {802EC45A-1E99-4B83-9920-87C98277BA9D}
    // Universal PresentMon kernel provider — captures DX9/DX10/DX11/DX12/Vulkan/OpenGL!
    const DXGKRNL_GUID: Guid = Guid {
        data1: 0x802EC45A,
        data2: 0x1E99,
        data3: 0x4B83,
        data4: [0x99, 0x20, 0x87, 0xC9, 0x82, 0x77, 0xBA, 0x9D],
    };

    const WNODE_FLAG_TRACED_GUID: u32 = 0x0002_0000;
    const EVENT_TRACE_REAL_TIME_MODE: u32 = 0x0000_0100;
    const PROCESS_TRACE_MODE_REAL_TIME: u32 = 0x0000_0100;
    const PROCESS_TRACE_MODE_EVENT_RECORD: u32 = 0x1000_0000;
    const EVENT_CONTROL_CODE_ENABLE_PROVIDER: u32 = 1;
    const EVENT_TRACE_CONTROL_STOP: u32 = 1;

    unsafe extern "system" fn on_etw_event(record: *mut EventRecord) {
        if record.is_null() {
            return;
        }
        let rec = unsafe { &*record };
        let prov_d1 = rec.event_header.provider_id.data1;
        let eid = rec.event_header.event_descriptor_id;
        // Primary user-mode providers:
        //   DXGI Present start events: 42 (Present), 45 (MPO), 54 (Present1), 55 (MPO1), 56 (MPO2), 60 (MPO3)
        //   D3D9 Present start event: 1 (Present)
        let is_primary = (prov_d1 == 0xCA11C036
            && matches!(eid, 42 | 45 | 54 | 55 | 56 | 60))
            || (prov_d1 == 0x783ACA0A && eid == 1);
        // Universal kernel fallback (Vulkan, OpenGL, DX12 Flip/MPO):
        //   DxgKrnl PresentHistoryDetailed_Start (184) / Present_Start (172)
        let is_kernel_fallback = prov_d1 == 0x802EC45A && (eid == 184 || eid == 172);

        if is_primary || is_kernel_fallback {
            if let Some(store) = ETW_FRAME_STORE.get() {
                if let Ok(mut acc) = store.lock() {
                    acc.record_present(
                        rec.event_header.process_id,
                        rec.event_header.timestamp,
                        is_primary,
                    );
                }
            }
        }
    }

    let mut session_name: Vec<u16> = "WhaleRocketGamingETW\0".encode_utf16().collect();
    let props_size = std::mem::size_of::<EventTraceProperties>() + 512;
    let mut props_buf = vec![0u8; props_size];
    let props = props_buf.as_mut_ptr() as *mut EventTraceProperties;

    while running.load(Ordering::Relaxed) {
        unsafe {
            props_buf.fill(0);
            (*props).wnode.buffer_size = props_size as u32;
            (*props).wnode.flags = WNODE_FLAG_TRACED_GUID;
            (*props).wnode.client_context = 1; // QPC
            (*props).log_file_mode = EVENT_TRACE_REAL_TIME_MODE;
            (*props).flush_timer = 1;
            (*props).logger_name_offset = std::mem::size_of::<EventTraceProperties>() as u32;

            // Clean up any leftover session with same name first
            let _ = ControlTraceW(0, session_name.as_ptr(), props, EVENT_TRACE_CONTROL_STOP);

            // Re-init after stop
            props_buf.fill(0);
            (*props).wnode.buffer_size = props_size as u32;
            (*props).wnode.flags = WNODE_FLAG_TRACED_GUID;
            (*props).wnode.client_context = 1; // Hardware QPC timestamps in EventHeader.TimeStamp
            (*props).buffer_size = 16; // 16 KB ultra-low-latency real-time buffers (faster flush)
            (*props).minimum_buffers = 2;
            (*props).maximum_buffers = 8;
            (*props).log_file_mode = EVENT_TRACE_REAL_TIME_MODE;
            (*props).flush_timer = 1;
            (*props).logger_name_offset = std::mem::size_of::<EventTraceProperties>() as u32;

            let mut trace_handle: u64 = 0;
            let status = StartTraceW(&mut trace_handle, session_name.as_ptr(), props);
            if status != 0 || trace_handle == 0 {
                ETW_SESSION_ACTIVE.store(false, Ordering::Relaxed);
                std::thread::sleep(std::time::Duration::from_secs(3));
                continue;
            }

            let _ = EnableTraceEx2(
                trace_handle,
                &DXGI_GUID,
                EVENT_CONTROL_CODE_ENABLE_PROVIDER,
                4, // TRACE_LEVEL_INFORMATION
                0xFFFFFFFFFFFFFFFF,
                0,
                0,
                std::ptr::null(),
            );
            let _ = EnableTraceEx2(
                trace_handle,
                &D3D9_GUID,
                EVENT_CONTROL_CODE_ENABLE_PROVIDER,
                4, // TRACE_LEVEL_INFORMATION
                0xFFFFFFFFFFFFFFFF,
                0,
                0,
                std::ptr::null(),
            );
            // Keyword 0x40 (KEYWORD_BASE) on DxgKrnl keeps CPU overhead near zero while capturing all Presents
            let _ = EnableTraceEx2(
                trace_handle,
                &DXGKRNL_GUID,
                EVENT_CONTROL_CODE_ENABLE_PROVIDER,
                4, // TRACE_LEVEL_INFORMATION
                0x40,
                0,
                0,
                std::ptr::null(),
            );

            let mut logfile: EventTraceLogfileW = std::mem::zeroed();
            logfile.logger_name = session_name.as_mut_ptr();
            logfile.mode = PROCESS_TRACE_MODE_REAL_TIME | PROCESS_TRACE_MODE_EVENT_RECORD;
            logfile.event_record_callback = Some(on_etw_event);

            let open_handle = OpenTraceW(&mut logfile);
            if open_handle != u64::MAX && open_handle != 0 {
                ETW_SESSION_ACTIVE.store(true, Ordering::Relaxed);
                let stop_flag = Arc::clone(&running);
                let session_name_stop = session_name.clone();
                std::thread::spawn(move || {
                    while stop_flag.load(Ordering::Relaxed) {
                        std::thread::sleep(std::time::Duration::from_millis(250));
                    }
                    let mut stop_buf = vec![0u8; props_size];
                    let sp = stop_buf.as_mut_ptr() as *mut EventTraceProperties;
                    (*sp).wnode.buffer_size = props_size as u32;
                    (*sp).logger_name_offset = std::mem::size_of::<EventTraceProperties>() as u32;
                    let _ = ControlTraceW(0, session_name_stop.as_ptr(), sp, EVENT_TRACE_CONTROL_STOP);
                    let _ = CloseTrace(open_handle);
                });

                let _ = ProcessTrace(&open_handle, 1, std::ptr::null(), std::ptr::null());
                let _ = CloseTrace(open_handle);
            }

            let _ = ControlTraceW(trace_handle, session_name.as_ptr(), props, EVENT_TRACE_CONTROL_STOP);
        }
        ETW_SESSION_ACTIVE.store(false, Ordering::Relaxed);
        if running.load(Ordering::Relaxed) {
            std::thread::sleep(std::time::Duration::from_secs(2));
        }
    }
    ETW_SESSION_ACTIVE.store(false, Ordering::Relaxed);
}

fn ensure_etw_fps_session(app: tauri::AppHandle, state: &GamingStudioState) {
    let _ = ETW_FRAME_STORE.get_or_init(|| Mutex::new(EtwFrameAccumulator::new()));
    if state.etw_running.swap(true, Ordering::SeqCst) {
        return;
    }

    let running_etw = Arc::clone(&state.etw_running);
    #[cfg(target_os = "windows")]
    std::thread::spawn(move || {
        run_dxgi_etw_listener(running_etw);
    });

    // Publisher loop: emits computed FPS / 1% Low / 0.1% Low / Frametime every 100ms (10 Hz, near-instant RTSS response)
    let running_pub = Arc::clone(&state.etw_running);
    let snap_arc = Arc::clone(&state.fps_snapshot);
    let cfg_arc = Arc::clone(&state.config);
    std::thread::spawn(move || {
        while running_pub.load(Ordering::Relaxed) {
            std::thread::sleep(std::time::Duration::from_millis(100));
            let (fg_pid, fg_exe_raw) = get_foreground_pid_and_name();
            // Resolve friendly game name if foreground exe matches a monitored game
            let display_exe = match fg_exe_raw {
                Some(ref raw) => {
                    let friendly = cfg_arc.lock().ok().and_then(|c| {
                        c.monitored_games
                            .iter()
                            .find(|g| g.exe_name.eq_ignore_ascii_case(raw))
                            .map(|g| g.name.clone())
                    });
                    friendly.or_else(|| Some(raw.clone()))
                }
                None => None,
            };
            let etw_ok = ETW_SESSION_ACTIVE.load(Ordering::Relaxed);
            let snap = if let Some(store) = ETW_FRAME_STORE.get() {
                if let Ok(mut acc) = store.lock() {
                    acc.compute_snapshot(fg_pid, display_exe, etw_ok)
                } else {
                    FpsMetricsSnapshot::default()
                }
            } else {
                FpsMetricsSnapshot::default()
            };

            if let Ok(mut g) = snap_arc.lock() {
                *g = snap.clone();
            }

            // A janela do overlay pode existir escondida (pré-aquecida): só publica e reafirma o
            // topo quando o overlay está realmente ligado.
            let overlay_on = cfg_arc.lock().map(|c| c.overlay.enabled).unwrap_or(false);
            if let Some(ov) = app
                .get_webview_window("wr-gaming-overlay")
                .filter(|_| overlay_on)
            {
                let _ = ov.emit("wr-gaming-fps", &snap);
                // Re-assert HWND_TOPMOST periodically so fullscreen borderless games (e.g. Valorant, CS2)
                // never bury the click-through overlay when gaining focus or after Alt+Tab.
                #[cfg(target_os = "windows")]
                {
                    static TOPMOST_TICK: std::sync::atomic::AtomicU32 =
                        std::sync::atomic::AtomicU32::new(0);
                    let tick = TOPMOST_TICK.fetch_add(1, Ordering::Relaxed);
                    if tick % 5 == 0 {
                        let ov_cfg = cfg_arc
                            .lock()
                            .map(|c| c.overlay.clone())
                            .unwrap_or_default();
                        refresh_overlay_topmost(&app, &ov, &ov_cfg);
                    }
                }
            }
            if let Some(main_w) = app.get_webview_window("main") {
                let _ = main_w.emit("wr-gaming-fps", &snap);
            }
        }
    });
}

fn stop_etw_fps_session(state: &GamingStudioState) {
    state.etw_running.store(false, Ordering::Relaxed);
}

/* ============================================================================
 * Reversible Game Boost Engine (Power Plan, RAM, MMCSS, Notifications, Services)
 * ========================================================================== */

fn run_hidden_cmd(program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program)
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    Some(String::from_utf8_lossy(&out.stdout).to_string())
}

fn set_power_guid(guid: &str) -> bool {
    Command::new("powercfg.exe")
        .args(["/setactive", guid])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// Só para desfazer sessões de versões anteriores.
fn set_windows_toasts_enabled(enabled: bool) {
    let val = u32::from(enabled);
    let _ = tweaks::set_reversible(Hive::User, TOASTS_KEY, TOASTS_VALUE, RegData::Number(val));
}

const TOASTS_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings";
const TOASTS_VALUE: &str = "NOC_GLOBAL_SETTING_TOASTS_ENABLED";

fn apply_windows_game_tweaks(disable_game_bar_capture: bool) -> Vec<RegBackup> {
    let mut done = Vec::new();
    done.extend(tweaks::set_reversible(
        Hive::User,
        r"Software\Microsoft\GameBar",
        "AutoGameModeEnabled",
        RegData::Number(1),
    ));
    if disable_game_bar_capture {
        done.extend(tweaks::set_reversible(
            Hive::User,
            r"Software\Microsoft\Windows\CurrentVersion\GameDVR",
            "AppCaptureEnabled",
            RegData::Number(0),
        ));
    }
    let mmcss = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile\Tasks\Games";
    if tweaks::key_exists(Hive::Machine, mmcss) {
        for (name, data) in [
            ("GPU Priority", RegData::Number(8)),
            ("Priority", RegData::Number(6)),
            ("Scheduling Category", RegData::Text("High".to_string())),
        ] {
            done.extend(tweaks::set_reversible(Hive::Machine, mmcss, name, data));
        }
    }
    done
}

fn pause_heavy_background_services() -> Vec<String> {
    let candidates = ["WSearch", "SysMain"];
    let mut paused = Vec::new();
    for svc in candidates {
        let check = run_hidden_cmd(
            "powershell.exe",
            &[
                "-NoProfile",
                "-Command",
                &format!("(Get-Service -Name '{}' -ErrorAction SilentlyContinue).Status", svc),
            ],
        );
        if check.as_deref().map(|s| s.trim() == "Running").unwrap_or(false) {
            let _ = run_hidden_cmd("net.exe", &["stop", svc, "/y"]);
            paused.push(svc.to_string());
        }
    }
    paused
}

fn resume_background_services(services: &[String]) {
    for svc in services {
        let _ = run_hidden_cmd("net.exe", &["start", svc]);
    }
}

#[cfg(target_os = "windows")]
fn boost_process_priority_by_name(exe_name: &str) {
    let safe = exe_name.replace('\'', "''");
    let script = format!(
        "Get-Process -ErrorAction SilentlyContinue | Where-Object {{ ($_.ProcessName + '.exe') -ieq '{}' }} | ForEach-Object {{ try {{ $_.PriorityClass = 'High' }} catch {{}} }}",
        safe
    );
    let _ = run_hidden_cmd("powershell.exe", &["-NoProfile", "-Command", &script]);
}

fn emit_gaming_sync(app: &tauri::AppHandle, cfg: &GamingStoreConfig, sess: &GamingSessionStatus) {
    for label in ["main", "wr-gaming-overlay", "tray-menu"] {
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.emit("wr-gaming-config-updated", cfg);
            let _ = w.emit("wr-gaming-session-updated", sess);
        }
    }
}

/// Duas ativações ao mesmo tempo (clique e detector) perderiam o estado anterior.
static ACTIVATING: AtomicBool = AtomicBool::new(false);

struct ActivatingGuard;

impl Drop for ActivatingGuard {
    fn drop(&mut self) {
        ACTIVATING.store(false, Ordering::SeqCst);
    }
}

pub fn activate_gaming_mode_internal(
    app: &tauri::AppHandle,
    state: &GamingStudioState,
    game_name: Option<String>,
) -> Result<GamingSessionStatus, String> {
    let cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao ler configuração WR Gaming.".to_string())?
        .clone();

    let current = state.session.lock().map(|s| s.clone()).unwrap_or_default();
    if current.active || ACTIVATING.swap(true, Ordering::SeqCst) {
        return Ok(current);
    }
    let _activating = ActivatingGuard;

    let mut applied = Vec::new();
    let mut registry: Vec<RegBackup> = Vec::new();
    let mut efficiency_apps = Vec::new();

    // 1. Energia: plano de desempenho ou, sem ele, o modo "Melhor desempenho" do Windows.
    if power_boost::begin("jogo") {
        applied.push("Energia em melhor desempenho".to_string());
    }

    // 2. Silence Windows Notifications
    if cfg.silence_notifications {
        if let Some(backup) =
            tweaks::set_reversible(Hive::User, TOASTS_KEY, TOASTS_VALUE, RegData::Number(0))
        {
            registry.push(backup);
            applied.push("Notificações do Windows silenciadas".to_string());
        }
    }

    // 4. Pause Rocket Wallpaper if running
    let mut wallpaper_paused_by_app = false;
    if cfg.pause_wallpaper {
        let wp_state = app.state::<crate::wallpaper::WallpaperStudioState>();
        if let Ok(mut wp_cfg) = wp_state.config.lock() {
            if wp_cfg.active_item_id.is_some() && !wp_cfg.paused_manually {
                wp_cfg.paused_manually = true;
                wallpaper_paused_by_app = true;
                for (label, w) in app.webview_windows() {
                    if crate::wallpaper::is_wallpaper_window(&label) {
                        let _ = w.emit("wr-wallpaper-config-updated", &*wp_cfg);
                    }
                }
                applied.push("Rocket Wallpaper pausado (0% GPU)".to_string());
            }
        }
    }

    let mut paused_services = Vec::new();
    let is_turbo_or_extreme = cfg.profile == "turbo" || cfg.profile == "extreme";

    if is_turbo_or_extreme {
        registry.extend(apply_windows_game_tweaks(cfg.disable_game_bar_capture));
        applied.push("Modo de Jogo & Prioridade GPU (MMCSS)".to_string());

        if cfg.pause_heavy_services {
            paused_services = pause_heavy_background_services();
            if !paused_services.is_empty() {
                applied.push(format!(
                    "{} serviço(s) pesado(s) pausado(s)",
                    paused_services.len()
                ));
            }
        }

        if cfg.boost_game_priority {
            if let Some(ref g) = game_name {
                #[cfg(target_os = "windows")]
                boost_process_priority_by_name(g);
                applied.push(format!("Prioridade Alta em {}", g));
            }
        }
    }

    if cfg.profile == "extreme" {
        efficiency_apps = tweaks::set_efficiency_mode_by_name(&cfg.kill_apps_in_extreme, true);
        if !efficiency_apps.is_empty() {
            applied.push(format!("{} app(s) em modo de eficiência", efficiency_apps.len()));
        }
    }

    let new_snap = RestoreSnapshot {
        paused_services,
        registry,
        efficiency_apps,
        wallpaper_paused_by_app,
        ..Default::default()
    };
    persist_restore_snapshot(&new_snap);
    if let Ok(mut r) = state.restore_snap.lock() {
        *r = Some(new_snap);
    }

    let sess = GamingSessionStatus {
        active: true,
        active_game_name: game_name,
        started_at_epoch_ms: now_epoch_ms(),
        ram_freed_mb: 0,
        applied_actions: applied,
        peak_cpu_temp: 0.0,
        peak_gpu_temp: 0.0,
    };

    if let Ok(mut guard) = state.session.lock() {
        *guard = sess.clone();
    }

    // Auto-open overlay if configured
    if cfg.auto_show_overlay_in_game && !cfg.overlay.enabled {
        let mut next_cfg = cfg.clone();
        next_cfg.overlay.enabled = true;
        let _ = sync_gaming_overlay_window(app, state, &next_cfg.overlay);
        if let Ok(mut cg) = state.config.lock() {
            *cg = next_cfg.clone();
        }
        emit_gaming_sync(app, &next_cfg, &sess);
    } else {
        ensure_etw_fps_session(app.clone(), state);
        emit_gaming_sync(app, &cfg, &sess);
    }

    Ok(sess)
}

pub fn deactivate_gaming_mode_internal(
    app: &tauri::AppHandle,
    state: &GamingStudioState,
    show_summary_toast: bool,
) -> Result<GamingSessionStatus, String> {
    let prev_sess = state
        .session
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default();

    if !prev_sess.active {
        return Ok(prev_sess);
    }

    let snap = state.restore_snap.lock().ok().and_then(|mut g| g.take());
    clear_restore_snapshot();
    if let Some(r) = snap {
        apply_restore_snapshot(&r);

        if r.wallpaper_paused_by_app {
            let wp_state = app.state::<crate::wallpaper::WallpaperStudioState>();
            if let Ok(mut wp_cfg) = wp_state.config.lock() {
                if wp_cfg.paused_manually {
                    wp_cfg.paused_manually = false;
                    for (label, w) in app.webview_windows() {
                        if crate::wallpaper::is_wallpaper_window(&label) {
                            let _ = w.emit("wr-wallpaper-config-updated", &*wp_cfg);
                        }
                    }
                }
            }
        }
    }

    power_boost::end("jogo");

    let next_sess = GamingSessionStatus::default();
    if let Ok(mut guard) = state.session.lock() {
        *guard = next_sess.clone();
    }

    let cfg = state
        .config
        .lock()
        .map(|c| c.clone())
        .unwrap_or_default();

    if !cfg.overlay.enabled {
        stop_etw_fps_session(state);
    }

    emit_gaming_sync(app, &cfg, &next_sess);

    if show_summary_toast {
        let elapsed_min = now_epoch_ms()
            .saturating_sub(prev_sess.started_at_epoch_ms)
            / 60_000;
        let dur_txt = if elapsed_min >= 60 {
            format!("{}h {}m", elapsed_min / 60, elapsed_min % 60)
        } else {
            format!("{}m", elapsed_min.max(1))
        };
        let cpu_txt = if prev_sess.peak_cpu_temp > 1.0 {
            format!(" • Pico CPU {:.0}°C", prev_sess.peak_cpu_temp)
        } else {
            String::new()
        };
        let gpu_txt = if prev_sess.peak_gpu_temp > 1.0 {
            format!(" • Pico GPU {:.0}°C", prev_sess.peak_gpu_temp)
        } else {
            String::new()
        };
        crate::show_tray_toast_public(
            app.clone(),
            &format!(
                "Modo Gamer encerrado ({}){}{} • Sistema restaurado!",
                dur_txt, cpu_txt, gpu_txt
            ),
        );
    }

    Ok(next_sess)
}

pub fn toggle_gaming_overlay_from_hotkey(app: &tauri::AppHandle) {
    let st = app.state::<GamingStudioState>();
    if let Ok(mut cfg) = st.config.lock() {
        cfg.overlay.enabled = !cfg.overlay.enabled;
        let cloned = cfg.clone();
        drop(cfg);
        if let Err(e) = persist_gaming_config(&cloned) {
            eprintln!("[wr-gaming] Falha ao salvar overlay.enabled: {}", e);
        }
        apply_gpu_preferences(&cloned);
        let _ = sync_gaming_overlay_window(app, &st, &cloned.overlay);
        let sess = st.session.lock().map(|s| s.clone()).unwrap_or_default();
        emit_gaming_sync(app, &cloned, &sess);
    }
}

pub fn cycle_gaming_overlay_layout_from_hotkey(app: &tauri::AppHandle) {
    let st = app.state::<GamingStudioState>();
    if let Ok(mut cfg) = st.config.lock() {
        cfg.overlay.layout = match cfg.overlay.layout.as_str() {
            "vertical" => "horizontal".to_string(),
            "horizontal" => "minimal".to_string(),
            _ => "vertical".to_string(),
        };
        if !cfg.overlay.enabled {
            cfg.overlay.enabled = true;
        }
        let cloned = cfg.clone();
        drop(cfg);
        if let Err(e) = persist_gaming_config(&cloned) {
            eprintln!("[wr-gaming] Falha ao salvar configuração de overlay: {}", e);
        }
        apply_gpu_preferences(&cloned);
        let _ = sync_gaming_overlay_window(app, &st, &cloned.overlay);
        let sess = st.session.lock().map(|s| s.clone()).unwrap_or_default();
        emit_gaming_sync(app, &cloned, &sess);
    }
}

pub fn cycle_gaming_overlay_position_from_hotkey(app: &tauri::AppHandle) {
    let st = app.state::<GamingStudioState>();
    if let Ok(mut cfg) = st.config.lock() {
        cfg.overlay.position = match cfg.overlay.position.as_str() {
            "top-left" => "top-right".to_string(),
            "top-right" => "bottom-right".to_string(),
            "bottom-right" => "bottom-left".to_string(),
            "bottom-left" => "top-center".to_string(),
            _ => "top-left".to_string(),
        };
        if !cfg.overlay.enabled {
            cfg.overlay.enabled = true;
        }
        let cloned = cfg.clone();
        drop(cfg);
        if let Err(e) = persist_gaming_config(&cloned) {
            eprintln!("[wr-gaming] Falha ao salvar configuração de overlay: {}", e);
        }
        apply_gpu_preferences(&cloned);
        let _ = sync_gaming_overlay_window(app, &st, &cloned.overlay);
        let sess = st.session.lock().map(|s| s.clone()).unwrap_or_default();
        emit_gaming_sync(app, &cloned, &sess);
    }
}

#[tauri::command]
pub fn resize_gaming_overlay(
    app: tauri::AppHandle,
    state: tauri::State<'_, GamingStudioState>,
    width: f64,
    height: f64,
) {
    // Limites folgados: os tamanhos XXG/XXXG deixam o HUD bem maior que antes.
    let w = width.clamp(120.0, 1800.0).ceil();
    let h = height.clamp(38.0, 1300.0).ceil();
    let ov_cfg = state
        .config
        .lock()
        .map(|g| g.overlay.clone())
        .unwrap_or_default();
    if let Some(win) = app.get_webview_window("wr-gaming-overlay") {
        // Resize directly via Win32 SetWindowPos without toggling set_resizable,
        // so WS_EX_TOPMOST and WS_EX_TRANSPARENT are NEVER lost!
        #[cfg(target_os = "windows")]
        if let (Ok(hwnd), Some(mon)) = (win.hwnd(), overlay_target_monitor(&win)) {
            #[link(name = "user32")]
            unsafe extern "system" {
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
            let pw = (w * mon.scale).round() as i32;
            let ph = (h * mon.scale).round() as i32;
            // Desligado (ou jogo em tela cheia exclusiva): só ajusta o tamanho, continua estacionado.
            let parked = !ov_cfg.enabled || OVERLAY_HIDDEN_BY_EXCLUSIVE.load(Ordering::Relaxed);
            let (x, y) = if parked {
                (OVERLAY_PARK, OVERLAY_PARK)
            } else {
                overlay_origin(&mon, ov_cfg.position.as_str(), pw, ph)
            };
            unsafe {
                // Só move/redimensiona: sem SHOWWINDOW, sem FRAMECHANGED e sem
                // reconfigurar estilos (era isso que fazia o overlay piscar).
                let _ = SetWindowPos(
                    hwnd.0 as isize,
                    0,
                    x,
                    y,
                    pw,
                    ph,
                    0x0004 | 0x0010, // SWP_NOZORDER | SWP_NOACTIVATE
                );
            }
            return;
        }
        let _ = win.set_size(LogicalSize::new(w, h));
        position_gaming_overlay(&win, &ov_cfg, w, h);
    }
}

/// Starts lightweight auto game detector and restores overlay if previously enabled.
/// (Global overlay hotkey is managed centrally by `hotkeys.rs`.)
pub fn start_gaming_background_services(app: tauri::AppHandle) {
    let state = app.state::<GamingStudioState>();
    if state.bg_started.swap(true, Ordering::SeqCst) {
        return;
    }

    // 0. Se a sessão anterior terminou de forma anormal, devolve o Windows ao normal.
    recover_interrupted_gaming_session();

    // Pré-aquecimento: cria o overlay escondido logo após a abertura do app, bem antes de qualquer
    // jogo. Assim, ligar o overlay dentro do jogo só mostra uma janela que já existe (sem criar
    // WebView/processos novos no meio do jogo, o que podia roubar o foco e minimizá-lo).
    let warm_app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(5));
        let cfg = warm_app
            .state::<GamingStudioState>()
            .config
            .lock()
            .map(|c| c.overlay.clone())
            .unwrap_or_default();
        // Fora da thread principal (criar janela dentro do loop de eventos pode travar).
        if let Err(e) = ensure_overlay_window(&warm_app, &cfg) {
            overlay_log(&format!("falha ao pré-aquecer o overlay: {}", e));
        }
        // Se o overlay estava ligado na última sessão, mostra agora (sem ativar).
        if cfg.enabled {
            let st = warm_app.state::<GamingStudioState>();
            let _ = sync_gaming_overlay_window(&warm_app, &st, &cfg);
        }
    });

    // 1. Auto Game Detector: watches foreground window every 2s to auto-activate/deactivate
    //    Modo Gamer & WR Overlay for monitored games without any heavy process scanning.
    let det_app = app.clone();
    #[cfg(target_os = "windows")]
    std::thread::spawn(move || {
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
            fn GetExitCodeProcess(h_process: isize, lp_exit_code: *mut u32) -> i32;
            fn CloseHandle(h_object: isize) -> i32;
        }
        const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
        const STILL_ACTIVE: u32 = 259;

        fn is_pid_alive(pid: u32) -> bool {
            if pid == 0 {
                return false;
            }
            unsafe {
                let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                if h == 0 {
                    return false;
                }
                let mut code: u32 = 0;
                let ok = GetExitCodeProcess(h, &mut code);
                CloseHandle(h);
                ok != 0 && code == STILL_ACTIVE
            }
        }

        let mut auto_game_pid: Option<u32> = None;

        loop {
            std::thread::sleep(std::time::Duration::from_secs(2));
            let st = det_app.state::<GamingStudioState>();

            // Check if an auto-activated game has exited
            if let Some(tracked_pid) = auto_game_pid {
                if !is_pid_alive(tracked_pid) {
                    auto_game_pid = None;
                    let is_active = st.session.lock().map(|s| s.active).unwrap_or(false);
                    if is_active {
                        let _ = deactivate_gaming_mode_internal(&det_app, &st, true);
                    }
                }
                continue;
            }

            let cfg = match st.config.lock() {
                Ok(c) => c.clone(),
                Err(_) => continue,
            };

            if !cfg.auto_detect_games {
                continue;
            }

            let already_active = st.session.lock().map(|s| s.active).unwrap_or(false);
            if already_active {
                continue;
            }

            let (fg_pid, fg_exe_opt) = get_foreground_pid_and_name();
            let Some(fg_exe) = fg_exe_opt else {
                continue;
            };
            let fg_lower = fg_exe.to_lowercase();
            let fg_stem = fg_lower.trim_end_matches(".exe");

            let matched_name = cfg
                .monitored_games
                .iter()
                .find(|g| {
                    let ge = g.exe_name.to_lowercase();
                    ge == fg_lower || ge.trim_end_matches(".exe") == fg_stem
                })
                .map(|g| g.name.clone())
                .or_else(|| {
                    cfg.game_processes
                        .iter()
                        .find(|p| {
                            let pl = p.to_lowercase();
                            pl == fg_lower || pl.trim_end_matches(".exe") == fg_stem
                        })
                        .map(|_| fg_exe.clone())
                });

            if let Some(game_title) = matched_name {
                if activate_gaming_mode_internal(&det_app, &st, Some(game_title)).is_ok() {
                    auto_game_pid = Some(fg_pid);
                }
            }
        }
    });

    // A restauração do overlay deixado ligado acontece no pré-aquecimento (acima), sem segurar o
    // cadeado da configuração. Criar a janela com ele travado congelava o app na splash: a criação
    // espera a thread principal, que esperava esse mesmo cadeado em `get_gaming_config`.
}

/* ============================================================================
 * Tauri Commands
 * ========================================================================== */

#[tauri::command]
pub fn get_gaming_config(state: tauri::State<'_, GamingStudioState>) -> GamingStoreConfig {
    state
        .config
        .lock()
        .map(|c| c.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn save_gaming_config(
    app: tauri::AppHandle,
    state: tauri::State<'_, GamingStudioState>,
    mut config: GamingStoreConfig,
) -> Result<GamingStoreConfig, String> {
    if config.has_scanned_games || !config.monitored_games.is_empty() {
        config.game_processes = config
            .monitored_games
            .iter()
            .map(|g| g.exe_name.to_lowercase())
            .collect();
    }
    persist_gaming_config(&config)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = config.clone();
    }
    apply_gpu_preferences(&config);
    let _ = sync_gaming_overlay_window(&app, &state, &config.overlay);
    let sess = state.session.lock().map(|s| s.clone()).unwrap_or_default();
    emit_gaming_sync(&app, &config, &sess);
    Ok(config)
}

#[tauri::command]
pub fn get_gaming_session_status(
    state: tauri::State<'_, GamingStudioState>,
) -> GamingSessionStatus {
    state
        .session
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn activate_gaming_mode(
    app: tauri::AppHandle,
    game_name: Option<String>,
) -> Result<GamingSessionStatus, String> {
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let st = app_clone.state::<GamingStudioState>();
        activate_gaming_mode_internal(&app_clone, &st, game_name)
    })
    .await
    .map_err(|e| format!("Erro ao ativar Modo Gamer: {}", e))?
}

#[tauri::command]
pub async fn deactivate_gaming_mode(
    app: tauri::AppHandle,
) -> Result<GamingSessionStatus, String> {
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let st = app_clone.state::<GamingStudioState>();
        deactivate_gaming_mode_internal(&app_clone, &st, true)
    })
    .await
    .map_err(|e| format!("Erro ao desativar Modo Gamer: {}", e))?
}

#[tauri::command]
pub async fn toggle_gaming_overlay(
    app: tauri::AppHandle,
    state: tauri::State<'_, GamingStudioState>,
    enabled: bool,
) -> Result<GamingStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();
    cfg.overlay.enabled = enabled;
    persist_gaming_config(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    sync_gaming_overlay_window(&app, &state, &cfg.overlay)?;
    let sess = state.session.lock().map(|s| s.clone()).unwrap_or_default();
    emit_gaming_sync(&app, &cfg, &sess);
    Ok(cfg)
}

#[tauri::command]
pub fn get_gaming_fps_snapshot(
    state: tauri::State<'_, GamingStudioState>,
) -> FpsMetricsSnapshot {
    state
        .fps_snapshot
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FpsMeasurement {
    pub avg_fps: f32,
    pub one_pct_low: f32,
    pub game: String,
    pub gamer_mode: bool,
}

/// Espera a pessoa voltar ao jogo (10 s) e mede por 30 s, com o medidor do Overlay.
#[tauri::command]
pub async fn measure_game_fps(app: tauri::AppHandle) -> Result<FpsMeasurement, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<GamingStudioState>();
        ensure_etw_fps_session(app.clone(), &st);
        std::thread::sleep(std::time::Duration::from_secs(10));
        let mut samples = Vec::new();
        let mut game = String::new();
        for _ in 0..60 {
            std::thread::sleep(std::time::Duration::from_millis(500));
            let snap = st.fps_snapshot.lock().map(|s| s.clone()).unwrap_or_default();
            let exe = snap.foreground_exe.unwrap_or_default();
            let lower = exe.to_lowercase();
            if lower.is_empty() || lower.contains("whale") || lower == "explorer.exe" {
                continue;
            }
            samples.push((snap.fps, snap.one_pct_low));
            game = exe;
        }
        let gamer_mode = st.session.lock().map(|s| s.active).unwrap_or(false);
        let overlay_on = st.config.lock().map(|c| c.overlay.enabled).unwrap_or(false);
        if !gamer_mode && !overlay_on {
            stop_etw_fps_session(&st);
        }
        let (avg_fps, one_pct_low) = tweaks::summarize_fps(&samples).ok_or_else(|| {
            "Não encontrei um jogo desenhando na tela. Clique em medir e volte ao jogo em até 10 segundos.".to_string()
        })?;
        Ok(FpsMeasurement { avg_fps, one_pct_low, game, gamer_mode })
    })
    .await
    .map_err(|e| format!("Erro ao medir FPS: {}", e))?
}

#[tauri::command]
pub fn open_display_settings() -> Result<(), String> {
    Command::new("explorer.exe")
        .arg("ms-settings:display-advanced")
        .spawn()
        .map(|_| ())
        .map_err(|_| "Não foi possível abrir as configurações de tela.".to_string())
}

#[tauri::command]
pub fn update_gaming_thermal_peaks(
    state: tauri::State<'_, GamingStudioState>,
    cpu_temp: Option<f32>,
    gpu_temp: Option<f32>,
) {
    if let Ok(mut sess) = state.session.lock() {
        if !sess.active {
            return;
        }
        if let Some(c) = cpu_temp {
            if c > sess.peak_cpu_temp {
                sess.peak_cpu_temp = c;
            }
        }
        if let Some(g) = gpu_temp {
            if g > sess.peak_gpu_temp {
                sess.peak_gpu_temp = g;
            }
        }
    }
}

#[tauri::command]
pub async fn scan_installed_games(
    app: tauri::AppHandle,
    state: tauri::State<'_, GamingStudioState>,
) -> Result<GameScanResult, String> {
    let found_games = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<MonitoredGame>, String> {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing
$games = [System.Collections.Generic.List[object]]::new()
$seen = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)

function Get-ExeIcon([string]$exePath) {
  if (-not $exePath -or -not (Test-Path -LiteralPath $exePath)) { return $null }
  try {
    $ico = [System.Drawing.Icon]::ExtractAssociatedIcon($exePath)
    if ($ico) {
      $bmp = $ico.ToBitmap()
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $b64 = [Convert]::ToBase64String($ms.ToArray())
      $ms.Dispose(); $bmp.Dispose(); $ico.Dispose()
      return "data:image/png;base64,$b64"
    }
  } catch {}
  return $null
}

function Pick-MainExe([string]$dir) {
  if (-not $dir -or -not (Test-Path -LiteralPath $dir)) { return $null }
  $bad = 'unins|uninstall|crash|redist|prereq|dxsetup|vcredist|easyanticheat|battleye|be_service|updater|launcher_helper|cef|webview|unitycrash|report|setup|install|helper|node\.exe|python|vgc\.exe'
  $exes = @(Get-ChildItem -LiteralPath $dir -Filter '*.exe' -File -ErrorAction SilentlyContinue)
  if ($exes.Count -eq 0) {
    $exes = @(Get-ChildItem -LiteralPath $dir -Filter '*.exe' -File -Recurse -Depth 2 -ErrorAction SilentlyContinue)
  }
  $filtered = @($exes | Where-Object { $_.Name -notmatch $bad })
  if ($filtered.Count -eq 0) { return $null }
  $best = $filtered | Sort-Object Length -Descending | Select-Object -First 1
  return $best.FullName
}

function Add-Game([string]$name, [string]$exePath, [string]$source) {
  if (-not $name -or -not $exePath) { return }
  $exeName = [System.IO.Path]::GetFileName($exePath).ToLowerInvariant()
  if (-not $exeName -or $exeName -match 'unins|uninstall|setup|vgc\.exe|riotclient') { return }
  if (-not $seen.Add($exeName)) { return }
  $icon = Get-ExeIcon $exePath
  $games.Add([PSCustomObject]@{
    name = $name.Trim()
    exeName = $exeName
    exePath = $exePath
    source = $source
    iconDataUrl = $icon
  })
}

# 1. Steam (all library drives)
$steamPath = (Get-ItemProperty 'HKCU:\Software\Valve\Steam').SteamPath
if (-not $steamPath -and (Test-Path 'C:\Program Files (x86)\Steam')) { $steamPath = 'C:\Program Files (x86)\Steam' }
if ($steamPath) {
  $steamPath = $steamPath -replace '/', '\'
  $libs = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
  [void]$libs.Add((Join-Path $steamPath 'steamapps'))
  $vdf = Join-Path $steamPath 'steamapps\libraryfolders.vdf'
  if (Test-Path $vdf) {
    $txt = Get-Content -LiteralPath $vdf -Raw
    foreach ($m in [regex]::Matches($txt, '"path"\s+"([^"]+)"')) {
      $p = $m.Groups[1].Value -replace '\\\\', '\'
      [void]$libs.Add((Join-Path $p 'steamapps'))
    }
  }
  foreach ($lib in $libs) {
    if (-not (Test-Path $lib)) { continue }
    foreach ($acf in Get-ChildItem -LiteralPath $lib -Filter 'appmanifest_*.acf' -File) {
      $raw = Get-Content -LiteralPath $acf.FullName -Raw
      $nM = [regex]::Match($raw, '"name"\s+"([^"]+)"')
      $dM = [regex]::Match($raw, '"installdir"\s+"([^"]+)"')
      if ($nM.Success -and $dM.Success) {
        $gName = $nM.Groups[1].Value
        if ($gName -match 'Redistributable|Proton|Steam Linux Runtime|Steamworks|Soundtrack|SDK|Dedicated Server') { continue }
        $gDir = Join-Path (Join-Path $lib 'common') $dM.Groups[1].Value
        $exe = Pick-MainExe $gDir
        if ($exe) { Add-Game $gName $exe 'Steam' }
      }
    }
  }
}

# 2. Epic Games
$epicDir = 'C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests'
if (Test-Path $epicDir) {
  foreach ($f in Get-ChildItem -LiteralPath $epicDir -Filter '*.item' -File) {
    $j = Get-Content -LiteralPath $f.FullName -Raw | ConvertFrom-Json
    if ($j.DisplayName -and $j.InstallLocation -and $j.LaunchExecutable) {
      $exe = Join-Path $j.InstallLocation $j.LaunchExecutable
      if (Test-Path -LiteralPath $exe) { Add-Game $j.DisplayName $exe 'Epic Games' }
    }
  }
}

# 3. Riot Games
foreach ($drv in @('C','D','E','F')) {
  $riotRoot = "${drv}:\Riot Games"
  if (Test-Path $riotRoot) {
    foreach ($dir in Get-ChildItem -LiteralPath $riotRoot -Directory) {
      if ($dir.Name -match 'Riot Client|Vanguard') { continue }
      $exe = Pick-MainExe $dir.FullName
      if ($exe) { Add-Game $dir.Name $exe 'Riot Games' }
    }
  }
}

# 4. Xbox / Game Pass
foreach ($drv in @('C','D','E','F')) {
  $xb = "${drv}:\XboxGames"
  if (Test-Path $xb) {
    foreach ($dir in Get-ChildItem -LiteralPath $xb -Directory) {
      $exe = Pick-MainExe $dir.FullName
      if ($exe) { Add-Game $dir.Name $exe 'Xbox' }
    }
  }
}

# 5. Uninstall Registry (GOG, Ubisoft, EA, Blizzard, Rockstar, Riot, Roblox, Minecraft)
$regPaths = @(
  'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
foreach ($rp in $regPaths) {
  foreach ($item in Get-ItemProperty $rp -ErrorAction SilentlyContinue) {
    $dn = $item.DisplayName
    $pub = $item.Publisher
    $il = $item.InstallLocation
    $di = $item.DisplayIcon
    if (-not $dn) { continue }
    if ($dn -match '^(Steam|GOG GALAXY|Epic Games|Ubisoft Connect|EA app|Origin|Battle\.net|Riot Client|Riot Vanguard|Rockstar Games Launcher)$') { continue }
    if ($dn -match 'Launcher|Client|Redist|Runtime|Driver|SDK|AntiCheat|Vanguard|Updater|Services|Connect|Overlay') { continue }
    $src = $null
    if ($item.PSChildName -like 'Uplay Install*') { $src = 'Ubisoft' }
    elseif ($pub -match 'GOG\.com') { $src = 'GOG' }
    elseif ($pub -match 'Riot Games') { $src = 'Riot Games' }
    elseif ($pub -match 'Blizzard') { $src = 'Battle.net' }
    elseif ($pub -match 'Ubisoft') { $src = 'Ubisoft' }
    elseif ($pub -match 'Electronic Arts') { $src = 'EA' }
    elseif ($pub -match 'Rockstar') { $src = 'Rockstar' }
    elseif ($pub -match 'CD PROJEKT') { $src = 'GOG' }
    elseif ($pub -match 'Roblox|Mojang') { $src = 'Instalado' }
    elseif ($dn -match 'Roblox|Minecraft|Genshin Impact|Valorant|League of Legends') { $src = 'Instalado' }
    if ($src) {
      $exe = $null
      if ($di) {
        $clean = ($di -split ',')[0].Trim('"').Trim()
        if ($clean -like '*.exe' -and $clean -notmatch 'unins|uninstall|setup' -and (Test-Path -LiteralPath $clean)) { $exe = $clean }
      }
      if (-not $exe -and $il) { $exe = Pick-MainExe $il }
      if ($exe) { Add-Game $dn $exe $src }
    }
  }
}

if ($games.Count -eq 0) {
  Write-Output '[]'
} elseif ($games.Count -eq 1) {
  Write-Output ("[" + ($games[0] | ConvertTo-Json -Compress) + "]")
} else {
  Write-Output ($games | ConvertTo-Json -Compress)
}
"#;
        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao escanear jogos: {}", e))?;

        let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if raw.is_empty() || raw == "[]" {
            return Ok(Vec::new());
        }
        let parsed: Vec<MonitoredGame> = serde_json::from_str(&raw)
            .map_err(|e| format!("Falha ao ler lista de jogos: {}", e))?;
        Ok(parsed)
    })
    .await
    .map_err(|e| format!("Erro ao escanear jogos: {}", e))??;

    let total_found = found_games.len();
    let mut cfg = state
        .config
        .lock()
        .map(|c| c.clone())
        .unwrap_or_default();

    let mut added_count = 0usize;
    for g in found_games {
        let exists = cfg.monitored_games.iter().any(|cur| {
            cur.exe_name.eq_ignore_ascii_case(&g.exe_name)
                || cur.name.eq_ignore_ascii_case(&g.name)
        });
        if !exists {
            cfg.monitored_games.push(g);
            added_count += 1;
        }
    }

    cfg.has_scanned_games = true;
    cfg.game_processes = cfg
        .monitored_games
        .iter()
        .map(|g| g.exe_name.to_lowercase())
        .collect();

    persist_gaming_config(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    let sess = state.session.lock().map(|s| s.clone()).unwrap_or_default();
    emit_gaming_sync(&app, &cfg, &sess);

    Ok(GameScanResult {
        config: cfg,
        added_count,
        total_found,
    })
}

#[tauri::command]
pub async fn pick_game_executable() -> Result<Option<MonitoredGame>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<MonitoredGame>, String> {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'Manual'
$owner.Location = New-Object System.Drawing.Point(-32000, -32000)
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.ShowInTaskbar = $false
$owner.Show()
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'Selecionar executável do jogo (.exe)'
$dlg.Filter = 'Executáveis de Jogos (*.exe)|*.exe'
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) {
  $p = $dlg.FileName
  $exeName = [System.IO.Path]::GetFileName($p).ToLowerInvariant()
  $friendly = [System.IO.Path]::GetFileNameWithoutExtension($p)
  try {
    $vi = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($p)
    if ($vi.ProductName -and $vi.ProductName.Trim().Length -gt 1) { $friendly = $vi.ProductName.Trim() }
    elseif ($vi.FileDescription -and $vi.FileDescription.Trim().Length -gt 1) { $friendly = $vi.FileDescription.Trim() }
  } catch {}
  $icon = $null
  try {
    $ico = [System.Drawing.Icon]::ExtractAssociatedIcon($p)
    if ($ico) {
      $bmp = $ico.ToBitmap()
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $icon = "data:image/png;base64," + [Convert]::ToBase64String($ms.ToArray())
      $ms.Dispose(); $bmp.Dispose(); $ico.Dispose()
    }
  } catch {}
  $obj = [PSCustomObject]@{
    name = $friendly
    exeName = $exeName
    exePath = $p
    source = 'Manual'
    iconDataUrl = $icon
  }
  [Console]::Out.Write(($obj | ConvertTo-Json -Compress))
}
"#;
        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao abrir seletor: {}", e))?;
        let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if raw.is_empty() {
            Ok(None)
        } else {
            let parsed: MonitoredGame = serde_json::from_str(&raw)
                .map_err(|e| format!("Falha ao ler executável selecionado: {}", e))?;
            Ok(Some(parsed))
        }
    })
    .await
    .map_err(|e| format!("Erro ao selecionar jogo: {}", e))?
}
