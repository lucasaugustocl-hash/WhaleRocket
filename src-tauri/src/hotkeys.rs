use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HotkeysConfig {
    #[serde(default = "default_toggle_video")]
    pub toggle_video_record: String,
    #[serde(default = "default_capture_photo")]
    pub capture_photo: String,
    #[serde(default = "default_toggle_overlay")]
    pub toggle_gaming_overlay: String,
    #[serde(default = "default_cycle_overlay_layout")]
    pub cycle_overlay_layout: String,
    #[serde(default = "default_cycle_overlay_position")]
    pub cycle_overlay_position: String,
    #[serde(default = "default_toggle_palette")]
    pub toggle_palette: String,
}

fn default_toggle_video() -> String {
    "Ctrl+Alt+F9".to_string()
}
fn default_capture_photo() -> String {
    "Ctrl+Alt+F8".to_string()
}
fn default_toggle_overlay() -> String {
    "AltGr+F12".to_string()
}
fn default_cycle_overlay_layout() -> String {
    "AltGr+F11".to_string()
}
fn default_cycle_overlay_position() -> String {
    "AltGr+F7".to_string()
}
fn default_toggle_palette() -> String {
    "Ctrl+Alt+Space".to_string()
}

impl Default for HotkeysConfig {
    fn default() -> Self {
        Self {
            toggle_video_record: default_toggle_video(),
            capture_photo: default_capture_photo(),
            toggle_gaming_overlay: default_toggle_overlay(),
            cycle_overlay_layout: default_cycle_overlay_layout(),
            cycle_overlay_position: default_cycle_overlay_position(),
            toggle_palette: default_toggle_palette(),
        }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyRegStatus {
    pub key: String,
    pub combo: String,
    pub registered: bool,
    pub error_code: u32,
    pub using_fallback: bool,
}

pub struct HotkeysState {
    pub config: Arc<Mutex<HotkeysConfig>>,
    pub statuses: Arc<Mutex<Vec<HotkeyRegStatus>>>,
    started: AtomicBool,
}

impl HotkeysState {
    pub fn new() -> Self {
        Self {
            config: Arc::new(Mutex::new(load_hotkeys_from_disk())),
            statuses: Arc::new(Mutex::new(Vec::new())),
            started: AtomicBool::new(false),
        }
    }
}

fn hotkeys_path() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(PathBuf::from(appdata).join("WhaleRocket").join("hotkeys.json"));
    }
    std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".whalerocket_hotkeys.json"))
}

fn load_hotkeys_from_disk() -> HotkeysConfig {
    if let Some(p) = hotkeys_path() {
        if let Ok(raw) = std::fs::read_to_string(&p) {
            if let Ok(mut parsed) = serde_json::from_str::<HotkeysConfig>(&raw) {
                // Migrate legacy conflicting defaults (Alt+Space conflicts with Gemini/PowerToys;
                // Alt+F9/F10 conflict with NVIDIA GeForce Experience / ShadowPlay).
                let mut migrated = false;
                if parsed.toggle_palette.eq_ignore_ascii_case("Alt+Space") {
                    parsed.toggle_palette = default_toggle_palette();
                    migrated = true;
                }
                if parsed.toggle_video_record.eq_ignore_ascii_case("Alt+F9") {
                    parsed.toggle_video_record = default_toggle_video();
                    migrated = true;
                }
                if parsed.capture_photo.eq_ignore_ascii_case("Alt+F8") {
                    parsed.capture_photo = default_capture_photo();
                    migrated = true;
                }
                if parsed.toggle_gaming_overlay.eq_ignore_ascii_case("Alt+F12")
                    || parsed
                        .toggle_gaming_overlay
                        .eq_ignore_ascii_case("Ctrl+Alt+F12")
                {
                    parsed.toggle_gaming_overlay = default_toggle_overlay();
                    migrated = true;
                }
                if migrated {
                    let _ = persist_hotkeys(&parsed);
                }
                return parsed;
            }
        }
    }
    HotkeysConfig::default()
}

fn persist_hotkeys(cfg: &HotkeysConfig) -> Result<(), String> {
    let p = hotkeys_path().ok_or_else(|| "Pasta de configurações indisponível.".to_string())?;
    if let Some(parent) = p.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Falha ao serializar atalhos: {}", e))?;
    crate::persistencia::write_atomic(&p, json).map_err(|e| format!("Falha ao salvar atalhos: {}", e))
}

#[derive(Clone, Copy)]
struct ParsedCombo {
    ctrl: bool,
    alt: bool,
    shift: bool,
    vk: i32,
}

