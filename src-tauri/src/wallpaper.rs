use serde::{Deserialize, Serialize};
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::TcpListener;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperItem {
    pub id: String,
    pub name: String,
    pub kind: String, // "image" | "video" | "gif" | "scene"
    pub path: String, // file path or scene id
    pub added_at_epoch_ms: u64,
    pub file_size_bytes: u64,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperPlaylistConfig {
    pub enabled: bool,
    pub item_ids: Vec<String>,
    pub interval_minutes: u32, // 0 = on startup, 5, 15, 30, 60
    pub shuffle: bool,
}

impl Default for WallpaperPlaylistConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            item_ids: Vec::new(),
            interval_minutes: 15,
            shuffle: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DayNightSchedule {
    pub enabled: bool,
    pub day_item_id: Option<String>,
    pub night_item_id: Option<String>,
    pub day_start_hour: u32,
    pub night_start_hour: u32,
}

impl Default for DayNightSchedule {
    fn default() -> Self {
        Self {
            enabled: false,
            day_item_id: None,
            night_item_id: None,
            day_start_hour: 6,
            night_start_hour: 18,
        }
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperVisualSettings {
    pub fit_mode: String, // "cover" | "contain" | "fill"
    pub muted: bool,
    pub volume: f32,
    pub speed: f32,
    pub fps_limit: u32,
    pub brightness: u32,
    pub blur_px: u32,
    pub saturation: u32,
    pub sync_theme_colors: bool,
}

impl Default for WallpaperVisualSettings {
    fn default() -> Self {
        Self {
            fit_mode: "cover".to_string(),
            muted: true,
            volume: 0.4,
            speed: 1.0,
            fps_limit: 30,
            brightness: 100,
            blur_px: 0,
            saturation: 100,
            sync_theme_colors: true,
        }
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperPerformanceSettings {
    pub pause_on_fullscreen: bool,
    pub pause_on_maximized: bool,
    pub pause_on_battery: bool,
}

impl Default for WallpaperPerformanceSettings {
    fn default() -> Self {
        Self {
            pause_on_fullscreen: true,
            pause_on_maximized: false,
            pause_on_battery: true,
        }
    }
}

fn default_wp_true() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperStoreConfig {
    #[serde(default = "default_wp_true")]
    pub master_enabled: bool,
    pub active_item_id: Option<String>,
    pub paused_manually: bool,
    pub monitor_target: String, // "all" (duplicar) | "span" (estender) | "per-monitor" | "primary" | "monitor-0" ...
    #[serde(default)]
    pub per_monitor_items: std::collections::HashMap<String, String>,
    pub items: Vec<WallpaperItem>,
    pub playlist: WallpaperPlaylistConfig,
    pub day_night: DayNightSchedule,
    pub visual: WallpaperVisualSettings,
    pub performance: WallpaperPerformanceSettings,
    pub original_system_wallpaper: Option<String>,
}

impl Default for WallpaperStoreConfig {
    fn default() -> Self {
        Self {
            master_enabled: true,
            active_item_id: None,
            paused_manually: false,
            monitor_target: "all".to_string(),
            per_monitor_items: std::collections::HashMap::new(),
            items: Vec::new(),
            playlist: WallpaperPlaylistConfig::default(),
            day_night: DayNightSchedule::default(),
            visual: WallpaperVisualSettings::default(),
            performance: WallpaperPerformanceSettings::default(),
            original_system_wallpaper: None,
        }
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperRuntimeStatus {
    pub auto_paused: bool,
    pub pause_reason: Option<String>,
    pub media_server_port: u16,
    #[serde(default)]
    pub paused_monitors: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperMonitorInfo {
    pub id: String,
    pub label: String,
    pub width: u32,
    pub height: u32,
    pub is_primary: bool,
}

pub struct WallpaperStudioState {
    pub config: Arc<Mutex<WallpaperStoreConfig>>,
    pub media_port: Arc<AtomicU16>,
    pub watcher_started: AtomicBool,
    pub auto_paused: Arc<AtomicBool>,
    pub last_rotation_epoch_secs: Arc<Mutex<u64>>,
}

impl WallpaperStudioState {
    pub fn new() -> Self {
        let loaded = load_wallpaper_config_from_disk();
        Self {
            config: Arc::new(Mutex::new(loaded)),
            media_port: Arc::new(AtomicU16::new(0)),
            watcher_started: AtomicBool::new(false),
            auto_paused: Arc::new(AtomicBool::new(false)),
            last_rotation_epoch_secs: Arc::new(Mutex::new(now_epoch_secs())),
        }
    }
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn wallpaper_config_path() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(PathBuf::from(appdata).join("WhaleRocket").join("wallpapers.json"));
    }
    std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".whalerocket_wallpapers.json"))
}

fn load_wallpaper_config_from_disk() -> WallpaperStoreConfig {
    if let Some(path) = wallpaper_config_path() {
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(parsed) = serde_json::from_str::<WallpaperStoreConfig>(&raw) {
                return parsed;
            }
        }
    }
    WallpaperStoreConfig::default()
}

fn persist_wallpaper_config_to_disk(cfg: &WallpaperStoreConfig) -> Result<(), String> {
    let path = wallpaper_config_path()
        .ok_or_else(|| "Não foi possível localizar a pasta de configurações.".to_string())?;
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Falha ao serializar wallpapers: {}", e))?;
    std::fs::write(&path, json).map_err(|e| format!("Falha ao salvar wallpapers: {}", e))
}

fn mime_for_path(p: &Path) -> &'static str {
    match p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("mp4") | Some("m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("gif") => "image/gif",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("bmp") => "image/bmp",
        _ => "image/jpeg",
    }
}

/// Starts a lightweight loopback HTTP server with Range support so local 4K MP4/WebM/images
/// stream directly to WebView2 with near-zero RAM usage (no base64 buffering).
pub fn ensure_media_server(state: &WallpaperStudioState) -> u16 {
    let existing = state.media_port.load(Ordering::Relaxed);
    if existing != 0 {
        return existing;
    }

    let listener = match TcpListener::bind("127.0.0.1:0") {
        Ok(l) => l,
        Err(_) => return 0,
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
    if port == 0 {
        return 0;
    }
    state.media_port.store(port, Ordering::Relaxed);
    let cfg_arc = Arc::clone(&state.config);

    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let cfg_clone = Arc::clone(&cfg_arc);
            std::thread::spawn(move || {
                handle_media_http_connection(stream, &cfg_clone);
            });
        }
    });

    port
}

fn handle_media_http_connection(
    mut stream: std::net::TcpStream,
    cfg_arc: &Arc<Mutex<WallpaperStoreConfig>>,
) {
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(3)));
    let mut req_buf = [0u8; 2048];
    let n = match stream.read(&mut req_buf) {
        Ok(n) if n > 0 => n,
        _ => return,
    };
    let req_str = String::from_utf8_lossy(&req_buf[..n]);
    let first_line = req_str.lines().next().unwrap_or("");
    let raw_target = first_line.split_whitespace().nth(1).unwrap_or("");
    let clean_path = raw_target.split('?').next().unwrap_or("");

    let item_id = match clean_path.strip_prefix("/media/") {
        Some(id) if !id.is_empty() => id,
        _ => {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            return;
        }
    };

    let file_path = {
        let guard = match cfg_arc.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        guard
            .items
            .iter()
            .find(|it| it.id == item_id && it.kind != "scene")
            .map(|it| PathBuf::from(&it.path))
    };

    let path = match file_path {
        Some(p) if p.exists() && p.is_file() => p,
        _ => {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            return;
        }
    };

    let mut file = match std::fs::File::open(&path) {
        Ok(f) => f,
        Err(_) => {
            let _ = stream.write_all(b"HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\n\r\n");
            return;
        }
    };
    let total_len = file.metadata().map(|m| m.len()).unwrap_or(0);
    if total_len == 0 {
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
        return;
    }

    let mime = mime_for_path(&path);
    let range_header = req_str.lines().find_map(|line| {
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("range:") {
            line.split_once(':').map(|(_, v)| v.trim().to_string())
        } else {
            None
        }
    });

    let (start, end, partial) = if let Some(rh) = range_header {
        if let Some(spec) = rh.strip_prefix("bytes=") {
            let mut parts = spec.split('-');
            let s = parts.next().and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
            let e = parts
                .next()
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(total_len.saturating_sub(1))
                .min(total_len.saturating_sub(1));
            if s <= e && s < total_len {
                // Cap single chunk to 4 MB for fast seeking and minimal RAM usage
                let capped_end = e.min(s.saturating_add(4 * 1024 * 1024 - 1));
                (s, capped_end, true)
            } else {
                (0, total_len.saturating_sub(1), false)
            }
        } else {
            (0, total_len.saturating_sub(1), false)
        }
    } else {
        (0, total_len.saturating_sub(1), false)
    };

    let content_len = end - start + 1;
    let headers = if partial {
        format!(
            "HTTP/1.1 206 Partial Content\r\nContent-Type: {}\r\nAccept-Ranges: bytes\r\nContent-Range: bytes {}-{}/{}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
            mime, start, end, total_len, content_len
        )
    } else {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
            mime, content_len
        )
    };

    if stream.write_all(headers.as_bytes()).is_err() {
        return;
    }
    if file.seek(SeekFrom::Start(start)).is_err() {
        return;
    }

    let mut remaining = content_len;
    let mut chunk = [0u8; 65536];
    while remaining > 0 {
        let to_read = (remaining as usize).min(chunk.len());
        match file.read(&mut chunk[..to_read]) {
            Ok(0) => break,
            Ok(read_n) => {
                if stream.write_all(&chunk[..read_n]).is_err() {
                    break;
                }
                remaining = remaining.saturating_sub(read_n as u64);
            }
            Err(_) => break,
        }
    }
}

