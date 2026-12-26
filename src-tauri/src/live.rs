use serde::{Deserialize, Serialize};
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{
    Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewUrl,
    WebviewWindowBuilder,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const BAR_W: f64 = 1080.0;
const BAR_H: f64 = 58.0;
const REC_PILL_SIZE: f64 = 56.0;
const REC_EXPANDED_W: f64 = 388.0;
const REC_EXPANDED_H: f64 = 56.0;

/// Excludes the WR Live overlay window from Windows screen captures (photos, gdigrab video, DXGI)
/// while keeping it 100% visible to the user on screen (Windows 10 2004+ / Windows 11).
#[cfg(target_os = "windows")]
fn apply_exclude_from_capture(window: &tauri::WebviewWindow) -> bool {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn SetWindowDisplayAffinity(hwnd: isize, dw_affinity: u32) -> i32;
    }
    const WDA_EXCLUDEFROMCAPTURE: u32 = 0x0000_0011;
    if let Ok(hwnd) = window.hwnd() {
        let ok = unsafe { SetWindowDisplayAffinity(hwnd.0 as isize, WDA_EXCLUDEFROMCAPTURE) };
        return ok != 0;
    }
    false
}

#[cfg(not(target_os = "windows"))]
fn apply_exclude_from_capture(_window: &tauri::WebviewWindow) -> bool {
    false
}

/// Disables native Windows 11 DWM border & frame rounding on transparent borderless overlays
/// so CSS border-radius renders cleanly with zero light-gray DWM border around the window.
#[cfg(target_os = "windows")]
fn apply_rounded_corners(window: &tauri::WebviewWindow, _rounded: bool) {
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
    if let Ok(hwnd) = window.hwnd() {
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

#[cfg(not(target_os = "windows"))]
fn apply_rounded_corners(_window: &tauri::WebviewWindow, _rounded: bool) {}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NativeScreenshot {
    pub data_url: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LiveMonitorGeometry {
    pub index: usize,
    pub name: String,
    pub device_name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub is_primary: bool,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LiveStudioCapabilities {
    pub encoder_id: String,
    pub encoder_label: String,
    pub gpu_name: String,
    pub recommended_bitrate_bps: u32,
    pub monitors: Vec<LiveMonitorGeometry>,
    pub microphones: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OverlayCapturePayload {
    pub kind: String,
    pub name: String,
    pub data_url: String,
    pub width: u32,
    pub height: u32,
    pub size_bytes: u64,
    pub duration_sec: Option<u32>,
    pub ocr_text: Option<String>,
    pub saved_path: Option<String>,
}

pub struct ActiveRecording {
    pub child: Child,
    pub output_path: PathBuf,
    pub filename: String,
    pub width: u32,
    pub height: u32,
    pub started_at: Instant,
    pub click_effect_stop: Option<Arc<AtomicBool>>,
}

pub struct LiveStudioState {
    pub capabilities_cache: Mutex<Option<LiveStudioCapabilities>>,
    pub backdrop: Mutex<Option<NativeScreenshot>>,
    pub pending_captures: Mutex<Vec<OverlayCapturePayload>>,
    pub recording: Mutex<Option<ActiveRecording>>,
    pub overlay_mode: Mutex<String>,
}

impl LiveStudioState {
    pub fn new() -> Self {
        Self {
            capabilities_cache: Mutex::new(None),
            backdrop: Mutex::new(None),
            pending_captures: Mutex::new(Vec::new()),
            recording: Mutex::new(None),
            overlay_mode: Mutex::new("photo".to_string()),
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.recording.lock() {
            if let Some(mut active) = guard.take() {
                if let Some(ref flag) = active.click_effect_stop {
                    flag.store(true, Ordering::Relaxed);
                }
                if let Some(mut stdin) = active.child.stdin.take() {
                    let _ = stdin.write_all(b"q\n");
                    let _ = stdin.flush();
                }
                let _ = active.child.kill();
                let _ = active.child.wait();
            }
        }
    }
}

/// Cleans up orphaned temporary WR Live files older than 2 hours in %TEMP% on app startup.
pub fn cleanup_orphaned_temp_files() {
    std::thread::spawn(|| {
        use std::time::{Duration, SystemTime};
        let temp_dir = std::env::temp_dir();
        let cutoff = Duration::from_secs(2 * 60 * 60);
        let now = SystemTime::now();

        if let Ok(entries) = std::fs::read_dir(&temp_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let name = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or_default();
                let is_wr_temp = (name.starts_with("WR-Video-") && name.ends_with(".mp4"))
                    || (name.starts_with("wr_shot_") && name.ends_with(".png"))
                    || (name.starts_with("wr_ocr_") && name.ends_with(".b64"));
                if !is_wr_temp {
                    continue;
                }
                if let Ok(meta) = entry.metadata() {
                    if let Ok(modified) = meta.modified() {
                        if let Ok(age) = now.duration_since(modified) {
                            if age >= cutoff {
                                let _ = std::fs::remove_file(&path);
                            }
                        }
                    }
                }
            }
        }
    });
}

/* ============================================================================
 * Local Loopback HTTP Range Media Server (instant video preview, thumbnails & player)
 * Supports arbitrary MP4/WebM sizes (zero Base64 memory spikes, instant seeking!)
 * ========================================================================== */
static LIVE_MEDIA_PORT: std::sync::OnceLock<u16> = std::sync::OnceLock::new();
static LIVE_MEDIA_TOKEN: std::sync::OnceLock<String> = std::sync::OnceLock::new();

fn live_media_token() -> &'static str {
    LIVE_MEDIA_TOKEN
        .get_or_init(|| {
            let mut bytes = [0u8; 24];
            let _ = getrandom::fill(&mut bytes);
            bytes.iter().map(|b| format!("{:02x}", b)).collect()
        })
        .as_str()
}

fn pct_encode_path(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 3);
    for b in input.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn pct_decode_path(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(v) = u8::from_str_radix(hex_str, 16) {
                    out.push(v);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn is_allowed_live_media_path(p: &std::path::Path) -> bool {
    let Ok(canon) = p.canonicalize() else {
        return false;
    };
    let ext = canon
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "mp4" | "webm" | "png" | "jpg" | "jpeg" | "gif") {
        return false;
    }
    let mut allowed_roots: Vec<PathBuf> = Vec::new();
    if let Ok(v) = resolve_media_dir("video") {
        if let Ok(c) = v.canonicalize() {
            allowed_roots.push(c);
        }
    }
    if let Ok(ph) = resolve_media_dir("photo") {
        if let Ok(c) = ph.canonicalize() {
            allowed_roots.push(c);
        }
    }
    if let Ok(tmp) = std::env::temp_dir().canonicalize() {
        allowed_roots.push(tmp);
    }
    allowed_roots.iter().any(|root| canon.starts_with(root))
}

fn handle_live_media_client(mut stream: std::net::TcpStream) {
    use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(5)));
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });

    let mut req_line = String::new();
    if reader.read_line(&mut req_line).unwrap_or(0) == 0 {
        return;
    }
    let parts: Vec<&str> = req_line.split_whitespace().collect();
    if parts.len() < 2 {
        return;
    }
    let method = parts[0];
    let target = parts[1];

    let mut range_hdr: Option<String> = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some(rest) = trimmed.strip_prefix("Range:").or_else(|| trimmed.strip_prefix("range:")) {
            range_hdr = Some(rest.trim().to_string());
        }
    }

    let query = target.split_once('?').map(|(_, q)| q).unwrap_or("");
    let mut raw_token = "";
    let mut raw_path = String::new();
    for part in query.split('&') {
        if let Some(v) = part.strip_prefix("token=") {
            raw_token = v;
        } else if let Some(v) = part.strip_prefix("path=") {
            raw_path = pct_decode_path(v);
        }
    }

    if raw_token != live_media_token() {
        let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
    }

    let file_path = PathBuf::from(&raw_path);
    if raw_path.is_empty() || !is_allowed_live_media_path(&file_path) {
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
    }

    let Ok(mut file) = std::fs::File::open(&file_path) else {
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
    };
    let Ok(meta) = file.metadata() else {
        return;
    };
    let total_len = meta.len();
    if total_len == 0 {
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
    }

    let ext = file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let mime = match ext.as_str() {
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "gif" => "image/gif",
        "jpg" | "jpeg" => "image/jpeg",
        _ => "image/png",
    };

    let (status_line, start, end) = if let Some(ref rh) = range_hdr {
        if let Some(spec) = rh.strip_prefix("bytes=") {
            let mut it = spec.split('-');
            let s = it.next().and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
            let e = it
                .next()
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(total_len - 1)
                .min(total_len - 1);
            if s <= e && s < total_len {
                ("HTTP/1.1 206 Partial Content", s, e)
            } else {
                ("HTTP/1.1 200 OK", 0, total_len - 1)
            }
        } else {
            ("HTTP/1.1 200 OK", 0, total_len - 1)
        }
    } else {
        ("HTTP/1.1 200 OK", 0, total_len - 1)
    };

    let chunk_len = end - start + 1;
    let mut header = format!(
        "{}\r\nContent-Type: {}\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nX-Content-Type-Options: nosniff\r\nCache-Control: private, no-store\r\nConnection: close\r\n",
        status_line, mime, chunk_len
    );
    if status_line.starts_with("HTTP/1.1 206") {
        header.push_str(&format!(
            "Content-Range: bytes {}-{}/{}\r\n",
            start, end, total_len
        ));
    }
    header.push_str("\r\n");

    if stream.write_all(header.as_bytes()).is_err() || method == "HEAD" {
        return;
    }

    if file.seek(SeekFrom::Start(start)).is_err() {
        return;
    }
    let mut remaining = chunk_len;
    let mut buf = [0u8; 64 * 1024];
    while remaining > 0 {
        let to_read = (remaining as usize).min(buf.len());
        match file.read(&mut buf[..to_read]) {
            Ok(0) => break,
            Ok(n) => {
                if stream.write_all(&buf[..n]).is_err() {
                    break;
                }
                remaining -= n as u64;
            }
            Err(_) => break,
        }
    }
}

