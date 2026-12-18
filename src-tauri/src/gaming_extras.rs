use serde::{Deserialize, Serialize};
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/* ============================================================================
 * 2. WR ÁUDIO — Windows Core Audio Mixer (Master + Devices + Per-App Volume)
 * ========================================================================== */

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AudioOutputDevice {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AudioAppSession {
    pub pid: u32,
    pub name: String,
    pub volume_pct: u32,
    pub muted: bool,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AudioMixerSnapshot {
    pub master_volume_pct: u32,
    pub master_muted: bool,
    pub devices: Vec<AudioOutputDevice>,
    pub sessions: Vec<AudioAppSession>,
}

/* ============================================================================
 * 3. WR CLIPE — Zero-CPU Clipboard History & Pinned Snippets
 * ========================================================================== */

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardEntry {
    pub id: String,
    pub text: String,
    pub pinned: bool,
    pub created_at_epoch_ms: u64,
}

pub struct GamingExtrasState {
    clipboard_items: Arc<Mutex<Vec<ClipboardEntry>>>,
    bg_started: AtomicBool,
}

impl GamingExtrasState {
    pub fn new() -> Self {
        Self {
            clipboard_items: Arc::new(Mutex::new(load_clipboard_from_disk())),
            bg_started: AtomicBool::new(false),
        }
    }

    pub fn shutdown(&self) {
        shutdown_audio_worker();
    }
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn appdata_wr_dir() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(PathBuf::from(appdata).join("WhaleRocket"));
    }
    std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".whalerocket"))
}

fn clipboard_file_path() -> Option<PathBuf> {
    appdata_wr_dir().map(|d| d.join("clipboard.json"))
}

fn load_clipboard_from_disk() -> Vec<ClipboardEntry> {
    if let Some(p) = clipboard_file_path() {
        if let Ok(raw) = std::fs::read_to_string(&p) {
            if let Ok(parsed) = serde_json::from_str::<Vec<ClipboardEntry>>(&raw) {
                return parsed;
            }
        }
    }
    Vec::new()
}

fn persist_clipboard_to_disk(items: &[ClipboardEntry]) {
    if let Some(p) = clipboard_file_path() {
        if let Some(parent) = p.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(items) {
            let _ = std::fs::write(&p, json);
        }
    }
}

/* ============================================================================
 * WR ÁUDIO — Windows Core Audio Bridge (Master + Devices + Per-App Mixer)
 * ========================================================================== */

const AUDIO_CS_CODE: &str = r#"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

public class WrAudioBridge {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  private class MMDeviceEnumeratorCom {}

  [ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")]
  private class PolicyConfigClientCom {}

  [Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IPolicyConfig {
    int GetMixFormat(string a, IntPtr b);
    int GetDeviceFormat(string a, int b, IntPtr c);
    int ResetDeviceFormat(string a);
    int SetDeviceFormat(string a, IntPtr b, IntPtr c);
    int GetProcessingPeriod(string a, int b, IntPtr c, IntPtr d);
    int SetProcessingPeriod(string a, IntPtr b);
    int GetShareMode(string a, IntPtr b);
    int SetShareMode(string a, IntPtr b);
    int GetPropertyValue(string a, IntPtr b, IntPtr c);
    int SetPropertyValue(string a, IntPtr b, IntPtr c);
    int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string wszDeviceId, int eRole);
  }

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IMMDeviceCollection ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
  }

