use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct RocketBootConfig {
    pub enabled: bool,
    pub preset: String,
    pub welcome_text: String,
    pub subtitle_text: String,
    pub duration_sec: u32,
    pub custom_media_path: Option<String>,
    pub quiet_windows_boot: bool,
}

impl Default for RocketBootConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            preset: "whale-launch".to_string(),
            welcome_text: "Bem-vindo ao seu PC".to_string(),
            subtitle_text: "Whale Rocket Suite".to_string(),
            duration_sec: 3,
            custom_media_path: None,
            quiet_windows_boot: false,
        }
    }
}

pub struct RocketBootState {
    pub config: Arc<Mutex<RocketBootConfig>>,
}

impl RocketBootState {
    pub fn new() -> Self {
        Self {
            config: Arc::new(Mutex::new(load_boot_config())),
        }
    }
}

fn boot_config_path() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(PathBuf::from(appdata).join("WhaleRocket").join("rocket_boot.json"));
    }
    std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".whalerocket_boot.json"))
}

fn load_boot_config() -> RocketBootConfig {
    if let Some(p) = boot_config_path() {
        if let Ok(raw) = std::fs::read_to_string(&p) {
            if let Ok(parsed) = serde_json::from_str::<RocketBootConfig>(&raw) {
                return parsed;
            }
        }
    }
    RocketBootConfig::default()
}

fn persist_boot_config(cfg: &RocketBootConfig) -> Result<(), String> {
    let p = boot_config_path().ok_or_else(|| "Pasta de configurações indisponível.".to_string())?;
    if let Some(parent) = p.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Falha ao serializar Rocket Boot: {}", e))?;
    std::fs::write(&p, json).map_err(|e| format!("Falha ao salvar Rocket Boot: {}", e))
}

/* ============================================================================
 * Loopback HTTP Range Media Server for Custom Boot Video/GIF/Image
 * ========================================================================== */

static BOOT_MEDIA_PORT: OnceLock<u16> = OnceLock::new();
static BOOT_MEDIA_FILE: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();

fn media_mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "gif" => "image/gif",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

fn ensure_boot_media_server() -> u16 {
    let file_slot = BOOT_MEDIA_FILE.get_or_init(|| Mutex::new(None));
    *BOOT_MEDIA_PORT.get_or_init(|| {
        let listener = match TcpListener::bind("127.0.0.1:0") {
            Ok(l) => l,
            Err(_) => return 0,
        };
        let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
        let slot_ref = file_slot;
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                // Uma conexão parada (o vídeo pausa a leitura) não pode travar as outras.
                std::thread::spawn(move || serve_boot_media(stream, slot_ref));
            }
        });
        port
    })
}

fn serve_boot_media(mut stream: std::net::TcpStream, slot_ref: &'static Mutex<Option<PathBuf>>) {
    let timeout = Some(std::time::Duration::from_secs(10));
    let _ = stream.set_read_timeout(timeout);
    let _ = stream.set_write_timeout(timeout);
                let mut req_buf = [0u8; 2048];
                let n = stream.read(&mut req_buf).unwrap_or(0);
                if n == 0 {
                    return;
                }
                let req = String::from_utf8_lossy(&req_buf[..n]);
                let path_opt = slot_ref.lock().ok().and_then(|g| g.clone());
                let Some(file_path) = path_opt else {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                    return;
                };
                let Ok(mut f) = std::fs::File::open(&file_path) else {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                    return;
                };
                let total = f.metadata().map(|m| m.len()).unwrap_or(0);
                let mime = media_mime(&file_path);

                let mut start: u64 = 0;
                let mut end: u64 = total.saturating_sub(1);
                let mut is_range = false;
                for line in req.lines() {
                    if let Some(rest) = line
                        .strip_prefix("Range: bytes=")
                        .or_else(|| line.strip_prefix("range: bytes="))
                    {
                        is_range = true;
                        let mut parts = rest.trim().split('-');
                        if let Some(s) = parts.next().and_then(|v| v.parse::<u64>().ok()) {
                            start = s.min(total.saturating_sub(1));
                        }
                        if let Some(e) = parts.next().and_then(|v| v.parse::<u64>().ok()) {
                            end = e.min(total.saturating_sub(1));
                        }
                    }
                }
                if end < start {
                    end = total.saturating_sub(1);
                }
                let len = if total == 0 { 0 } else { end - start + 1 };

                let header = if is_range {
                    format!(
                        "HTTP/1.1 206 Partial Content\r\nContent-Type: {}\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
                        mime, len, start, end, total
                    )
                } else {
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
                        mime, len
                    )
                };
                if stream.write_all(header.as_bytes()).is_err() {
                    return;
                }
                use std::io::Seek;
                let _ = f.seek(std::io::SeekFrom::Start(start));
                let mut remaining = len;
                let mut buf = [0u8; 65536];
                while remaining > 0 {
                    let to_read = (remaining as usize).min(buf.len());
                    match f.read(&mut buf[..to_read]) {
                        Ok(0) | Err(_) => break,
                        Ok(read_n) => {
                            if stream.write_all(&buf[..read_n]).is_err() {
                                break;
                            }
                            remaining -= read_n as u64;
                        }
                    }
                }
}