/* ============================================================================
 * Native Windows Static Wallpaper & Desktop Layer Attachment (Win 10 + Win 11 24H2)
 * ========================================================================== */

#[cfg(target_os = "windows")]
#[link(name = "user32")]
unsafe extern "system" {
    fn SystemParametersInfoW(
        ui_action: u32,
        ui_param: u32,
        pv_param: *mut std::ffi::c_void,
        f_win_ini: u32,
    ) -> i32;
}

#[cfg(target_os = "windows")]
fn get_current_system_wallpaper() -> Option<String> {
    const SPI_GETDESKWALLPAPER: u32 = 0x0073;
    let mut buf = [0u16; 520];
    let ok = unsafe {
        SystemParametersInfoW(
            SPI_GETDESKWALLPAPER,
            buf.len() as u32,
            buf.as_mut_ptr() as *mut std::ffi::c_void,
            0,
        )
    };
    if ok != 0 {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let s = String::from_utf16_lossy(&buf[..len]).trim().to_string();
        if !s.is_empty() {
            return Some(s);
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn get_current_system_wallpaper() -> Option<String> {
    None
}

#[cfg(target_os = "windows")]
fn set_static_system_wallpaper(path: &str) -> Result<(), String> {
    const SPI_SETDESKWALLPAPER: u32 = 0x0014;
    const SPIF_UPDATEINIFILE: u32 = 0x01;
    const SPIF_SENDCHANGE: u32 = 0x02;

    let mut wide: Vec<u16> = path.encode_utf16().collect();
    wide.push(0);
    let ok = unsafe {
        SystemParametersInfoW(
            SPI_SETDESKWALLPAPER,
            0,
            wide.as_mut_ptr() as *mut std::ffi::c_void,
            SPIF_UPDATEINIFILE | SPIF_SENDCHANGE,
        )
    };
    if ok == 0 {
        return Err("Não foi possível aplicar o papel de parede estático no Windows.".to_string());
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn set_static_system_wallpaper(_path: &str) -> Result<(), String> {
    Ok(())
}

/// Anchors the animated wallpaper window directly behind desktop icons, supporting both:
/// - Windows 10 / Windows 11 <= 23H2 (sibling WorkerW behind SHELLDLL_DefView)
/// - Windows 11 24H2+ (Progman -> SHELLDLL_DefView -> [our window] -> WorkerW)
#[cfg(target_os = "windows")]
fn attach_behind_desktop_icons(
    window: &tauri::WebviewWindow,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
) {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn FindWindowW(lp_class_name: *const u16, lp_window_name: *const u16) -> isize;
        fn FindWindowExW(
            hwnd_parent: isize,
            hwnd_child_after: isize,
            lpsz_class: *const u16,
            lpsz_window: *const u16,
        ) -> isize;
        fn SendMessageTimeoutW(
            hwnd: isize,
            msg: u32,
            wparam: usize,
            lparam: isize,
            fu_flags: u32,
            u_timeout: u32,
            lpdw_result: *mut usize,
        ) -> isize;
        fn EnumWindows(
            lp_enum_func: unsafe extern "system" fn(isize, isize) -> i32,
            lparam: isize,
        ) -> i32;
        fn SetParent(hwnd_child: isize, hwnd_new_parent: isize) -> isize;
        fn SetWindowPos(
            hwnd: isize,
            hwnd_insert_after: isize,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            u_flags: u32,
        ) -> i32;
        fn GetWindowLongW(hwnd: isize, n_index: i32) -> i32;
        fn SetWindowLongW(hwnd: isize, n_index: i32, dw_new_long: i32) -> i32;
        fn GetWindowRect(hwnd: isize, lp_rect: *mut WinRect) -> i32;
        fn GetSystemMetrics(n_index: i32) -> i32;
    }

    #[repr(C)]
    #[derive(Default, Copy, Clone)]
    struct WinRect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    const SMTO_NORMAL: u32 = 0x0000;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_FRAMECHANGED: u32 = 0x0020;
    const SWP_SHOWWINDOW: u32 = 0x0040;
    const SWP_NOSENDCHANGING: u32 = 0x0400;
    const GWL_STYLE: i32 = -16;
    const GWL_EXSTYLE: i32 = -20;
    const WS_CAPTION: i32 = 0x00C0_0000;
    const WS_THICKFRAME: i32 = 0x0004_0000;
    const WS_MINIMIZEBOX: i32 = 0x0002_0000;
    const WS_MAXIMIZEBOX: i32 = 0x0001_0000;
    const WS_POPUP: i32 = -2147483648; // 0x8000_0000
    const WS_EX_TOOLWINDOW: i32 = 0x0000_0080;
    const WS_EX_NOACTIVATE: i32 = 0x0800_0000;
    const WS_EX_APPWINDOW: i32 = 0x0004_0000;
    const SM_XVIRTUALSCREEN: i32 = 76;
    const SM_YVIRTUALSCREEN: i32 = 77;

    fn to_wide(s: &str) -> Vec<u16> {
        let mut v: Vec<u16> = s.encode_utf16().collect();
        v.push(0);
        v
    }

    struct EnumCtx {
        legacy_workerw: isize,
    }

    unsafe extern "system" fn enum_proc(top_hwnd: isize, lparam: isize) -> i32 {
        let shell_class = to_wide("SHELLDLL_DefView");
        let worker_class = to_wide("WorkerW");
        let shell = unsafe {
            FindWindowExW(
                top_hwnd,
                0,
                shell_class.as_ptr(),
                std::ptr::null(),
            )
        };
        if shell != 0 {
            let worker = unsafe {
                FindWindowExW(0, top_hwnd, worker_class.as_ptr(), std::ptr::null())
            };
            if worker != 0 {
                let ctx = unsafe { &mut *(lparam as *mut EnumCtx) };
                ctx.legacy_workerw = worker;
                return 0;
            }
        }
        1
    }

    let hwnd = match window.hwnd() {
        Ok(h) => h.0 as isize,
        Err(_) => return,
    };

    let progman_cls = to_wide("Progman");
    let shell_cls = to_wide("SHELLDLL_DefView");
    let worker_cls = to_wide("WorkerW");

    unsafe {
        // Force borderless popup style so Windows never clamps multi-monitor spans to a single display
        let style = GetWindowLongW(hwnd, GWL_STYLE);
        let next_style = (style & !(WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX)) | WS_POPUP;
        if next_style != style {
            let _ = SetWindowLongW(hwnd, GWL_STYLE, next_style);
        }

        // Hide from Alt+Tab and prevent stealing focus
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE);
        let next_ex = (ex | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) & !WS_EX_APPWINDOW;
        if next_ex != ex {
            let _ = SetWindowLongW(hwnd, GWL_EXSTYLE, next_ex);
        }

        let progman = FindWindowW(progman_cls.as_ptr(), std::ptr::null());
        if progman == 0 {
            return;
        }

        let mut res: usize = 0;
        let _ = SendMessageTimeoutW(progman, 0x052C, 0xD, 0x1, SMTO_NORMAL, 500, &mut res);
        let _ = SendMessageTimeoutW(progman, 0x052C, 0, 0, SMTO_NORMAL, 500, &mut res);

        // Convert screen coordinates to parent local coordinates using exact GetWindowRect origin
        let to_local = |parent: isize| -> (i32, i32) {
            let mut pr = WinRect::default();
            if GetWindowRect(parent, &mut pr) != 0 {
                (x - pr.left, y - pr.top)
            } else {
                let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
                let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
                (x - vx, y - vy)
            }
        };

        let pos_flags = SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_NOSENDCHANGING;

        // Check Windows 11 24H2+ layout first: SHELLDLL_DefView directly under Progman
        let direct_shell = FindWindowExW(progman, 0, shell_cls.as_ptr(), std::ptr::null());
        let direct_worker = FindWindowExW(progman, 0, worker_cls.as_ptr(), std::ptr::null());

        if direct_shell != 0 && direct_worker != 0 {
            // Windows 11 24H2+: place under Progman, right behind SHELLDLL_DefView and above WorkerW
            let _ = SetParent(hwnd, progman);
            let (local_x, local_y) = to_local(progman);
            let _ = SetWindowPos(hwnd, direct_shell, local_x, local_y, w, h, pos_flags);
            let _ = SetWindowPos(
                direct_worker,
                hwnd,
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOMOVE,
            );
            return;
        }

        // Classic Windows 10 / Windows 11 <= 23H2 layout: sibling WorkerW
        let mut ctx = EnumCtx { legacy_workerw: 0 };
        let _ = EnumWindows(enum_proc, &mut ctx as *mut EnumCtx as isize);
        let target_parent = if ctx.legacy_workerw != 0 {
            ctx.legacy_workerw
        } else {
            progman
        };
        let _ = SetParent(hwnd, target_parent);
        let (local_x, local_y) = to_local(target_parent);
        let _ = SetWindowPos(hwnd, 0, local_x, local_y, w, h, pos_flags);
    }
}

#[cfg(not(target_os = "windows"))]
fn attach_behind_desktop_icons(
    _window: &tauri::WebviewWindow,
    _x: i32,
    _y: i32,
    _w: i32,
    _h: i32,
) {
}

#[cfg(target_os = "windows")]
fn detect_auto_pause_per_monitor(perf: &WallpaperPerformanceSettings) -> (Option<String>, Vec<String>) {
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
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetForegroundWindow() -> isize;
        fn GetWindowRect(hwnd: isize, lp_rect: *mut Rect) -> i32;
        fn IsZoomed(hwnd: isize) -> i32;
        fn GetClassNameW(hwnd: isize, lp_class_name: *mut u16, n_max_count: i32) -> i32;
        fn MonitorFromWindow(hwnd: isize, dw_flags: u32) -> isize;
        fn GetMonitorInfoW(h_mon: isize, lpmi: *mut MonitorInfo) -> i32;
    }

    if perf.pause_on_battery {
        let mut ps = SystemPowerStatus {
            ac_line_status: 1,
            battery_flag: 0,
            battery_life_percent: 100,
            system_status_flag: 0,
            battery_life_time: 0,
            battery_full_life_time: 0,
        };
        if unsafe { GetSystemPowerStatus(&mut ps) } != 0 && ps.ac_line_status == 0 {
            return (Some("Pausado na bateria".to_string()), Vec::new());
        }
    }

    if !perf.pause_on_fullscreen && !perf.pause_on_maximized {
        return (None, Vec::new());
    }

    let fg = unsafe { GetForegroundWindow() };
    if fg == 0 {
        return (None, Vec::new());
    }

    // Ignore desktop shell windows (Progman, WorkerW, Shell_TrayWnd)
    let mut cls_buf = [0u16; 64];
    let cls_len = unsafe { GetClassNameW(fg, cls_buf.as_mut_ptr(), cls_buf.len() as i32) };
    if cls_len > 0 {
        let cls = String::from_utf16_lossy(&cls_buf[..cls_len as usize]);
        if cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" {
            return (None, Vec::new());
        }
    }

    let native = enumerate_native_monitors();
    let find_monitor_label = |left: i32, top: i32, right: i32, bottom: i32| -> Option<String> {
        let cx = (left + right) / 2;
        let cy = (top + bottom) / 2;
        native
            .iter()
            .position(|m| {
                cx >= m.x
                    && cx < m.x + m.width as i32
                    && cy >= m.y
                    && cy < m.y + m.height as i32
            })
            .map(wallpaper_window_label)
    };

    if perf.pause_on_fullscreen {
        let mut r = Rect {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if unsafe { GetWindowRect(fg, &mut r) } != 0 {
            let hmon = unsafe { MonitorFromWindow(fg, 2) };
            let mut mi = MonitorInfo {
                cb_size: std::mem::size_of::<MonitorInfo>() as u32,
                rc_monitor: Rect { left: 0, top: 0, right: 0, bottom: 0 },
                rc_work: Rect { left: 0, top: 0, right: 0, bottom: 0 },
                dw_flags: 0,
            };
            if hmon != 0 && unsafe { GetMonitorInfoW(hmon, &mut mi) } != 0 {
                let mr = mi.rc_monitor;
                let mw = mr.right - mr.left;
                let mh = mr.bottom - mr.top;
                let ww = r.right - r.left;
                let wh = r.bottom - r.top;
                if mw > 0 && mh > 0 && ww >= mw && wh >= mh {
                    if let Some(lbl) = find_monitor_label(mr.left, mr.top, mr.right, mr.bottom) {
                        return (Some("Pausado em tela cheia".to_string()), vec![lbl]);
                    }
                    return (Some("Pausado em tela cheia".to_string()), Vec::new());
                }
            }
        }
    }

    if perf.pause_on_maximized && unsafe { IsZoomed(fg) } != 0 {
        let mut r = Rect {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if unsafe { GetWindowRect(fg, &mut r) } != 0 {
            if let Some(lbl) = find_monitor_label(r.left, r.top, r.right, r.bottom) {
                return (Some("Pausado com janela maximizada".to_string()), vec![lbl]);
            }
        }
        return (Some("Pausado com janela maximizada".to_string()), Vec::new());
    }

    (None, Vec::new())
}

#[cfg(not(target_os = "windows"))]
fn detect_auto_pause_per_monitor(_perf: &WallpaperPerformanceSettings) -> (Option<String>, Vec<String>) {
    (None, Vec::new())
}

#[derive(Clone, Copy)]
struct NativeMonitorRect {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    is_primary: bool,
}

#[cfg(target_os = "windows")]
fn enumerate_native_monitors() -> Vec<NativeMonitorRect> {
    #[repr(C)]
    #[derive(Default, Copy, Clone)]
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
        fn EnumDisplayMonitors(
            hdc: isize,
            lprc_clip: *const Rect,
            lpfn_enum: unsafe extern "system" fn(isize, isize, *const Rect, isize) -> i32,
            dw_data: isize,
        ) -> i32;
        fn GetMonitorInfoW(h_monitor: isize, lpmi: *mut MonitorInfo) -> i32;
    }

    const MONITORINFOF_PRIMARY: u32 = 0x1;

    unsafe extern "system" fn monitor_enum_proc(
        h_monitor: isize,
        _hdc: isize,
        _lprc: *const Rect,
        dw_data: isize,
    ) -> i32 {
        let mut mi = MonitorInfo {
            cb_size: std::mem::size_of::<MonitorInfo>() as u32,
            rc_monitor: Rect::default(),
            rc_work: Rect::default(),
            dw_flags: 0,
        };
        if unsafe { GetMonitorInfoW(h_monitor, &mut mi) } != 0 {
            let list = unsafe { &mut *(dw_data as *mut Vec<NativeMonitorRect>) };
            let r = mi.rc_monitor;
            let w = (r.right - r.left).max(1) as u32;
            let h = (r.bottom - r.top).max(1) as u32;
            list.push(NativeMonitorRect {
                x: r.left,
                y: r.top,
                width: w,
                height: h,
                is_primary: (mi.dw_flags & MONITORINFOF_PRIMARY) != 0,
            });
        }
        1
    }

    let mut out: Vec<NativeMonitorRect> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(
            0,
            std::ptr::null(),
            monitor_enum_proc,
            &mut out as *mut Vec<NativeMonitorRect> as isize,
        );
    }
    // Keep primary first, then left-to-right / top-to-bottom deterministic ordering
    out.sort_by(|a, b| {
        b.is_primary
            .cmp(&a.is_primary)
            .then_with(|| a.x.cmp(&b.x))
            .then_with(|| a.y.cmp(&b.y))
    });
    out
}

#[cfg(not(target_os = "windows"))]
fn enumerate_native_monitors() -> Vec<NativeMonitorRect> {
    Vec::new()
}

pub fn is_wallpaper_window(label: &str) -> bool {
    label == "rocket-wallpaper" || label.starts_with("rocket-wallpaper-")
}

fn wallpaper_window_label(idx: usize) -> String {
    if idx == 0 {
        "rocket-wallpaper".to_string()
    } else {
        format!("rocket-wallpaper-{}", idx)
    }
}

fn resolve_target_rects(app: &tauri::AppHandle, target: &str) -> Vec<(i32, i32, u32, u32)> {
    let native = enumerate_native_monitors();
    if !native.is_empty() {
        if target == "all" || target == "per-monitor" {
            // Duplica o wallpaper em cada monitor (ou um diferente por tela) com uma janela dedicada por monitor.
            return native
                .iter()
                .map(|m| (m.x, m.y, m.width, m.height))
                .collect();
        }

        if target == "span" {
            // Estende uma única janela cobrindo todos os monitores.
            let mut min_x = i32::MAX;
            let mut min_y = i32::MAX;
            let mut max_x = i32::MIN;
            let mut max_y = i32::MIN;
            for m in &native {
                min_x = min_x.min(m.x);
                min_y = min_y.min(m.y);
                max_x = max_x.max(m.x + m.width as i32);
                max_y = max_y.max(m.y + m.height as i32);
            }
            return vec![(
                min_x,
                min_y,
                (max_x - min_x).max(640) as u32,
                (max_y - min_y).max(480) as u32,
            )];
        }

        if let Some(idx_str) = target.strip_prefix("monitor-") {
            if let Ok(idx) = idx_str.parse::<usize>() {
                if let Some(m) = native.get(idx) {
                    return vec![(m.x, m.y, m.width, m.height)];
                }
            }
        }

        if let Some(prim) = native.iter().find(|m| m.is_primary).or_else(|| native.first()) {
            return vec![(prim.x, prim.y, prim.width, prim.height)];
        }
    }

    if let Some(main_win) = app.get_webview_window("main") {
        if let Ok(monitors) = main_win.available_monitors() {
            if !monitors.is_empty() {
                if target == "all" || target == "per-monitor" {
                    return monitors
                        .iter()
                        .map(|m| {
                            let p = m.position();
                            let s = m.size();
                            (p.x, p.y, s.width, s.height)
                        })
                        .collect();
                }

                if target == "span" {
                    let mut min_x = i32::MAX;
                    let mut min_y = i32::MAX;
                    let mut max_x = i32::MIN;
                    let mut max_y = i32::MIN;
                    for m in &monitors {
                        let p = m.position();
                        let s = m.size();
                        min_x = min_x.min(p.x);
                        min_y = min_y.min(p.y);
                        max_x = max_x.max(p.x + s.width as i32);
                        max_y = max_y.max(p.y + s.height as i32);
                    }
                    return vec![(
                        min_x,
                        min_y,
                        (max_x - min_x).max(640) as u32,
                        (max_y - min_y).max(480) as u32,
                    )];
                }

                if let Some(idx_str) = target.strip_prefix("monitor-") {
                    if let Ok(idx) = idx_str.parse::<usize>() {
                        if let Some(m) = monitors.get(idx) {
                            let p = m.position();
                            let s = m.size();
                            return vec![(p.x, p.y, s.width, s.height)];
                        }
                    }
                }

                if let Ok(Some(prim)) = main_win.primary_monitor() {
                    let p = prim.position();
                    let s = prim.size();
                    return vec![(p.x, p.y, s.width, s.height)];
                }

                let first = &monitors[0];
                return vec![(
                    first.position().x,
                    first.position().y,
                    first.size().width,
                    first.size().height,
                )];
            }
        }
    }
    vec![(0, 0, 1920, 1080)]
}

fn close_wallpaper_window(app: &tauri::AppHandle) {
    let labels: Vec<String> = app
        .webview_windows()
        .keys()
        .filter(|l| is_wallpaper_window(l))
        .cloned()
        .collect();
    for label in labels {
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.close();
        }
    }
}