  [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDeviceCollection {
    int GetCount(out uint pcDevices);
    int Item(uint nDevice, out IMMDevice ppDevice);
  }

  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDevice {
    int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    int OpenPropertyStore(int stgmAccess, out IPropertyStore ppProperties);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct PROPERTYKEY { public Guid fmtid; public uint pid; }

  [StructLayout(LayoutKind.Sequential)]
  private struct PROPVARIANT {
    public ushort vt; public ushort r1; public ushort r2; public ushort r3;
    public IntPtr p; public IntPtr p2;
  }

  [Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IPropertyStore {
    int GetCount(out uint cProps);
    int GetAt(uint iProp, out PROPERTYKEY pkey);
    int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
  }

  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr pNotify);
    int UnregisterControlChangeNotify(IntPtr pNotify);
    int GetChannelCount(out uint pnChannelCount);
    int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
    int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
    int GetMasterVolumeLevel(out float pfLevelDB);
    int GetMasterVolumeLevelScalar(out float pfLevel);
    int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
    int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
    int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
  }

  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IAudioSessionManager2 {
    int GetAudioSessionControl(IntPtr g, uint f, out IntPtr c);
    int GetSimpleAudioVolume(IntPtr g, uint f, out IntPtr v);
    int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
  }

  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IAudioSessionEnumerator {
    int GetCount(out int SessionCount);
    int GetSession(int SessionCount, out IAudioSessionControl Session);
  }

  [Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IAudioSessionControl {
    int GetState(out int pRetVal);
    int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
    int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
    int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
    int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
    int GetGroupingParam(out Guid pRetVal);
    int SetGroupingParam(ref Guid Override, ref Guid EventContext);
    int RegisterAudioSessionNotification(IntPtr NewNotifications);
    int UnregisterAudioSessionNotification(IntPtr NewNotifications);
  }

  [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IAudioSessionControl2 {
    int GetState(out int pRetVal);
    int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
    int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
    int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
    int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
    int GetGroupingParam(out Guid pRetVal);
    int SetGroupingParam(ref Guid Override, ref Guid EventContext);
    int RegisterAudioSessionNotification(IntPtr NewNotifications);
    int UnregisterAudioSessionNotification(IntPtr NewNotifications);
    int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
    int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
    int GetProcessId(out uint pRetVal);
  }

  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface ISimpleAudioVolume {
    int SetMasterVolume(float fLevel, ref Guid EventContext);
    int GetMasterVolume(out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid EventContext);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
  }

  private static string Esc(string s) {
    if (s == null) return "";
    return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "").Replace("\n", " ");
  }

  private static string SafeProcName(uint pid) {
    try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; }
  }

  public static string SnapshotJson() {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
    IMMDevice defDev;
    enumerator.GetDefaultAudioEndpoint(0, 1, out defDev);
    string defId = "";
    float masterVol = 0; bool masterMute = false;
    var sessionsOut = new List<string>();

    if (defDev != null) {
      defDev.GetId(out defId);
      Guid volIid = typeof(IAudioEndpointVolume).GUID;
      object volObj;
      defDev.Activate(ref volIid, 23, IntPtr.Zero, out volObj);
      var epVol = (IAudioEndpointVolume)volObj;
      epVol.GetMasterVolumeLevelScalar(out masterVol);
      epVol.GetMute(out masterMute);

      Guid mgrIid = typeof(IAudioSessionManager2).GUID;
      object mgrObj;
      defDev.Activate(ref mgrIid, 23, IntPtr.Zero, out mgrObj);
      var mgr = (IAudioSessionManager2)mgrObj;
      IAudioSessionEnumerator sEnum;
      mgr.GetSessionEnumerator(out sEnum);
      int sCount = 0;
      if (sEnum != null) sEnum.GetCount(out sCount);
      var seenNames = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
      var collected = new List<Tuple<uint, string, int, bool, int>>();
      for (int i = 0; i < sCount; i++) {
        try {
          IAudioSessionControl rawCtrl;
          sEnum.GetSession(i, out rawCtrl);
          if (rawCtrl == null) continue;
          var ctrl2 = rawCtrl as IAudioSessionControl2;
          var sv = rawCtrl as ISimpleAudioVolume;
          if (ctrl2 == null || sv == null) continue;
          uint pid = 0;
          ctrl2.GetProcessId(out pid);
          if (pid == 0) continue;
          int st = 0;
          rawCtrl.GetState(out st);
          if (st == 2) continue; // Expired session
          string name = SafeProcName(pid);
          if (string.IsNullOrEmpty(name)) continue;
          float v = 1.0f; bool m = false;
          sv.GetMasterVolume(out v);
          sv.GetMute(out m);
          int vPct = (int)Math.Round(v * 100);
          if (seenNames.ContainsKey(name)) {
            int idx = seenNames[name];
            // Prefer active (state==1) session over inactive (state==0) for multi-process apps
            if (st == 1 && collected[idx].Item5 != 1) {
              collected[idx] = Tuple.Create(pid, name, vPct, m, st);
            }
          } else {
            seenNames[name] = collected.Count;
            collected.Add(Tuple.Create(pid, name, vPct, m, st));
          }
        } catch {}
      }
      foreach (var item in collected) {
        sessionsOut.Add("{\"pid\":" + item.Item1 + ",\"name\":\"" + Esc(item.Item2) + "\",\"volumePct\":" + item.Item3 + ",\"muted\":" + (item.Item4 ? "true" : "false") + "}");
      }
    }

    var devsOut = new List<string>();
    IMMDeviceCollection col;
    enumerator.EnumAudioEndpoints(0, 1, out col);
    uint dCount = 0;
    if (col != null) col.GetCount(out dCount);
    var key = new PROPERTYKEY { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
    for (uint i = 0; i < dCount; i++) {
      try {
        IMMDevice d; col.Item(i, out d);
        string id = ""; d.GetId(out id);
        IPropertyStore ps; d.OpenPropertyStore(0, out ps);
        PROPVARIANT pv; ps.GetValue(ref key, out pv);
        string name = pv.p != IntPtr.Zero ? Marshal.PtrToStringUni(pv.p) : "Dispositivo";
        bool isDef = (id == defId);
        devsOut.Add("{\"id\":\"" + Esc(id) + "\",\"name\":\"" + Esc(name) + "\",\"isDefault\":" + (isDef ? "true" : "false") + "}");
      } catch {}
    }

    return "{\"masterVolumePct\":" + (int)Math.Round(masterVol * 100)
      + ",\"masterMuted\":" + (masterMute ? "true" : "false")
      + ",\"devices\":[" + string.Join(",", devsOut) + "]"
      + ",\"sessions\":[" + string.Join(",", sessionsOut) + "]}";
  }

  public static void SetMaster(int pct, bool mute) {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
    IMMDevice defDev;
    enumerator.GetDefaultAudioEndpoint(0, 1, out defDev);
    if (defDev == null) return;
    Guid volIid = typeof(IAudioEndpointVolume).GUID;
    object volObj;
    defDev.Activate(ref volIid, 23, IntPtr.Zero, out volObj);
    var epVol = (IAudioEndpointVolume)volObj;
    Guid ctx = Guid.Empty;
    float scalar = Math.Max(0f, Math.Min(1f, pct / 100f));
    epVol.SetMasterVolumeLevelScalar(scalar, ref ctx);
    epVol.SetMute(mute, ref ctx);
  }

  public static void SetApp(uint targetPid, int pct, bool mute) {
    string targetName = SafeProcName(targetPid);
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
    IMMDevice defDev;
    enumerator.GetDefaultAudioEndpoint(0, 1, out defDev);
    if (defDev == null) return;
    Guid mgrIid = typeof(IAudioSessionManager2).GUID;
    object mgrObj;
    defDev.Activate(ref mgrIid, 23, IntPtr.Zero, out mgrObj);
    var mgr = (IAudioSessionManager2)mgrObj;
    IAudioSessionEnumerator sEnum;
    mgr.GetSessionEnumerator(out sEnum);
    int sCount = 0;
    if (sEnum != null) sEnum.GetCount(out sCount);
    Guid ctx = Guid.Empty;
    float scalar = Math.Max(0f, Math.Min(1f, pct / 100f));
    for (int i = 0; i < sCount; i++) {
      try {
        IAudioSessionControl rawCtrl;
        sEnum.GetSession(i, out rawCtrl);
        if (rawCtrl == null) continue;
        var ctrl2 = rawCtrl as IAudioSessionControl2;
        var sv = rawCtrl as ISimpleAudioVolume;
        if (ctrl2 == null || sv == null) continue;
        uint pid = 0;
        ctrl2.GetProcessId(out pid);
        if (pid == 0) continue;
        bool match = (pid == targetPid);
        if (!match && !string.IsNullOrEmpty(targetName)) {
          string pName = SafeProcName(pid);
          if (string.Equals(pName, targetName, StringComparison.OrdinalIgnoreCase)) {
            match = true;
          }
        }
        if (match) {
          sv.SetMasterVolume(scalar, ref ctx);
          sv.SetMute(mute, ref ctx);
        }
      } catch {}
    }
  }

  public static void SetDefaultDevice(string deviceId) {
    var policy = (IPolicyConfig)(new PolicyConfigClientCom());
    policy.SetDefaultEndpoint(deviceId, 0);
    policy.SetDefaultEndpoint(deviceId, 1);
    policy.SetDefaultEndpoint(deviceId, 2);
  }
}
"#;

struct AudioBridgeWorker {
    child: Child,
    stdin: std::process::ChildStdin,
    stdout: std::io::BufReader<std::process::ChildStdout>,
}

static AUDIO_WORKER: std::sync::OnceLock<Mutex<Option<AudioBridgeWorker>>> =
    std::sync::OnceLock::new();

fn spawn_audio_worker() -> Result<AudioBridgeWorker, String> {
    let script = format!(
        r#"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
{}
'@
[Console]::Out.WriteLine('READY')
[Console]::Out.Flush()
while ($null -ne ($cmd = [Console]::In.ReadLine())) {{
  if ($cmd -eq 'QUIT') {{ break }}
  try {{
    if ($cmd -eq 'SNAPSHOT') {{
      [Console]::Out.WriteLine([WrAudioBridge]::SnapshotJson())
    }} elseif ($cmd.StartsWith('MASTER|')) {{
      $p = $cmd.Split('|')
      [WrAudioBridge]::SetMaster([int]$p[1], ($p[2] -eq '1'))
      [Console]::Out.WriteLine('OK')
    }} elseif ($cmd.StartsWith('APP|')) {{
      $p = $cmd.Split('|')
      [WrAudioBridge]::SetApp([uint32]$p[1], [int]$p[2], ($p[3] -eq '1'))
      [Console]::Out.WriteLine('OK')
    }} elseif ($cmd.StartsWith('DEV|')) {{
      $id = $cmd.Substring(4)
      [WrAudioBridge]::SetDefaultDevice($id)
      [Console]::Out.WriteLine('OK')
    }} else {{
      [Console]::Out.WriteLine('ERR|unknown')
    }}
  }} catch {{
    [Console]::Out.WriteLine('ERR|' + $_.Exception.Message)
  }}
  [Console]::Out.Flush()
}}
"#,
        AUDIO_CS_CODE
    );

    let mut child = Command::new("powershell.exe")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Falha ao iniciar motor de áudio: {}", e))?;

    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Falha ao abrir canal stdin de áudio.".to_string())?;
    let stdout_raw = child
        .stdout
        .take()
        .ok_or_else(|| "Falha ao abrir canal stdout de áudio.".to_string())?;
    let mut stdout = std::io::BufReader::new(stdout_raw);
    let mut ready = String::new();
    let _ = std::io::BufRead::read_line(&mut stdout, &mut ready);
    if ready.trim() != "READY" {
        let _ = child.kill();
        let _ = child.wait();
        return Err("Motor de áudio não inicializou corretamente.".to_string());
    }

    Ok(AudioBridgeWorker {
        child,
        stdin,
        stdout,
    })
}

fn shutdown_audio_worker() {
    if let Some(m) = AUDIO_WORKER.get() {
        if let Ok(mut guard) = m.lock() {
            if let Some(mut w) = guard.take() {
                let _ = writeln!(w.stdin, "QUIT");
                let _ = w.stdin.flush();
                let _ = w.child.kill();
                let _ = w.child.wait();
            }
        }
    }
}

fn run_audio_cmd(cmd_line: &str) -> Result<String, String> {
    let lock = AUDIO_WORKER.get_or_init(|| Mutex::new(None));
    let mut guard = lock
        .lock()
        .map_err(|_| "Falha ao acessar motor de áudio.".to_string())?;

    if guard.is_none() {
        *guard = Some(spawn_audio_worker()?);
    }

    for attempt in 0..2 {
        if let Some(w) = guard.as_mut() {
            let write_ok = writeln!(w.stdin, "{}", cmd_line).is_ok() && w.stdin.flush().is_ok();
            if write_ok {
                let mut line = String::new();
                if std::io::BufRead::read_line(&mut w.stdout, &mut line).unwrap_or(0) > 0 {
                    let trimmed = line.trim().to_string();
                    if let Some(err) = trimmed.strip_prefix("ERR|") {
                        return Err(err.to_string());
                    }
                    return Ok(trimmed);
                }
            }
        }
        // Worker died or broken pipe — respawn once
        *guard = None;
        if attempt == 0 {
            *guard = Some(spawn_audio_worker()?);
        }
    }

    Err("Motor de áudio indisponível.".to_string())
}

#[tauri::command]
pub async fn list_audio_mixer_state() -> Result<AudioMixerSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<AudioMixerSnapshot, String> {
        let raw = run_audio_cmd("SNAPSHOT")?;
        serde_json::from_str::<AudioMixerSnapshot>(&raw)
            .map_err(|e| format!("Falha ao ler dados de áudio: {}", e))
    })
    .await
    .map_err(|e| format!("Erro interno no WR Áudio: {}", e))?
}

