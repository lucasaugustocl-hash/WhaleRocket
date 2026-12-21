mod atualizacao;
mod automations;
mod boot;
mod cleaner;
mod cofre;
mod cofre_bridge;
mod connect;
mod connect_cmd;
mod diagnostics;
mod gaming;
mod gaming_extras;
mod hardware;
mod hotkeys;
mod live;
mod network;
mod optimize;
mod power_boost;
mod tweaks;
mod programs;
mod sonar_insights;
mod startup;
mod suite_pro;
mod system_info;
mod temperatures;
mod wallpaper;
mod widgets;

use boot::{
    close_rocket_boot_window, get_rocket_boot_config, get_rocket_boot_media_url,
    maybe_run_rocket_boot_on_startup, pick_rocket_boot_media, preview_rocket_boot,
    reset_rocket_boot_defaults, save_rocket_boot_config, set_quiet_windows_boot, RocketBootState,
};
use cleaner::{
    clean_ram, delete_large_file, empty_recycle_bin, reveal_in_explorer, run_cleanup, run_safe_cleanup,
    scan_cleanup_targets, scan_large_files,
};
use diagnostics::{
    check_matching_running_app, get_storage_and_battery_health, list_active_connections,
    list_scheduled_tasks_and_services, run_disk_benchmark, toggle_scheduled_task,
};
use gaming::{
    activate_gaming_mode, activate_gaming_mode_internal, deactivate_gaming_mode,
    deactivate_gaming_mode_internal, get_gaming_config, get_gaming_fps_snapshot,
    get_gaming_session_status, pick_game_executable, resize_gaming_overlay, save_gaming_config,
    scan_installed_games, start_gaming_background_services, toggle_gaming_overlay,
    update_gaming_thermal_peaks, GamingStudioState,
};
use gaming_extras::{
    add_pinned_snippet, clear_unpinned_clipboard, copy_clipboard_entry, copy_clipboard_image,
    delete_clipboard_entry, export_pinned_snippets, import_pinned_snippets, paste_clipboard_entry,
    read_clipboard_image_data_url, update_clipboard_entry_text,
    export_wr_profile, get_clipboard_history, import_wr_profile,
    list_audio_mixer_state, set_app_audio, set_default_audio_device,
    set_master_audio, start_gaming_extras_background, 
    toggle_pin_clipboard_entry, GamingExtrasState,
};
use hardware::get_hardware_specs;
use hotkeys::{
    get_hotkeys_config, get_hotkeys_status, save_hotkeys_config, start_global_hotkeys_service,
    HotkeysState,
};
use live::{
    capture_overlay_photo, capture_screen_native, close_live_overlay, commit_temp_video,
    delete_live_file, export_video_to_gif, extract_text_ocr, get_live_folder_settings,
    get_live_studio_capabilities, get_overlay_backdrop, get_overlay_mode,
    list_recent_live_captures, load_live_media_data_url, open_live_folder, open_live_overlay,
    open_live_overlay_internal, pick_live_folder, push_overlay_capture, refresh_overlay_backdrop,
    reset_live_folder_settings, save_live_media, set_overlay_mini_mode, set_overlay_preview_mode,
    set_overlay_recording_pill, start_native_recording, stop_native_recording,
    take_pending_overlay_captures, LiveStudioState,
};
use network::{
    get_network_overview, run_ping_check, run_speed_test, save_report_pdf, set_dns_preset,
};
use optimize::{
    create_restore_point, flush_dns_cache, get_windows_tweaks, kill_process, list_heavy_processes,
    list_power_plans, optimize_ssd_trim, run_integrity_tool, set_power_plan, set_windows_tweak,
};
use programs::{
    check_winget_updates, get_program_icons, list_installed_programs, uninstall_program,
    upgrade_winget_package,
};
use startup::{get_auto_start, list_startup_items, set_auto_start, toggle_startup_item};
use suite_pro::{
    apply_environment_mode, download_and_run_official_driver, get_awake_status,
    get_environment_config, hide_wr_palette, install_windows_driver_updates,
    list_critical_drivers, open_windows_update, save_environment_config, scan_driver_updates,
    set_awake_mode, toggle_wr_palette, SuiteProState,
};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Instant;
use system_info::{get_system_overview, SystemState};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use temperatures::{get_temperatures, TemperatureState};
use wallpaper::{
    apply_wallpaper_item, broadcast_wallpaper_loop_sync, get_wallpaper_config,
    get_wallpaper_monitors,
    get_wallpaper_runtime_status, next_playlist_wallpaper, pick_wallpaper_files,
    remove_wallpaper_item, restore_active_wallpaper_on_startup, restore_default_wallpaper,
    set_wallpaper_master_enabled, toggle_wallpaper_pause, update_wallpaper_settings,
    WallpaperStudioState,
};
use widgets::{
    apply_widget_layout_preset, broadcast_widget_telemetry, configure_desktop_widget_hwnd,
    delete_widget_layout_preset, fetch_currency_rates, fetch_widget_weather,
    get_current_media_info, get_latest_widget_telemetry, get_recycle_bin_info, get_widgets_config, launch_shortcut_app,
    open_windows_utility,
    pick_shortcut_executable, remove_all_widgets, reset_widget_size, reset_widgets_positions,
    restore_enabled_widgets_internal, run_windows_power_action, save_widget_layout_preset,
    save_widgets_config, send_media_key, set_all_widgets_visibility, set_widget_pin_top,
    set_widget_position, set_widget_size, set_widget_variant, set_widgets_master_enabled,
    toggle_desktop_widget, WidgetStudioState,
};

#[derive(serde::Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct TrayTelemetrySnapshot {
    cpu_usage: Option<f32>,
    gpu_usage: Option<f32>,
    cpu_temp: Option<f32>,
    gpu_temp: Option<f32>,
    ram_usage: Option<f32>,
    ram_used_gb: Option<f32>,
    ram_total_gb: Option<f32>,
    disk_usage: Option<f32>,
    disk_temp: Option<f32>,
    disk_read_bps: Option<u64>,
    disk_write_bps: Option<u64>,
    net_rx_bps: Option<u64>,
    net_tx_bps: Option<u64>,
    uptime_seconds: Option<u64>,
}

struct AppBehaviorState {
    minimize_to_tray: AtomicBool,
    last_tray_notice: Mutex<Option<Instant>>,
    tray_notice_seq: AtomicU64,
    tray_notice_ready: AtomicBool,
    tray_notice_message: Mutex<String>,
    tray_menu_ready: AtomicBool,
    tray_menu_pending_show: AtomicBool,
}

struct TrayTelemetryState {
    snapshot: Mutex<TrayTelemetrySnapshot>,
}

fn position_tray_notice(toast: &tauri::WebviewWindow) {
    let toast_w = 312.0_f64;
    let toast_h = 66.0_f64;
    let _ = toast.set_size(LogicalSize::new(toast_w, toast_h));
    if let Ok(Some(mon)) = toast.primary_monitor() {
        let m_pos = mon.position();
        let m_size = mon.size();
        let scale = mon.scale_factor();
        let phys_w = (toast_w * scale) as i32;
        let phys_h = (toast_h * scale) as i32;
        let margin_x = (14.0 * scale) as i32;
        let margin_y = (58.0 * scale) as i32;
        let x = m_pos.x + (m_size.width as i32 - phys_w - margin_x).max(16);
        let y = m_pos.y + (m_size.height as i32 - phys_h - margin_y).max(16);
        let _ = toast.set_position(PhysicalPosition::new(x, y));
    }
}

fn is_alert_toast_message(msg: &str) -> bool {
    let lower = msg.to_lowercase();
    lower.contains("alerta")
        || lower.contains("temperatura")
        || lower.contains("aquec")
        || lower.contains("espaço")
        || lower.contains("disco")
        || lower.contains("crítico")
}

fn schedule_tray_notice_hide(app: tauri::AppHandle, seq: u64) {
    let duration_ms = {
        let state = app.state::<AppBehaviorState>();
        let is_alert = state
            .tray_notice_message
            .lock()
            .map(|m| is_alert_toast_message(&m))
            .unwrap_or(false);
        if is_alert {
            7000
        } else {
            3200
        }
    };
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(duration_ms));
        let current = app
            .state::<AppBehaviorState>()
            .tray_notice_seq
            .load(Ordering::Relaxed);
        if current == seq {
            if let Some(w) = app.get_webview_window("tray-notice") {
                hide_toast_hwnd(&w);
            }
        }
    });
}