fn key_name_to_vk(token: &str) -> Option<i32> {
    let up = token.trim().to_ascii_uppercase();
    match up.as_str() {
        "F1" => Some(0x70),
        "F2" => Some(0x71),
        "F3" => Some(0x72),
        "F4" => Some(0x73),
        "F5" => Some(0x74),
        "F6" => Some(0x75),
        "F7" => Some(0x76),
        "F8" => Some(0x77),
        "F9" => Some(0x78),
        "F10" => Some(0x79),
        "F11" => Some(0x7A),
        "F12" => Some(0x7B),
        "PRINTSCREEN" | "PRTSC" => Some(0x2C),
        "INSERT" | "INS" => Some(0x2D),
        "DELETE" | "DEL" => Some(0x2E),
        "HOME" => Some(0x24),
        "END" => Some(0x23),
        "PAGEUP" | "PGUP" => Some(0x21),
        "PAGEDOWN" | "PGDN" => Some(0x22),
        "SPACE" => Some(0x20),
        "PAUSE" => Some(0x13),
        _ if up.len() == 1 => {
            let b = up.as_bytes()[0];
            if b.is_ascii_uppercase() || b.is_ascii_digit() {
                Some(b as i32)
            } else {
                None
            }
        }
        _ => None,
    }
}

fn parse_combo(raw: &str) -> Option<ParsedCombo> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut ctrl = false;
    let mut alt = false;
    let mut shift = false;
    let mut vk: Option<i32> = None;

    for part in trimmed.split('+') {
        let p = part.trim().to_ascii_uppercase();
        match p.as_str() {
            "CTRL" | "CONTROL" => ctrl = true,
            "ALT" => alt = true,
            "ALTGR" | "ALTGRAPH" => {
                ctrl = true;
                alt = true;
            }
            "SHIFT" => shift = true,
            other => {
                if let Some(code) = key_name_to_vk(other) {
                    vk = Some(code);
                }
            }
        }
    }

    vk.map(|v| ParsedCombo {
        ctrl,
        alt,
        shift,
        vk: v,
    })
}

#[cfg(target_os = "windows")]
fn is_combo_down(c: ParsedCombo) -> bool {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetAsyncKeyState(v_key: i32) -> i16;
    }
    const VK_CONTROL: i32 = 0x11;
    const VK_MENU: i32 = 0x12;
    const VK_SHIFT: i32 = 0x10;
    const VK_LWIN: i32 = 0x5B;
    const VK_RWIN: i32 = 0x5C;

    let key_down = |vk: i32| unsafe { (GetAsyncKeyState(vk) as u16 & 0x8000) != 0 };

    if !key_down(c.vk) {
        return false;
    }
    if c.ctrl != key_down(VK_CONTROL) {
        return false;
    }
    if c.alt != key_down(VK_MENU) {
        return false;
    }
    if c.shift != key_down(VK_SHIFT) {
        return false;
    }
    if key_down(VK_LWIN) || key_down(VK_RWIN) {
        return false;
    }
    true
}

const HOTKEY_COUNT: usize = 6;
const HOTKEY_KEYS: [&str; HOTKEY_COUNT] = [
    "toggleVideoRecord",
    "capturePhoto",
    "toggleGamingOverlay",
    "cycleOverlayLayout",
    "cycleOverlayPosition",
    "togglePalette",
];

/// Id da thread que recebe WM_HOTKEY (usado para pedir o re-registro ao salvar).
static HOTKEY_THREAD_ID: AtomicU32 = AtomicU32::new(0);
/// Bit i ligado = o atalho i não pôde ser registrado (outro app já o usa): cai para leitura de teclas.
static POLL_MASK: AtomicU32 = AtomicU32::new(0);

fn combo_strings(cfg: &HotkeysConfig) -> [String; HOTKEY_COUNT] {
    [
        cfg.toggle_video_record.clone(),
        cfg.capture_photo.clone(),
        cfg.toggle_gaming_overlay.clone(),
        cfg.cycle_overlay_layout.clone(),
        cfg.cycle_overlay_position.clone(),
        cfg.toggle_palette.clone(),
    ]
}

fn dispatch_hotkey(app: &tauri::AppHandle, idx: usize, label: String) {
    let app_c = app.clone();
    match idx {
        0 => {
            std::thread::spawn(move || {
                crate::live::toggle_quick_video_recording(&app_c, &label);
            });
        }
        1 => {
            std::thread::spawn(move || {
                let _ = crate::live::open_live_overlay_internal(&app_c, Some("photo"));
            });
        }
        2 => {
            std::thread::spawn(move || {
                crate::gaming::toggle_gaming_overlay_from_hotkey(&app_c);
            });
        }
        3 => {
            std::thread::spawn(move || {
                crate::gaming::cycle_gaming_overlay_layout_from_hotkey(&app_c);
            });
        }
        4 => {
            std::thread::spawn(move || {
                crate::gaming::cycle_gaming_overlay_position_from_hotkey(&app_c);
            });
        }
        5 => {
            std::thread::spawn(move || {
                crate::suite_pro::toggle_wr_palette_internal(&app_c);
            });
        }
        _ => {}
    }
}