#[tauri::command]
pub async fn set_master_audio(volume_pct: u32, muted: bool) -> Result<(), String> {
    let v = volume_pct.min(100);
    let m = if muted { "1" } else { "0" };
    tauri::async_runtime::spawn_blocking(move || {
        let _ = run_audio_cmd(&format!("MASTER|{}|{}", v, m))?;
        Ok(())
    })
    .await
    .map_err(|e| format!("Erro ao ajustar volume: {}", e))?
}

#[tauri::command]
pub async fn set_app_audio(pid: u32, volume_pct: u32, muted: bool) -> Result<(), String> {
    let v = volume_pct.min(100);
    let m = if muted { "1" } else { "0" };
    tauri::async_runtime::spawn_blocking(move || {
        let _ = run_audio_cmd(&format!("APP|{}|{}|{}", pid, v, m))?;
        Ok(())
    })
    .await
    .map_err(|e| format!("Erro ao ajustar volume do app: {}", e))?
}

#[tauri::command]
pub async fn set_default_audio_device(device_id: String) -> Result<(), String> {
    let clean = device_id.replace(['\r', '\n'], "");
    tauri::async_runtime::spawn_blocking(move || {
        let _ = run_audio_cmd(&format!("DEV|{}", clean))?;
        Ok(())
    })
    .await
    .map_err(|e| format!("Erro ao trocar saída de áudio: {}", e))?
}