fn is_pure_static_image(item: &WallpaperItem, visual: &WallpaperVisualSettings) -> bool {
    item.kind == "image"
        && visual.blur_px == 0
        && visual.brightness == 100
        && visual.saturation == 100
}

fn emit_wallpaper_sync(app: &tauri::AppHandle, cfg: &WallpaperStoreConfig) {
    for (label, w) in app.webview_windows() {
        if label == "main" || is_wallpaper_window(&label) {
            let _ = w.emit("wr-wallpaper-config-updated", cfg);
        }
    }
}

fn apply_active_wallpaper_internal(
    app: &tauri::AppHandle,
    state: &WallpaperStudioState,
    cfg: &mut WallpaperStoreConfig,
) -> Result<(), String> {
    let active_id = match cfg.active_item_id.clone() {
        Some(id) => id,
        None => {
            close_wallpaper_window(app);
            return Ok(());
        }
    };

    // Capture user's original Windows wallpaper once before first change
    if cfg.original_system_wallpaper.is_none() {
        cfg.original_system_wallpaper = get_current_system_wallpaper();
    }

    // Scene items have id prefixed with "scene:" even if not stored in user's file items
    let resolved_item = if let Some(scene_key) = active_id.strip_prefix("scene:") {
        Some(WallpaperItem {
            id: active_id.clone(),
            name: scene_key.to_string(),
            kind: "scene".to_string(),
            path: scene_key.to_string(),
            added_at_epoch_ms: 0,
            file_size_bytes: 0,
        })
    } else {
        cfg.items.iter().find(|it| it.id == active_id).cloned()
    };

    let item = match resolved_item {
        Some(it) => it,
        None => {
            close_wallpaper_window(app);
            return Ok(());
        }
    };

    // Fast path: pure static image without visual filters -> native Windows wallpaper (0% CPU / 0 MB RAM!)
    if is_pure_static_image(&item, &cfg.visual) && Path::new(&item.path).exists() {
        close_wallpaper_window(app);
        set_static_system_wallpaper(&item.path)?;
        return Ok(());
    }

    // Animated video / GIF / Scene / Filtered image -> one desktop-anchored window per target monitor (duplicado)
    let _port = ensure_media_server(state);
    let rects = resolve_target_rects(app, &cfg.monitor_target);
    let mut keep_labels: Vec<String> = Vec::with_capacity(rects.len());

    for (idx, (x, y, w, h)) in rects.into_iter().enumerate() {
        let label = wallpaper_window_label(idx);
        keep_labels.push(label.clone());

        if let Some(existing) = app.get_webview_window(&label) {
            let _ = existing.set_size(PhysicalSize::new(w, h));
            let _ = existing.set_position(PhysicalPosition::new(x, y));
            attach_behind_desktop_icons(&existing, x, y, w as i32, h as i32);
            let _ = existing.show();
        } else {
            let win = WebviewWindowBuilder::new(
                app,
                &label,
                WebviewUrl::App("index.html".into()),
            )
            .title("Rocket Wallpaper")
            .decorations(false)
            .transparent(false)
            .shadow(false)
            .skip_taskbar(true)
            .resizable(false)
            .focused(false)
            .visible(true)
            .build()
            .map_err(|e| format!("Não foi possível iniciar a janela Rocket Wallpaper: {}", e))?;

            let _ = win.set_size(PhysicalSize::new(w, h));
            let _ = win.set_position(PhysicalPosition::new(x, y));
            attach_behind_desktop_icons(&win, x, y, w as i32, h as i32);
        }
    }

    // Fecha janelas extras se o usuário trocou de "Todos" para um único monitor ou desconectou uma tela
    let extra_labels: Vec<String> = app
        .webview_windows()
        .keys()
        .filter(|l| is_wallpaper_window(l) && !keep_labels.contains(*l))
        .cloned()
        .collect();
    for label in extra_labels {
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.close();
        }
    }

    ensure_wallpaper_watcher(app.clone(), state);
    Ok(())
}

