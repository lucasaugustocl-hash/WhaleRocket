use crate::system_info::SystemState;
use serde::{Deserialize, Serialize};
use std::os::windows::process::CommandExt;
use std::process::Command;
use sysinfo::{Pid, ProcessesToUpdate};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerPlan {
    pub guid: String,
    pub name: String,
    pub active: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeavyProcess {
    pub pid: u32,
    pub name: String,
    pub memory_bytes: u64,
    pub cpu_percent: f32,
}

#[tauri::command]
pub fn list_power_plans() -> Result<Vec<PowerPlan>, String> {
    let output = Command::new("powercfg")
        .arg("/list")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Falha ao consultar planos de energia: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut plans = Vec::new();

    for line in stdout.lines() {
        // Format: Power Scheme GUID: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx  (Balanced) *
        if let Some(after_colon) = line.split(':').nth(1) {
            let trimmed = after_colon.trim();
            let mut parts = trimmed.splitn(2, ' ');
            let Some(guid) = parts.next() else {
                continue;
            };
            let rest = parts.next().unwrap_or("").trim();
            let active = rest.ends_with('*');
            let name = rest
                .trim_end_matches('*')
                .trim()
                .trim_start_matches('(')
                .trim_end_matches(')')
                .to_string();

            if guid.len() >= 32 && !name.is_empty() {
                plans.push(PowerPlan {
                    guid: guid.to_string(),
                    name,
                    active,
                });
            }
        }
    }

    Ok(plans)
}

#[tauri::command]
pub fn set_power_plan(guid: String) -> Result<(), String> {
    let output = Command::new("powercfg")
        .args(["/setactive", &guid])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Falha ao alterar plano de energia: {}", e))?;

    if output.status.success() {
        Ok(())
    } else {
        Err("Não foi possível ativar o plano de energia selecionado.".to_string())
    }
}

#[tauri::command]
pub fn flush_dns_cache() -> Result<String, String> {
    let output = Command::new("ipconfig")
        .arg("/flushdns")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Falha ao limpar cache DNS: {}", e))?;

    if output.status.success() {
        Ok("Cache de resolução DNS limpo com sucesso.".to_string())
    } else {
        Err("Não foi possível limpar o cache DNS.".to_string())
    }
}

#[tauri::command]
pub async fn create_restore_point() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-Command",
                "Checkpoint-Computer -Description 'Whale Rocket Backup' -RestorePointType 'MODIFY_SETTINGS'",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao iniciar criação de ponto de restauração: {}", e))?;

        if output.status.success() {
            Ok("Ponto de restauração 'Whale Rocket Backup' criado com sucesso.".to_string())
        } else {
            Err(
                "Não foi possível criar o ponto de restauração. Verifique se a Proteção do Sistema está ativa no disco C:."
                    .to_string(),
            )
        }
    })
    .await
    .map_err(|e| format!("Erro interno: {}", e))?
}

#[tauri::command]
pub fn run_integrity_tool(tool: String) -> Result<(), String> {
    let cmd_str = match tool.as_str() {
        "sfc" => "sfc /scannow & pause",
        "dism" => "DISM /Online /Cleanup-Image /RestoreHealth & pause",
        _ => return Err("Ferramenta desconhecida.".to_string()),
    };

    Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-Command",
            &format!(
                "Start-Process cmd.exe -ArgumentList '/c {}' -Verb RunAs",
                cmd_str
            ),
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Não foi possível abrir a ferramenta: {}", e))?;

    Ok(())
}

#[tauri::command]
pub fn list_heavy_processes(
    state: tauri::State<'_, SystemState>,
) -> Result<Vec<HeavyProcess>, String> {
    let mut sys = state
        .sys
        .lock()
        .map_err(|_| "Falha ao acessar processos.".to_string())?;

    sys.refresh_processes(ProcessesToUpdate::All, true);

    let current_pid = std::process::id();
    let mut list: Vec<HeavyProcess> = sys
        .processes()
        .iter()
        .filter(|(pid, _)| pid.as_u32() != current_pid && pid.as_u32() > 4)
        .map(|(pid, proc_)| HeavyProcess {
            pid: pid.as_u32(),
            name: proc_.name().to_string_lossy().to_string(),
            memory_bytes: proc_.memory(),
            cpu_percent: proc_.cpu_usage(),
        })
        .collect();

    list.sort_by(|a, b| b.memory_bytes.cmp(&a.memory_bytes));
    list.truncate(15);
    Ok(list)
}