/* ============================================================================
 * WR CLIPE — Zero-CPU Clipboard Watcher & History
 * ========================================================================== */

#[cfg(target_os = "windows")]
fn read_windows_clipboard_text() -> Option<String> {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn OpenClipboard(hwnd_new_owner: isize) -> i32;
        fn CloseClipboard() -> i32;
        fn GetClipboardData(u_format: u32) -> isize;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalLock(h_mem: isize) -> *mut u16;
        fn GlobalUnlock(h_mem: isize) -> i32;
    }
    const CF_UNICODETEXT: u32 = 13;

    unsafe {
        if OpenClipboard(0) == 0 {
            return None;
        }
        let h_data = GetClipboardData(CF_UNICODETEXT);
        let result = if h_data != 0 {
            let ptr = GlobalLock(h_data);
            if !ptr.is_null() {
                let mut len = 0usize;
                while *ptr.add(len) != 0 && len < 4000 {
                    len += 1;
                }
                let slice = std::slice::from_raw_parts(ptr, len);
                let s = String::from_utf16_lossy(slice);
                let _ = GlobalUnlock(h_data);
                Some(s)
            } else {
                None
            }
        } else {
            None
        };
        let _ = CloseClipboard();
        result
    }
}

#[cfg(not(target_os = "windows"))]
fn read_windows_clipboard_text() -> Option<String> {
    None
}