#[tauri::command]
pub fn get_rocket_boot_config(state: tauri::State<'_, RocketBootState>) -> RocketBootConfig {
    state.config.lock().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
pub fn get_rocket_boot_media_url(state: tauri::State<'_, RocketBootState>) -> Option<String> {
    let path_str = state
        .config
        .lock()
        .ok()
        .and_then(|g| g.custom_media_path.clone())?;
    let p = PathBuf::from(&path_str);
    if !p.exists() {
        return None;
    }
    let port = ensure_boot_media_server();
    if port == 0 {
        return None;
    }
    if let Some(slot) = BOOT_MEDIA_FILE.get() {
        if let Ok(mut g) = slot.lock() {
            *g = Some(p.clone());
        }
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("bin")
        .to_ascii_lowercase();
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    Some(format!("http://127.0.0.1:{}/media.{}?t={}", port, ext, ts))
}

/// O Boot Silencioso só muda pelo comando dele; a inicialização automática só é
/// registrada quando o Rocket Boot passa de desligado para ligado.
fn merge_saved_config(current: &RocketBootConfig, mut incoming: RocketBootConfig) -> (RocketBootConfig, bool) {
    incoming.duration_sec = incoming.duration_sec.clamp(2, 8);
    incoming.quiet_windows_boot = current.quiet_windows_boot;
    let register_autostart = incoming.enabled && !current.enabled;
    (incoming, register_autostart)
}

#[tauri::command]
pub fn save_rocket_boot_config(
    app: tauri::AppHandle,
    state: tauri::State<'_, RocketBootState>,
    config: RocketBootConfig,
) -> Result<RocketBootConfig, String> {
    let current = state.config.lock().map(|g| g.clone()).unwrap_or_default();
    let (config, register_autostart) = merge_saved_config(&current, config);
    persist_boot_config(&config)?;
    if let Ok(mut g) = state.config.lock() {
        *g = config.clone();
    }
    // O Rocket Boot precisa que o app abra junto com o Windows.
    if register_autostart {
        std::thread::spawn(|| {
            let _ = crate::startup::set_auto_start(true);
        });
    }
    if let Some(m) = app.get_webview_window("main") {
        let _ = m.emit("wr-boot-config-updated", &config);
    }
    Ok(config)
}

#[tauri::command]
pub async fn pick_rocket_boot_media() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| -> Result<Option<String>, String> {
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'Escolher Vídeo, GIF ou Imagem para Rocket Boot'
$dlg.Filter = 'Mídia Suportada (*.mp4;*.webm;*.gif;*.png;*.jpg;*.jpeg;*.webp)|*.mp4;*.webm;*.gif;*.png;*.jpg;*.jpeg;*.webp'
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  Write-Output $dlg.FileName
}
"#;
        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-STA", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao abrir seletor de arquivos: {}", e))?;

        let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if path.is_empty() {
            Ok(None)
        } else {
            Ok(Some(path))
        }
    })
    .await
    .map_err(|e| format!("Erro ao selecionar mídia: {}", e))?
}

fn run_quietboot(value: &str) -> Result<(), String> {
    let out = Command::new("bcdedit.exe")
        .args(["/set", "{current}", "quietboot", value])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Falha ao executar bcdedit: {}", e))?;
    if out.status.success() {
        Ok(())
    } else {
        Err("Não foi possível alterar esta opção. Feche e abra o Whale Rocket novamente e tente de novo.".to_string())
    }
}