fn ensure_live_media_server() -> u16 {
    *LIVE_MEDIA_PORT.get_or_init(|| {
        if let Ok(listener) = std::net::TcpListener::bind("127.0.0.1:0") {
            let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
            if port > 0 {
                std::thread::spawn(move || {
                    for conn in listener.incoming().flatten() {
                        std::thread::spawn(move || handle_live_media_client(conn));
                    }
                });
                return port;
            }
        }
        0
    })
}

fn build_live_media_url(path: &std::path::Path) -> String {
    let port = ensure_live_media_server();
    if port == 0 {
        return String::new();
    }
    let path_str = path.to_string_lossy();
    format!(
        "http://127.0.0.1:{}/media?token={}&path={}",
        port,
        live_media_token(),
        pct_encode_path(&path_str)
    )
}

/* ============================================================================
 * Ultra-fast pure Rust Base64 encode/decode (replaces slow PowerShell spawns)
 * ========================================================================== */
fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 63) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 63) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity((input.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for b in input.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\r' | b'\n' | b' ' | b'\t' => continue,
            _ => return Err("Base64 inválido.".to_string()),
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Ok(out)
}

pub(crate) fn find_ffmpeg_exe(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            let next_to_exe = exe_dir.join("resources").join("video").join("ffmpeg.exe");
            if next_to_exe.exists() {
                return Some(next_to_exe);
            }
            if let Some(src_tauri_dir) = exe_dir.parent().and_then(|p| p.parent()) {
                let dev_rel = src_tauri_dir
                    .join("resources")
                    .join("video")
                    .join("ffmpeg.exe");
                if dev_rel.exists() {
                    return Some(dev_rel);
                }
            }
        }
    }

    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("resources").join("video").join("ffmpeg.exe");
        if bundled.exists() {
            return Some(bundled);
        }
        let bundled_flat = res_dir.join("video").join("ffmpeg.exe");
        if bundled_flat.exists() {
            return Some(bundled_flat);
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        let dev1 = cwd.join("resources").join("video").join("ffmpeg.exe");
        if dev1.exists() {
            return Some(dev1);
        }
        let dev2 = cwd
            .join("src-tauri")
            .join("resources")
            .join("video")
            .join("ffmpeg.exe");
        if dev2.exists() {
            return Some(dev2);
        }
    }

    None
}

fn list_dshow_microphones(ffmpeg: &PathBuf) -> Vec<String> {
    let out = Command::new(ffmpeg)
        .args(["-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    let mut mics = Vec::new();
    if let Ok(o) = out {
        let stderr = String::from_utf8_lossy(&o.stderr);
        for line in stderr.lines() {
            if line.contains("(audio)") {
                if let Some(first_q) = line.find('"') {
                    if let Some(second_q) = line[first_q + 1..].find('"') {
                        let name = &line[first_q + 1..first_q + 1 + second_q];
                        if !name.is_empty() {
                            mics.push(name.to_string());
                        }
                    }
                }
            }
        }
    }
    mics
}

fn query_monitors_and_gpu() -> Result<LiveStudioCapabilities, String> {
    let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WrLiveMon {
  [DllImport("user32.dll")]
  public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DISPLAY_DEVICE {
    public int cb;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
    public int StateFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern bool EnumDisplayDevicesW(string lpDevice, uint iDevNum, ref DISPLAY_DEVICE lpDisplayDevice, uint dwFlags);
}
'@ -ErrorAction SilentlyContinue
[void][WrLiveMon]::SetProcessDPIAware()

$gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object { ([string]$_.Name).Trim() } | Where-Object { $_ })
$primaryGpu = ($gpus | Where-Object { $_ -match 'NVIDIA|GeForce|RTX|GTX|Radeon|AMD|Arc' } | Select-Object -First 1)
if (-not $primaryGpu) { $primaryGpu = ($gpus | Select-Object -First 1) }
if (-not $primaryGpu) { $primaryGpu = 'Adaptador Gráfico Padrão Windows' }

$encId = 'libx264'
$encLabel = 'FFmpeg H.264 Ultrafast (Universal Multi-PC)'
$bitrate = 8000000

if ($primaryGpu -match 'NVIDIA|GeForce|RTX|GTX') {
  $encId = 'h264_nvenc'
  $encLabel = 'FFmpeg + NVIDIA NVENC H.264 (Hardware)'
  $bitrate = 14000000
} elseif ($primaryGpu -match 'AMD|Radeon') {
  $encId = 'h264_amf'
  $encLabel = 'FFmpeg + AMD AMF H.264 (Hardware)'
  $bitrate = 12000000
} elseif ($primaryGpu -match 'Intel|Iris|UHD|HD Graphics|Arc') {
  $encId = 'h264_qsv'
  $encLabel = 'FFmpeg + Intel QuickSync H.264 (Hardware)'
  $bitrate = 10000000
}

$wmiMons = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorID)
$screens = @([System.Windows.Forms.Screen]::AllScreens)
$monList = @()

for ($i = 0; $i -lt $screens.Count; $i++) {
  $sc = $screens[$i]
  $dd = New-Object WrLiveMon+DISPLAY_DEVICE
  $dd.cb = [Runtime.InteropServices.Marshal]::SizeOf($dd)
  $matched = $null
  if ([WrLiveMon]::EnumDisplayDevicesW($sc.DeviceName, 0, [ref]$dd, 1) -and $dd.DeviceID) {
    $idNorm = ($dd.DeviceID -replace '^\\\\\?\\', '' -replace '#\{.*$', '' -replace '#', '\').ToUpper()
    $matched = $wmiMons | Where-Object { $_.InstanceName -and $_.InstanceName.ToUpper().StartsWith($idNorm) } | Select-Object -First 1
  }
  $mName = ''
  $mCode = ''
  if ($matched) {
    if ($matched.UserFriendlyName) {
      $mName = ([System.Text.Encoding]::ASCII.GetString(($matched.UserFriendlyName | Where-Object { $_ -ne 0 }))).Trim()
    }
    if ($matched.ManufacturerName) {
      $mCode = ([System.Text.Encoding]::ASCII.GetString(($matched.ManufacturerName | Where-Object { $_ -ne 0 }))).Trim()
    }
  }
  if (-not $mName) {
    if ($mCode) { $mName = "Tela ($mCode)" }
    elseif ($sc.Primary) { $mName = "Monitor Principal" }
    else { $mName = "Monitor #$($i + 1)" }
  }
  $monList += [ordered]@{
    index = $i
    name = $mName
    deviceName = [string]$sc.DeviceName
    x = [int]$sc.Bounds.X
    y = [int]$sc.Bounds.Y
    width = [uint32]$sc.Bounds.Width
    height = [uint32]$sc.Bounds.Height
    isPrimary = [bool]$sc.Primary
  }
}

$out = [ordered]@{
  encoderId = $encId
  encoderLabel = $encLabel
  gpuName = $primaryGpu
  recommendedBitrateBps = [uint32]$bitrate
  monitors = @($monList)
  microphones = @()
}
$out | ConvertTo-Json -Depth 4 -Compress
"#;

    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Falha ao detectar capacidades de vídeo: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if stdout.is_empty() {
        return Err("Não foi possível detectar monitores e codificador.".to_string());
    }

    serde_json::from_str::<LiveStudioCapabilities>(&stdout)
        .map_err(|e| format!("Falha ao interpretar capacidades: {}", e))
}

fn get_or_load_capabilities(
    app: &tauri::AppHandle,
    state: &LiveStudioState,
) -> Result<LiveStudioCapabilities, String> {
    if let Ok(guard) = state.capabilities_cache.lock() {
        if let Some(ref cached) = *guard {
            return Ok(cached.clone());
        }
    }

    let mut caps = query_monitors_and_gpu()?;
    if let Some(ff) = find_ffmpeg_exe(app) {
        caps.microphones = list_dshow_microphones(&ff);
    }

    if let Ok(mut guard) = state.capabilities_cache.lock() {
        *guard = Some(caps.clone());
    }
    Ok(caps)
}

#[tauri::command]
pub async fn get_live_studio_capabilities(
    app: tauri::AppHandle,
    state: tauri::State<'_, LiveStudioState>,
) -> Result<LiveStudioCapabilities, String> {
    if let Ok(guard) = state.capabilities_cache.lock() {
        if let Some(ref cached) = *guard {
            return Ok(cached.clone());
        }
    }

    let ffmpeg = find_ffmpeg_exe(&app);
    let caps = tauri::async_runtime::spawn_blocking(move || {
        let mut c = query_monitors_and_gpu()?;
        if let Some(ff) = ffmpeg {
            c.microphones = list_dshow_microphones(&ff);
        }
        Ok::<LiveStudioCapabilities, String>(c)
    })
    .await
    .map_err(|e| format!("Erro interno: {}", e))??;

    if let Ok(mut guard) = state.capabilities_cache.lock() {
        *guard = Some(caps.clone());
    }
    Ok(caps)
}

/// Fast native screenshot using bundled ffmpeg.exe gdigrab (~160ms, zero PowerShell startup),
/// with automatic fallback to Windows Forms CopyFromScreen.
fn capture_region_fast(
    ffmpeg: Option<&PathBuf>,
    caps: Option<&LiveStudioCapabilities>,
    all_screens: bool,
    monitor_index: Option<usize>,
    crop_x: Option<i32>,
    crop_y: Option<i32>,
    crop_w: Option<u32>,
    crop_h: Option<u32>,
) -> Result<NativeScreenshot, String> {
    // Fast Path: FFmpeg gdigrab (1 frame PNG, ~150-200ms)
    if let (Some(ff), Some(c)) = (ffmpeg, caps) {
        if !all_screens {
            if let Some(mon) = c
                .monitors
                .iter()
                .find(|m| Some(m.index) == monitor_index)
                .or_else(|| c.monitors.iter().find(|m| m.is_primary))
                .or_else(|| c.monitors.first())
            {
                let rx = crop_x.unwrap_or(0).max(0);
                let ry = crop_y.unwrap_or(0).max(0);
                let rw = crop_w
                    .unwrap_or(mon.width)
                    .min(mon.width.saturating_sub(rx as u32))
                    .max(16);
                let rh = crop_h
                    .unwrap_or(mon.height)
                    .min(mon.height.saturating_sub(ry as u32))
                    .max(16);

                let gx = mon.x + rx;
                let gy = mon.y + ry;
                let tmp_png = std::env::temp_dir().join(format!(
                    "wr_shot_{}_{}.png",
                    std::process::id(),
                    chrono_like_timestamp()
                ));

                let status = Command::new(ff)
                    .args([
                        "-y",
                        "-hide_banner",
                        "-loglevel",
                        "error",
                        "-f",
                        "gdigrab",
                        "-offset_x",
                        &gx.to_string(),
                        "-offset_y",
                        &gy.to_string(),
                        "-video_size",
                        &format!("{}x{}", rw, rh),
                        "-i",
                        "desktop",
                        "-frames:v",
                        "1",
                        &tmp_png.to_string_lossy(),
                    ])
                    .creation_flags(CREATE_NO_WINDOW)
                    .status();

                if let Ok(st) = status {
                    if st.success() {
                        if let Ok(bytes) = std::fs::read(&tmp_png) {
                            let _ = std::fs::remove_file(&tmp_png);
                            if !bytes.is_empty() {
                                let b64 = base64_encode(&bytes);
                                return Ok(NativeScreenshot {
                                    data_url: format!("data:image/png;base64,{}", b64),
                                    width: rw,
                                    height: rh,
                                });
                            }
                        }
                    }
                }
                let _ = std::fs::remove_file(&tmp_png);
            }
        }
    }

    // Fallback Path: Windows GDI+ CopyFromScreen
    let all_flag = if all_screens { "$true" } else { "$false" };
    let mon_idx: i32 = monitor_index.map(|i| i as i32).unwrap_or(-1);
    let cx = crop_x.unwrap_or(-1);
    let cy = crop_y.unwrap_or(-1);
    let cw = crop_w.unwrap_or(0);
    let ch = crop_h.unwrap_or(0);

    let script = format!(
        r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$all = {}
$idx = {}
$cx = {}
$cy = {}
$cw = {}
$ch = {}
$screens = @([System.Windows.Forms.Screen]::AllScreens)
if ($all) {{
  $monBounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
}} elseif ($idx -ge 0 -and $idx -lt $screens.Count) {{
  $monBounds = $screens[$idx].Bounds
}} else {{
  $monBounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
}}
if ($cw -gt 16 -and $ch -gt 16 -and $cx -ge 0 -and $cy -ge 0) {{
  $rx = $monBounds.X + $cx
  $ry = $monBounds.Y + $cy
  $rw = [Math]::Min([int]$cw, [int]($monBounds.Width - $cx))
  $rh = [Math]::Min([int]$ch, [int]($monBounds.Height - $cy))
  $bounds = New-Object System.Drawing.Rectangle($rx, $ry, [Math]::Max(16, $rw), [Math]::Max(16, $rh))
}} else {{
  $bounds = $monBounds
}}
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$g.Dispose()
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$w = $bmp.Width; $h = $bmp.Height
$bmp.Dispose()
$b64 = [Convert]::ToBase64String($ms.ToArray())
$ms.Dispose()
@{{ dataUrl = "data:image/png;base64,$b64"; width = [uint32]$w; height = [uint32]$h }} | ConvertTo-Json -Compress
"#,
        all_flag, mon_idx, cx, cy, cw, ch
    );

    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Falha ao capturar tela: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if stdout.is_empty() {
        return Err("Não foi possível capturar a imagem da tela.".to_string());
    }

    serde_json::from_str::<NativeScreenshot>(&stdout)
        .map_err(|e| format!("Falha ao processar captura: {}", e))
}

#[tauri::command]
pub async fn capture_screen_native(
    app: tauri::AppHandle,
    state: tauri::State<'_, LiveStudioState>,
    all_screens: bool,
    monitor_index: Option<usize>,
) -> Result<NativeScreenshot, String> {
    let ff = find_ffmpeg_exe(&app);
    let caps = state.capabilities_cache.lock().ok().and_then(|g| g.clone());
    tauri::async_runtime::spawn_blocking(move || {
        capture_region_fast(ff.as_ref(), caps.as_ref(), all_screens, monitor_index, None, None, None, None)
    })
    .await
    .map_err(|e| format!("Erro interno na captura: {}", e))?
}

#[tauri::command]
pub async fn capture_overlay_photo(
    app: tauri::AppHandle,
    state: tauri::State<'_, LiveStudioState>,
    monitor_index: Option<usize>,
    crop_x: Option<i32>,
    crop_y: Option<i32>,
    crop_w: Option<u32>,
    crop_h: Option<u32>,
    save_file: bool,
) -> Result<OverlayCapturePayload, String> {
    let ov_existed = app.get_webview_window("live-overlay").is_some();
    let mut hid_overlay = false;
    if let Some(ov) = app.get_webview_window("live-overlay") {
        let excluded = apply_exclude_from_capture(&ov);
        if !excluded {
            let _ = ov.hide();
            hid_overlay = true;
            std::thread::sleep(std::time::Duration::from_millis(140));
        } else {
            // Double protection: brief hide ensures even legacy GDI drivers never include it
            let _ = ov.hide();
            hid_overlay = true;
            std::thread::sleep(std::time::Duration::from_millis(60));
        }
    }

    let ff = find_ffmpeg_exe(&app);
    let caps = get_or_load_capabilities(&app, &state).ok();
    let shot = tauri::async_runtime::spawn_blocking(move || {
        capture_region_fast(
            ff.as_ref(),
            caps.as_ref(),
            false,
            monitor_index,
            crop_x,
            crop_y,
            crop_w,
            crop_h,
        )
    })
    .await
    .map_err(|e| format!("Erro na captura: {}", e))??;

    if ov_existed && hid_overlay {
        if let Some(ov) = app.get_webview_window("live-overlay") {
            let _ = apply_exclude_from_capture(&ov);
            let _ = ov.show();
        }
    }

    let clean_b64 = shot
        .data_url
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(&shot.data_url);

    let filename = format!("WR-Foto-{}.png", chrono_like_timestamp());
    let approx_bytes = ((clean_b64.len() * 3) / 4) as u64;

    let mut saved_path = None;
    if save_file {
        if let Ok(bytes) = base64_decode(clean_b64) {
            if let Ok(p) = write_media_bytes(&filename, "photo", &bytes) {
                saved_path = Some(p);
            }
        }
    }

    let payload = OverlayCapturePayload {
        kind: "photo".to_string(),
        name: filename,
        data_url: shot.data_url,
        width: shot.width,
        height: shot.height,
        size_bytes: approx_bytes,
        duration_sec: None,
        ocr_text: None,
        saved_path,
    };

    if save_file {
        if let Ok(mut guard) = state.pending_captures.lock() {
            guard.push(payload.clone());
        }
    }

    Ok(payload)
}

fn chrono_like_timestamp() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{}", secs % 1_000_000)
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct LiveFolderSettings {
    pub photos_dir: String,
    pub videos_dir: String,
}

fn default_media_dir(kind: &str) -> Result<PathBuf, String> {
    let home = std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .ok_or_else(|| "Pasta do usuário não encontrada.".to_string())?;

    let base_folder = if kind == "video" {
        let v = home.join("Videos");
        if v.exists() {
            v
        } else {
            home.join("Downloads")
        }
    } else {
        let p = home.join("Pictures");
        if p.exists() {
            p
        } else {
            home.join("Downloads")
        }
    };

    Ok(base_folder.join("Whale Rocket"))
}

fn live_config_file() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(PathBuf::from(appdata).join("WhaleRocket").join("live_folders.json"));
    }
    std::env::var_os("USERPROFILE")
        .map(|h| PathBuf::from(h).join(".whalerocket_live_folders.json"))
}