fn current_local_hour() -> u32 {
    // Use PowerShell-free local offset approximation via Windows GetLocalTime
    #[cfg(target_os = "windows")]
    {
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
        return st.hour as u32;
    }
    #[cfg(not(target_os = "windows"))]
    {
        12
    }
}

fn ensure_wallpaper_watcher(app: tauri::AppHandle, state: &WallpaperStudioState) {
    if state.watcher_started.swap(true, Ordering::SeqCst) {
        return;
    }

    let cfg_arc = Arc::clone(&state.config);
    let auto_paused_arc = Arc::clone(&state.auto_paused);
    let last_rot_arc = Arc::clone(&state.last_rotation_epoch_secs);
    let media_port_arc = Arc::clone(&state.media_port);

    std::thread::spawn(move || {
        let mut prev_reason: Option<String> = None;
        let mut prev_paused_mons: Vec<String> = Vec::new();

        loop {
            std::thread::sleep(std::time::Duration::from_millis(1500));

            let cfg_snap = match cfg_arc.lock() {
                Ok(g) => g.clone(),
                Err(_) => continue,
            };

            let has_anim_win = app
                .webview_windows()
                .keys()
                .any(|l| is_wallpaper_window(l));

            // 1. Smart fullscreen/maximized/battery auto-pause per monitor
            if has_anim_win {
                let (reason, paused_mons) = detect_auto_pause_per_monitor(&cfg_snap.performance);
                let is_paused = reason.is_some() && paused_mons.is_empty();
                let state_sig = format!("{:?}|{:?}", reason, paused_mons);
                let prev_sig = format!("{:?}|{:?}", prev_reason, prev_paused_mons);
                if state_sig != prev_sig {
                    prev_reason = reason.clone();
                    prev_paused_mons = paused_mons.clone();
                    auto_paused_arc.store(is_paused || !paused_mons.is_empty(), Ordering::Relaxed);
                    let status = WallpaperRuntimeStatus {
                        auto_paused: is_paused,
                        pause_reason: reason,
                        media_server_port: media_port_arc.load(Ordering::Relaxed),
                        paused_monitors: paused_mons,
                    };
                    for (label, w) in app.webview_windows() {
                        if label == "main" || is_wallpaper_window(&label) {
                            let _ = w.emit("wr-wallpaper-runtime", &status);
                        }
                    }
                }
            }

            // 2. Day / Night automatic schedule
            if cfg_snap.day_night.enabled {
                let hr = current_local_hour();
                let is_day = hr >= cfg_snap.day_night.day_start_hour
                    && hr < cfg_snap.day_night.night_start_hour;
                let desired = if is_day {
                    cfg_snap.day_night.day_item_id.clone()
                } else {
                    cfg_snap.day_night.night_item_id.clone()
                };
                if let Some(target_id) = desired {
                    if cfg_snap.active_item_id.as_deref() != Some(target_id.as_str()) {
                        let st = app.state::<WallpaperStudioState>();
                        if let Ok(mut guard) = cfg_arc.lock() {
                            guard.active_item_id = Some(target_id);
                            let _ = apply_active_wallpaper_internal(&app, &st, &mut guard);
                            let _ = persist_wallpaper_config_to_disk(&guard);
                            emit_wallpaper_sync(&app, &guard);
                        }
                    }
                }
                continue;
            }

            // 3. Timed Playlist rotation
            if cfg_snap.playlist.enabled
                && cfg_snap.playlist.interval_minutes > 0
                && cfg_snap.playlist.item_ids.len() >= 2
            {
                let now = now_epoch_secs();
                let interval_secs = (cfg_snap.playlist.interval_minutes as u64) * 60;
                let should_rotate = last_rot_arc
                    .lock()
                    .map(|last| now.saturating_sub(*last) >= interval_secs)
                    .unwrap_or(false);

                if should_rotate {
                    if let Ok(mut last) = last_rot_arc.lock() {
                        *last = now;
                    }
                    let st = app.state::<WallpaperStudioState>();
                    let _ = advance_playlist_internal(&app, &st);
                }
            }
        }
    });
}