#[cfg(target_os = "windows")]
fn write_windows_clipboard_text(text: &str) -> Result<(), String> {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn OpenClipboard(hwnd_new_owner: isize) -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(u_format: u32, h_mem: isize) -> isize;
        fn CloseClipboard() -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalAlloc(u_flags: u32, dw_bytes: usize) -> isize;
        fn GlobalLock(h_mem: isize) -> *mut u16;
        fn GlobalUnlock(h_mem: isize) -> i32;
    }
    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;

    let mut wide: Vec<u16> = text.encode_utf16().collect();
    wide.push(0);
    let byte_len = wide.len() * std::mem::size_of::<u16>();

    unsafe {
        if OpenClipboard(0) == 0 {
            return Err("Área de transferência ocupada.".to_string());
        }
        let _ = EmptyClipboard();
        let h_mem = GlobalAlloc(GMEM_MOVEABLE, byte_len);
        if h_mem != 0 {
            let dst = GlobalLock(h_mem);
            if !dst.is_null() {
                std::ptr::copy_nonoverlapping(wide.as_ptr(), dst, wide.len());
                let _ = GlobalUnlock(h_mem);
                let _ = SetClipboardData(CF_UNICODETEXT, h_mem);
            }
        }
        let _ = CloseClipboard();
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn write_windows_clipboard_text(_text: &str) -> Result<(), String> {
    Ok(())
}

pub fn start_gaming_extras_background(app: tauri::AppHandle) {
    let state = app.state::<GamingExtrasState>();
    if state.bg_started.swap(true, Ordering::SeqCst) {
        return;
    }

    // 1. Zero-CPU Clipboard Sequence Watcher (only reads when GetClipboardSequenceNumber changes)
    let clip_arc = Arc::clone(&state.clipboard_items);
    let clip_app = app.clone();
    #[cfg(target_os = "windows")]
    std::thread::spawn(move || {
        #[link(name = "user32")]
        unsafe extern "system" {
            fn GetClipboardSequenceNumber() -> u32;
        }
        let mut last_seq = unsafe { GetClipboardSequenceNumber() };
        loop {
            std::thread::sleep(std::time::Duration::from_millis(650));
            let seq = unsafe { GetClipboardSequenceNumber() };
            if seq == last_seq {
                continue;
            }
            last_seq = seq;
            // Senhas copiadas pelo WR Cofre nunca entram no histórico do WR Clipe.
            if crate::cofre::is_private_clipboard_seq(seq) {
                continue;
            }

            if let Some(raw) = read_windows_clipboard_text() {
                let trimmed = raw.trim().to_string();
                if trimmed.is_empty() || trimmed.len() > 3500 {
                    continue;
                }
                if let Ok(mut list) = clip_arc.lock() {
                    if list.first().map(|e| e.text == trimmed).unwrap_or(false) {
                        continue;
                    }
                    // Preserve pinned status if same text already existed
                    let was_pinned = list
                        .iter()
                        .find(|e| e.text == trimmed)
                        .map(|e| e.pinned)
                        .unwrap_or(false);
                    list.retain(|e| e.text != trimmed);
                    list.insert(
                        0,
                        ClipboardEntry {
                            id: format!("clip-{}", now_epoch_ms()),
                            text: trimmed,
                            pinned: was_pinned,
                            created_at_epoch_ms: now_epoch_ms(),
                        },
                    );
                    // Keep all pinned + up to 30 unpinned items
                    let mut unpinned_seen = 0usize;
                    list.retain(|e| {
                        if e.pinned {
                            true
                        } else {
                            unpinned_seen += 1;
                            unpinned_seen <= 30
                        }
                    });
                    persist_clipboard_to_disk(&list);
                    if let Some(m) = clip_app.get_webview_window("main") {
                        let _ = m.emit("wr-clipboard-updated", &*list);
                    }
                }
            }
        }
    });

    // 3. Prewarm persistent WR Áudio worker in background so opening WR Áudio is instant (<15ms)
    #[cfg(target_os = "windows")]
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(1500));
        let _ = run_audio_cmd("SNAPSHOT");
    });
}