fn load_folder_settings() -> Result<LiveFolderSettings, String> {
    let default_photos = default_media_dir("photo")?.to_string_lossy().to_string();
    let default_videos = default_media_dir("video")?.to_string_lossy().to_string();

    if let Some(cfg_path) = live_config_file() {
        if let Ok(raw) = std::fs::read_to_string(&cfg_path) {
            if let Ok(mut parsed) = serde_json::from_str::<LiveFolderSettings>(&raw) {
                if parsed.photos_dir.trim().is_empty() {
                    parsed.photos_dir = default_photos;
                }
                if parsed.videos_dir.trim().is_empty() {
                    parsed.videos_dir = default_videos;
                }
                return Ok(parsed);
            }
        }
    }

    Ok(LiveFolderSettings {
        photos_dir: default_photos,
        videos_dir: default_videos,
    })
}

fn persist_folder_settings(settings: &LiveFolderSettings) -> Result<(), String> {
    let cfg_path = live_config_file()
        .ok_or_else(|| "Não foi possível localizar a pasta de configurações.".to_string())?;
    if let Some(parent) = cfg_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Falha ao serializar configuração de pastas: {}", e))?;
    crate::persistencia::write_atomic(&cfg_path, json)
        .map_err(|e| format!("Falha ao salvar configuração de pastas: {}", e))?;
    Ok(())
}

pub(crate) fn resolve_media_dir(kind: &str) -> Result<PathBuf, String> {
    let settings = load_folder_settings()?;
    let chosen = if kind == "video" {
        PathBuf::from(settings.videos_dir.trim())
    } else {
        PathBuf::from(settings.photos_dir.trim())
    };

    if std::fs::create_dir_all(&chosen).is_ok() {
        return Ok(chosen);
    }

    let fallback = default_media_dir(kind)?;
    let _ = std::fs::create_dir_all(&fallback);
    Ok(fallback)
}

#[tauri::command]
pub fn get_live_folder_settings() -> Result<LiveFolderSettings, String> {
    load_folder_settings()
}

