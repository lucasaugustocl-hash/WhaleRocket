use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WRITE, REG_BINARY};
use winreg::{RegKey, RegValue};

const RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const APPROVED_RUN_SUBKEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const APPROVED_FOLDER_SUBKEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupItem {
    pub id: String,
    pub name: String,
    pub command: String,
    pub source: String,
    pub scope: String,
    pub enabled: bool,
    pub impact: String,
}

fn estimate_impact(name: &str, command: &str) -> String {
    let combined = format!("{} {}", name, command).to_lowercase();
    let high_keywords = [
        "discord",
        "steam",
        "spotify",
        "teams",
        "onedrive",
        "dropbox",
        "google",
        "chrome",
        "edge",
        "adobe",
        "epic",
        "docker",
        "slack",
        "zoom",
        "java",
    ];
    if high_keywords.iter().any(|k| combined.contains(k)) {
        return "Alto".to_string();
    }

    let medium_keywords = [
        "update",
        "helper",
        "launcher",
        "tray",
        "audio",
        "realtek",
        "nvidia",
        "amd",
        "intel",
        "logitech",
        "razer",
        "corsair",
    ];
    if medium_keywords.iter().any(|k| combined.contains(k)) {
        return "Médio".to_string();
    }

    "Baixo".to_string()
}

fn read_approved_map(root: winreg::HKEY, subkey: &str) -> HashMap<String, bool> {
    let mut map = HashMap::new();
    let hk = RegKey::predef(root);
    if let Ok(key) = hk.open_subkey_with_flags(subkey, KEY_READ) {
        for (name, val) in key.enum_values().flatten() {
            if let Some(&first_byte) = val.bytes.first() {
                // Windows StartupApproved: 0x02 or 0x06 = enabled, 0x03 or 0x01 = disabled
                let is_enabled = first_byte % 2 == 0;
                map.insert(name.to_lowercase(), is_enabled);
            }
        }
    }
    map
}

fn read_registry_run(
    root: winreg::HKEY,
    prefix: &str,
    source_label: &str,
    scope_label: &str,
) -> Vec<StartupItem> {
    let mut items = Vec::new();
    let approved = read_approved_map(root, APPROVED_RUN_SUBKEY);
    let hk = RegKey::predef(root);

    if let Ok(key) = hk.open_subkey_with_flags(RUN_SUBKEY, KEY_READ) {
        for (name, val) in key.enum_values().flatten() {
            let command = String::from_utf8_lossy(&val.bytes)
                .trim_matches('\0')
                .to_string();
            let command_clean = if command.is_empty() {
                key.get_value::<String, _>(&name).unwrap_or_default()
            } else {
                key.get_value::<String, _>(&name).unwrap_or(command)
            };

            let enabled = approved
                .get(&name.to_lowercase())
                .copied()
                .unwrap_or(true);

            let impact = estimate_impact(&name, &command_clean);
            items.push(StartupItem {
                id: format!("{}::{}", prefix, name),
                name,
                command: command_clean,
                source: source_label.to_string(),
                scope: scope_label.to_string(),
                enabled,
                impact,
            });
        }
    }

    items
}

fn read_startup_folder() -> Vec<StartupItem> {
    let mut items = Vec::new();
    let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from) else {
        return items;
    };
    let folder = appdata
        .join("Microsoft")
        .join("Windows")
        .join("Start Menu")
        .join("Programs")
        .join("Startup");

    if !folder.exists() {
        return items;
    }

    let approved = read_approved_map(HKEY_CURRENT_USER, APPROVED_FOLDER_SUBKEY);

    if let Ok(entries) = fs::read_dir(&folder) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if file_name.eq_ignore_ascii_case("desktop.ini") {
                continue;
            }

            let display_name = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(file_name)
                .to_string();

            let enabled = approved
                .get(&file_name.to_lowercase())
                .copied()
                .unwrap_or(true);

            let command = path.to_string_lossy().to_string();
            let impact = estimate_impact(&display_name, &command);

            items.push(StartupItem {
                id: format!("hkcu_folder::{}", file_name),
                name: display_name,
                command,
                source: "Pasta Inicializar".to_string(),
                scope: "Usuário".to_string(),
                enabled,
                impact,
            });
        }
    }

    items
}

#[tauri::command]
pub fn list_startup_items() -> Vec<StartupItem> {
    let mut all = Vec::new();
    all.extend(read_registry_run(
        HKEY_CURRENT_USER,
        "hkcu_run",
        "Registro (Run)",
        "Usuário",
    ));
    all.extend(read_registry_run(
        HKEY_LOCAL_MACHINE,
        "hklm_run",
        "Registro (Run)",
        "Sistema",
    ));
    all.extend(read_startup_folder());

    all.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    all
}