#[tauri::command]
pub fn kill_process(state: tauri::State<'_, SystemState>, pid: u32) -> Result<(), String> {
    let mut sys = state
        .sys
        .lock()
        .map_err(|_| "Falha ao acessar processos.".to_string())?;

    sys.refresh_processes(ProcessesToUpdate::Some(&[Pid::from_u32(pid)]), true);

    if pid == std::process::id() {
        return Err("O Whale Rocket não pode encerrar a si mesmo por aqui.".to_string());
    }

    let Some(proc_) = sys.process(Pid::from_u32(pid)) else {
        return Err("Processo não encontrado ou já encerrado.".to_string());
    };

    // Processos essenciais do Windows: encerrar qualquer um deles derruba o sistema.
    const PROTECTED: &[&str] = &[
        "system", "registry", "smss.exe", "csrss.exe", "wininit.exe", "winlogon.exe",
        "services.exe", "lsass.exe", "svchost.exe", "dwm.exe", "fontdrvhost.exe",
        "explorer.exe", "memory compression", "secure system",
    ];
    let name = proc_.name().to_string_lossy().to_lowercase();
    if pid <= 4 || PROTECTED.contains(&name.as_str()) {
        return Err("Este é um processo essencial do Windows e não pode ser encerrado.".to_string());
    }

    if proc_.kill() {
        Ok(())
    } else {
        Err("Permissão insuficiente para encerrar este processo.".to_string())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SsdTrimResult {
    pub drives: Vec<String>,
    pub message: String,
}

#[tauri::command]
pub async fn optimize_ssd_trim() -> Result<SsdTrimResult, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$vols = Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -eq 'Fixed' -and $_.FileSystemType -in @('NTFS','ReFS') }
$done = @()
foreach ($v in $vols) {
  $letter = [string]$v.DriveLetter
  try {
    Optimize-Volume -DriveLetter $letter -ReTrim -ErrorAction Stop
    $done += "${letter}:"
  } catch {
    # Fallback to defrag /L (Retrim) if Optimize-Volume fails
    $p = Start-Process -FilePath 'defrag.exe' -ArgumentList "${letter}: /L" -Wait -PassThru -WindowStyle Hidden
    if ($p.ExitCode -eq 0) { $done += "${letter}:" }
  }
}
$out = [ordered]@{
  drives = @($done)
  message = if ($done.Count -gt 0) { "TRIM executado com sucesso nas unidades: $($done -join ', ')." } else { "Nenhuma unidade SSD pôde ser otimizada." }
}
$out | ConvertTo-Json -Compress
"#;
        let output = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao executar otimização de SSD: {}", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if stdout.is_empty() {
            return Err(
                "Não foi possível executar o TRIM nesta unidade."
                    .to_string(),
            );
        }

        serde_json::from_str::<SsdTrimResult>(&stdout)
            .map_err(|e| format!("Falha ao interpretar resultado do TRIM: {}", e))
    })
    .await
    .map_err(|e| format!("Erro interno: {}", e))?
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowsTweaks {
    pub game_mode: bool,
    pub visual_performance: bool,
    pub fast_startup: bool,
}

#[tauri::command]
pub async fn get_windows_tweaks() -> Result<WindowsTweaks, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$gm = (Get-ItemProperty -Path 'HKCU:\Software\Microsoft\GameBar' -Name 'AutoGameModeEnabled').AutoGameModeEnabled
$vfx = (Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\VisualEffects' -Name 'VisualFXSetting').VisualFXSetting
$fs = (Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' -Name 'HiberbootEnabled').HiberbootEnabled
$out = [ordered]@{
  gameMode = if ($null -eq $gm) { $true } else { [int]$gm -eq 1 }
  visualPerformance = if ($null -eq $vfx) { $false } else { [int]$vfx -eq 2 }
  fastStartup = if ($null -eq $fs) { $true } else { [int]$fs -eq 1 }
}
$out | ConvertTo-Json -Compress
"#;
        let output = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao ler ajustes do Windows: {}", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if stdout.is_empty() {
            return Ok(WindowsTweaks {
                game_mode: true,
                visual_performance: false,
                fast_startup: true,
            });
        }
        serde_json::from_str::<WindowsTweaks>(&stdout)
            .map_err(|e| format!("Falha ao interpretar ajustes: {}", e))
    })
    .await
    .map_err(|e| format!("Erro interno: {}", e))?
}

#[tauri::command]
pub async fn set_windows_tweak(key: String, enabled: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let script = match key.as_str() {
            "gameMode" => {
                let val = if enabled { 1 } else { 0 };
                format!(
                    "New-Item -Path 'HKCU:\\Software\\Microsoft\\GameBar' -Force | Out-Null; Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\GameBar' -Name 'AutoGameModeEnabled' -Type DWord -Value {}",
                    val
                )
            }
            "visualPerformance" => {
                let val = if enabled { 2 } else { 0 };
                format!(
                    "New-Item -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects' -Force | Out-Null; Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects' -Name 'VisualFXSetting' -Type DWord -Value {}",
                    val
                )
            }
            "fastStartup" => {
                let val = if enabled { 1 } else { 0 };
                format!(
                    "Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -Type DWord -Value {}",
                    val
                )
            }
            _ => return Err("Ajuste desconhecido.".to_string()),
        };

        let output = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao aplicar ajuste: {}", e))?;

        if output.status.success() {
            Ok("Ajuste aplicado com sucesso.".to_string())
        } else {
            Err("Não foi possível aplicar o ajuste. Feche e abra o Whale Rocket novamente e tente de novo.".to_string())
        }
    })
    .await
    .map_err(|e| format!("Erro interno: {}", e))?
}