fn advance_playlist_internal(
    app: &tauri::AppHandle,
    state: &WallpaperStudioState,
) -> Result<WallpaperStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração de wallpapers.".to_string())?
        .clone();

    if cfg.playlist.item_ids.is_empty() {
        return Ok(cfg);
    }

    let next_id = if cfg.playlist.shuffle && cfg.playlist.item_ids.len() > 1 {
        let seed = (now_epoch_ms() as usize) % cfg.playlist.item_ids.len();
        let cand = cfg.playlist.item_ids[seed].clone();
        if Some(cand.as_str()) == cfg.active_item_id.as_deref() {
            cfg.playlist.item_ids[(seed + 1) % cfg.playlist.item_ids.len()].clone()
        } else {
            cand
        }
    } else {
        let cur_idx = cfg
            .active_item_id
            .as_deref()
            .and_then(|id| cfg.playlist.item_ids.iter().position(|x| x == id))
            .unwrap_or(0);
        cfg.playlist.item_ids[(cur_idx + 1) % cfg.playlist.item_ids.len()].clone()
    };

    cfg.active_item_id = Some(next_id);
    apply_active_wallpaper_internal(app, state, &mut cfg)?;
    persist_wallpaper_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    if let Ok(mut last) = state.last_rotation_epoch_secs.lock() {
        *last = now_epoch_secs();
    }
    emit_wallpaper_sync(app, &cfg);
    Ok(cfg)
}