#[tauri::command]
pub async fn pick_live_folder(kind: String) -> Result<Option<LiveFolderSettings>, String> {
    let mut settings = load_folder_settings()?;
    let current_path = if kind == "video" {
        settings.videos_dir.clone()
    } else {
        settings.photos_dir.clone()
    };
    let title = if kind == "video" {
        "Escolha a pasta para salvar os Vídeos do WR Live"
    } else {
        "Escolha a pasta para salvar as Fotos do WR Live"
    };

    let selected = tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
        let safe_initial = current_path.replace('\'', "''");
        let safe_title = title.replace('\'', "''");
        let script = format!(
            r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'Manual'
$owner.Location = New-Object System.Drawing.Point(-32000, -32000)
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.ShowInTaskbar = $false
$owner.Show()
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = '{}'
$dlg.ShowNewFolderButton = $true
if (Test-Path -LiteralPath '{}') {{ $dlg.SelectedPath = '{}' }}
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {{
  [Console]::Out.Write($dlg.SelectedPath)
}}
"#,
            safe_title, safe_initial, safe_initial
        );

        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-STA",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &script,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao abrir seletor de pastas: {}", e))?;

        let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if chosen.is_empty() {
            Ok(None)
        } else {
            Ok(Some(chosen))
        }
    })
    .await
    .map_err(|e| format!("Erro no seletor de pastas: {}", e))??;

    if let Some(folder) = selected {
        let _ = std::fs::create_dir_all(&folder);
        if kind == "video" {
            settings.videos_dir = folder;
        } else {
            settings.photos_dir = folder;
        }
        persist_folder_settings(&settings)?;
        Ok(Some(settings))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub fn reset_live_folder_settings() -> Result<LiveFolderSettings, String> {
    let settings = LiveFolderSettings {
        photos_dir: default_media_dir("photo")?.to_string_lossy().to_string(),
        videos_dir: default_media_dir("video")?.to_string_lossy().to_string(),
    };
    persist_folder_settings(&settings)?;
    Ok(settings)
}

fn write_media_bytes(filename: &str, kind: &str, bytes: &[u8]) -> Result<String, String> {
    let safe_name: String = filename
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '.')
        .collect();

    let target_dir = resolve_media_dir(kind)?;
    let target = target_dir.join(&safe_name);
    std::fs::write(&target, bytes)
        .map_err(|e| format!("Não foi possível salvar o arquivo: {}", e))?;

    Ok(target.to_string_lossy().to_string())
}

/* ============================================================================
 * Native Win32 Click-Through Mouse Ripple Effect (Captured by FFmpeg gdigrab)
 * ========================================================================== */
fn parse_hex_rgb(hex: &str) -> (u8, u8, u8) {
    let clean = hex.trim().trim_start_matches('#');
    if clean.len() == 6 {
        let r = u8::from_str_radix(&clean[0..2], 16).unwrap_or(250);
        let g = u8::from_str_radix(&clean[2..4], 16).unwrap_or(204);
        let b = u8::from_str_radix(&clean[4..6], 16).unwrap_or(21);
        return (r, g, b);
    }
    (250, 204, 21)
}

#[cfg(target_os = "windows")]
fn spawn_mouse_click_ripple_thread(stop_flag: Arc<AtomicBool>, color_hex: String, max_diameter: u32) {
    let (cr, cg, cb) = parse_hex_rgb(&color_hex);
    let canvas_size = max_diameter.clamp(24, 96) as i32;

    std::thread::spawn(move || {
        use std::ffi::c_void;

        #[repr(C)]
        #[derive(Clone, Copy)]
        struct Point {
            x: i32,
            y: i32,
        }
        #[repr(C)]
        struct Size {
            cx: i32,
            cy: i32,
        }
        #[repr(C)]
        struct BlendFunction {
            blend_op: u8,
            blend_flags: u8,
            source_constant_alpha: u8,
            alpha_format: u8,
        }
        #[repr(C)]
        struct BitmapInfoHeader {
            bi_size: u32,
            bi_width: i32,
            bi_height: i32,
            bi_planes: u16,
            bi_bit_count: u16,
            bi_compression: u32,
            bi_size_image: u32,
            bi_x_pels_per_meter: i32,
            bi_y_pels_per_meter: i32,
            bi_clr_used: u32,
            bi_clr_important: u32,
        }
        #[repr(C)]
        struct BitmapInfo {
            bmi_header: BitmapInfoHeader,
            bmi_colors: [u32; 1],
        }
        #[repr(C)]
        struct WndClassW {
            style: u32,
            lpfn_wnd_proc: unsafe extern "system" fn(isize, u32, usize, isize) -> isize,
            cb_cls_extra: i32,
            cb_wnd_extra: i32,
            h_instance: isize,
            h_icon: isize,
            h_cursor: isize,
            hbr_background: isize,
            lpsz_menu_name: *const u16,
            lpsz_class_name: *const u16,
        }
        #[repr(C)]
        struct Msg {
            hwnd: isize,
            message: u32,
            w_param: usize,
            l_param: isize,
            time: u32,
            pt: Point,
        }

        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn GetModuleHandleW(lp_module_name: *const u16) -> isize;
        }
        #[link(name = "user32")]
        unsafe extern "system" {
            fn RegisterClassW(lp_wnd_class: *const WndClassW) -> u16;
            fn DefWindowProcW(hwnd: isize, msg: u32, w_param: usize, l_param: isize) -> isize;
            fn CreateWindowExW(
                dw_ex_style: u32,
                lp_class_name: *const u16,
                lp_window_name: *const u16,
                dw_style: u32,
                x: i32,
                y: i32,
                n_width: i32,
                n_height: i32,
                hwnd_parent: isize,
                h_menu: isize,
                h_instance: isize,
                lp_param: *const c_void,
            ) -> isize;
            fn DestroyWindow(hwnd: isize) -> i32;
            fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
            fn GetDC(hwnd: isize) -> isize;
            fn ReleaseDC(hwnd: isize, hdc: isize) -> i32;
            fn UpdateLayeredWindow(
                hwnd: isize,
                hdc_dst: isize,
                ppt_dst: *const Point,
                psize: *const Size,
                hdc_src: isize,
                ppt_src: *const Point,
                cr_key: u32,
                pblend: *const BlendFunction,
                dw_flags: u32,
            ) -> i32;
            fn GetAsyncKeyState(v_key: i32) -> i16;
            fn GetCursorPos(lp_point: *mut Point) -> i32;
            fn PeekMessageW(lp_msg: *mut Msg, hwnd: isize, min: u32, max: u32, remove: u32) -> i32;
            fn TranslateMessage(lp_msg: *const Msg) -> i32;
            fn DispatchMessageW(lp_msg: *const Msg) -> isize;
        }
        #[link(name = "gdi32")]
        unsafe extern "system" {
            fn CreateCompatibleDC(hdc: isize) -> isize;
            fn DeleteDC(hdc: isize) -> i32;
            fn CreateDIBSection(
                hdc: isize,
                pbmi: *const BitmapInfo,
                usage: u32,
                ppv_bits: *mut *mut c_void,
                h_section: isize,
                offset: u32,
            ) -> isize;
            fn SelectObject(hdc: isize, h: isize) -> isize;
            fn DeleteObject(ho: isize) -> i32;
        }

        const WS_POPUP: u32 = 0x8000_0000;
        const WS_EX_TOPMOST: u32 = 0x0000_0008;
        const WS_EX_TRANSPARENT: u32 = 0x0000_0020;
        const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;
        const WS_EX_LAYERED: u32 = 0x0008_0000;
        const WS_EX_NOACTIVATE: u32 = 0x0800_0000;
        const SW_HIDE: i32 = 0;
        const SW_SHOWNOACTIVATE: i32 = 4;
        const ULW_ALPHA: u32 = 0x0000_0002;
        const AC_SRC_OVER: u8 = 0x00;
        const AC_SRC_ALPHA: u8 = 0x01;
        const PM_REMOVE: u32 = 0x0001;
        const VK_LBUTTON: i32 = 0x01;
        const VK_RBUTTON: i32 = 0x02;

        let class_name: Vec<u16> = "WrClickRippleWnd\0".encode_utf16().collect();
        let h_inst = unsafe { GetModuleHandleW(std::ptr::null()) };

        let wc = WndClassW {
            style: 0,
            lpfn_wnd_proc: DefWindowProcW,
            cb_cls_extra: 0,
            cb_wnd_extra: 0,
            h_instance: h_inst,
            h_icon: 0,
            h_cursor: 0,
            hbr_background: 0,
            lpsz_menu_name: std::ptr::null(),
            lpsz_class_name: class_name.as_ptr(),
        };
        unsafe {
            let _ = RegisterClassW(&wc);
        }

        let hwnd = unsafe {
            CreateWindowExW(
                WS_EX_LAYERED
                    | WS_EX_TRANSPARENT
                    | WS_EX_TOPMOST
                    | WS_EX_TOOLWINDOW
                    | WS_EX_NOACTIVATE,
                class_name.as_ptr(),
                class_name.as_ptr(),
                WS_POPUP,
                0,
                0,
                canvas_size,
                canvas_size,
                0,
                0,
                h_inst,
                std::ptr::null(),
            )
        };
        if hwnd == 0 {
            return;
        }

        let screen_dc = unsafe { GetDC(0) };
        let mem_dc = unsafe { CreateCompatibleDC(screen_dc) };
        let bmi = BitmapInfo {
            bmi_header: BitmapInfoHeader {
                bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
                bi_width: canvas_size,
                bi_height: -canvas_size,
                bi_planes: 1,
                bi_bit_count: 32,
                bi_compression: 0,
                bi_size_image: 0,
                bi_x_pels_per_meter: 0,
                bi_y_pels_per_meter: 0,
                bi_clr_used: 0,
                bi_clr_important: 0,
            },
            bmi_colors: [0],
        };

        let mut bits_ptr: *mut c_void = std::ptr::null_mut();
        let h_bmp = unsafe {
            CreateDIBSection(mem_dc, &bmi, 0, &mut bits_ptr, 0, 0)
        };
        if h_bmp == 0 || bits_ptr.is_null() {
            unsafe {
                DeleteDC(mem_dc);
                ReleaseDC(0, screen_dc);
                DestroyWindow(hwnd);
            }
            return;
        }
        let old_obj = unsafe { SelectObject(mem_dc, h_bmp) };

        let pixel_count = (canvas_size * canvas_size) as usize;
        let half = (canvas_size as f32) * 0.5;
        let max_r = half - 2.0;

        let mut was_left = false;
        let mut was_right = false;
        let mut active_anim: Option<(Point, Instant)> = None;
        let mut is_visible = false;

        let blend = BlendFunction {
            blend_op: AC_SRC_OVER,
            blend_flags: 0,
            source_constant_alpha: 255,
            alpha_format: AC_SRC_ALPHA,
        };
        let src_pt = Point { x: 0, y: 0 };
        let win_sz = Size {
            cx: canvas_size,
            cy: canvas_size,
        };

        while !stop_flag.load(Ordering::Relaxed) {
            unsafe {
                let mut msg: Msg = std::mem::zeroed();
                while PeekMessageW(&mut msg, hwnd, 0, 0, PM_REMOVE) != 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }

            let left_down = unsafe { (GetAsyncKeyState(VK_LBUTTON) as u16 & 0x8000) != 0 };
            let right_down = unsafe { (GetAsyncKeyState(VK_RBUTTON) as u16 & 0x8000) != 0 };

            if (left_down && !was_left) || (right_down && !was_right) {
                let mut pt = Point { x: 0, y: 0 };
                if unsafe { GetCursorPos(&mut pt) } != 0 {
                    active_anim = Some((pt, Instant::now()));
                }
            }
            was_left = left_down;
            was_right = right_down;

            if let Some((center, started)) = active_anim {
                let elapsed = started.elapsed().as_secs_f32();
                let duration = 0.24_f32;
                if elapsed >= duration {
                    active_anim = None;
                    if is_visible {
                        unsafe {
                            ShowWindow(hwnd, SW_HIDE);
                        }
                        is_visible = false;
                    }
                } else {
                    let t = (elapsed / duration).clamp(0.0, 1.0);
                    // Ease-out expansion + smooth alpha fade
                    let ease = 1.0 - (1.0 - t) * (1.0 - t);
                    let radius = max_r * (0.28 + 0.72 * ease);
                    let ring_thick = (canvas_size as f32 * 0.095).clamp(2.5, 5.5);
                    let base_alpha = (1.0 - t).powf(0.85);

                    let pixels = unsafe {
                        std::slice::from_raw_parts_mut(bits_ptr as *mut u32, pixel_count)
                    };

                    for y in 0..canvas_size {
                        let dy = (y as f32 + 0.5) - half;
                        let row_off = (y * canvas_size) as usize;
                        for x in 0..canvas_size {
                            let dx = (x as f32 + 0.5) - half;
                            let dist = (dx * dx + dy * dy).sqrt();
                            let delta = (dist - radius).abs();

                            let ring_cov = if delta < ring_thick {
                                let norm = delta / ring_thick;
                                (1.0 - norm * norm).max(0.0)
                            } else {
                                0.0
                            };

                            // Soft subtle fill inside the expanding ring
                            let fill_cov = if dist < radius {
                                0.16 * (1.0 - (dist / radius).powi(2))
                            } else {
                                0.0
                            };

                            let a_f = ((ring_cov * 0.95 + fill_cov) * base_alpha).clamp(0.0, 1.0);
                            if a_f <= 0.004 {
                                pixels[row_off + x as usize] = 0;
                            } else {
                                let a = (a_f * 255.0) as u32;
                                let pr = ((cr as f32 * a_f) as u32).min(255);
                                let pg = ((cg as f32 * a_f) as u32).min(255);
                                let pb = ((cb as f32 * a_f) as u32).min(255);
                                pixels[row_off + x as usize] =
                                    (a << 24) | (pr << 16) | (pg << 8) | pb;
                            }
                        }
                    }

                    let dst_pt = Point {
                        x: center.x - canvas_size / 2,
                        y: center.y - canvas_size / 2,
                    };
                    unsafe {
                        if !is_visible {
                            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                            is_visible = true;
                        }
                        UpdateLayeredWindow(
                            hwnd,
                            screen_dc,
                            &dst_pt,
                            &win_sz,
                            mem_dc,
                            &src_pt,
                            0,
                            &blend,
                            ULW_ALPHA,
                        );
                    }
                }
            }

            std::thread::sleep(std::time::Duration::from_millis(12));
        }

        unsafe {
            ShowWindow(hwnd, SW_HIDE);
            SelectObject(mem_dc, old_obj);
            DeleteObject(h_bmp);
            DeleteDC(mem_dc);
            ReleaseDC(0, screen_dc);
            DestroyWindow(hwnd);
        }
    });
}