/// Desfaz o Boot Silencioso, mas só se foi o Whale Rocket que o ligou.
pub fn restore_quiet_boot_if_enabled_by_app() {
    let mut cfg = load_boot_config();
    if cfg.quiet_windows_boot && run_quietboot("no").is_ok() {
        cfg.quiet_windows_boot = false;
        let _ = persist_boot_config(&cfg);
    }
}

#[tauri::command]
pub async fn set_quiet_windows_boot(
    state: tauri::State<'_, RocketBootState>,
    enabled: bool,
) -> Result<RocketBootConfig, String> {
    let val = if enabled { "yes" } else { "no" };
    tauri::async_runtime::spawn_blocking(move || run_quietboot(val))
    .await
    .map_err(|e| format!("Erro interno: {}", e))??;

    let mut cfg = state.config.lock().map(|g| g.clone()).unwrap_or_default();
    cfg.quiet_windows_boot = enabled;
    let _ = persist_boot_config(&cfg);
    if let Ok(mut g) = state.config.lock() {
        *g = cfg.clone();
    }
    Ok(cfg)
}

#[tauri::command]
pub async fn reset_rocket_boot_defaults(
    app: tauri::AppHandle,
    state: tauri::State<'_, RocketBootState>,
) -> Result<RocketBootConfig, String> {
    let _ = tauri::async_runtime::spawn_blocking(restore_quiet_boot_if_enabled_by_app).await;

    // Se o Windows recusou desfazer, o registro continua para uma nova tentativa.
    let def = RocketBootConfig {
        quiet_windows_boot: load_boot_config().quiet_windows_boot,
        ..Default::default()
    };
    persist_boot_config(&def)?;
    if let Ok(mut g) = state.config.lock() {
        *g = def.clone();
    }
    if let Some(m) = app.get_webview_window("main") {
        let _ = m.emit("wr-boot-config-updated", &def);
    }
    Ok(def)
}

static BOOT_WINDOW_GENERATION: AtomicU64 = AtomicU64::new(0);

/// A tela fica por cima de tudo: se a animação travar, o Rust fecha a janela.
fn watchdog_ms(duration_sec: u32) -> u64 {
    u64::from(duration_sec.clamp(2, 8)) * 1000 + 4000
}

fn arm_boot_watchdog(app: &tauri::AppHandle) {
    let generation = BOOT_WINDOW_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let duration = app
        .state::<RocketBootState>()
        .config
        .lock()
        .map(|g| g.duration_sec)
        .unwrap_or(3);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(watchdog_ms(duration)));
        // Uma janela mais nova (outro teste) tem o próprio prazo.
        if BOOT_WINDOW_GENERATION.load(Ordering::SeqCst) == generation {
            if let Some(win) = app.get_webview_window("rocket-boot") {
                let _ = win.destroy();
            }
        }
    });
}

pub fn launch_rocket_boot_window_internal(app: &tauri::AppHandle) {
    if let Some(existing) = app.get_webview_window("rocket-boot") {
        let _ = existing.destroy();
    }

    if let Ok(win) = WebviewWindowBuilder::new(
        app,
        "rocket-boot",
        WebviewUrl::App("index.html".into()),
    )
    .title("Rocket Boot")
    .fullscreen(true)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .focused(true)
    .build()
    {
        arm_boot_watchdog(app);
        let _ = win.show();
        let _ = win.set_focus();
        #[cfg(target_os = "windows")]
        {
            #[link(name = "user32")]
            unsafe extern "system" {
                fn AllowSetForegroundWindow(dw_process_id: u32) -> i32;
                fn SetForegroundWindow(hwnd: isize) -> i32;
                fn SetWindowPos(
                    hwnd: isize,
                    hwnd_insert_after: isize,
                    x: i32,
                    y: i32,
                    cx: i32,
                    cy: i32,
                    flags: u32,
                ) -> i32;
            }
            if let Ok(hwnd) = win.hwnd() {
                unsafe {
                    let _ = AllowSetForegroundWindow(0xFFFF_FFFF);
                    let _ = SetWindowPos(hwnd.0 as isize, -1, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
                    let _ = SetForegroundWindow(hwnd.0 as isize);
                }
            }
        }
    }
}

#[tauri::command]
pub async fn preview_rocket_boot(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        launch_rocket_boot_window_internal(&app);
    });
}