#[tauri::command]
pub fn get_clipboard_history(
    state: tauri::State<'_, GamingExtrasState>,
) -> Vec<ClipboardEntry> {
    state
        .clipboard_items
        .lock()
        .map(|l| l.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn copy_clipboard_entry(text: String) -> Result<(), String> {
    write_windows_clipboard_text(&text)
}

#[tauri::command]
pub fn toggle_pin_clipboard_entry(
    state: tauri::State<'_, GamingExtrasState>,
    id: String,
) -> Vec<ClipboardEntry> {
    if let Ok(mut list) = state.clipboard_items.lock() {
        if let Some(it) = list.iter_mut().find(|e| e.id == id) {
            it.pinned = !it.pinned;
        }
        persist_clipboard_to_disk(&list);
        return list.clone();
    }
    Vec::new()
}

#[tauri::command]
pub fn add_pinned_snippet(
    state: tauri::State<'_, GamingExtrasState>,
    text: String,
) -> Vec<ClipboardEntry> {
    let clean = text.trim().to_string();
    if clean.is_empty() {
        return get_clipboard_history(state);
    }
    if let Ok(mut list) = state.clipboard_items.lock() {
        list.retain(|e| e.text != clean);
        list.insert(
            0,
            ClipboardEntry {
                id: format!("pin-{}", now_epoch_ms()),
                text: clean,
                pinned: true,
                created_at_epoch_ms: now_epoch_ms(),
            },
        );
        persist_clipboard_to_disk(&list);
        return list.clone();
    }
    Vec::new()
}

#[tauri::command]
pub fn delete_clipboard_entry(
    state: tauri::State<'_, GamingExtrasState>,
    id: String,
) -> Vec<ClipboardEntry> {
    if let Ok(mut list) = state.clipboard_items.lock() {
        list.retain(|e| e.id != id);
        persist_clipboard_to_disk(&list);
        return list.clone();
    }
    Vec::new()
}

#[tauri::command]
pub fn clear_unpinned_clipboard(
    state: tauri::State<'_, GamingExtrasState>,
) -> Vec<ClipboardEntry> {
    if let Ok(mut list) = state.clipboard_items.lock() {
        list.retain(|e| e.pinned);
        persist_clipboard_to_disk(&list);
        return list.clone();
    }
    Vec::new()
}

/* ============================================================================
 * 4. WR SYNC LOCAL — Portable .wrprofile Export & Import
 * ========================================================================== */

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WrProfileBundle {
    version: u32,
    exported_at_epoch_ms: u64,
    frontend_json: String,
    widgets_json: Option<String>,
    wallpapers_json: Option<String>,
    gaming_json: Option<String>,
    clipboard_pinned_json: Option<String>,
    live_folders_json: Option<String>,
}

#[tauri::command]
pub async fn export_wr_profile(frontend_json: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
        let dir = appdata_wr_dir()
            .ok_or_else(|| "Pasta de configurações não encontrada.".to_string())?;
        let read_opt = |name: &str| std::fs::read_to_string(dir.join(name)).ok();

        let pinned_clips = load_clipboard_from_disk()
            .into_iter()
            .filter(|e| e.pinned)
            .collect::<Vec<_>>();
        let clipboard_pinned_json = serde_json::to_string(&pinned_clips).ok();

        let bundle = WrProfileBundle {
            version: 1,
            exported_at_epoch_ms: now_epoch_ms(),
            frontend_json,
            widgets_json: read_opt("widgets.json"),
            wallpapers_json: read_opt("wallpapers.json"),
            gaming_json: read_opt("gaming.json"),
            clipboard_pinned_json,
            live_folders_json: read_opt("live_folders.json"),
        };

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
$dlg = New-Object System.Windows.Forms.SaveFileDialog
$dlg.Title = 'Exportar Perfil Whale Rocket (.wrprofile)'
$dlg.Filter = 'Perfil Whale Rocket (*.wrprofile)|*.wrprofile'
$dlg.FileName = 'MeuPerfil.wrprofile'
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) {
  [Console]::Out.Write($dlg.FileName)
}
"#;
        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao abrir diálogo de salvamento: {}", e))?;

        let target = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if target.is_empty() {
            return Ok(None);
        }

        let json = serde_json::to_string_pretty(&bundle)
            .map_err(|e| format!("Falha ao gerar arquivo de perfil: {}", e))?;
        std::fs::write(&target, json)
            .map_err(|e| format!("Não foi possível gravar o perfil: {}", e))?;
        Ok(Some(target))
    })
    .await
    .map_err(|e| format!("Erro ao exportar perfil: {}", e))?
}