#[tauri::command]
pub async fn start_native_recording(
    app: tauri::AppHandle,
    state: tauri::State<'_, LiveStudioState>,
    monitor_index: Option<usize>,
    crop_x: Option<i32>,
    crop_y: Option<i32>,
    crop_w: Option<u32>,
    crop_h: Option<u32>,
    fps: u32,
    record_mic: bool,
    click_effect: Option<bool>,
    click_color: Option<String>,
    click_size: Option<u32>,
) -> Result<String, String> {
    {
        let guard = state
            .recording
            .lock()
            .map_err(|_| "Falha ao verificar estado da gravação.".to_string())?;
        if guard.is_some() {
            return Err("Já existe uma gravação em andamento.".to_string());
        }
    }

    // Ensure the WR Live overlay window is excluded from FFmpeg gdigrab screen capture
    if let Some(ov) = app.get_webview_window("live-overlay") {
        let _ = apply_exclude_from_capture(&ov);
    }

    let ffmpeg = find_ffmpeg_exe(&app)
        .ok_or_else(|| "Motor nativo de vídeo (ffmpeg.exe) não encontrado.".to_string())?;

    // Uses cached capabilities (0ms!) instead of spawning PowerShell every time
    let caps = get_or_load_capabilities(&app, &state)?;

    let mon = caps
        .monitors
        .iter()
        .find(|m| Some(m.index) == monitor_index)
        .or_else(|| caps.monitors.iter().find(|m| m.is_primary))
        .or_else(|| caps.monitors.first())
        .ok_or_else(|| "Nenhum monitor encontrado.".to_string())?;

    let rel_x = crop_x.unwrap_or(0).max(0);
    let rel_y = crop_y.unwrap_or(0).max(0);
    let raw_w = crop_w
        .unwrap_or(mon.width)
        .min(mon.width.saturating_sub(rel_x as u32))
        .max(64);
    let raw_h = crop_h
        .unwrap_or(mon.height)
        .min(mon.height.saturating_sub(rel_y as u32))
        .max(64);

    let even_w = (raw_w / 2) * 2;
    let even_h = (raw_h / 2) * 2;
    let global_x = mon.x + rel_x;
    let global_y = mon.y + rel_y;
    let safe_fps = if fps == 60 { 60 } else { 30 };

    // Record to a temporary file first; only move into the user's chosen Videos folder when they click "Salvar"
    let videos_dir = std::env::temp_dir();

    let filename = format!("WR-Video-{}.mp4", chrono_like_timestamp());
    let output_path = videos_dir.join(&filename);
    let out_str = output_path.to_string_lossy().to_string();

    let mic_device = if record_mic {
        caps.microphones.first().cloned()
    } else {
        None
    };

    let mut encoder_candidates: Vec<&str> = Vec::new();
    match caps.encoder_id.as_str() {
        "h264_nvenc" => encoder_candidates.extend(["h264_nvenc", "h264_qsv", "h264_mf", "libx264"]),
        "h264_amf" => encoder_candidates.extend(["h264_amf", "h264_mf", "libx264"]),
        "h264_qsv" => encoder_candidates.extend(["h264_qsv", "h264_mf", "libx264"]),
        _ => encoder_candidates.extend(["h264_mf", "libx264"]),
    }

    let mut launched_child: Option<(Child, String)> = None;

    for enc in encoder_candidates {
        let mut args: Vec<String> = vec![
            "-y".into(),
            "-hide_banner".into(),
            "-loglevel".into(),
            "error".into(),
            "-f".into(),
            "gdigrab".into(),
            "-thread_queue_size".into(),
            "1024".into(),
            "-framerate".into(),
            safe_fps.to_string(),
            "-draw_mouse".into(),
            "1".into(),
            "-offset_x".into(),
            global_x.to_string(),
            "-offset_y".into(),
            global_y.to_string(),
            "-video_size".into(),
            format!("{}x{}", even_w, even_h),
            "-i".into(),
            "desktop".into(),
        ];

        if let Some(ref mic) = mic_device {
            args.extend([
                "-f".into(),
                "dshow".into(),
                "-thread_queue_size".into(),
                "512".into(),
                "-i".into(),
                format!("audio={}", mic),
            ]);
        }

        match enc {
            "h264_nvenc" => {
                args.extend([
                    "-c:v".into(),
                    "h264_nvenc".into(),
                    "-preset".into(),
                    "p1".into(),
                    "-tune".into(),
                    "ll".into(),
                    "-rc".into(),
                    "vbr".into(),
                    "-cq".into(),
                    "23".into(),
                    "-bf".into(),
                    "0".into(),
                    "-pix_fmt".into(),
                    "yuv420p".into(),
                ]);
            }
            "h264_amf" => {
                args.extend([
                    "-c:v".into(),
                    "h264_amf".into(),
                    "-usage".into(),
                    "ultralowlatency".into(),
                    "-quality".into(),
                    "speed".into(),
                    "-bf".into(),
                    "0".into(),
                    "-pix_fmt".into(),
                    "yuv420p".into(),
                ]);
            }
            "h264_qsv" => {
                args.extend([
                    "-c:v".into(),
                    "h264_qsv".into(),
                    "-preset".into(),
                    "veryfast".into(),
                    "-bf".into(),
                    "0".into(),
                    "-pix_fmt".into(),
                    "yuv420p".into(),
                ]);
            }
            "h264_mf" => {
                args.extend([
                    "-c:v".into(),
                    "h264_mf".into(),
                    "-b:v".into(),
                    "10M".into(),
                    "-pix_fmt".into(),
                    "yuv420p".into(),
                ]);
            }
            _ => {
                args.extend([
                    "-c:v".into(),
                    "libx264".into(),
                    "-preset".into(),
                    "ultrafast".into(),
                    "-tune".into(),
                    "zerolatency".into(),
                    "-crf".into(),
                    "23".into(),
                    "-bf".into(),
                    "0".into(),
                    "-pix_fmt".into(),
                    "yuv420p".into(),
                ]);
            }
        }

        if mic_device.is_some() {
            args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "160k".into()]);
        }

        args.extend(["-movflags".into(), "+faststart".into(), out_str.clone()]);

        if let Ok(mut child) = Command::new(&ffmpeg)
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
        {
            std::thread::sleep(std::time::Duration::from_millis(260));
            match child.try_wait() {
                Ok(None) => {
                    launched_child = Some((child, enc.to_string()));
                    break;
                }
                _ => continue,
            }
        }
    }

    let (child, encoder_used) = launched_child
        .ok_or_else(|| "Não foi possível iniciar o motor de gravação FFmpeg.".to_string())?;

    let click_effect_stop = if click_effect.unwrap_or(false) {
        let flag = Arc::new(AtomicBool::new(false));
        #[cfg(target_os = "windows")]
        spawn_mouse_click_ripple_thread(
            Arc::clone(&flag),
            click_color.unwrap_or_else(|| "#facc15".to_string()),
            click_size.unwrap_or(48),
        );
        Some(flag)
    } else {
        None
    };

    let mut guard = state
        .recording
        .lock()
        .map_err(|_| "Falha ao registrar gravação.".to_string())?;
    *guard = Some(ActiveRecording {
        child,
        output_path,
        filename,
        width: even_w,
        height: even_h,
        started_at: Instant::now(),
        click_effect_stop,
    });

    Ok(encoder_used)
}