pub fn restore_active_wallpaper_on_startup(app: &tauri::AppHandle) {
    let state = app.state::<WallpaperStudioState>();
    let mut cfg = match state.config.lock() {
        Ok(g) => g.clone(),
        Err(_) => return,
    };

    if !cfg.master_enabled {
        return;
    }

    // If playlist is set to rotate on startup (interval_minutes == 0), advance immediately
    if cfg.playlist.enabled && cfg.playlist.interval_minutes == 0 && !cfg.playlist.item_ids.is_empty()
    {
        let _ = advance_playlist_internal(app, &state);
        ensure_wallpaper_watcher(app.clone(), &state);
        return;
    }

    if cfg.active_item_id.is_some() {
        let _ = apply_active_wallpaper_internal(app, &state, &mut cfg);
        if let Ok(mut guard) = state.config.lock() {
            *guard = cfg;
        }
    }
    ensure_wallpaper_watcher(app.clone(), &state);
}

/* ============================================================================
 * Tauri Commands
 * ========================================================================== */

#[tauri::command]
pub fn get_wallpaper_config(
    state: tauri::State<'_, WallpaperStudioState>,
) -> WallpaperStoreConfig {
    state
        .config
        .lock()
        .map(|c| c.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn get_wallpaper_runtime_status(
    state: tauri::State<'_, WallpaperStudioState>,
) -> WallpaperRuntimeStatus {
    let port = ensure_media_server(&state);
    WallpaperRuntimeStatus {
        auto_paused: state.auto_paused.load(Ordering::Relaxed),
        pause_reason: None,
        media_server_port: port,
        paused_monitors: Vec::new(),
    }
}

#[tauri::command]
pub fn broadcast_wallpaper_loop_sync(app: tauri::AppHandle) {
    for (label, w) in app.webview_windows() {
        if label.starts_with("rocket-wallpaper-") {
            let _ = w.emit("wr-wallpaper-sync-loop", ());
        }
    }
}

#[tauri::command]
pub fn get_wallpaper_monitors(app: tauri::AppHandle) -> Vec<WallpaperMonitorInfo> {
    let mut out = vec![
        WallpaperMonitorInfo {
            id: "all".to_string(),
            label: "Todos os Monitores (Duplicar)".to_string(),
            width: 0,
            height: 0,
            is_primary: false,
        },
        WallpaperMonitorInfo {
            id: "span".to_string(),
            label: "Todos os Monitores (Estender)".to_string(),
            width: 0,
            height: 0,
            is_primary: false,
        },
        WallpaperMonitorInfo {
            id: "per-monitor".to_string(),
            label: "Personalizar por Monitor".to_string(),
            width: 0,
            height: 0,
            is_primary: false,
        },
        WallpaperMonitorInfo {
            id: "primary".to_string(),
            label: "Monitor Principal".to_string(),
            width: 0,
            height: 0,
            is_primary: true,
        },
    ];

    let native = enumerate_native_monitors();
    if !native.is_empty() {
        for (idx, m) in native.iter().enumerate() {
            out.push(WallpaperMonitorInfo {
                id: format!("monitor-{}", idx),
                label: format!(
                    "Monitor {} ({}×{}){}",
                    idx + 1,
                    m.width,
                    m.height,
                    if m.is_primary { " • Principal" } else { "" }
                ),
                width: m.width,
                height: m.height,
                is_primary: m.is_primary,
            });
        }
        return out;
    }

    if let Some(main_win) = app.get_webview_window("main") {
        if let Ok(monitors) = main_win.available_monitors() {
            let prim_pos = main_win
                .primary_monitor()
                .ok()
                .flatten()
                .map(|m| *m.position());
            for (idx, m) in monitors.iter().enumerate() {
                let is_prim = prim_pos.map(|p| p == *m.position()).unwrap_or(idx == 0);
                let sz = m.size();
                out.push(WallpaperMonitorInfo {
                    id: format!("monitor-{}", idx),
                    label: format!(
                        "Monitor {} ({}×{}){}",
                        idx + 1,
                        sz.width,
                        sz.height,
                        if is_prim { " • Principal" } else { "" }
                    ),
                    width: sz.width,
                    height: sz.height,
                    is_primary: is_prim,
                });
            }
        }
    }
    out
}

#[tauri::command]
pub async fn pick_wallpaper_files(
    app: tauri::AppHandle,
    state: tauri::State<'_, WallpaperStudioState>,
) -> Result<WallpaperStoreConfig, String> {
    let selected_paths = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<String>, String> {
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
$dlg.Title = 'Adicionar Wallpapers à Biblioteca do Rocket Wallpaper'
$dlg.Multiselect = $true
$dlg.Filter = 'Wallpapers (Imagens, Vídeos e GIFs)|*.jpg;*.jpeg;*.png;*.webp;*.bmp;*.gif;*.mp4;*.webm|Vídeos Animados (*.mp4;*.webm)|*.mp4;*.webm|Imagens (*.jpg;*.png;*.webp;*.gif)|*.jpg;*.jpeg;*.png;*.webp;*.bmp;*.gif'
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
  foreach ($f in $dlg.FileNames) {
    [Console]::Out.WriteLine($f)
  }
}
"#;
        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-STA",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                script,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao abrir seletor de wallpapers: {}", e))?;

        let files: Vec<String> = String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect();
        Ok(files)
    })
    .await
    .map_err(|e| format!("Erro no seletor de arquivos: {}", e))??;

    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar biblioteca.".to_string())?
        .clone();

    if !selected_paths.is_empty() {
        let _ = ensure_media_server(&state);
        for (idx, p_str) in selected_paths.into_iter().enumerate() {
            if cfg
                .items
                .iter()
                .any(|it| it.path.eq_ignore_ascii_case(&p_str))
            {
                continue;
            }
            let p = PathBuf::from(&p_str);
            if !p.exists() {
                continue;
            }
            let ext = p
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            let kind = match ext.as_str() {
                "mp4" | "webm" | "m4v" => "video",
                "gif" => "gif",
                _ => "image",
            };
            let name = p
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Wallpaper")
                .to_string();
            let size = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            let id = format!("wp-{}-{}", now_epoch_ms(), idx);

            cfg.items.insert(
                0,
                WallpaperItem {
                    id,
                    name,
                    kind: kind.to_string(),
                    path: p_str,
                    added_at_epoch_ms: now_epoch_ms(),
                    file_size_bytes: size,
                },
            );
        }

        persist_wallpaper_config_to_disk(&cfg)?;
        if let Ok(mut guard) = state.config.lock() {
            *guard = cfg.clone();
        }
        emit_wallpaper_sync(&app, &cfg);
    }

    Ok(cfg)
}