#[cfg(target_os = "windows")]
mod win_hotkeys {
    use super::*;

    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }
    #[repr(C)]
    struct Msg {
        hwnd: isize,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        pt: Point,
        l_private: u32,
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn RegisterHotKey(hwnd: isize, id: i32, modifiers: u32, vk: u32) -> i32;
        fn UnregisterHotKey(hwnd: isize, id: i32) -> i32;
        fn GetMessageW(msg: *mut Msg, hwnd: isize, min: u32, max: u32) -> i32;
        fn PeekMessageA(msg: *mut Msg, hwnd: isize, min: u32, max: u32, remove: u32) -> i32;
        pub fn PostThreadMessageW(thread_id: u32, msg: u32, w_param: usize, l_param: isize) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentThreadId() -> u32;
        fn GetLastError() -> u32;
    }

    const WM_HOTKEY: u32 = 0x0312;
    pub const WM_RELOAD_HOTKEYS: u32 = 0x8001; // WM_APP + 1
    const MOD_ALT: u32 = 0x0001;
    const MOD_CONTROL: u32 = 0x0002;
    const MOD_SHIFT: u32 = 0x0004;
    const MOD_NOREPEAT: u32 = 0x4000;

    fn register_all(
        cfg: &HotkeysConfig,
        statuses_arc: &Arc<Mutex<Vec<HotkeyRegStatus>>>,
        app: &tauri::AppHandle,
        notify_on_conflict: bool,
    ) {
        let combos = combo_strings(cfg);
        let mut mask: u32 = 0;
        let mut next_statuses: Vec<HotkeyRegStatus> = Vec::with_capacity(HOTKEY_COUNT);
        let mut conflicts: Vec<String> = Vec::new();
        for (i, raw) in combos.iter().enumerate() {
            let id = (i + 1) as i32;
            unsafe {
                let _ = UnregisterHotKey(0, id);
            }
            let Some(c) = parse_combo(raw) else {
                next_statuses.push(HotkeyRegStatus {
                    key: HOTKEY_KEYS[i].to_string(),
                    combo: raw.clone(),
                    registered: false,
                    error_code: 0,
                    using_fallback: false,
                });
                continue;
            };
            let mut mods = MOD_NOREPEAT;
            if c.ctrl {
                mods |= MOD_CONTROL;
            }
            if c.alt {
                mods |= MOD_ALT;
            }
            if c.shift {
                mods |= MOD_SHIFT;
            }
            let ok = unsafe { RegisterHotKey(0, id, mods, c.vk as u32) } != 0;
            let err = if ok { 0 } else { unsafe { GetLastError() } };
            if !ok {
                mask |= 1 << i;
                conflicts.push(raw.clone());
            }
            next_statuses.push(HotkeyRegStatus {
                key: HOTKEY_KEYS[i].to_string(),
                combo: raw.clone(),
                registered: ok,
                error_code: err,
                using_fallback: !ok,
            });
        }
        POLL_MASK.store(mask, Ordering::Relaxed);
        if let Ok(mut g) = statuses_arc.lock() {
            *g = next_statuses.clone();
        }
        if let Some(m) = app.get_webview_window("main") {
            let _ = m.emit("wr-hotkeys-status-updated", &next_statuses);
        }
        if notify_on_conflict && !conflicts.is_empty() {
            crate::show_tray_toast_public(
                app.clone(),
                &format!(
                    "Atalho em conflito ({}): ajuste em Configurações → Atalhos Globais.",
                    conflicts.join(", ")
                ),
            );
        }
    }

    pub fn request_reload() {
        let tid = HOTKEY_THREAD_ID.load(Ordering::Relaxed);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(tid, WM_RELOAD_HOTKEYS, 0, 0);
            }
        }
    }

    pub fn start(
        app: tauri::AppHandle,
        cfg_arc: Arc<Mutex<HotkeysConfig>>,
        statuses_arc: Arc<Mutex<Vec<HotkeyRegStatus>>>,
    ) {
        // 1) Thread com fila de mensagens: recebe WM_HOTKEY sem ficar lendo o teclado.
        let app_msg = app.clone();
        let cfg_msg = Arc::clone(&cfg_arc);
        let st_msg = Arc::clone(&statuses_arc);
        std::thread::spawn(move || {
            let mut msg = Msg {
                hwnd: 0,
                message: 0,
                w_param: 0,
                l_param: 0,
                time: 0,
                pt: Point { x: 0, y: 0 },
                l_private: 0,
            };
            unsafe {
                // Força a criação da fila de mensagens antes de publicar o id da thread.
                let _ = PeekMessageA(&mut msg, 0, 0, 0, 0);
                HOTKEY_THREAD_ID.store(GetCurrentThreadId(), Ordering::Relaxed);
            }
            if let Ok(cfg) = cfg_msg.lock().map(|g| g.clone()) {
                register_all(&cfg, &st_msg, &app_msg, true);
            }
            loop {
                let r = unsafe { GetMessageW(&mut msg, 0, 0, 0) };
                if r <= 0 {
                    break;
                }
                match msg.message {
                    WM_HOTKEY => {
                        let idx = (msg.w_param as usize).saturating_sub(1);
                        if idx < HOTKEY_COUNT {
                            if let Ok(cfg) = cfg_msg.lock().map(|g| g.clone()) {
                                let label = combo_strings(&cfg)[idx].clone();
                                dispatch_hotkey(&app_msg, idx, label);
                            }
                        }
                    }
                    WM_RELOAD_HOTKEYS => {
                        if let Ok(cfg) = cfg_msg.lock().map(|g| g.clone()) {
                            register_all(&cfg, &st_msg, &app_msg, false);
                        }
                    }
                    _ => {}
                }
            }
        });

        // 2) Plano B: só para atalhos que o Windows recusou registrar (já usados por outro app).
        //    Sem nenhum caso desses, a thread apenas dorme.
        std::thread::spawn(move || {
            let mut prev = [false; HOTKEY_COUNT];
            loop {
                let mask = POLL_MASK.load(Ordering::Relaxed);
                if mask == 0 {
                    prev = [false; HOTKEY_COUNT];
                    std::thread::sleep(std::time::Duration::from_millis(500));
                    continue;
                }
                std::thread::sleep(std::time::Duration::from_millis(75));
                let cfg = match cfg_arc.lock() {
                    Ok(g) => g.clone(),
                    Err(_) => continue,
                };
                let combos = combo_strings(&cfg);
                for i in 0..HOTKEY_COUNT {
                    if mask & (1 << i) == 0 {
                        prev[i] = false;
                        continue;
                    }
                    let down = parse_combo(&combos[i]).map(is_combo_down).unwrap_or(false);
                    if down && !prev[i] {
                        dispatch_hotkey(&app, i, combos[i].clone());
                    }
                    prev[i] = down;
                }
            }
        });
    }
}