#[tauri::command]
pub async fn stop_native_recording(
    state: tauri::State<'_, LiveStudioState>,
) -> Result<OverlayCapturePayload, String> {
    let active = {
        let mut guard = state
            .recording
            .lock()
            .map_err(|_| "Falha ao acessar gravação.".to_string())?;
        guard
            .take()
            .ok_or_else(|| "Nenhuma gravação ativa no momento.".to_string())?
    };

    if let Some(ref flag) = active.click_effect_stop {
        flag.store(true, Ordering::Relaxed);
    }

    let duration_sec = active.started_at.elapsed().as_secs().max(1) as u32;
    let output_path = active.output_path.clone();
    let filename = active.filename.clone();
    let width = active.width;
    let height = active.height;

    let payload = tauri::async_runtime::spawn_blocking(move || -> Result<OverlayCapturePayload, String> {
        let mut child = active.child;
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(b"q\n");
            let _ = stdin.flush();
        }

        for _ in 0..35 {
            if let Ok(Some(_)) = child.try_wait() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(80));
        }
        let _ = child.kill();
        let _ = child.wait();

        let meta = std::fs::metadata(&output_path)
            .map_err(|_| "O arquivo de vídeo MP4 não foi gerado.".to_string())?;
        let size_bytes = meta.len();
        let path_str = output_path.to_string_lossy().to_string();

        // Instant local HTTP Range stream URL (0ms, zero memory spike, works for videos of ANY size!)
        let data_url = build_live_media_url(&output_path);

        Ok(OverlayCapturePayload {
            kind: "video".to_string(),
            name: filename,
            data_url,
            width,
            height,
            size_bytes,
            duration_sec: Some(duration_sec),
            ocr_text: None,
            saved_path: Some(path_str),
        })
    })
    .await
    .map_err(|e| format!("Erro ao finalizar gravação: {}", e))??;

    Ok(payload)
}

/// Global hotkey handler: starts full-screen native MP4 recording on primary monitor if idle,
/// or stops active recording and saves it directly into the user's Videos folder.
pub fn toggle_quick_video_recording(app: &tauri::AppHandle, shortcut_label: &str) {
    let state = app.state::<LiveStudioState>();
    let is_recording = state.recording.lock().map(|g| g.is_some()).unwrap_or(false);

    if is_recording {
        let active = state.recording.lock().ok().and_then(|mut g| g.take());
        if let Some(active) = active {
            if let Some(ref flag) = active.click_effect_stop {
                flag.store(true, Ordering::Relaxed);
            }
            let mut child = active.child;
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(b"q\n");
                let _ = stdin.flush();
            }
            for _ in 0..35 {
                if let Ok(Some(_)) = child.try_wait() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(80));
            }
            let _ = child.kill();
            let _ = child.wait();

            if let Ok(videos_dir) = resolve_media_dir("video") {
                let dest = videos_dir.join(&active.filename);
                let moved = std::fs::rename(&active.output_path, &dest).is_ok()
                    || (std::fs::copy(&active.output_path, &dest).is_ok()
                        && std::fs::remove_file(&active.output_path).is_ok());
                if moved {
                    crate::show_tray_toast_public(
                        app.clone(),
                        &format!("Gravação finalizada e salva ({})", active.filename),
                    );
                    if let Some(m) = app.get_webview_window("main") {
                        let _ = m.emit("live-gallery-refresh", ());
                    }
                    return;
                }
            }
            crate::show_tray_toast_public(app.clone(), "Gravação finalizada.");
        }
        return;
    }

    let Some(ffmpeg) = find_ffmpeg_exe(app) else {
        crate::show_tray_toast_public(
            app.clone(),
            "Motor de vídeo (ffmpeg.exe) não encontrado.",
        );
        return;
    };
    let Ok(caps) = get_or_load_capabilities(app, &state) else {
        return;
    };
    let Some(mon) = caps
        .monitors
        .iter()
        .find(|m| m.is_primary)
        .or_else(|| caps.monitors.first())
    else {
        return;
    };

    let even_w = (mon.width / 2) * 2;
    let even_h = (mon.height / 2) * 2;
    let filename = format!("WR-Video-{}.mp4", chrono_like_timestamp());
    let output_path = std::env::temp_dir().join(&filename);
    let out_str = output_path.to_string_lossy().to_string();

    let mut encoder_candidates: Vec<&str> = Vec::new();
    match caps.encoder_id.as_str() {
        "h264_nvenc" => encoder_candidates.extend(["h264_nvenc", "h264_qsv", "h264_mf", "libx264"]),
        "h264_amf" => encoder_candidates.extend(["h264_amf", "h264_mf", "libx264"]),
        "h264_qsv" => encoder_candidates.extend(["h264_qsv", "h264_mf", "libx264"]),
        _ => encoder_candidates.extend(["h264_mf", "libx264"]),
    }

    for enc in encoder_candidates {
        let mut args: Vec<String> = vec![
            "-y".into(),
            "-hide_banner".into(),
            "-loglevel".into(),
            "error".into(),
            "-f".into(),
            "gdigrab".into(),
            "-thread_queue_size".into(),
            "1024".into(),
            "-framerate".into(),
            "30".into(),
            "-draw_mouse".into(),
            "1".into(),
            "-offset_x".into(),
            mon.x.to_string(),
            "-offset_y".into(),
            mon.y.to_string(),
            "-video_size".into(),
            format!("{}x{}", even_w, even_h),
            "-i".into(),
            "desktop".into(),
        ];
        match enc {
            "h264_nvenc" => args.extend([
                "-c:v".into(), "h264_nvenc".into(), "-preset".into(), "p1".into(),
                "-tune".into(), "ll".into(), "-rc".into(), "vbr".into(),
                "-cq".into(), "23".into(), "-bf".into(), "0".into(), "-pix_fmt".into(), "yuv420p".into(),
            ]),
            "h264_amf" => args.extend([
                "-c:v".into(), "h264_amf".into(), "-usage".into(), "ultralowlatency".into(),
                "-quality".into(), "speed".into(), "-bf".into(), "0".into(), "-pix_fmt".into(), "yuv420p".into(),
            ]),
            "h264_qsv" => args.extend([
                "-c:v".into(), "h264_qsv".into(), "-preset".into(), "veryfast".into(),
                "-bf".into(), "0".into(), "-pix_fmt".into(), "yuv420p".into(),
            ]),
            "h264_mf" => args.extend([
                "-c:v".into(), "h264_mf".into(), "-b:v".into(), "10M".into(), "-pix_fmt".into(), "yuv420p".into(),
            ]),
            _ => args.extend([
                "-c:v".into(), "libx264".into(), "-preset".into(), "ultrafast".into(),
                "-tune".into(), "zerolatency".into(), "-crf".into(), "23".into(),
                "-bf".into(), "0".into(), "-pix_fmt".into(), "yuv420p".into(),
            ]),
        }
        args.extend(["-movflags".into(), "+faststart".into(), out_str.clone()]);

        if let Ok(mut child) = Command::new(&ffmpeg)
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
        {
            std::thread::sleep(std::time::Duration::from_millis(240));
            if let Ok(None) = child.try_wait() {
                if let Ok(mut guard) = state.recording.lock() {
                    *guard = Some(ActiveRecording {
                        child,
                        output_path,
                        filename,
                        width: even_w,
                        height: even_h,
                        started_at: Instant::now(),
                        click_effect_stop: None,
                    });
                }
                crate::show_tray_toast_public(
                    app.clone(),
                    &format!("Gravação iniciada! Pressione {} para parar.", shortcut_label),
                );
                return;
            }
        }
    }

    crate::show_tray_toast_public(app.clone(), "Não foi possível iniciar a gravação rápida.");
}

#[tauri::command]
pub fn get_overlay_mode(state: tauri::State<'_, LiveStudioState>) -> String {
    state
        .overlay_mode
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "photo".to_string())
}