#[tauri::command]
pub fn toggle_startup_item(id: String, enabled: bool) -> Result<(), String> {
    let (prefix, value_name) = id
        .split_once("::")
        .ok_or_else(|| "Identificador de inicialização inválido.".to_string())?;

    let (root, subkey) = match prefix {
        "hkcu_run" => (HKEY_CURRENT_USER, APPROVED_RUN_SUBKEY),
        "hklm_run" => (HKEY_LOCAL_MACHINE, APPROVED_RUN_SUBKEY),
        "hkcu_folder" => (HKEY_CURRENT_USER, APPROVED_FOLDER_SUBKEY),
        _ => return Err("Origem de inicialização desconhecida.".to_string()),
    };

    let hk = RegKey::predef(root);
    let (key, _) = hk
        .create_subkey_with_flags(subkey, KEY_READ | KEY_WRITE)
        .map_err(|_| {
            "Não foi possível alterar este item. Feche e abra o Whale Rocket novamente e tente de novo."
                .to_string()
        })?;

    // Standard 12-byte StartupApproved binary flag used by Windows Task Manager
    let status_byte: u8 = if enabled { 0x02 } else { 0x03 };
    let bytes = vec![
        status_byte, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ];
    let reg_val = RegValue {
        bytes: bytes.into(),
        vtype: REG_BINARY,
    };

    key.set_raw_value(value_name, &reg_val).map_err(|e| {
        format!(
            "Não foi possível atualizar o estado de inicialização: {}",
            e
        )
    })?;

    Ok(())
}

const APP_AUTOSTART_NAME: &str = "WhaleRocket";
const APP_AUTOSTART_TASK: &str = "WhaleRocketSuiteAutoStart";

#[cfg(target_os = "windows")]
fn is_autostart_task_registered() -> bool {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    Command::new("schtasks.exe")
        .args(["/Query", "/TN", APP_AUTOSTART_TASK])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(not(target_os = "windows"))]
fn is_autostart_task_registered() -> bool {
    false
}

#[tauri::command]
pub fn get_auto_start() -> bool {
    if is_autostart_task_registered() {
        return true;
    }
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if let Ok(key) = hkcu.open_subkey_with_flags(RUN_SUBKEY, KEY_READ) {
        return key.get_value::<String, _>(APP_AUTOSTART_NAME).is_ok();
    }
    false
}

#[tauri::command]
pub fn set_auto_start(enabled: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    // Always clean legacy HKCU\Run entry (Windows silently blocks requireAdministrator apps in Run)
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if let Ok((key, _)) = hkcu.create_subkey_with_flags(RUN_SUBKEY, KEY_READ | KEY_WRITE) {
        let _ = key.delete_value(APP_AUTOSTART_NAME);
    }

    if enabled {
        let exe_path = std::env::current_exe()
            .map_err(|e| format!("Não foi possível localizar o executável: {}", e))?;
        let exe_str = exe_path.to_string_lossy().replace('\'', "''");
        let work_dir = exe_path
            .parent()
            .map(|p| p.to_string_lossy().replace('\'', "''"))
            .unwrap_or_default();

        // Register Windows Scheduled Task with Highest privileges (RunLevel Highest) so the elevated app
        // starts automatically at user logon without being blocked by UAC and works on battery (laptops).
        let ps_script = format!(
            r#"
$ErrorActionPreference = 'Stop'
$taskName = '{task}'
$action = New-ScheduledTaskAction -Execute '{exe}' -Argument '--autostart' -WorkingDirectory '{dir}'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -StartWhenAvailable
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
"#,
            task = APP_AUTOSTART_TASK,
            exe = exe_str,
            dir = work_dir
        );

        let out = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &ps_script,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao registrar inicialização automática: {}", e))?;

        if !out.status.success() {
            // Fallback to schtasks CLI if ScheduledTasks module is unavailable
            let tr = format!("\"{}\" --autostart", exe_path.to_string_lossy());
            let fallback = Command::new("schtasks.exe")
                .args([
                    "/Create",
                    "/TN",
                    APP_AUTOSTART_TASK,
                    "/TR",
                    &tr,
                    "/SC",
                    "ONLOGON",
                    "/RL",
                    "HIGHEST",
                    "/F",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
            let ok = fallback.map(|o| o.status.success()).unwrap_or(false);
            if !ok {
                return Err("Não foi possível criar a tarefa de inicialização automática no Windows.".to_string());
            }
        }
    } else {
        let _ = Command::new("schtasks.exe")
            .args(["/Delete", "/TN", APP_AUTOSTART_TASK, "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }

    Ok(())
}