#[tauri::command]
pub fn remove_wallpaper_item(
    app: tauri::AppHandle,
    state: tauri::State<'_, WallpaperStudioState>,
    item_id: String,
) -> Result<WallpaperStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar biblioteca.".to_string())?
        .clone();

    cfg.items.retain(|it| it.id != item_id);
    cfg.playlist.item_ids.retain(|id| id != &item_id);
    if cfg.day_night.day_item_id.as_deref() == Some(item_id.as_str()) {
        cfg.day_night.day_item_id = None;
    }
    if cfg.day_night.night_item_id.as_deref() == Some(item_id.as_str()) {
        cfg.day_night.night_item_id = None;
    }
    if cfg.active_item_id.as_deref() == Some(item_id.as_str()) {
        cfg.active_item_id = None;
        close_wallpaper_window(&app);
    }

    persist_wallpaper_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    emit_wallpaper_sync(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub async fn apply_wallpaper_item(
    app: tauri::AppHandle,
    state: tauri::State<'_, WallpaperStudioState>,
    item_id: String,
) -> Result<WallpaperStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();

    cfg.master_enabled = true;
    cfg.active_item_id = Some(item_id);
    cfg.paused_manually = false;
    apply_active_wallpaper_internal(&app, &state, &mut cfg)?;
    persist_wallpaper_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    if let Ok(mut last) = state.last_rotation_epoch_secs.lock() {
        *last = now_epoch_secs();
    }
    emit_wallpaper_sync(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub async fn update_wallpaper_settings(
    app: tauri::AppHandle,
    state: tauri::State<'_, WallpaperStudioState>,
    config: WallpaperStoreConfig,
) -> Result<WallpaperStoreConfig, String> {
    let mut next = config;
    let prev_target = state
        .config
        .lock()
        .ok()
        .map(|g| (g.monitor_target.clone(), g.visual.blur_px, g.visual.brightness, g.visual.saturation));

    let needs_reapply = prev_target
        .map(|(t, b, br, s)| {
            t != next.monitor_target
                || (b == 0) != (next.visual.blur_px == 0)
                || (br == 100) != (next.visual.brightness == 100)
                || (s == 100) != (next.visual.saturation == 100)
        })
        .unwrap_or(false);

    if needs_reapply && next.active_item_id.is_some() {
        apply_active_wallpaper_internal(&app, &state, &mut next)?;
    }

    persist_wallpaper_config_to_disk(&next)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = next.clone();
    }
    ensure_wallpaper_watcher(app.clone(), &state);
    emit_wallpaper_sync(&app, &next);
    Ok(next)
}

#[tauri::command]
pub fn toggle_wallpaper_pause(
    app: tauri::AppHandle,
    state: tauri::State<'_, WallpaperStudioState>,
) -> Result<WallpaperStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();
    cfg.paused_manually = !cfg.paused_manually;
    persist_wallpaper_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    emit_wallpaper_sync(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub async fn next_playlist_wallpaper(
    app: tauri::AppHandle,
    state: tauri::State<'_, WallpaperStudioState>,
) -> Result<WallpaperStoreConfig, String> {
    advance_playlist_internal(&app, &state)
}

#[tauri::command]
pub async fn restore_default_wallpaper(
    app: tauri::AppHandle,
    state: tauri::State<'_, WallpaperStudioState>,
) -> Result<WallpaperStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();

    close_wallpaper_window(&app);
    cfg.active_item_id = None;
    cfg.paused_manually = false;
    cfg.playlist.enabled = false;
    cfg.day_night.enabled = false;

    if let Some(ref orig) = cfg.original_system_wallpaper {
        if Path::new(orig).exists() {
            let _ = set_static_system_wallpaper(orig);
        }
    }

    persist_wallpaper_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    emit_wallpaper_sync(&app, &cfg);
    Ok(cfg)
}

#[tauri::command]
pub async fn set_wallpaper_master_enabled(
    app: tauri::AppHandle,
    state: tauri::State<'_, WallpaperStudioState>,
    enabled: bool,
) -> Result<WallpaperStoreConfig, String> {
    let mut cfg = state
        .config
        .lock()
        .map_err(|_| "Falha ao acessar configuração.".to_string())?
        .clone();
    cfg.master_enabled = enabled;

    if !enabled {
        // Close animated wallpaper window completely (0 MB RAM, 0% GPU) and restore default wallpaper
        close_wallpaper_window(&app);
        if let Some(ref orig) = cfg.original_system_wallpaper {
            if Path::new(orig).exists() {
                let _ = set_static_system_wallpaper(orig);
            }
        }
    } else if cfg.active_item_id.is_some() {
        let _ = apply_active_wallpaper_internal(&app, &state, &mut cfg);
    }

    persist_wallpaper_config_to_disk(&cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    emit_wallpaper_sync(&app, &cfg);
    Ok(cfg)
}