pub fn open_live_overlay_internal(
    app: &tauri::AppHandle,
    initial_mode: Option<&str>,
) -> Result<(), String> {
    let mode_param = match initial_mode {
        Some("video") => "video",
        Some("ocr") => "ocr",
        _ => "photo",
    };

    if let Some(state) = app.try_state::<LiveStudioState>() {
        if let Ok(mut g) = state.overlay_mode.lock() {
            *g = mode_param.to_string();
        }
    }

    let position_overlay = |ov: &tauri::WebviewWindow| {
        if let Ok(Some(mon)) = ov.primary_monitor().or_else(|_| ov.current_monitor()) {
            let m_pos = mon.position();
            let m_size = mon.size();
            let scale = mon.scale_factor();
            let phys_w = (BAR_W * scale) as i32;
            let x = m_pos.x + ((m_size.width as i32 - phys_w) / 2).max(16);
            let y = m_pos.y + (12.0 * scale) as i32;
            let _ = ov.set_position(PhysicalPosition::new(x, y));
        } else {
            let _ = ov.set_position(LogicalPosition::new(180.0, 12.0));
        }
    };

    // If the overlay already exists, reuse it cleanly and switch mode via event (0ms, no reload!)
    if let Some(existing) = app.get_webview_window("live-overlay") {
        let _ = existing.set_fullscreen(false);
        let _ = existing.set_resizable(true);
        let _ = existing.set_size(LogicalSize::new(BAR_W, BAR_H));
        position_overlay(&existing);
        let _ = existing.set_resizable(false);
        let _ = apply_exclude_from_capture(&existing);
        apply_rounded_corners(&existing, true);
        let _ = app.emit_to("live-overlay", "live-overlay-mode", mode_param);
        let _ = existing.show();
        let _ = existing.set_focus();
    } else {
        // Pure "index.html" with zero query parameters avoids WebView2 URL-encoding bugs
        let overlay = WebviewWindowBuilder::new(
            app,
            "live-overlay",
            WebviewUrl::App("index.html".into()),
        )
        .title("WR Live Overlay")
        .inner_size(BAR_W, BAR_H)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .build()
        .map_err(|e| format!("Não foi possível abrir o Overlay WR Live: {}", e))?;

        position_overlay(&overlay);
        let _ = apply_exclude_from_capture(&overlay);
        apply_rounded_corners(&overlay, true);
        let _ = overlay.show();
        let _ = overlay.set_focus();
    }

    // Hide main window AFTER overlay is created and visible
    if let Some(main_win) = app.get_webview_window("main") {
        if main_win.is_visible().unwrap_or(false) {
            let _ = main_win.hide();
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn open_live_overlay(
    app: tauri::AppHandle,
    _state: tauri::State<'_, LiveStudioState>,
    initial_mode: Option<String>,
) -> Result<(), String> {
    open_live_overlay_internal(&app, initial_mode.as_deref())
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PersistedCaptureItem {
    pub kind: String,
    pub name: String,
    pub data_url: String,
    pub width: u32,
    pub height: u32,
    pub size_bytes: u64,
    pub saved_path: String,
    pub modified_epoch_ms: u64,
}

fn read_png_dimensions(bytes: &[u8]) -> (u32, u32) {
    // PNG signature (8 bytes) + IHDR length (4) + "IHDR" (4) + width (4 BE) + height (4 BE)
    if bytes.len() >= 24 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        return (w, h);
    }
    (0, 0)
}

#[tauri::command]
pub async fn list_recent_live_captures(
    limit: Option<usize>,
) -> Result<Vec<PersistedCaptureItem>, String> {
    let max_items = limit.unwrap_or(20).clamp(1, 50);

    tauri::async_runtime::spawn_blocking(move || {
        use std::collections::HashSet;
        use std::time::UNIX_EPOCH;

        let mut dirs: Vec<(PathBuf, &str)> = Vec::new();
        if let Ok(p) = resolve_media_dir("photo") {
            dirs.push((p, "photo"));
        }
        if let Ok(v) = resolve_media_dir("video") {
            dirs.push((v, "video"));
        }

        let mut seen_paths: HashSet<String> = HashSet::new();
        let mut candidates: Vec<(u64, PathBuf, String, u64)> = Vec::new();

        for (dir, dir_kind) in dirs {
            if let Ok(entries) = std::fs::read_dir(&dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if !path.is_file() {
                        continue;
                    }
                    let file_name = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or_default();
                    // Only include Whale Rocket captures inside the user's designated folder
                    if !file_name.starts_with("WR-") {
                        continue;
                    }

                    let ext = path
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|s| s.to_ascii_lowercase())
                        .unwrap_or_default();

                    let kind = match (dir_kind, ext.as_str()) {
                        ("photo", "png" | "jpg" | "jpeg") => "photo".to_string(),
                        ("video", "mp4" | "webm") => "video".to_string(),
                        _ => continue,
                    };

                    let path_str = path.to_string_lossy().to_string();
                    if !seen_paths.insert(path_str.to_lowercase()) {
                        continue;
                    }

                    if let Ok(meta) = entry.metadata() {
                        let size_bytes = meta.len();
                        let modified_ms = meta
                            .modified()
                            .ok()
                            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                            .map(|d| d.as_millis() as u64)
                            .unwrap_or(0);
                        candidates.push((modified_ms, path, kind, size_bytes));
                    }
                }
            }
        }

        // Newest first
        candidates.sort_by(|a, b| b.0.cmp(&a.0));
        candidates.truncate(max_items);

        let mut out = Vec::with_capacity(candidates.len());
        for (modified_epoch_ms, path, kind, size_bytes) in candidates {
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("captura")
                .to_string();
            let saved_path = path.to_string_lossy().to_string();

            let mut width = 0;
            let mut height = 0;
            let mut data_url = String::new();

            if kind == "video" {
                data_url = build_live_media_url(&path);
            } else if kind == "photo" && size_bytes <= 15 * 1024 * 1024 {
                if let Ok(bytes) = std::fs::read(&path) {
                    let (w, h) = read_png_dimensions(&bytes);
                    width = w;
                    height = h;
                    let mime = if name.to_ascii_lowercase().ends_with(".jpg")
                        || name.to_ascii_lowercase().ends_with(".jpeg")
                    {
                        "image/jpeg"
                    } else {
                        "image/png"
                    };
                    data_url = format!("data:{};base64,{}", mime, base64_encode(&bytes));
                }
            }

            out.push(PersistedCaptureItem {
                kind,
                name,
                data_url,
                width,
                height,
                size_bytes,
                saved_path,
                modified_epoch_ms,
            });
        }

        Ok::<Vec<PersistedCaptureItem>, String>(out)
    })
    .await
    .map_err(|e| format!("Falha ao carregar galeria: {}", e))?
}

#[tauri::command]
pub async fn load_live_media_data_url(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = PathBuf::from(&path);
        let meta = std::fs::metadata(&p)
            .map_err(|_| "Arquivo não encontrado no disco.".to_string())?;
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if matches!(ext.as_str(), "mp4" | "webm") {
            let url = build_live_media_url(&p);
            if !url.is_empty() {
                return Ok::<String, String>(url);
            }
        }
        if meta.len() > 35 * 1024 * 1024 {
            return Err("Arquivo muito grande para reprodução interna. Use 'Abrir Pasta'.".to_string());
        }
        let bytes = std::fs::read(&p)
            .map_err(|e| format!("Não foi possível ler o arquivo: {}", e))?;
        let mime = match ext.as_str() {
            "mp4" => "video/mp4",
            "webm" => "video/webm",
            "jpg" | "jpeg" => "image/jpeg",
            _ => "image/png",
        };
        Ok::<String, String>(format!("data:{};base64,{}", mime, base64_encode(&bytes)))
    })
    .await
    .map_err(|e| format!("Erro ao carregar mídia: {}", e))?
}

#[tauri::command]
pub fn open_live_folder(kind: String) -> Result<(), String> {
    let dir = resolve_media_dir(&kind)?;
    let _ = Command::new("explorer.exe").arg(dir).spawn();
    Ok(())
}

#[tauri::command]
pub fn get_overlay_backdrop(
    state: tauri::State<'_, LiveStudioState>,
) -> Result<Option<NativeScreenshot>, String> {
    let guard = state
        .backdrop
        .lock()
        .map_err(|_| "Falha ao ler backdrop do overlay.".to_string())?;
    Ok(guard.clone())
}

#[tauri::command]
pub async fn refresh_overlay_backdrop(
    app: tauri::AppHandle,
    state: tauri::State<'_, LiveStudioState>,
    monitor_index: Option<usize>,
) -> Result<NativeScreenshot, String> {
    if let Some(ov) = app.get_webview_window("live-overlay") {
        let _ = ov.hide();
    }
    std::thread::sleep(std::time::Duration::from_millis(80));

    let ff = find_ffmpeg_exe(&app);
    let caps = get_or_load_capabilities(&app, &state).ok();
    let shot = tauri::async_runtime::spawn_blocking(move || {
        capture_region_fast(ff.as_ref(), caps.as_ref(), false, monitor_index, None, None, None, None)
    })
    .await
    .map_err(|e| format!("Erro ao capturar área de trabalho: {}", e))??;

    if let Ok(mut guard) = state.backdrop.lock() {
        *guard = Some(shot.clone());
    }

    if let Some(ov) = app.get_webview_window("live-overlay") {
        let _ = apply_exclude_from_capture(&ov);
        let _ = ov.show();
        let _ = ov.set_focus();
    }
    Ok(shot)
}

#[tauri::command]
pub fn set_overlay_mini_mode(app: tauri::AppHandle, mini: bool) -> Result<(), String> {
    if let Some(ov) = app.get_webview_window("live-overlay") {
        let _ = apply_exclude_from_capture(&ov);
        if mini {
            let _ = ov.set_fullscreen(false);
            let _ = ov.set_resizable(true);
            let _ = ov.set_size(LogicalSize::new(BAR_W, BAR_H));
            if let Ok(Some(mon)) = ov.current_monitor() {
                let m_pos = mon.position();
                let m_size = mon.size();
                let scale = mon.scale_factor();
                let phys_w = (BAR_W * scale) as i32;
                let x = m_pos.x + ((m_size.width as i32 - phys_w) / 2).max(16);
                let y = m_pos.y + (14.0 * scale) as i32;
                let _ = ov.set_position(PhysicalPosition::new(x, y));
            } else {
                let _ = ov.set_position(LogicalPosition::new(180.0, 14.0));
            }
            let _ = ov.set_resizable(false);
            apply_rounded_corners(&ov, true);
        } else {
            apply_rounded_corners(&ov, false);
            let _ = ov.set_resizable(true);
            if let Ok(Some(mon)) = ov.current_monitor() {
                let m_pos = mon.position();
                let m_size = mon.size();
                let _ = ov.set_position(PhysicalPosition::new(m_pos.x, m_pos.y));
                let _ = ov.set_size(PhysicalSize::new(m_size.width, m_size.height));
            }
            // Cobre o monitor só por tamanho/posição (acima). set_fullscreen(true) ativava o modo
            // tela cheia do Windows, o que minimizava jogos em tela cheia ao abrir a seleção.
            let _ = ov.set_always_on_top(true);
            let _ = ov.show();
            let _ = ov.set_focus();
        }
    }
    Ok(())
}

