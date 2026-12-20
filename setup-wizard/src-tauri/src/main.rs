#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use tauri::{Emitter, Manager};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const PAYLOAD_ZIP: &[u8] = include_bytes!("payload.zip");

#[derive(Serialize, Clone)]
struct InstallProgress {
    percent: u8,
    message: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ExistingInstallInfo {
    is_installed: bool,
    install_dir: Option<String>,
    installed_version: Option<String>,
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

#[tauri::command]
async fn detect_existing_install() -> ExistingInstallInfo {
    tauri::async_runtime::spawn_blocking(move || {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$keys = @(
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\WhaleRocketSuite',
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\WhaleRocketSuite',
  'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\WhaleRocketSuite'
)
foreach ($k in $keys) {
  if (Test-Path $k) {
    $p = Get-ItemProperty -Path $k -ErrorAction SilentlyContinue
    if ($p -and $p.InstallLocation) {
      $exe = Join-Path $p.InstallLocation 'Whale Rocket Suite.exe'
      if (Test-Path -LiteralPath $exe) {
        Write-Output "$($p.InstallLocation)|$($p.DisplayVersion)"
        exit
      }
    }
  }
}
$fallbacks = @(
  (Join-Path $env:ProgramFiles 'Whale Rocket Suite'),
  (Join-Path $env:LOCALAPPDATA 'Whale Rocket Suite')
)
foreach ($dir in $fallbacks) {
  if ($dir -and (Test-Path -LiteralPath (Join-Path $dir 'Whale Rocket Suite.exe'))) {
    Write-Output "$dir|anterior"
    exit
  }
}
"#;

        if let Ok(out) = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            let txt = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !txt.is_empty() {
                let mut parts = txt.splitn(2, '|');
                let dir = parts.next().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                let ver = parts.next().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                if dir.is_some() {
                    return ExistingInstallInfo {
                        is_installed: true,
                        install_dir: dir,
                        installed_version: ver,
                    };
                }
            }
        }

        ExistingInstallInfo {
            is_installed: false,
            install_dir: None,
            installed_version: None,
        }
    })
    .await
    .unwrap_or(ExistingInstallInfo {
        is_installed: false,
        install_dir: None,
        installed_version: None,
    })
}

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
            fn OpenProcessToken(process_handle: isize, desired_access: u32, token_handle: *mut isize) -> i32;
            fn GetTokenInformation(
                token_handle: isize,
                token_information_class: u32,
                token_information: *mut c_void,
                token_information_length: u32,
                return_length: *mut u32,
            ) -> i32;
        }
        unsafe {
            let mut token: isize = 0;
            if OpenProcessToken(GetCurrentProcess(), 0x0008, &mut token) != 0 && token != 0 {
                let mut elev = TokenElevation { token_is_elevated: 0 };
                let mut ret_len: u32 = 0;
                let ok = GetTokenInformation(
                    token,
                    20,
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
async fn get_default_install_dir() -> String {
    if is_elevated() {
        let pf = std::env::var("ProgramFiles").unwrap_or_else(|_| "C:\\Program Files".to_string());
        format!("{}\\Whale Rocket Suite", pf)
    } else {
        let local = std::env::var("LOCALAPPDATA")
            .unwrap_or_else(|_| "C:\\Users\\Public".to_string());
        format!("{}\\Whale Rocket Suite", local)
    }
}

#[tauri::command]
async fn pick_install_dir(current_dir: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
        let safe_initial = current_dir.replace('\'', "''");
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
$dlg.Description = 'Escolha a pasta onde deseja instalar o Whale Rocket Suite'
$dlg.ShowNewFolderButton = $true
if (Test-Path -LiteralPath '{}') {{ $dlg.SelectedPath = '{}' }}
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {{
  [Console]::Out.Write($dlg.SelectedPath)
}}
"#,
            safe_initial, safe_initial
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
            let p = PathBuf::from(&chosen);
            let final_dir = if p
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.eq_ignore_ascii_case("Whale Rocket Suite"))
                .unwrap_or(false)
            {
                chosen
            } else {
                p.join("Whale Rocket Suite").to_string_lossy().to_string()
            };
            Ok(Some(final_dir))
        }
    })
    .await
    .map_err(|e| format!("Erro no seletor de pastas: {}", e))?
}