pub fn start_global_hotkeys_service(app: tauri::AppHandle) {
    let state = app.state::<HotkeysState>();
    if state.started.swap(true, Ordering::SeqCst) {
        return;
    }
    let cfg_arc = Arc::clone(&state.config);
    let statuses_arc = Arc::clone(&state.statuses);

    #[cfg(target_os = "windows")]
    win_hotkeys::start(app, cfg_arc, statuses_arc);
    #[cfg(not(target_os = "windows"))]
    let _ = (app, cfg_arc, statuses_arc);
}

#[tauri::command]
pub fn get_hotkeys_status(state: tauri::State<'_, HotkeysState>) -> Vec<HotkeyRegStatus> {
    state
        .statuses
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn get_hotkeys_config(state: tauri::State<'_, HotkeysState>) -> HotkeysConfig {
    state
        .config
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn save_hotkeys_config(
    app: tauri::AppHandle,
    state: tauri::State<'_, HotkeysState>,
    config: HotkeysConfig,
) -> Result<HotkeysConfig, String> {
    persist_hotkeys(&config)?;
    if let Ok(mut g) = state.config.lock() {
        *g = config.clone();
    }
    #[cfg(target_os = "windows")]
    win_hotkeys::request_reload();
    if let Some(m) = app.get_webview_window("main") {
        let _ = m.emit("wr-hotkeys-updated", &config);
    }
    Ok(config)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atalhos_antigos_com_replay_continuam_abrindo() {
        let antigo = r#"{"saveReplay":"Ctrl+Alt+F10","capturePhoto":"Ctrl+Alt+F1"}"#;
        let cfg: HotkeysConfig = serde_json::from_str(antigo).unwrap();
        assert_eq!(cfg.capture_photo, "Ctrl+Alt+F1");
        let salvo = serde_json::to_string(&cfg).unwrap();
        assert!(!salvo.contains("saveReplay"));
        assert_eq!(combo_strings(&cfg).len(), HOTKEY_COUNT);
    }
}