#[tauri::command]
fn get_tray_notice_message(state: tauri::State<'_, AppBehaviorState>) -> String {
    state
        .tray_notice_message
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| "Whale Rocket ainda está em execução na bandeja.".to_string())
}

#[cfg(target_os = "windows")]
pub(crate) fn is_fullscreen_foreground_active() -> bool {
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
        fn GetForegroundWindow() -> isize;
        fn GetDesktopWindow() -> isize;
        fn GetShellWindow() -> isize;
        fn GetWindowRect(hwnd: isize, lp_rect: *mut Rect) -> i32;
        fn MonitorFromWindow(hwnd: isize, dw_flags: u32) -> isize;
        fn GetMonitorInfoW(h_monitor: isize, lpmi: *mut MonitorInfo) -> i32;
        fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
    }
    unsafe {
        let fg = GetForegroundWindow();
        if fg == 0 || fg == GetDesktopWindow() || fg == GetShellWindow() {
            return false;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(fg, &mut pid);
        if pid == std::process::id() {
            return false;
        }
        let mut w_rect = Rect::default();
        if GetWindowRect(fg, &mut w_rect) == 0 {
            return false;
        }
        let h_mon = MonitorFromWindow(fg, 2); // MONITOR_DEFAULTTONEAREST
        if h_mon == 0 {
            return false;
        }
        let mut mi = MonitorInfo {
            cb_size: std::mem::size_of::<MonitorInfo>() as u32,
            rc_monitor: Rect::default(),
            rc_work: Rect::default(),
            dw_flags: 0,
        };
        if GetMonitorInfoW(h_mon, &mut mi) == 0 {
            return false;
        }
        let covers_w = (w_rect.right - w_rect.left) >= (mi.rc_monitor.right - mi.rc_monitor.left) - 4;
        let covers_h = (w_rect.bottom - w_rect.top) >= (mi.rc_monitor.bottom - mi.rc_monitor.top) - 4;
        covers_w && covers_h
    }
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn is_fullscreen_foreground_active() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn show_toast_no_activate(toast: &tauri::WebviewWindow) {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetWindowLongW(hwnd: isize, n_index: i32) -> i32;
        fn SetWindowLongW(hwnd: isize, n_index: i32, dw_new_long: i32) -> i32;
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
    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_NOACTIVATE: i32 = 0x0800_0000;
    const WS_EX_TOOLWINDOW: i32 = 0x0000_0080;
    const WS_EX_APPWINDOW: i32 = 0x0004_0000;
    const SW_SHOWNOACTIVATE: i32 = 4;
    const HWND_TOPMOST: isize = -1;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_SHOWWINDOW: u32 = 0x0040;

    if let Ok(hwnd) = toast.hwnd() {
        let h = hwnd.0 as isize;
        unsafe {
            let ex = GetWindowLongW(h, GWL_EXSTYLE);
            let next = (ex | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW) & !WS_EX_APPWINDOW;
            if next != ex {
                let _ = SetWindowLongW(h, GWL_EXSTYLE, next);
            }
            let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                h,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn show_toast_no_activate(toast: &tauri::WebviewWindow) {
    let _ = toast.show();
}

#[tauri::command]
fn show_tray_notice_window(app: tauri::AppHandle) {
    let state = app.state::<AppBehaviorState>();
    state.tray_notice_ready.store(true, Ordering::Relaxed);
    if is_fullscreen_foreground_active() {
        return;
    }
    let seq = state.tray_notice_seq.load(Ordering::Relaxed);
    if let Some(toast) = app.get_webview_window("tray-notice") {
        position_tray_notice(&toast);
        show_toast_no_activate(&toast);
        schedule_tray_notice_hide(app.clone(), seq);
    }
}

#[cfg(target_os = "windows")]
fn hide_toast_hwnd(toast: &tauri::WebviewWindow) {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
    }
    const SW_HIDE: i32 = 0;
    if let Ok(hwnd) = toast.hwnd() {
        unsafe {
            let _ = ShowWindow(hwnd.0 as isize, SW_HIDE);
        }
    }
    let _ = toast.hide();
}

#[cfg(not(target_os = "windows"))]
fn hide_toast_hwnd(toast: &tauri::WebviewWindow) {
    let _ = toast.hide();
}

#[tauri::command]
fn hide_tray_notice_window(app: tauri::AppHandle) {
    // Advance seq so any pending auto-hide timer becomes a no-op
    app.state::<AppBehaviorState>()
        .tray_notice_seq
        .fetch_add(1, Ordering::Relaxed);
    if let Some(toast) = app.get_webview_window("tray-notice") {
        hide_toast_hwnd(&toast);
    }
}

fn show_tray_minimized_notice(app: tauri::AppHandle, seq: u64) {
    if is_fullscreen_foreground_active() {
        return;
    }
    // Spawn off the WindowEvent callback so WebView2 creation/show never collides with WM_SIZE/WM_CLOSE
    std::thread::spawn(move || {
        // Fast path: reuse existing pre-painted toast window (0ms latency, 100% reliable, zero empty frame!)
        if let Some(toast) = app.get_webview_window("tray-notice") {
            position_tray_notice(&toast);
            if app
                .state::<AppBehaviorState>()
                .tray_notice_ready
                .load(Ordering::Relaxed)
            {
                show_toast_no_activate(&toast);
                schedule_tray_notice_hide(app.clone(), seq);
            }
            return;
        }

        let toast_w = 312.0_f64;
        let toast_h = 66.0_f64;

        if let Ok(toast) = WebviewWindowBuilder::new(
            &app,
            "tray-notice",
            WebviewUrl::App("index.html".into()),
        )
        .title("Whale Rocket Suite")
        .inner_size(toast_w, toast_h)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .visible(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .build()
        {
            #[cfg(target_os = "windows")]
            {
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
                const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
                const DWMWA_BORDER_COLOR: u32 = 34;
                const DWMWCP_DONOTROUND: u32 = 1;
                const DWMWA_COLOR_NONE: u32 = 0xFFFF_FFFE;
                if let Ok(hwnd) = toast.hwnd() {
                    unsafe {
                        let _ = DwmSetWindowAttribute(
                            hwnd.0 as isize,
                            DWMWA_WINDOW_CORNER_PREFERENCE,
                            &DWMWCP_DONOTROUND as *const u32 as *const c_void,
                            std::mem::size_of::<u32>() as u32,
                        );
                        let _ = DwmSetWindowAttribute(
                            hwnd.0 as isize,
                            DWMWA_BORDER_COLOR,
                            &DWMWA_COLOR_NONE as *const u32 as *const c_void,
                            std::mem::size_of::<u32>() as u32,
                        );
                    }
                }
            }
            position_tray_notice(&toast);
            // React's TrayNoticeToast calls show_tray_notice_window as soon as content is painted.
        }
    });
}

fn show_tray_toast_with_message(app: tauri::AppHandle, message: &str) {
    // Never interrupt or risk minimizing a fullscreen / borderless game with a toast popup
    if is_fullscreen_foreground_active() {
        return;
    }
    let seq = {
        let state = app.state::<AppBehaviorState>();
        if let Ok(mut m) = state.tray_notice_message.lock() {
            *m = message.to_string();
        }
        state.tray_notice_seq.fetch_add(1, Ordering::Relaxed) + 1
    };
    if let Some(toast) = app.get_webview_window("tray-notice") {
        let _ = toast.emit("tray-notice-text", message.to_string());
    }
    show_tray_minimized_notice(app, seq);
}

pub fn show_tray_toast_public(app: tauri::AppHandle, message: &str) {
    show_tray_toast_with_message(app, message);
}

#[tauri::command]
fn show_custom_tray_toast(app: tauri::AppHandle, message: String) {
    if !message.trim().is_empty() {
        show_tray_toast_with_message(app, message.trim());
    }
}

fn trigger_tray_notice_debounced(state: &AppBehaviorState, window: &tauri::Window) {
    if let Ok(mut guard) = state.last_tray_notice.lock() {
        let should_notify = match *guard {
            Some(prev) => prev.elapsed().as_millis() >= 600,
            None => true,
        };
        if should_notify {
            *guard = Some(Instant::now());
            show_tray_toast_with_message(
                window.app_handle().clone(),
                "Whale Rocket ainda está em execução na bandeja.",
            );
        }
    }
}

fn format_rate_compact(bps: u64) -> String {
    if bps < 1024 * 1024 {
        format!("{} KB/s", bps / 1024)
    } else {
        format!("{:.1} MB/s", bps as f64 / (1024.0 * 1024.0))
    }
}

fn format_uptime_compact(seconds: u64) -> String {
    let days = seconds / 86400;
    let hours = (seconds % 86400) / 3600;
    let minutes = (seconds % 3600) / 60;
    if days > 0 {
        format!("{}d {}h {}m", days, hours, minutes)
    } else if hours > 0 {
        format!("{}h {}m", hours, minutes)
    } else {
        format!("{}m", minutes)
    }
}

#[tauri::command]
fn get_tray_telemetry_snapshot(
    tray_state: tauri::State<'_, TrayTelemetryState>,
) -> TrayTelemetrySnapshot {
    tray_state
        .snapshot
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default()
}

fn position_tray_menu(menu_win: &tauri::WebviewWindow, click_pos: Option<PhysicalPosition<f64>>) {
    let menu_w = 296.0_f64;
    let menu_h = 392.0_f64;
    if let Ok(Some(mon)) = menu_win.primary_monitor() {
        let m_pos = mon.position();
        let m_size = mon.size();
        let scale = mon.scale_factor();
        let phys_w = (menu_w * scale) as i32;
        let phys_h = (menu_h * scale) as i32;
        let margin = (12.0 * scale) as i32;
        let taskbar_pad = (54.0 * scale) as i32;

        let max_x = m_pos.x + m_size.width as i32 - phys_w - margin;
        let max_y = m_pos.y + m_size.height as i32 - phys_h - taskbar_pad;

        let (x, y) = if let Some(pos) = click_pos {
            let desired_x = (pos.x as i32) - (phys_w / 2);
            let desired_y = (pos.y as i32) - phys_h - (10.0 * scale) as i32;
            (
                desired_x.clamp(m_pos.x + margin, max_x.max(m_pos.x + margin)),
                desired_y.clamp(m_pos.y + margin, max_y.max(m_pos.y + margin)),
            )
        } else {
            (max_x.max(m_pos.x + margin), max_y.max(m_pos.y + margin))
        };

        let _ = menu_win.set_position(PhysicalPosition::new(x, y));
    }
}

#[tauri::command]
fn mark_tray_menu_ready(app: tauri::AppHandle) {
    let state = app.state::<AppBehaviorState>();
    state.tray_menu_ready.store(true, Ordering::Relaxed);
    if state.tray_menu_pending_show.swap(false, Ordering::Relaxed) {
        if let Some(menu_win) = app.get_webview_window("tray-menu") {
            let _ = menu_win.show();
            let _ = menu_win.set_focus();
        }
    }
}

#[tauri::command]
fn hide_tray_menu_window(app: tauri::AppHandle) {
    if let Some(menu_win) = app.get_webview_window("tray-menu") {
        let _ = menu_win.hide();
    }
}

#[cfg(target_os = "windows")]
fn force_window_foreground(win: &tauri::WebviewWindow) {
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

fn create_tray_menu_window(app: &tauri::AppHandle, click_pos: Option<PhysicalPosition<f64>>) {
    if app.get_webview_window("tray-menu").is_some() {
        return;
    }
    let menu_w = 296.0_f64;
    let menu_h = 392.0_f64;
    if let Ok(menu_win) = WebviewWindowBuilder::new(
        app,
        "tray-menu",
        WebviewUrl::App("index.html".into()),
    )
    .title("Whale Rocket Suite")
    .inner_size(menu_w, menu_h)
    .decorations(false)
    .transparent(true)
    .visible(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .focused(false)
    .build()
    {
        #[cfg(target_os = "windows")]
        let _ = window_vibrancy::apply_acrylic(&menu_win, Some((10, 10, 14, 58)));
        position_tray_menu(&menu_win, click_pos);
        let menu_clone = menu_win.clone();
        menu_win.on_window_event(move |event| {
            if let WindowEvent::Focused(false) = event {
                let _ = menu_clone.hide();
            }
        });
    }
}

fn toggle_tray_menu(app: tauri::AppHandle, click_pos: PhysicalPosition<f64>) {
    // Fast synchronous path: window is already prewarmed in memory (<10ms open/close!)
    if let Some(menu_win) = app.get_webview_window("tray-menu") {
        if menu_win.is_visible().unwrap_or(false) {
            let _ = menu_win.hide();
            return;
        }
        position_tray_menu(&menu_win, Some(click_pos));
        if let Ok(snap) = app.state::<TrayTelemetryState>().snapshot.lock() {
            let _ = menu_win.emit("tray-telemetry-snapshot", snap.clone());
        }
        if app
            .state::<AppBehaviorState>()
            .tray_menu_ready
            .load(Ordering::Relaxed)
        {
            let _ = menu_win.show();
            let _ = menu_win.set_focus();
            #[cfg(target_os = "windows")]
            force_window_foreground(&menu_win);
        } else {
            app.state::<AppBehaviorState>()
                .tray_menu_pending_show
                .store(true, Ordering::Relaxed);
        }
        return;
    }

    // Fallback if user right-clicked before background prewarm finished
    app.state::<AppBehaviorState>()
        .tray_menu_pending_show
        .store(true, Ordering::Relaxed);
    std::thread::spawn(move || {
        create_tray_menu_window(&app, Some(click_pos));
    });
}

#[tauri::command]
async fn run_tray_action(app: tauri::AppHandle, action: String) {
    if let Some(menu_win) = app.get_webview_window("tray-menu") {
        let _ = menu_win.hide();
    }

    match action.as_str() {
        "rocket_cleanup" => {
            let app_clone = app.clone();
            show_tray_toast_with_message(
                app_clone.clone(),
                "Executando Limpeza Rocket (temporários, RAM e DNS)...",
            );
            tauri::async_runtime::spawn(async move {
                let disk_res = run_safe_cleanup().await;
                let ram_res = clean_ram().await;
                let _ = flush_dns_cache();

                let freed_disk_mb = disk_res
                    .map(|r| r.bytes_freed as f64 / (1024.0 * 1024.0))
                    .unwrap_or(0.0);
                let freed_ram_mb = ram_res
                    .map(|r| r.bytes_freed as f64 / (1024.0 * 1024.0))
                    .unwrap_or(0.0);

                let summary = format!(
                    "Limpeza Rocket concluída! {:.1} MB limpos e {:.0} MB de RAM liberados.",
                    freed_disk_mb, freed_ram_mb
                );
                show_tray_toast_with_message(app_clone, &summary);
            });
        }
        "capture_photo" => {
            let app_clone = app.clone();
            std::thread::spawn(move || {
                let _ = open_live_overlay_internal(&app_clone, Some("photo"));
            });
        }
        "capture_video" => {
            let app_clone = app.clone();
            std::thread::spawn(move || {
                let _ = open_live_overlay_internal(&app_clone, Some("video"));
            });
        }
        "toggle_gaming" => {
            let app_clone = app.clone();
            std::thread::spawn(move || {
                let st = app_clone.state::<GamingStudioState>();
                let is_active = st.session.lock().map(|s| s.active).unwrap_or(false);
                if is_active {
                    let _ = deactivate_gaming_mode_internal(&app_clone, &st, true);
                } else {
                    let _ = activate_gaming_mode_internal(&app_clone, &st, None);
                    show_tray_toast_with_message(
                        app_clone.clone(),
                        "Modo Gamer ativado! PC otimizado para jogar.",
                    );
                }
            });
        }
        "show_main" => {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }
        "quit" => {
            app.exit(0);
        }
        _ => {}
    }
}

#[tauri::command]
fn update_tray_telemetry(
    app: tauri::AppHandle,
    tray_state: tauri::State<'_, TrayTelemetryState>,
    cpu_usage: Option<f32>,
    gpu_usage: Option<f32>,
    cpu_temp: Option<f32>,
    gpu_temp: Option<f32>,
    ram_usage: Option<f32>,
    ram_used_gb: Option<f32>,
    ram_total_gb: Option<f32>,
    disk_usage: Option<f32>,
    disk_temp: Option<f32>,
    disk_read_bps: Option<u64>,
    disk_write_bps: Option<u64>,
    net_rx_bps: Option<u64>,
    net_tx_bps: Option<u64>,
    uptime_seconds: Option<u64>,
) {
    let snap = TrayTelemetrySnapshot {
        cpu_usage,
        gpu_usage,
        cpu_temp,
        gpu_temp,
        ram_usage,
        ram_used_gb,
        ram_total_gb,
        disk_usage,
        disk_temp,
        disk_read_bps,
        disk_write_bps,
        net_rx_bps,
        net_tx_bps,
        uptime_seconds,
    };

    if let Ok(mut guard) = tray_state.snapshot.lock() {
        *guard = snap.clone();
    }

    if let Some(menu_win) = app.get_webview_window("tray-menu") {
        if menu_win.is_visible().unwrap_or(false) {
            let _ = menu_win.emit("tray-telemetry-snapshot", snap);
        }
    }

    let cpu_u = cpu_usage
        .map(|v| format!("{:.0}%", v.clamp(0.0, 100.0)))
        .unwrap_or_else(|| "--%".to_string());
    let cpu_t = cpu_temp
        .map(|v| format!("{:.0}°C", v))
        .unwrap_or_else(|| "--°C".to_string());
    let gpu_u = gpu_usage
        .map(|v| format!("{:.0}%", v.clamp(0.0, 100.0)))
        .unwrap_or_else(|| "--%".to_string());
    let gpu_t = gpu_temp
        .map(|v| format!("{:.0}°C", v))
        .unwrap_or_else(|| "--°C".to_string());

    let ram_u = ram_usage
        .map(|v| format!("{:.0}%", v.clamp(0.0, 100.0)))
        .unwrap_or_else(|| "--%".to_string());
    let ram_line = match (ram_used_gb, ram_total_gb) {
        (Some(used), Some(total)) if total > 0.0 => {
            format!("RAM: {}  ({:.1} / {:.0} GB)", ram_u, used, total)
        }
        _ => format!("RAM: {}", ram_u),
    };

    let disk_u = disk_usage
        .map(|v| format!("{:.0}%", v.clamp(0.0, 100.0)))
        .unwrap_or_else(|| "--%".to_string());
    let disk_r = format_rate_compact(disk_read_bps.unwrap_or(0));
    let disk_w = format_rate_compact(disk_write_bps.unwrap_or(0));
    let disk_line = match disk_temp {
        Some(t) if t > 0.0 => format!("Disco: {}  •  {:.0}°C  •  L: {}  E: {}", disk_u, t, disk_r, disk_w),
        _ => format!("Disco: {}  •  L: {}  E: {}", disk_u, disk_r, disk_w),
    };

    let net_rx = format_rate_compact(net_rx_bps.unwrap_or(0));
    let net_tx = format_rate_compact(net_tx_bps.unwrap_or(0));
    let net_line = format!("Rede: ↓ {}  •  ↑ {}", net_rx, net_tx);

    let uptime_line = match uptime_seconds {
        Some(secs) => format!("Ligado há: {}", format_uptime_compact(secs)),
        None => "Ligado há: --".to_string(),
    };

    let cpu_line = format!("CPU: {}  •  {}", cpu_u, cpu_t);
    let gpu_line = format!("GPU: {}  •  {}", gpu_u, gpu_t);

    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_tooltip(Some(format!(
            "Whale Rocket Suite\n{}\n{}\n{}\n{}\n{}\n{}",
            cpu_line, gpu_line, ram_line, disk_line, net_line, uptime_line
        )));
    }
}

#[cfg(target_os = "windows")]
fn install_keep_acrylic_active_subclass(window: &tauri::WebviewWindow) {
    #[link(name = "comctl32")]
    unsafe extern "system" {
        fn SetWindowSubclass(
            hwnd: isize,
            pfn_subclass: unsafe extern "system" fn(
                isize,
                u32,
                usize,
                isize,
                usize,
                usize,
            ) -> isize,
            u_id_subclass: usize,
            dw_ref_data: usize,
        ) -> i32;
        fn DefSubclassProc(hwnd: isize, u_msg: u32, w_param: usize, l_param: isize) -> isize;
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
        fn IsZoomed(hwnd: isize) -> i32;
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
        fn MonitorFromWindow(hwnd: isize, dw_flags: u32) -> isize;
        fn GetMonitorInfoW(h_monitor: isize, lpmi: *mut MonitorInfo) -> i32;
    }

    const WM_NCCALCSIZE: u32 = 0x0083;
    const WM_NCACTIVATE: u32 = 0x0086;
    const WM_STYLECHANGING: u32 = 0x007C;
    const WM_NCPAINT: u32 = 0x0085;
    const WM_SIZE: u32 = 0x0005;
    const WM_SHOWWINDOW: u32 = 0x0018;
    const WM_WINDOWPOSCHANGED: u32 = 0x0047;
    const GWL_STYLE_INDEX: i32 = -16;
    const WS_CAPTION_BITS: u32 = 0x00C0_0000;
    const WS_SYSMENU_BIT: u32 = 0x0008_0000;
    const MONITOR_DEFAULTTONEAREST: u32 = 2;

    #[repr(C)]
    #[allow(dead_code)]
    struct StyleStruct {
        style_old: u32,
        style_new: u32,
    }

    unsafe extern "system" fn acrylic_subclass_proc(
        hwnd: isize,
        u_msg: u32,
        w_param: usize,
        l_param: isize,
        _u_id_subclass: usize,
        _dw_ref_data: usize,
    ) -> isize {
        // Prevent Windows 11 DWM from painting a duplicate native caption bar (min/max/close buttons)
        // when the frameless window is maximized, while clamping maximized bounds to the monitor work area.
        if u_msg == WM_NCCALCSIZE && w_param != 0 && l_param != 0 {
            unsafe {
                if IsZoomed(hwnd) != 0 {
                    let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
                    if hmon != 0 {
                        let mut mi = MonitorInfo {
                            cb_size: std::mem::size_of::<MonitorInfo>() as u32,
                            rc_monitor: Rect { left: 0, top: 0, right: 0, bottom: 0 },
                            rc_work: Rect { left: 0, top: 0, right: 0, bottom: 0 },
                            dw_flags: 0,
                        };
                        if GetMonitorInfoW(hmon, &mut mi as *mut MonitorInfo) != 0 {
                            let rc = l_param as *mut Rect;
                            (*rc).left = mi.rc_work.left;
                            (*rc).top = mi.rc_work.top;
                            (*rc).right = mi.rc_work.right;
                            (*rc).bottom = mi.rc_work.bottom;
                        }
                    }
                }
            }
            return 0;
        }
        // Qualquer tentativa (tao/Windows) de devolver WS_CAPTION/WS_SYSMENU à janela sem moldura é
        // cortada aqui, antes de aplicar: evita os botões nativos duplicados ao maximizar, restaurar
        // ou voltar da bandeja.
        if u_msg == WM_STYLECHANGING && (w_param as i32) == GWL_STYLE_INDEX && l_param != 0 {
            unsafe {
                let ss = l_param as *mut StyleStruct;
                (*ss).style_new &= !(WS_CAPTION_BITS | WS_SYSMENU_BIT);
            }
            return unsafe { DefSubclassProc(hwnd, u_msg, w_param, l_param) };
        }
        // Rede de segurança: após mostrar/redimensionar/mover, confere se a legenda nativa voltou
        // por qualquer caminho e a remove (a janela é 100% sem moldura, a barra é do app).
        if u_msg == WM_SIZE || u_msg == WM_SHOWWINDOW || u_msg == WM_WINDOWPOSCHANGED {
            let r = unsafe { DefSubclassProc(hwnd, u_msg, w_param, l_param) };
            unsafe {
                let style = GetWindowLongW(hwnd, GWL_STYLE_INDEX);
                let clean = style & !((WS_CAPTION_BITS | WS_SYSMENU_BIT) as i32);
                if clean != style {
                    let _ = SetWindowLongW(hwnd, GWL_STYLE_INDEX, clean);
                    let _ = SetWindowPos(hwnd, 0, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020);
                }
            }
            return r;
        }
        // Keep Windows 11 DWM Acrylic visual state active even when the window is in the background.
        // Normal input/keyboard focus (WM_ACTIVATE / WM_KILLFOCUS) is completely unaffected.
        // lParam = -1: o Windows mantém o estado "ativo" (acrílico) mas NÃO repinta a moldura
        // nativa. Antes, ao perder o foco, a legenda/borda padrão reaparecia por cima do app.
        if u_msg == WM_NCACTIVATE {
            return unsafe { DefSubclassProc(hwnd, u_msg, 1, -1) };
        }
        // A janela não tem área não-cliente: nunca deixar o Windows pintar legenda/moldura.
        if u_msg == WM_NCPAINT {
            return 0;
        }
        unsafe { DefSubclassProc(hwnd, u_msg, w_param, l_param) }
    }

    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let _ = SetWindowSubclass(hwnd.0 as isize, acrylic_subclass_proc, 0x5752_AC01, 0);
        }
    }
}

#[cfg(target_os = "windows")]
fn strip_native_caption_buttons(window: &tauri::WebviewWindow) {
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
    const GWL_STYLE: i32 = -16;
    const WS_CAPTION: i32 = 0x00C0_0000;
    const WS_SYSMENU: i32 = 0x0008_0000;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_FRAMECHANGED: u32 = 0x0020;

    if let Ok(hwnd) = window.hwnd() {
        let h = hwnd.0 as isize;
        unsafe {
            let style = GetWindowLongW(h, GWL_STYLE);
            let next = style & !(WS_CAPTION | WS_SYSMENU);
            if next != style {
                let _ = SetWindowLongW(h, GWL_STYLE, next);
                let _ = SetWindowPos(
                    h,
                    0,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn apply_native_win11_acrylic(window: &tauri::WebviewWindow, is_light: bool, enabled: bool) -> bool {
    use std::ffi::c_void;

    #[repr(C)]
    struct Margins {
        cx_left_width: i32,
        cx_right_width: i32,
        cy_top_height: i32,
        cy_bottom_height: i32,
    }

    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: isize,
            dwattribute: u32,
            pvattribute: *const c_void,
            cbattribute: u32,
        ) -> i32;
        fn DwmExtendFrameIntoClientArea(hwnd: isize, p_mar_inset: *const Margins) -> i32;
    }

    const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
    const DWMWA_CAPTION_COLOR: u32 = 35;
    const DWMWA_SYSTEMBACKDROP_TYPE: u32 = 38;
    const DWMWA_COLOR_NONE: u32 = 0xFFFF_FFFE;
    const DWMSBT_NONE: u32 = 1;
    const DWMSBT_TRANSIENTWINDOW: u32 = 3; // Native Windows 11 hardware-accelerated Acrylic

    let Ok(hwnd) = window.hwnd() else {
        return false;
    };
    let h = hwnd.0 as isize;
    let dark_mode: u32 = if is_light { 0 } else { 1 };
    let backdrop: u32 = if enabled { DWMSBT_TRANSIENTWINDOW } else { DWMSBT_NONE };
    let margins = Margins {
        cx_left_width: -1,
        cx_right_width: -1,
        cy_top_height: -1,
        cy_bottom_height: -1,
    };

    unsafe {
        let _ = DwmSetWindowAttribute(
            h,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            &dark_mode as *const u32 as *const c_void,
            std::mem::size_of::<u32>() as u32,
        );
        // Never paint an opaque caption strip at the top of a frameless window
        let _ = DwmSetWindowAttribute(
            h,
            DWMWA_CAPTION_COLOR,
            &DWMWA_COLOR_NONE as *const u32 as *const c_void,
            std::mem::size_of::<u32>() as u32,
        );
        let _ = DwmExtendFrameIntoClientArea(h, &margins);
        let hr = DwmSetWindowAttribute(
            h,
            DWMWA_SYSTEMBACKDROP_TYPE,
            &backdrop as *const u32 as *const c_void,
            std::mem::size_of::<u32>() as u32,
        );
        strip_native_caption_buttons(window);
        hr == 0
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn apply_theme_vibrancy(window: &tauri::WebviewWindow, theme: &str, mode: &str) {
    let _ = window_vibrancy::clear_blur(window);
    let _ = window_vibrancy::clear_acrylic(window);

    let is_light = theme == "light";
    if mode == "solid" {
        let _ = apply_native_win11_acrylic(window, is_light, false);
        return;
    }

    // Prefer Windows 11 native DWM hardware-accelerated Acrylic (DWMWA_SYSTEMBACKDROP_TYPE = 3):
    // Zero drag/minimize/maximize lag even on frameless windows, and stays active in background
    // via our WM_NCACTIVATE subclass!
    if apply_native_win11_acrylic(window, is_light, true) {
        return;
    }

    // Fallback for Windows 10 (where DWMWA_SYSTEMBACKDROP_TYPE is unsupported)
    if theme == "futuristic" {
        let hud_alpha: u8 = if mode == "high" { 6 } else { 16 };
        let _ = window_vibrancy::apply_acrylic(window, Some((14, 16, 20, hud_alpha)));
    } else {
        let alpha: u8 = if mode == "high" { 55 } else { 95 };
        let light_alpha: u8 = if mode == "high" { 75 } else { 115 };
        let tint = match theme {
            "purple" => (42, 12, 68, alpha),
            "ocean" => (3, 16, 38, alpha),
            "professional" => (18, 21, 26, alpha),
            "carbon" => (16, 15, 13, alpha),
            "emerald" => (4, 26, 22, alpha),
            "sunset" => (26, 12, 34, alpha),
            "aurora" => (7, 22, 34, alpha),
            "light" => (214, 222, 234, light_alpha),
            _ => (10, 10, 14, alpha),
        };
        let _ = window_vibrancy::apply_acrylic(window, Some(tint));
    }
}

#[tauri::command]
fn set_window_theme(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    theme: String,
    glass_mode: Option<String>,
) -> Result<(), String> {
    let mode = glass_mode.as_deref().unwrap_or("balanced");
    #[cfg(target_os = "windows")]
    {
        if window.label() == "live-overlay" {
            // Keep WR Live overlay crisp and solid (no acrylic backdrop card behind rounded corners)
            let _ = window_vibrancy::clear_blur(&window);
            let _ = window_vibrancy::clear_acrylic(&window);
        } else {
            apply_theme_vibrancy(&window, &theme, mode);
        }
    }
    if window.label() == "main" {
        connect::connect_set_theme(theme.clone());
        connect::set_glass_mode(mode);
        let payload = serde_json::json!({ "theme": theme, "glassMode": mode });
        let _ = app.emit_to("live-overlay", "wr-theme-changed", payload.clone());
        let _ = app.emit_to("tray-notice", "wr-theme-changed", payload.clone());
        let _ = app.emit_to("wr-gaming-overlay", "wr-theme-changed", payload.clone());
        let _ = app.emit_to("wr-palette", "wr-theme-changed", payload.clone());
        #[cfg(target_os = "windows")]
        if let Some(pwin) = app.get_webview_window("wr-palette") {
            apply_theme_vibrancy(&pwin, &theme, mode);
        }
        for (label, win) in app.webview_windows() {
            if label.starts_with("widget-") || wallpaper::is_wallpaper_window(&label) {
                let _ = win.emit("wr-theme-changed", payload.clone());
            }
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn trim_self_working_set() {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentProcess() -> isize;
        fn SetProcessWorkingSetSize(h_process: isize, min: usize, max: usize) -> i32;
    }
    unsafe {
        let _ = SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX);
    }
}

#[cfg(not(target_os = "windows"))]
fn trim_self_working_set() {}

#[tauri::command]
fn set_minimize_to_tray(state: tauri::State<'_, AppBehaviorState>, enabled: bool) {
    state.minimize_to_tray.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
fn start_window_drag(window: tauri::WebviewWindow) {
    #[cfg(target_os = "windows")]
    {
        #[link(name = "user32")]
        unsafe extern "system" {
            fn ReleaseCapture() -> i32;
            fn PostMessageW(hwnd: isize, msg: u32, w_param: usize, l_param: isize) -> i32;
        }
        const WM_SYSCOMMAND: u32 = 0x0112;
        const SC_MOVE_CAPTION: usize = 0xF012; // SC_MOVE (0xF010) | HTCAPTION (0x0002)
        if window.is_maximized().unwrap_or(false) {
            let _ = window.unmaximize();
        }
        if let Ok(hwnd) = window.hwnd() {
            unsafe {
                let _ = ReleaseCapture();
                let _ = PostMessageW(hwnd.0 as isize, WM_SYSCOMMAND, SC_MOVE_CAPTION, 0);
            }
            return;
        }
    }
    let _ = window.start_dragging();
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct BatteryStatus {
    has_battery: bool,
    percent: Option<u8>,
    charging: Option<bool>,
}

/// Estado da bateria via GetSystemPowerStatus (leitura nativa, sem WMI/PowerShell).
#[tauri::command]
fn get_battery_status() -> BatteryStatus {
    #[cfg(target_os = "windows")]
    {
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
            fn GetSystemPowerStatus(status: *mut SystemPowerStatus) -> i32;
        }
        let mut s = SystemPowerStatus {
            ac_line_status: 0,
            battery_flag: 0,
            battery_life_percent: 255,
            system_status_flag: 0,
            battery_life_time: 0,
            battery_full_life_time: 0,
        };
        if unsafe { GetSystemPowerStatus(&mut s) } != 0 {
            // battery_flag: 128 = sem bateria; 255 = desconhecido
            let has = s.battery_flag != 128 && s.battery_flag != 255;
            if has {
                return BatteryStatus {
                    has_battery: true,
                    percent: (s.battery_life_percent <= 100).then_some(s.battery_life_percent),
                    charging: Some(s.ac_line_status == 1),
                };
            }
        }
    }
    BatteryStatus { has_battery: false, percent: None, charging: None }
}

#[tauri::command]
fn is_elevated() -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;

        #[repr(C)]
        struct TokenElevation {
            token_is_elevated: u32,
        }

        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn GetCurrentProcess() -> isize;
            fn CloseHandle(h_object: isize) -> i32;
        }
        #[link(name = "advapi32")]
        unsafe extern "system" {
            fn OpenProcessToken(
                process_handle: isize,
                desired_access: u32,
                token_handle: *mut isize,
            ) -> i32;
            fn GetTokenInformation(
                token_handle: isize,
                token_information_class: u32,
                token_information: *mut c_void,
                token_information_length: u32,
                return_length: *mut u32,
            ) -> i32;
        }

        const TOKEN_QUERY: u32 = 0x0008;
        const TOKEN_ELEVATION_CLASS: u32 = 20;

        unsafe {
            let mut token: isize = 0;
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) != 0 && token != 0 {
                let mut elev = TokenElevation {
                    token_is_elevated: 0,
                };
                let mut ret_len: u32 = 0;
                let ok = GetTokenInformation(
                    token,
                    TOKEN_ELEVATION_CLASS,
                    &mut elev as *mut TokenElevation as *mut c_void,
                    std::mem::size_of::<TokenElevation>() as u32,
                    &mut ret_len,
                );
                CloseHandle(token);
                if ok != 0 {
                    return elev.token_is_elevated != 0;
                }
            }
        }
    }
    false
}

#[tauri::command]
async fn relaunch_as_admin(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let exe = std::env::current_exe()
            .map_err(|e| format!("Falha ao localizar executável: {}", e))?;
        let exe_str = exe.to_string_lossy().replace('\'', "''");

        let launched = tauri::async_runtime::spawn_blocking(move || -> Result<bool, String> {
        let script = format!(
            "try {{ Start-Process -FilePath '{}' -ArgumentList '--elevated-relaunch' -Verb RunAs -ErrorAction Stop; Write-Output 'LAUNCHED' }} catch {{ Write-Output 'CANCELLED' }}",
            exe_str
        );
            let output = Command::new("powershell.exe")
                .args(["-NoProfile", "-Command", &script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Não foi possível solicitar elevação: {}", e))?;

            let stdout = String::from_utf8_lossy(&output.stdout);
            Ok(stdout.trim().eq_ignore_ascii_case("LAUNCHED"))
        })
        .await
        .map_err(|e| format!("Erro ao aguardar elevação: {}", e))??;

        if launched {
            app.exit(0);
            return Ok(true);
        }
        return Ok(false);
    }
    #[cfg(not(target_os = "windows"))]
    Ok(false)
}

#[tauri::command]
fn finish_splash_and_show_main(app: tauri::AppHandle) {
    if let Some(main_win) = app.get_webview_window("main") {
        // Esconde durante a troca de tamanho: sem a splash esticada nem o "pulo" para o centro.
        // A janela é exibida por `reveal_main_window` quando a interface principal já renderizou.
        let _ = main_win.hide();
        let _ = main_win.set_decorations(false);
        let _ = main_win.set_resizable(true);
        let _ = main_win.set_minimizable(true);
        let _ = main_win.set_maximizable(true);
        let _ = main_win.set_min_size(Some(LogicalSize::new(960.0, 620.0)));
        let _ = main_win.set_size(LogicalSize::new(1140.0, 740.0));
        #[cfg(target_os = "windows")]
        {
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
            const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
            const DWMWCP_ROUND: u32 = 2;
            if let Ok(hwnd) = main_win.hwnd() {
                unsafe {
                    let _ = DwmSetWindowAttribute(
                        hwnd.0 as isize,
                        DWMWA_WINDOW_CORNER_PREFERENCE,
                        &DWMWCP_ROUND as *const u32 as *const c_void,
                        std::mem::size_of::<u32>() as u32,
                    );
                }
            }
            strip_native_caption_buttons(&main_win);
        }
        let _ = main_win.center();
        let _ = main_win.unminimize();

        // Rede de segurança: se o frontend não chamar `reveal_main_window`, a janela aparece sozinha.
        let fallback = main_win.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(1800));
            if !fallback.is_visible().unwrap_or(true) {
                let _ = fallback.show();
                let _ = fallback.set_focus();
            }
        });
    }
}

#[tauri::command]
fn reveal_main_window(app: tauri::AppHandle) {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.show();
        let _ = main_win.set_focus();
    }
}

fn is_uninstall_arg() -> bool {
    std::env::args().any(|a| a.eq_ignore_ascii_case("--uninstall"))
}

#[tauri::command]
fn is_uninstall_mode() -> bool {
    is_uninstall_arg()
}

#[tauri::command]
fn get_launch_section() -> Option<String> {
    if std::env::args().any(|a| a.eq_ignore_ascii_case("--open-connect")) {
        return Some("connect".to_string());
    }
    if std::env::args().any(|a| a.eq_ignore_ascii_case("--open-cofre")) {
        return Some("cofre".to_string());
    }
    None
}

#[tauri::command]
async fn run_full_uninstall(
    app: tauri::AppHandle,
    remove_user_data: bool,
) -> Result<(), String> {
    let exe_path = std::env::current_exe()
        .map_err(|e| format!("Falha ao localizar diretório da instalação: {}", e))?;
    let install_dir = exe_path
        .parent()
        .map(|p| p.to_path_buf())
        .ok_or_else(|| "Diretório de instalação inválido.".to_string())?;
    let my_pid = std::process::id();

    let dir_esc = install_dir.to_string_lossy().replace('\'', "''");
    let remove_data_flag = if remove_user_data { "$true" } else { "$false" };

    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        // Tira o programa auxiliar do WR Cofre dos navegadores (chaves do registro).
        cofre_bridge::unregister_native_host();

        // Devolve a tela de inicialização do Windows ao normal (antes de apagar as configurações).
        boot::restore_quiet_boot_if_enabled_by_app();
        // E o que o Modo Gamer tenha deixado alterado.
        gaming::restore_on_uninstall();

        let script = format!(
            r#"
$ErrorActionPreference = 'SilentlyContinue'
$myPid = {}
$installDir = '{}'
$removeUserData = {}

# 1. Stop any other running Whale Rocket instances or child ffmpeg processes
Get-Process -Name 'Whale Rocket Suite','whalerocket' -ErrorAction SilentlyContinue | Where-Object {{ $_.Id -ne $myPid }} | Stop-Process -Force -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe'" -ErrorAction SilentlyContinue | Where-Object {{ $_.ExecutablePath -like "$installDir*" }} | ForEach-Object {{ Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }}

# 2. Remove all shortcuts (User & Public Desktop + Start Menu)
$shortcuts = @(
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Whale Rocket Suite.lnk'),
  (Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Whale Rocket Suite.lnk'),
  (Join-Path ([Environment]::GetFolderPath('Programs')) 'Whale Rocket Suite.lnk'),
  (Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Whale Rocket Suite.lnk')
)
foreach ($lnk in $shortcuts) {{
  if ($lnk -and (Test-Path -LiteralPath $lnk)) {{ Remove-Item -LiteralPath $lnk -Force -ErrorAction SilentlyContinue }}
}}
$smFolder = Join-Path ([Environment]::GetFolderPath('Programs')) 'Whale Rocket Suite'
if (Test-Path -LiteralPath $smFolder) {{ Remove-Item -LiteralPath $smFolder -Recurse -Force -ErrorAction SilentlyContinue }}
$commonSmFolder = Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Whale Rocket Suite'
if (Test-Path -LiteralPath $commonSmFolder) {{ Remove-Item -LiteralPath $commonSmFolder -Recurse -Force -ErrorAction SilentlyContinue }}

# 3. Remove Windows Registry entries (Uninstall + Auto-Start)
Remove-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\WhaleRocketSuite' -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -Path 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\WhaleRocketSuite' -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -Path 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\WhaleRocketSuite' -Recurse -Force -ErrorAction SilentlyContinue
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'WhaleRocket' -Force -ErrorAction SilentlyContinue
& schtasks.exe /Delete /TN 'WhaleRocketSuiteAutoStart' /F 2>$null | Out-Null

# 4. Remove AppData settings & WR Live temporary files
if ($removeUserData) {{
  $appDataWr = Join-Path $env:APPDATA 'WhaleRocket'
  if (Test-Path -LiteralPath $appDataWr) {{ Remove-Item -LiteralPath $appDataWr -Recurse -Force -ErrorAction SilentlyContinue }}
  Get-ChildItem -LiteralPath $env:TEMP -ErrorAction SilentlyContinue | Where-Object {{
    ($_.Name -like 'WR-Video-*.mp4') -or ($_.Name -like 'wr_shot_*.png') -or ($_.Name -like 'wr_ocr_*.b64') -or ($_.Name -like 'whalerocket_payload_*.zip')
  }} | Remove-Item -Force -ErrorAction SilentlyContinue
}}
"#,
            my_pid, dir_esc, remove_data_flag
        );

        let _ = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &script,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        // 5. Schedule self-deletion of the installation folder & WebView2 local cache right after exit
        let local_cache = std::env::var("LOCALAPPDATA")
            .map(|l| format!("{}\\com.whalerocket.app", l))
            .unwrap_or_default();
        let cleanup_cmd = if remove_user_data && !local_cache.is_empty() {
            format!(
                "timeout /t 2 /nobreak >nul & rmdir /s /q \"{}\" & rmdir /s /q \"{}\"",
                install_dir.to_string_lossy(),
                local_cache
            )
        } else {
            format!(
                "timeout /t 2 /nobreak >nul & rmdir /s /q \"{}\"",
                install_dir.to_string_lossy()
            )
        };

        let _ = Command::new("cmd.exe")
            .args(["/C", &cleanup_cmd])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();

        Ok(())
    })
    .await
    .map_err(|e| format!("Erro interno na desinstalação: {}", e))??;

    // Give UI 600ms to show completion checkmark, then exit cleanly so cmd.exe removes the folder
    let app_clone = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(650));
        app_clone.exit(0);
    });

    Ok(())
}