fn emit_prog(app: &tauri::AppHandle, percent: u8, message: &str) {
    let _ = app.emit(
        "install-progress",
        InstallProgress {
            percent,
            message: message.to_string(),
        },
    );
}

#[tauri::command]
async fn run_installation(
    app: tauri::AppHandle,
    install_dir: String,
    create_desktop_shortcut: bool,
    enable_auto_start: bool,
    install_cofre_extension: Option<bool>,
    replace_windows_snipping: Option<bool>,
    replace_windows_clipboard: Option<bool>,
    is_update: Option<bool>,
) -> Result<String, String> {
    let app_clone = app.clone();
    let with_cofre_ext = install_cofre_extension.unwrap_or(true);
    let with_replace_snipping = replace_windows_snipping.unwrap_or(false);
    let with_replace_clipboard = replace_windows_clipboard.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let target_dir = PathBuf::from(install_dir.trim());
        let updating = is_update.unwrap_or(false)
            || target_dir.join("Whale Rocket Suite.exe").exists();

        emit_prog(
            &app_clone,
            12,
            if updating {
                "Encerrando versão anterior e preparando atualização..."
            } else {
                "Preparando pasta de instalação..."
            },
        );

        std::fs::create_dir_all(&target_dir).map_err(|e| {
            format!(
                "Sem permissão para criar a pasta de instalação ({}). Tente escolher outra pasta ou executar como Administrador.",
                e
            )
        })?;

        // Close any running Whale Rocket instance, bundled ffmpeg, or sensor worker before overwriting
        let _ = Command::new("taskkill.exe")
            .args(["/F", "/IM", "Whale Rocket Suite.exe"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        let _ = Command::new("taskkill.exe")
            .args(["/F", "/IM", "whalerocket.exe"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        let dir_esc_stop = target_dir.to_string_lossy().replace('\'', "''");
        let stop_children = format!(
            "$ErrorActionPreference = 'SilentlyContinue'; $d = '{}'; Get-CimInstance Win32_Process | Where-Object {{ ($_.ExecutablePath -like \"$d*\") -or ($_.CommandLine -like '*sensors\\worker.ps1*') }} | ForEach-Object {{ Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }}",
            dir_esc_stop
        );
        let _ = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &stop_children])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        // Give Windows a brief moment to release executable/DLL locks cleanly
        if updating {
            std::thread::sleep(std::time::Duration::from_millis(450));
            // Remove previous binary & resources cleanly while keeping all user settings (%APPDATA% / WebView2 cache) untouched
            let _ = std::fs::remove_file(target_dir.join("Whale Rocket Suite.exe"));
            let _ = std::fs::remove_dir_all(target_dir.join("resources"));
            // Programa auxiliar do WR Cofre (extensão do navegador) e a pasta da extensão: vão de novo no pacote.
            let _ = Command::new("taskkill.exe")
                .args(["/F", "/IM", "cofre-host.exe"])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
            let _ = std::fs::remove_file(target_dir.join("cofre-host.exe"));
            let _ = std::fs::remove_dir_all(target_dir.join("extension"));
        }

        emit_prog(
            &app_clone,
            28,
            if updating {
                "Preparando atualização para Whale Rocket Suite v0.11.17 Beta..."
            } else {
                "Preparando pacote Whale Rocket Suite v0.11.17 Beta..."
            },
        );
        let temp_zip = std::env::temp_dir().join(format!(
            "whalerocket_payload_{}.zip",
            std::process::id()
        ));
        std::fs::write(&temp_zip, PAYLOAD_ZIP)
            .map_err(|e| format!("Falha ao preparar arquivos temporários: {}", e))?;

        emit_prog(
            &app_clone,
            52,
            "Extraindo aplicativo, sensores de hardware e motor de vídeo...",
        );

        // Fast Path: Windows built-in tar.exe (~0.4s, 10x faster than PowerShell Expand-Archive!)
        let tar_ok = Command::new("tar.exe")
            .args([
                "-xf",
                &temp_zip.to_string_lossy(),
                "-C",
                &target_dir.to_string_lossy(),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);

        let zip_esc = temp_zip.to_string_lossy().replace('\'', "''");
        let dir_esc = target_dir.to_string_lossy().replace('\'', "''");

        if !tar_ok {
            let extract_script = format!(
                "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('{}', '{}', $true)",
                zip_esc, dir_esc
            );
            let extract_out = Command::new("powershell.exe")
                .args([
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-Command",
                    &extract_script,
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Erro ao extrair arquivos: {}", e))?;

            if !extract_out.status.success() {
                let _ = std::fs::remove_file(&temp_zip);
                let err_txt = String::from_utf8_lossy(&extract_out.stderr).trim().to_string();
                return Err(format!("Falha ao extrair arquivos: {}", err_txt));
            }
        }

        let _ = std::fs::remove_file(&temp_zip);

        // Complemento WR Cofre para navegadores: registra automaticamente o host nativo seguro
        // (Chrome, Edge, Brave e Firefox) quando selecionado, ou remove arquivos opcionais se desmarcado.
        if with_cofre_ext {
            emit_prog(
                &app_clone,
                64,
                "Configurando integração segura do WR Cofre para navegadores...",
            );
            let host_exe = target_dir.join("cofre-host.exe");
            if host_exe.exists() {
                let host_esc = host_exe.to_string_lossy().replace('\'', "''");
                let cofre_reg_script = format!(
                    r#"
$ErrorActionPreference = 'SilentlyContinue'
$exe = '{}'
$dir = Join-Path $env:LOCALAPPDATA 'WhaleRocket\native-host'
New-Item -ItemType Directory -Path $dir -Force | Out-Null
$cPath = Join-Path $dir 'com.whalerocket.cofre.chromium.json'
$fPath = Join-Path $dir 'com.whalerocket.cofre.firefox.json'
$cJson = @{{
  name = 'com.whalerocket.cofre'
  description = 'WR Cofre (Whale Rocket)'
  path = $exe
  type = 'stdio'
  allowed_origins = @('chrome-extension://dcdakhbpmhidddaeeablnpepgooodikd/')
}} | ConvertTo-Json -Depth 4
$fJson = @{{
  name = 'com.whalerocket.cofre'
  description = 'WR Cofre (Whale Rocket)'
  path = $exe
  type = 'stdio'
  allowed_extensions = @('cofre@whalerocket.app')
}} | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($cPath, $cJson, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText($fPath, $fJson, [System.Text.UTF8Encoding]::new($false))
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$root = if ($isAdmin) {{ 'HKLM:' }} else {{ 'HKCU:' }}
$targets = @(
  @("$root\SOFTWARE\Google\Chrome\NativeMessagingHosts\com.whalerocket.cofre", $cPath),
  @("$root\SOFTWARE\Microsoft\Edge\NativeMessagingHosts\com.whalerocket.cofre", $cPath),
  @("$root\SOFTWARE\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.whalerocket.cofre", $cPath),
  @("$root\SOFTWARE\Mozilla\NativeMessagingHosts\com.whalerocket.cofre", $fPath)
)
foreach ($t in $targets) {{
  New-Item -Path $t[0] -Force | Out-Null
  Set-ItemProperty -Path $t[0] -Name '(Default)' -Value $t[1] -Force
}}
"#,
                    host_esc
                );
                let _ = Command::new("powershell.exe")
                    .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &cofre_reg_script])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output();
            }
        } else {
            let _ = std::fs::remove_file(target_dir.join("cofre-host.exe"));
            let _ = std::fs::remove_dir_all(target_dir.join("extension"));
        }

        // Opcional: substituir a Ferramenta de Captura do Windows (tecla Print Screen) pelo WR Live.
        if with_replace_snipping {
            emit_prog(
                &app_clone,
                68,
                "Configurando tecla Print Screen para abrir o WR Live...",
            );
            let snip_script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$kbPath = 'HKCU:\Control Panel\Keyboard'
$prev = $null
if (Test-Path $kbPath) {
  $p = Get-ItemProperty -Path $kbPath -Name 'PrintScreenKeyForSnippingEnabled' -ErrorAction SilentlyContinue
  if ($null -ne $p -and $null -ne $p.PrintScreenKeyForSnippingEnabled) {
    $prev = [int]$p.PrintScreenKeyForSnippingEnabled
  }
} else {
  New-Item -Path $kbPath -Force | Out-Null
}
Set-ItemProperty -Path $kbPath -Name 'PrintScreenKeyForSnippingEnabled' -Value 0 -Type DWord -Force

$cfgDir = Join-Path $env:APPDATA 'WhaleRocket'
New-Item -ItemType Directory -Path $cfgDir -Force | Out-Null
$cfgPath = Join-Path $cfgDir 'hotkeys.json'
$cfg = @{}
if (Test-Path $cfgPath) {
  try {
    $raw = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($prop in $raw.PSObject.Properties) { $cfg[$prop.Name] = $prop.Value }
  } catch {}
}
$cfg['replaceWindowsSnipping'] = $true
if (-not $cfg.ContainsKey('prevPrintscreenSnippingValue') -or $null -eq $cfg['prevPrintscreenSnippingValue']) {
  $cfg['prevPrintscreenSnippingValue'] = $prev
}
$json = $cfg | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($cfgPath, $json, [System.Text.UTF8Encoding]::new($false))
"#;
            let _ = Command::new("powershell.exe")
                .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", snip_script])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }

        // Opcional: usar WR Palette / WR Clipe no lugar da Área de Transferência do Windows (Win + V).
        if with_replace_clipboard {
            let clip_script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$clipPath = 'HKCU:\Software\Microsoft\Clipboard'
if (-not (Test-Path $clipPath)) { New-Item -Path $clipPath -Force | Out-Null }
$prev = $null
try {
  $v = Get-ItemProperty -Path $clipPath -Name 'EnableClipboardHistory' -ErrorAction SilentlyContinue
  if ($null -ne $v -and $null -ne $v.EnableClipboardHistory) {
    $prev = [int]$v.EnableClipboardHistory
  }
} catch {}
Set-ItemProperty -Path $clipPath -Name 'EnableClipboardHistory' -Value 0 -Type DWord -Force

$cfgDir = Join-Path $env:APPDATA 'WhaleRocket'
New-Item -ItemType Directory -Path $cfgDir -Force | Out-Null
$cfgPath = Join-Path $cfgDir 'hotkeys.json'
$cfg = @{}
if (Test-Path $cfgPath) {
  try {
    $raw = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($prop in $raw.PSObject.Properties) { $cfg[$prop.Name] = $prop.Value }
  } catch {}
}
$cfg['replaceWindowsClipboard'] = $true
if (-not $cfg.ContainsKey('prevClipboardHistoryValue') -or $null -eq $cfg['prevClipboardHistoryValue']) {
  $cfg['prevClipboardHistoryValue'] = $prev
}
$json = $cfg | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($cfgPath, $json, [System.Text.UTF8Encoding]::new($false))
"#;
            let _ = Command::new("powershell.exe")
                .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", clip_script])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }

        // Driver PawnIO (assinado, compatível com Integridade da Memória): leitura da temperatura exata da CPU.
        // Só instala se ainda não existir; falha aqui nunca impede a instalação do app (usa fallbacks do Windows).
        let pawnio_installed = Command::new("sc.exe")
            .args(["query", "PawnIO"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        let pawnio_setup = target_dir
            .join("resources")
            .join("drivers")
            .join("PawnIO_setup.exe");
        if !pawnio_installed && pawnio_setup.exists() {
            emit_prog(
                &app_clone,
                70,
                "Instalando driver de sensores PawnIO (temperatura da CPU)...",
            );
            if let Ok(mut child) = Command::new(&pawnio_setup)
                .args(["-install", "-silent"])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
            {
                let started = std::time::Instant::now();
                loop {
                    match child.try_wait() {
                        Ok(Some(_)) => break,
                        Ok(None) if started.elapsed().as_secs() < 90 => {
                            std::thread::sleep(std::time::Duration::from_millis(250));
                        }
                        _ => {
                            let _ = child.kill();
                            break;
                        }
                    }
                }
            }
        }

        emit_prog(
            &app_clone,
            82,
            "Criando atalhos no Windows e registrando desinstalador...",
        );

        let exe_path = target_dir.join("Whale Rocket Suite.exe");
        let exe_str = exe_path.to_string_lossy().to_string();
        let exe_esc = exe_str.replace('\'', "''");
        let desktop_flag = if create_desktop_shortcut { "$true" } else { "$false" };
        let autostart_flag = if enable_auto_start { "$true" } else { "$false" };

        let setup_script = format!(
            r#"
$ErrorActionPreference = 'SilentlyContinue'
$exe = '{}'
$dir = '{}'
$ws = New-Object -ComObject WScript.Shell

# Start Menu folder with App + Glass Uninstaller shortcuts
$smFolder = Join-Path ([Environment]::GetFolderPath('Programs')) 'Whale Rocket Suite'
New-Item -ItemType Directory -Path $smFolder -Force | Out-Null

$smLnk = $ws.CreateShortcut((Join-Path $smFolder 'Whale Rocket Suite.lnk'))
$smLnk.TargetPath = $exe
$smLnk.WorkingDirectory = $dir
$smLnk.IconLocation = "$exe,0"
$smLnk.Description = 'Whale Rocket Suite v0.11.17 Beta'
$smLnk.Save()

$uninstLnk = $ws.CreateShortcut((Join-Path $smFolder 'Desinstalar Whale Rocket Suite.lnk'))
$uninstLnk.TargetPath = $exe
$uninstLnk.Arguments = '--uninstall'
$uninstLnk.WorkingDirectory = $dir
$uninstLnk.IconLocation = "$exe,0"
$uninstLnk.Description = 'Desinstalar Whale Rocket Suite e remover todos os resíduos'
$uninstLnk.Save()

# Optional Desktop shortcut
if ({}) {{
  $desk = [Environment]::GetFolderPath('Desktop')
  $dLnk = $ws.CreateShortcut((Join-Path $desk 'Whale Rocket Suite.lnk'))
  $dLnk.TargetPath = $exe
  $dLnk.WorkingDirectory = $dir
  $dLnk.IconLocation = "$exe,0"
  $dLnk.Description = 'Whale Rocket Suite v0.11.17 Beta'
  $dLnk.Save()
}}

# Optional Start with Windows (Task Scheduler with RunLevel Highest so UAC never blocks logon startup)
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'WhaleRocket' -Force -ErrorAction SilentlyContinue
if ({}) {{
  try {{
    $action = New-ScheduledTaskAction -Execute $exe -Argument '--autostart' -WorkingDirectory $dir
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -StartWhenAvailable
    Register-ScheduledTask -TaskName 'WhaleRocketSuiteAutoStart' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  }} catch {{
    & schtasks.exe /Create /TN 'WhaleRocketSuiteAutoStart' /TR "`"$exe`" --autostart" /SC ONLOGON /RL HIGHEST /F | Out-Null
  }}
}}

# Clean any legacy/duplicate uninstall entries so Windows always calls our Glass Uninstaller
$oldKeys = @(
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\WhaleRocketSuite',
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\WhaleRocketSuite',
  'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\WhaleRocketSuite'
)
foreach ($k in $oldKeys) {{
  if (Test-Path $k) {{ Remove-Item -Path $k -Recurse -Force -ErrorAction SilentlyContinue }}
}}

# Register in Windows Installed Apps (HKLM when elevated, HKCU fallback) pointing directly to our Glass Uninstaller
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$regPath = if ($isAdmin) {{
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\WhaleRocketSuite'
}} else {{
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\WhaleRocketSuite'
}}
$sizeBytes = (Get-ChildItem -LiteralPath $dir -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
$estKb = [int][Math]::Max(1024, [Math]::Round($sizeBytes / 1024))
New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name 'DisplayName' -Value 'Whale Rocket Suite (Beta)' -Force
Set-ItemProperty -Path $regPath -Name 'DisplayVersion' -Value '0.11.17 Beta' -Force
Set-ItemProperty -Path $regPath -Name 'Publisher' -Value 'Whale Rocket' -Force
Set-ItemProperty -Path $regPath -Name 'InstallLocation' -Value $dir -Force
Set-ItemProperty -Path $regPath -Name 'DisplayIcon' -Value "$exe,0" -Force
Set-ItemProperty -Path $regPath -Name 'UninstallString' -Value "`"$exe`" --uninstall" -Force
Set-ItemProperty -Path $regPath -Name 'QuietUninstallString' -Value "`"$exe`" --uninstall" -Force
Set-ItemProperty -Path $regPath -Name 'EstimatedSize' -Value $estKb -Type DWord -Force
Set-ItemProperty -Path $regPath -Name 'NoModify' -Value 1 -Type DWord -Force
Set-ItemProperty -Path $regPath -Name 'NoRepair' -Value 1 -Type DWord -Force
"#,
            exe_esc, dir_esc, desktop_flag, autostart_flag
        );

        let _ = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &setup_script,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        emit_prog(
            &app_clone,
            100,
            if updating {
                "Atualização concluída!"
            } else {
                "Instalação concluída!"
            },
        );
        Ok(exe_str)
    })
    .await
    .map_err(|e| format!("Erro interno na instalação: {}", e))?
}

#[tauri::command]
fn open_cofre_extension_folder(install_dir: String, browser_kind: Option<String>) -> Result<String, String> {
    let sub = if browser_kind.as_deref() == Some("firefox") {
        "firefox"
    } else {
        "chromium"
    };
    let dir = PathBuf::from(install_dir.trim()).join("extension").join(sub);
    if !dir.exists() {
        return Err("Pasta da extensão WR Cofre não encontrada.".to_string());
    }
    Command::new("explorer.exe")
        .arg(&dir)
        .spawn()
        .map_err(|e| format!("Não foi possível abrir a pasta: {}", e))?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
fn launch_installed_app(exe_path: String, section: Option<String>) -> Result<(), String> {
    // Launch directly (NOT via explorer.exe, which drops Administrator elevation!)
    // so Whale Rocket Suite inherits Admin privileges immediately with zero double-launch.
    let mut cmd = Command::new(&exe_path);
    match section.as_deref() {
        Some("connect") => {
            cmd.arg("--open-connect");
        }
        Some("cofre") => {
            cmd.arg("--open-cofre");
        }
        _ => {}
    }
    cmd.spawn()
        .map_err(|e| format!("Não foi possível abrir o Whale Rocket Suite: {}", e))?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn apply_installer_win11_glass(window: &tauri::WebviewWindow) {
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

    const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
    const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
    const DWMWA_CAPTION_COLOR: u32 = 35;
    const DWMWA_SYSTEMBACKDROP_TYPE: u32 = 38;
    const DWMWCP_ROUND: u32 = 2;
    const DWMWA_COLOR_NONE: u32 = 0xFFFF_FFFE;
    const DWMSBT_TRANSIENTWINDOW: u32 = 3;
    const WM_NCACTIVATE: u32 = 0x0086;

    unsafe extern "system" fn subclass_proc(
        hwnd: isize,
        u_msg: u32,
        w_param: usize,
        l_param: isize,
        _id: usize,
        _data: usize,
    ) -> isize {
        if u_msg == WM_NCACTIVATE && w_param == 0 {
            return unsafe { DefSubclassProc(hwnd, u_msg, 1, -1) };
        }
        unsafe { DefSubclassProc(hwnd, u_msg, w_param, l_param) }
    }

    if let Ok(hwnd) = window.hwnd() {
        let h = hwnd.0 as isize;
        let dark: u32 = 1;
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
                &dark as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );
            let _ = DwmSetWindowAttribute(
                h,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &DWMWCP_ROUND as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );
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
                &DWMSBT_TRANSIENTWINDOW as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );
            if hr != 0 {
                let _ = window_vibrancy::apply_acrylic(window, Some((10, 10, 14, 72)));
            }
            let _ = SetWindowSubclass(h, subclass_proc, 0x5752_5E01, 0);
        }
    }
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("main") {
                apply_installer_win11_glass(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            start_window_drag,
            detect_existing_install,
            get_default_install_dir,
            pick_install_dir,
            run_installation,
            open_cofre_extension_folder,
            launch_installed_app
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar instalador Whale Rocket Suite");
}