#[tauri::command]
pub async fn import_wr_profile(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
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
$dlg.Title = 'Importar Perfil Whale Rocket (.wrprofile)'
$dlg.Filter = 'Perfil Whale Rocket (*.wrprofile)|*.wrprofile'
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) {
  [Console]::Out.Write($dlg.FileName)
}
"#;
        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao abrir seletor de perfil: {}", e))?;

        let src = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if src.is_empty() {
            return Ok(None);
        }

        let raw = std::fs::read_to_string(&src)
            .map_err(|e| format!("Não foi possível ler o arquivo de perfil: {}", e))?;
        let bundle: WrProfileBundle = serde_json::from_str(&raw)
            .map_err(|_| "Arquivo .wrprofile inválido ou corrompido.".to_string())?;

        let dir = appdata_wr_dir()
            .ok_or_else(|| "Pasta de configurações não encontrada.".to_string())?;
        let _ = std::fs::create_dir_all(&dir);

        if let Some(ref w) = bundle.widgets_json {
            let _ = std::fs::write(dir.join("widgets.json"), w);
        }
        if let Some(ref wp) = bundle.wallpapers_json {
            let _ = std::fs::write(dir.join("wallpapers.json"), wp);
        }
        if let Some(ref g) = bundle.gaming_json {
            let _ = std::fs::write(dir.join("gaming.json"), g);
        }
        if let Some(ref lf) = bundle.live_folders_json {
            let _ = std::fs::write(dir.join("live_folders.json"), lf);
        }
        if let Some(ref cp) = bundle.clipboard_pinned_json {
            if let Ok(pinned) = serde_json::from_str::<Vec<ClipboardEntry>>(cp) {
                let st = app_clone.state::<GamingExtrasState>();
                if let Ok(mut list) = st.clipboard_items.lock() {
                    for p in pinned {
                        if !list.iter().any(|e| e.text == p.text) {
                            list.push(p);
                        }
                    }
                    persist_clipboard_to_disk(&list);
                }
            }
        }

        Ok(Some(bundle.frontend_json))
    })
    .await
    .map_err(|e| format!("Erro ao importar perfil: {}", e))?
}