#[cfg(target_os = "windows")]
fn ensure_single_instance() -> bool {
    // Allow uninstall mode and elevated relaunch child to pass through
    if is_uninstall_arg() || std::env::args().any(|a| a == "--elevated-relaunch") {
        return true;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateMutexW(
            lp_mutex_attributes: *const std::ffi::c_void,
            b_initial_owner: i32,
            lp_name: *const u16,
        ) -> isize;
        fn GetLastError() -> u32;
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn FindWindowW(lp_class_name: *const u16, lp_window_name: *const u16) -> isize;
        fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
        fn SetForegroundWindow(hwnd: isize) -> i32;
    }

    const ERROR_ALREADY_EXISTS: u32 = 183;
    const SW_RESTORE: i32 = 9;

    let name: Vec<u16> = "Local\\WhaleRocketSuiteSingleInstance\0"
        .encode_utf16()
        .collect();
    unsafe {
        let handle = CreateMutexW(std::ptr::null(), 1, name.as_ptr());
        if handle != 0 && GetLastError() == ERROR_ALREADY_EXISTS {
            for title in ["Whale Rocket Suite\0", "Whale Rocket\0"] {
                let wide: Vec<u16> = title.encode_utf16().collect();
                let hwnd = FindWindowW(std::ptr::null(), wide.as_ptr());
                if hwnd != 0 {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                    let _ = SetForegroundWindow(hwnd);
                    break;
                }
            }
            return false;
        }
    }
    true
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "windows")]
    if !ensure_single_instance() {
        return;
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(SystemState::new())
        .manage(TemperatureState::new())
        .manage(LiveStudioState::new())
        .manage(WidgetStudioState::new())
        .manage(WallpaperStudioState::new())
        .manage(GamingStudioState::new())
        .manage(GamingExtrasState::new())
        .manage(HotkeysState::new())
        .manage(automations::AutomationsState::new())
        .manage(cofre::CofreState::new())
        .manage(cofre_bridge::Bridge::new(Some(cofre::data_dir().join("cofre_pairs.json"))))
        .manage(connect::ConnectState::new(cofre::data_dir().join("connect_pairs.json")))
        .manage(SuiteProState::new())
        .manage(RocketBootState::new())
        .manage(AppBehaviorState {
            minimize_to_tray: AtomicBool::new(false),
            last_tray_notice: Mutex::new(None),
            tray_notice_seq: AtomicU64::new(0),
            tray_notice_ready: AtomicBool::new(false),
            tray_notice_message: Mutex::new(
                "Whale Rocket ainda está em execução na bandeja.".to_string(),
            ),
            tray_menu_ready: AtomicBool::new(false),
            tray_menu_pending_show: AtomicBool::new(false),
        })
        .manage(TrayTelemetryState {
            snapshot: Mutex::new(TrayTelemetrySnapshot::default()),
        })
        .setup(|app| {
            let uninstall_mode = is_uninstall_arg();

            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("main") {
                if uninstall_mode {
                    let _ = window.set_decorations(false);
                    let _ = window.set_resizable(false);
                    let _ = window.set_title("Desinstalar Whale Rocket Suite");
                    let _ = window.set_size(LogicalSize::new(500.0, 330.0));
                    let _ = window.center();
                    let _ = window_vibrancy::apply_acrylic(&window, Some((10, 10, 14, 72)));
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                } else {
                    apply_theme_vibrancy(&window, "dark", "balanced");
                    install_keep_acrylic_active_subclass(&window);
                }
            }

            if uninstall_mode {
                return Ok(());
            }

            live::cleanup_orphaned_temp_files();
            // Energia que ficou alterada se o app fechou no meio de um jogo (antes de qualquer modo ligar).
            power_boost::recover();

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("Whale Rocket Suite")
                .on_tray_icon_event(|tray, event| match event {
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } => {
                        let app = tray.app_handle();
                        if let Some(menu_win) = app.get_webview_window("tray-menu") {
                            let _ = menu_win.hide();
                        }
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                    TrayIconEvent::Click {
                        button: MouseButton::Right,
                        button_state: MouseButtonState::Up,
                        position,
                        ..
                    } => {
                        toggle_tray_menu(tray.app_handle().clone(), position);
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _ = tray_builder.build(app);

            // Background prewarm of the Glass tray menu + restore saved desktop widgets & wallpaper
            let prewarm_app = app.handle().clone();
            std::thread::spawn(move || {
                maybe_run_rocket_boot_on_startup(&prewarm_app);
                std::thread::sleep(std::time::Duration::from_millis(1800));
                create_tray_menu_window(&prewarm_app, None);
                suite_pro::prewarm_wr_palette(&prewarm_app);
                restore_enabled_widgets_internal(&prewarm_app);
                restore_active_wallpaper_on_startup(&prewarm_app);
                start_gaming_background_services(prewarm_app.clone());
                start_gaming_extras_background(prewarm_app.clone());
                start_global_hotkeys_service(prewarm_app.clone());
                cofre::start_cofre_background(prewarm_app.clone());
                cofre_bridge::start_bridge(prewarm_app.clone());
                connect::start_connect_on_startup(prewarm_app.clone());
                automations::start_automations_watcher(prewarm_app.clone());
                sonar_insights::start_proactive_alerts_watcher(prewarm_app.clone());
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "tray-menu" {
                if let WindowEvent::Focused(false) = event {
                    let _ = window.hide();
                }
                return;
            }
            if window.label().starts_with("widget-") {
                if let WindowEvent::Focused(false) = event {
                    let wid = window.label().trim_start_matches("widget-");
                    let always_top = window
                        .state::<WidgetStudioState>()
                        .config
                        .lock()
                        .ok()
                        .and_then(|c| c.widgets.iter().find(|w| w.id == wid).map(|w| w.always_on_top))
                        .unwrap_or(false);
                    if !always_top {
                        if let Some(wv) = window.app_handle().get_webview_window(window.label()) {
                            configure_desktop_widget_hwnd(&wv, false);
                        }
                    }
                }
                return;
            }
            if window.label() == "main" {
                // Minimizar a janela principal também fecha o cofre.
                if let WindowEvent::Resized(_) = event {
                    if window.is_minimized().unwrap_or(false) {
                        cofre::lock_now(window.app_handle());
                    }
                }
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let state = window.state::<AppBehaviorState>();
                    if state.minimize_to_tray.load(Ordering::Relaxed) {
                        api.prevent_close();
                        let _ = window.hide();
                        trim_self_working_set();
                        // O cofre sempre fecha quando o app vai para a bandeja.
                        cofre::lock_now(window.app_handle());
                        trigger_tray_notice_debounced(&state, window);
                    } else {
                        // Sem bandeja: fechar a janela principal encerra o app de verdade.
                        // Janelas ocultas pré-aquecidas (tray-menu, paleta) manteriam o processo vivo.
                        window.app_handle().exit(0);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            atualizacao::update_check,
            atualizacao::update_download_and_open,
            set_window_theme,
            set_minimize_to_tray,
            get_battery_status,
            cofre::cofre_status,
            cofre::cofre_create,
            cofre::cofre_unlock,
            cofre::cofre_unlock_recovery,
            cofre::cofre_unlock_bio,
            cofre::cofre_bio_available,
            cofre::cofre_enable_bio,
            cofre::cofre_disable_bio,
            cofre::cofre_lock,
            cofre::cofre_touch,
            cofre::cofre_list,
            cofre::cofre_get_item,
            cofre::cofre_save_item,
            cofre::cofre_delete_item,
            cofre::cofre_copy_field,
            cofre::cofre_copy_text,
            cofre::cofre_change_master,
            cofre::cofre_set_autolock,
            cofre::cofre_export_backup,
            cofre::cofre_import_backup,
            cofre::cofre_pick_file,
            cofre::cofre_import_csv,
            cofre_bridge::cofre_bridge_status,
            cofre_bridge::cofre_bridge_start_pairing,
            cofre_bridge::cofre_bridge_cancel_pairing,
            cofre_bridge::cofre_bridge_remove_pair,
            cofre_bridge::cofre_bridge_approve,
            cofre_bridge::cofre_bridge_repair,
            cofre_bridge::cofre_bridge_open_folder,
            connect::connect_status,
            connect::connect_has_phone_app,
            connect::connect_open_phone_app,
            connect::connect_set_enabled,
            connect::connect_start_pairing,
            connect::connect_cancel_pairing,
            connect::connect_remove_pair,
            connect::connect_approve,
            connect::connect_set_level,
            connect::connect_set_ask_power,
            connect::connect_action_decide,
            connect::connect_set_remote,
            connect::connect_clear_actions,
            connect::connect_set_score,
            connect::connect_set_theme,
            update_tray_telemetry,
            get_tray_telemetry_snapshot,
            mark_tray_menu_ready,
            hide_tray_menu_window,
            run_tray_action,
            get_tray_notice_message,
            show_tray_notice_window,
            hide_tray_notice_window,
            show_custom_tray_toast,
            get_storage_and_battery_health,
            run_disk_benchmark,
            list_active_connections,
            list_scheduled_tasks_and_services,
            toggle_scheduled_task,
            check_matching_running_app,
            export_video_to_gif,
            is_elevated,
            is_uninstall_mode,
            get_launch_section,
            run_full_uninstall,
            relaunch_as_admin,
            get_system_overview,
            get_hardware_specs,
            get_temperatures,
            get_network_overview,
            run_speed_test,
            run_ping_check,
            set_dns_preset,
            save_report_pdf,
            scan_cleanup_targets,
            run_cleanup,
            run_safe_cleanup,
            clean_ram,
            scan_large_files,
            reveal_in_explorer,
            delete_large_file,
            empty_recycle_bin,
            list_startup_items,
            toggle_startup_item,
            get_auto_start,
            set_auto_start,
            list_installed_programs,
            get_program_icons,
            uninstall_program,
            check_winget_updates,
            upgrade_winget_package,
            list_power_plans,
            set_power_plan,
            flush_dns_cache,
            create_restore_point,
            run_integrity_tool,
            list_heavy_processes,
            kill_process,
            optimize_ssd_trim,
            get_windows_tweaks,
            set_windows_tweak,
            start_window_drag,
            finish_splash_and_show_main,
            reveal_main_window,
            capture_screen_native,
            capture_overlay_photo,
            start_native_recording,
            stop_native_recording,
            save_live_media,
            commit_temp_video,
            delete_live_file,
            extract_text_ocr,
            get_live_studio_capabilities,
            get_live_folder_settings,
            pick_live_folder,
            reset_live_folder_settings,
            open_live_overlay,
            get_overlay_mode,
            list_recent_live_captures,
            load_live_media_data_url,
            open_live_folder,
            get_overlay_backdrop,
            refresh_overlay_backdrop,
            set_overlay_mini_mode,
            set_overlay_preview_mode,
            set_overlay_recording_pill,
            close_live_overlay,
            push_overlay_capture,
            take_pending_overlay_captures,
            get_widgets_config,
            save_widgets_config,
            toggle_desktop_widget,
            set_widget_position,
            set_widget_size,
            reset_widget_size,
            set_widget_pin_top,
            set_widget_variant,
            set_all_widgets_visibility,
            reset_widgets_positions,
            set_widgets_master_enabled,
            remove_all_widgets,
            launch_shortcut_app,
            pick_shortcut_executable,
            broadcast_widget_telemetry,
            get_latest_widget_telemetry,
            fetch_widget_weather,
            run_windows_power_action,
            open_windows_utility,
            get_current_media_info,
            get_recycle_bin_info,
            send_media_key,
            fetch_currency_rates,
            save_widget_layout_preset,
            apply_widget_layout_preset,
            delete_widget_layout_preset,
            get_hotkeys_config,
            get_hotkeys_status,
            save_hotkeys_config,
            get_wallpaper_config,
            get_wallpaper_runtime_status,
            broadcast_wallpaper_loop_sync,
            get_wallpaper_monitors,
            pick_wallpaper_files,
            remove_wallpaper_item,
            apply_wallpaper_item,
            update_wallpaper_settings,
            toggle_wallpaper_pause,
            next_playlist_wallpaper,
            restore_default_wallpaper,
            set_wallpaper_master_enabled,
            get_gaming_config,
            save_gaming_config,
            get_gaming_session_status,
            activate_gaming_mode,
            deactivate_gaming_mode,
            toggle_gaming_overlay,
            resize_gaming_overlay,
            get_gaming_fps_snapshot,
            gaming::measure_game_fps,
            gaming::open_display_settings,
            power_boost::begin_power_boost,
            power_boost::end_power_boost,
            update_gaming_thermal_peaks,
            pick_game_executable,
            scan_installed_games,
            list_audio_mixer_state,
            set_master_audio,
            set_app_audio,
            set_default_audio_device,
            get_clipboard_history,
            copy_clipboard_entry,
            toggle_pin_clipboard_entry,
            add_pinned_snippet,
            delete_clipboard_entry,
            clear_unpinned_clipboard,
            copy_clipboard_image,
            read_clipboard_image_data_url,
            paste_clipboard_entry,
            update_clipboard_entry_text,
            export_pinned_snippets,
            import_pinned_snippets,
            export_wr_profile,
            import_wr_profile,
            get_awake_status,
            set_awake_mode,
            list_critical_drivers,
            scan_driver_updates,
            install_windows_driver_updates,
            download_and_run_official_driver,
            open_windows_update,
            get_environment_config,
            save_environment_config,
            apply_environment_mode,
            toggle_wr_palette,
            hide_wr_palette,
            get_rocket_boot_config,
            get_rocket_boot_media_url,
            save_rocket_boot_config,
            pick_rocket_boot_media,
            set_quiet_windows_boot,
            reset_rocket_boot_defaults,
            preview_rocket_boot,
            close_rocket_boot_window,
            cofre::cofre_health_report,
            cofre::cofre_list_backups,
            sonar_insights::get_windows_crash_report,
            sonar_insights::record_health_snapshot,
            sonar_insights::get_health_timeline,
            sonar_insights::scan_disk_usage,
            automations::get_automation_rules,
            automations::save_automation_rules,
            automations::get_connect_deck,
            automations::save_connect_deck,
            programs::find_uninstall_leftovers,
            programs::remove_uninstall_leftovers
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                let g_state = app_handle.state::<GamingStudioState>();
                let _ = deactivate_gaming_mode_internal(app_handle, &g_state, false);
                power_boost::recover();
                app_handle.state::<SuiteProState>().shutdown();
                app_handle.state::<GamingExtrasState>().shutdown();
                app_handle.state::<TemperatureState>().shutdown();
                app_handle.state::<LiveStudioState>().shutdown();
            }
        });
}