/// Switches the WR Live overlay between a tiny floating whale-icon recording button (56x56)
/// and a compact recording controls bar (388x56), keeping WDA_EXCLUDEFROMCAPTURE active.
#[tauri::command]
pub fn set_overlay_recording_pill(app: tauri::AppHandle, collapsed: bool) -> Result<(), String> {
    if let Some(ov) = app.get_webview_window("live-overlay") {
        let _ = apply_exclude_from_capture(&ov);
        let _ = ov.set_fullscreen(false);
        let _ = ov.set_resizable(true);

        let cur_pos = ov.outer_position().ok();
        let cur_size = ov.outer_size().ok();

        let (target_w, target_h) = if collapsed {
            (REC_PILL_SIZE, REC_PILL_SIZE)
        } else {
            (REC_EXPANDED_W, REC_EXPANDED_H)
        };
        let _ = ov.set_size(LogicalSize::new(target_w, target_h));

        if let Ok(Some(mon)) = ov.current_monitor().or_else(|_| ov.primary_monitor()) {
            let m_pos = mon.position();
            let m_size = mon.size();
            let scale = mon.scale_factor();
            let phys_w = (target_w * scale).round() as i32;
            let phys_h = (target_h * scale).round() as i32;
            let margin = (18.0 * scale).round() as i32;

            let min_x = m_pos.x + margin;
            let max_x = (m_pos.x + m_size.width as i32 - phys_w - margin).max(min_x);
            let min_y = m_pos.y + margin;
            let max_y = (m_pos.y + m_size.height as i32 - phys_h - margin).max(min_y);

            let came_from_full_bar = cur_size
                .map(|s| s.width as f64 > (REC_EXPANDED_W + 60.0) * scale)
                .unwrap_or(true);

            let (x, y) = if collapsed && came_from_full_bar {
                // First collapse when starting recording: dock cleanly at top-right corner
                (max_x, min_y)
            } else if let (Some(pos), Some(sz)) = (cur_pos, cur_size) {
                // Anchor right edge when toggling between pill and expanded bar so it never jumps off-screen
                let right_edge = pos.x + sz.width as i32;
                let desired_x = (right_edge - phys_w).clamp(min_x, max_x);
                let desired_y = pos.y.clamp(min_y, max_y);
                (desired_x, desired_y)
            } else {
                (max_x, min_y)
            };

            let _ = ov.set_position(PhysicalPosition::new(x, y));
        }

        let _ = ov.set_resizable(false);
        let _ = ov.set_always_on_top(true);
        apply_rounded_corners(&ov, true);
        let _ = ov.show();
    }
    Ok(())
}

#[tauri::command]
pub fn set_overlay_preview_mode(app: tauri::AppHandle, preview: bool) -> Result<(), String> {
    if !preview {
        return set_overlay_mini_mode(app, true);
    }
    if let Some(ov) = app.get_webview_window("live-overlay") {
        let _ = apply_exclude_from_capture(&ov);
        let _ = ov.set_fullscreen(false);
        let _ = ov.set_resizable(true);
        let _ = ov.set_size(LogicalSize::new(600.0, 450.0));
        let _ = ov.center();
        let _ = ov.set_resizable(false);
        apply_rounded_corners(&ov, true);
        let _ = ov.show();
        let _ = ov.set_focus();
    }
    Ok(())
}

#[tauri::command]
pub fn commit_temp_video(temp_path: String, filename: String) -> Result<String, String> {
    let safe_name: String = filename
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '.')
        .collect();
    let src = PathBuf::from(&temp_path);
    if !src.exists() {
        return Err("Arquivo temporário de vídeo não encontrado.".to_string());
    }
    let target_dir = resolve_media_dir("video")?;
    let dest = target_dir.join(&safe_name);
    if std::fs::rename(&src, &dest).is_err() {
        std::fs::copy(&src, &dest)
            .map_err(|e| format!("Não foi possível salvar o vídeo na pasta escolhida: {}", e))?;
        let _ = std::fs::remove_file(&src);
    }
    Ok(dest.to_string_lossy().to_string())
}

/// Immediately hides and destroys the overlay HWND so no ghost transparent window is ever left behind.
#[tauri::command]
pub fn close_live_overlay(
    app: tauri::AppHandle,
    state: tauri::State<'_, LiveStudioState>,
    restore_main: bool,
) -> Result<(), String> {
    if let Ok(mut guard) = state.recording.lock() {
        if let Some(mut active) = guard.take() {
            if let Some(ref flag) = active.click_effect_stop {
                flag.store(true, Ordering::Relaxed);
            }
            if let Some(mut stdin) = active.child.stdin.take() {
                let _ = stdin.write_all(b"q\n");
                let _ = stdin.flush();
            }
            let _ = active.child.kill();
        }
    }
    if let Some(ov) = app.get_webview_window("live-overlay") {
        let _ = ov.set_fullscreen(false);
        let _ = ov.hide();
        let _ = ov.destroy();
    }
    if restore_main {
        if let Some(main_win) = app.get_webview_window("main") {
            let _ = main_win.unminimize();
            let _ = main_win.show();
            let _ = main_win.set_focus();
        }
    }
    Ok(())
}

#[tauri::command]
pub fn push_overlay_capture(
    state: tauri::State<'_, LiveStudioState>,
    capture: OverlayCapturePayload,
) -> Result<(), String> {
    let mut guard = state
        .pending_captures
        .lock()
        .map_err(|_| "Falha ao registrar captura do overlay.".to_string())?;
    guard.push(capture);
    Ok(())
}

#[tauri::command]
pub fn take_pending_overlay_captures(
    state: tauri::State<'_, LiveStudioState>,
) -> Result<Vec<OverlayCapturePayload>, String> {
    let mut guard = state
        .pending_captures
        .lock()
        .map_err(|_| "Falha ao ler capturas do overlay.".to_string())?;
    let items: Vec<OverlayCapturePayload> = guard.drain(..).collect();
    Ok(items)
}

#[tauri::command]
pub fn save_live_media(
    filename: String,
    kind: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    write_media_bytes(&filename, &kind, &bytes)
}

#[tauri::command]
pub fn delete_live_file(
    state: tauri::State<'_, LiveStudioState>,
    path: String,
) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if target.exists() && target.is_file() {
        std::fs::remove_file(&target)
            .map_err(|e| format!("Não foi possível excluir o arquivo: {}", e))?;
    }
    if let Ok(mut guard) = state.pending_captures.lock() {
        guard.retain(|c| c.saved_path.as_deref() != Some(path.as_str()));
    }
    Ok(())
}

#[tauri::command]
pub async fn extract_text_ocr(base64_png: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let clean_b64 = base64_png
            .strip_prefix("data:image/png;base64,")
            .unwrap_or(&base64_png)
            .trim()
            .to_string();

        let temp_path = std::env::temp_dir().join(format!("wr_ocr_{}.b64", std::process::id()));
        std::fs::write(&temp_path, clean_b64.as_bytes())
            .map_err(|e| format!("Falha ao preparar imagem para OCR: {}", e))?;

        let temp_str = temp_path.to_string_lossy().replace('\'', "''");
        let script = format!(
            r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataWriter,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{ $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' }})[0]
function Await($WinRtTask, $ResultType) {{
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}}

$b64 = Get-Content -LiteralPath '{}' -Raw
Remove-Item -LiteralPath '{}' -Force -ErrorAction SilentlyContinue
$bytes = [Convert]::FromBase64String($b64)

$ras = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
$dw = New-Object Windows.Storage.Streams.DataWriter($ras.GetOutputStreamAt(0))
$dw.WriteBytes($bytes)
[void]$dw.StoreAsync().GetResults()
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
$softBmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) {{
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language('pt-BR')))
}}
$res = Await ($engine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])
$lines = @($res.Lines | ForEach-Object {{ $_.Text }})
($lines -join "`n")
"#,
            temp_str, temp_str
        );

        let output = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao executar OCR do Windows: {}", e))?;

        let _ = std::fs::remove_file(&temp_path);
        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Ok(text)
    })
    .await
    .map_err(|e| format!("Erro interno no OCR: {}", e))?
}

#[tauri::command]
pub async fn export_video_to_gif(
    app: tauri::AppHandle,
    video_path: String,
) -> Result<String, String> {
    let ffmpeg = find_ffmpeg_exe(&app)
        .ok_or_else(|| "Motor nativo de vídeo (ffmpeg.exe) não encontrado.".to_string())?;
    let src = std::path::PathBuf::from(video_path.trim());
    if !src.exists() {
        return Err("Arquivo de vídeo não encontrado para converter em GIF.".to_string());
    }

    let out_dir = src
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| resolve_media_dir("video").unwrap_or_else(|_| std::env::temp_dir()));
    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("WR-GIF");
    let gif_path = out_dir.join(format!("{}.gif", stem));

    let gif_path_clone = gif_path.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let out = Command::new(&ffmpeg)
            .args([
                "-y",
                "-i",
                &src.to_string_lossy(),
                "-t",
                "20",
                "-vf",
                "fps=12,scale=720:-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer",
                "-loop",
                "0",
                &gif_path_clone.to_string_lossy(),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao iniciar conversão para GIF: {}", e))?;

        if !out.status.success() || !gif_path_clone.exists() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                "Não foi possível converter o vídeo para GIF.".to_string()
            } else {
                format!("Erro ao gerar GIF: {}", err.lines().last().unwrap_or(&err))
            });
        }

        Ok(gif_path_clone.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Erro interno na exportação GIF: {}", e))?
}