#[tauri::command]
pub fn close_rocket_boot_window(app: tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("rocket-boot") {
        let _ = win.destroy();
    }
}

/// Runs Rocket Boot animation on Windows logon (compatible with Fast Startup where OS uptime does not reset).
pub fn maybe_run_rocket_boot_on_startup(app: &tauri::AppHandle) {
    let enabled = app
        .state::<RocketBootState>()
        .config
        .lock()
        .map(|g| g.enabled)
        .unwrap_or(false);
    if !enabled {
        return;
    }

    let is_autostart = std::env::args().any(|a| a.eq_ignore_ascii_case("--autostart"));
    let uptime_secs = sysinfo::System::uptime().unwrap_or(9999);

    // Check explorer.exe run_time (always resets on Windows logon even with Fast Startup!)
    let mut fresh_logon = false;
    let mut explorer_pid: u32 = 0;
    if let Ok(mut sys) = sysinfo::System::new() {
        sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
        for (pid, proc_) in sys.processes() {
            if proc_.name().to_string_lossy().eq_ignore_ascii_case("explorer.exe") {
                explorer_pid = pid.as_u32();
                if proc_.run_time() <= 240 {
                    fresh_logon = true;
                }
                break;
            }
        }
    }

    if is_autostart || uptime_secs <= 180 || fresh_logon {
        // Ensure we only play once per Windows logon session
        if explorer_pid > 0 {
            let marker = std::env::temp_dir().join(format!("wr_boot_played_{}.flag", explorer_pid));
            if marker.exists() && !is_autostart {
                return;
            }
            let _ = std::fs::write(&marker, b"1");
        }
        launch_rocket_boot_window_internal(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpStream;
    use std::time::Duration;

    fn ligado() -> RocketBootConfig {
        RocketBootConfig { enabled: true, ..Default::default() }
    }

    #[test]
    fn configuracao_antiga_sem_campos_novos_continua_valendo() {
        let cfg: RocketBootConfig = serde_json::from_str(r#"{"enabled":true,"preset":"cyber-sonar"}"#).unwrap();
        assert!(cfg.enabled);
        assert_eq!(cfg.preset, "cyber-sonar");
        assert_eq!(cfg.duration_sec, 3);
    }

    #[test]
    fn salvar_nao_muda_o_estado_do_boot_silencioso() {
        let atual = RocketBootConfig { quiet_windows_boot: true, ..Default::default() };
        let (novo, _) = merge_saved_config(&atual, ligado());
        assert!(novo.quiet_windows_boot, "tela desatualizada não pode apagar o registro");
    }

    #[test]
    fn inicializacao_automatica_so_ao_ligar() {
        assert!(merge_saved_config(&RocketBootConfig::default(), ligado()).1);
        assert!(!merge_saved_config(&ligado(), ligado()).1, "trocar de modelo não recria a tarefa");
        assert!(!merge_saved_config(&ligado(), RocketBootConfig::default()).1);
    }

    #[test]
    fn a_janela_tem_prazo_maximo_para_fechar() {
        assert_eq!(watchdog_ms(3), 7_000);
        assert_eq!(watchdog_ms(0), 6_000);
        assert_eq!(watchdog_ms(999), 12_000);
    }

    #[test]
    fn midia_responde_mesmo_com_outra_conexao_parada() {
        let arquivo = std::env::temp_dir().join("wr_boot_teste.png");
        std::fs::write(&arquivo, b"0123456789").unwrap();
        let port = ensure_boot_media_server();
        *BOOT_MEDIA_FILE.get().unwrap().lock().unwrap() = Some(arquivo.clone());

        let _parada = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let mut segunda = TcpStream::connect(("127.0.0.1", port)).unwrap();
        segunda.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        segunda.write_all(b"GET /media.png HTTP/1.1\r\nRange: bytes=2-5\r\n\r\n").unwrap();
        let mut resposta = String::new();
        let _ = segunda.read_to_string(&mut resposta);
        let _ = std::fs::remove_file(arquivo);

        assert!(resposta.starts_with("HTTP/1.1 206"), "sem resposta: {resposta:?}");
        assert!(resposta.ends_with("2345"));
    }
}
