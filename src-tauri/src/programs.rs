use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::os::windows::process::CommandExt;
use std::process::Command;
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};
use winreg::RegKey;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const UNINSTALL_SUBKEY: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall";
const UNINSTALL_WOW64_SUBKEY: &str =
    r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledProgram {
    pub id: String,
    pub name: String,
    pub version: String,
    pub publisher: String,
    pub install_date: String,
    pub estimated_size_kb: u64,
    pub uninstall_string: String,
    pub icon_path: String,
    pub scope: String,
}

fn clean_icon_path(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    // Strip trailing ",0" or ",-101" icon index
    let without_idx = match trimmed.rsplit_once(',') {
        Some((left, right))
            if right
                .trim()
                .trim_matches('"')
                .parse::<i32>()
                .is_ok() =>
        {
            left.trim()
        }
        _ => trimmed,
    };
    without_idx.trim_matches('"').trim().to_string()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WingetUpdateItem {
    pub name: String,
    pub id: String,
    pub current_version: String,
    pub available_version: String,
    pub source: String,
}

fn extract_exe_from_command(cmd: &str) -> Option<String> {
    let trimmed = cmd.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix('"') {
        if let Some(end) = rest.find('"') {
            return Some(rest[..end].trim().to_string());
        }
    }
    // Unquoted: look for ".exe"
    let low = trimmed.to_ascii_lowercase();
    if let Some(idx) = low.find(".exe") {
        return Some(trimmed[..idx + 4].trim().to_string());
    }
    None
}

fn is_program_actually_installed(
    app_key: &RegKey,
    uninstall_string: &str,
    icon_path: &str,
) -> bool {
    use std::path::Path;

    // 1. If InstallLocation is explicitly recorded, verify the folder still exists on disk
    let install_loc: String = app_key
        .get_value::<String, _>("InstallLocation")
        .unwrap_or_default()
        .trim()
        .trim_matches('"')
        .to_string();
    if !install_loc.is_empty() && install_loc.len() > 3 {
        if !Path::new(&install_loc).exists() {
            return false;
        }
    }

    // 2. If UninstallString points to a dedicated local .exe (not system launchers like msiexec/rundll32/cmd/steam),
    //    verify that uninstaller binary still exists on disk
    if let Some(exe) = extract_exe_from_command(uninstall_string) {
        let low = exe.to_ascii_lowercase();
        let is_system_launcher = low.contains("msiexec")
            || low.contains("rundll32")
            || low.contains("cmd.exe")
            || low.contains("powershell")
            || low.contains("steam.exe")
            || low.contains("epicgameslauncher")
            || low.starts_with("http");
        if !is_system_launcher && (exe.contains('\\') || exe.contains('/')) {
            if !Path::new(&exe).exists() {
                return false;
            }
        }
    }

    // 3. If InstallLocation was empty and DisplayIcon points to a specific app binary outside System32,
    //    verify that file exists on disk
    if install_loc.is_empty() && !icon_path.is_empty() {
        let low = icon_path.to_ascii_lowercase();
        if (icon_path.contains('\\') || icon_path.contains('/'))
            && !low.contains("\\windows\\system32\\")
            && !low.contains("\\windows\\syswow64\\")
            && !low.contains("\\windows\\installer\\")
            && !Path::new(icon_path).exists()
        {
            return false;
        }
    }

    true
}

fn read_uninstall_hive(
    root: winreg::HKEY,
    subkey: &str,
    scope: &str,
    seen: &mut HashSet<String>,
    out: &mut Vec<InstalledProgram>,
) {
    let hk = RegKey::predef(root);
    let Ok(parent) = hk.open_subkey_with_flags(subkey, KEY_READ) else {
        return;
    };

    for key_name in parent.enum_keys().flatten() {
        let Ok(app_key) = parent.open_subkey_with_flags(&key_name, KEY_READ) else {
            continue;
        };

        let sys_comp: u32 = app_key.get_value("SystemComponent").unwrap_or(0);
        if sys_comp == 1 {
            continue;
        }
        if app_key.get_value::<String, _>("ParentKeyName").is_ok() {
            continue;
        }

        let Ok(name) = app_key.get_value::<String, _>("DisplayName") else {
            continue;
        };
        let name = name.trim().to_string();
        if name.is_empty() {
            continue;
        }

        let uninstall_string: String = app_key
            .get_value::<String, _>("UninstallString")
            .or_else(|_| app_key.get_value::<String, _>("QuietUninstallString"))
            .unwrap_or_default();

        if uninstall_string.trim().is_empty() {
            continue;
        }

        let version: String = app_key
            .get_value::<String, _>("DisplayVersion")
            .unwrap_or_else(|_| "—".to_string());
        let publisher: String = app_key
            .get_value::<String, _>("Publisher")
            .unwrap_or_else(|_| "Desconhecido".to_string());
        let install_date: String = app_key
            .get_value::<String, _>("InstallDate")
            .unwrap_or_default();
        let estimated_size_kb: u32 = app_key.get_value("EstimatedSize").unwrap_or(0);
        let raw_icon: String = app_key.get_value("DisplayIcon").unwrap_or_default();
        let icon_path = clean_icon_path(&raw_icon);

        if !is_program_actually_installed(&app_key, &uninstall_string, &icon_path) {
            continue;
        }

        let dedupe_key = format!("{}::{}", name.to_lowercase(), version.to_lowercase());
        if !seen.insert(dedupe_key) {
            continue;
        }

        out.push(InstalledProgram {
            id: format!("{}::{}", scope, key_name),
            name,
            version,
            publisher,
            install_date,
            estimated_size_kb: estimated_size_kb as u64,
            uninstall_string,
            icon_path,
            scope: scope.to_string(),
        });
    }
}

#[tauri::command]
pub async fn list_installed_programs() -> Result<Vec<InstalledProgram>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut seen = HashSet::new();
        let mut list = Vec::new();

        read_uninstall_hive(
            HKEY_LOCAL_MACHINE,
            UNINSTALL_SUBKEY,
            "Sistema",
            &mut seen,
            &mut list,
        );
        read_uninstall_hive(
            HKEY_LOCAL_MACHINE,
            UNINSTALL_WOW64_SUBKEY,
            "Sistema",
            &mut seen,
            &mut list,
        );
        read_uninstall_hive(
            HKEY_CURRENT_USER,
            UNINSTALL_SUBKEY,
            "Usuário",
            &mut seen,
            &mut list,
        );

        list.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        list
    })
    .await
    .map_err(|e| format!("Falha ao listar programas: {}", e))
}

#[tauri::command]
pub fn uninstall_program(uninstall_string: String) -> Result<(), String> {
    let trimmed = uninstall_string.trim();
    if trimmed.is_empty() {
        return Err("Comando de desinstalação não disponível.".to_string());
    }

    // O texto vem do registro e é uma linha de comando (ex.: "C:\...\unins000.exe" /SILENT).
    // Bloqueia encadeamento de comandos do cmd (&, |, <, >, ^), expansão de variáveis (%) e quebras de linha.
    if trimmed
        .chars()
        .any(|c| matches!(c, '&' | '|' | '<' | '>' | '^' | '%' | '\r' | '\n' | '\0'))
    {
        return Err("Comando de desinstalação inválido.".to_string());
    }

    // raw_arg: mantém as aspas originais (caminhos com espaço) em vez de re-escapar.
    Command::new("cmd")
        .raw_arg(format!("/C start \"\" {}", trimmed))
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Não foi possível iniciar o desinstalador: {}", e))?;

    Ok(())
}

fn parse_winget_table(output: &str) -> Vec<WingetUpdateItem> {
    let lines: Vec<&str> = output.lines().collect();
    let sep_idx = lines
        .iter()
        .position(|line| line.trim_start().starts_with("---") && line.len() > 20);

    let Some(idx) = sep_idx else {
        return Vec::new();
    };
    if idx == 0 {
        return Vec::new();
    }

    let header = lines[idx - 1];
    let col_id = header.find("Id");
    let col_ver = header.find("Version").or_else(|| header.find("Versão"));
    let col_avail = header
        .find("Available")
        .or_else(|| header.find("Disponível"));
    let col_source = header.find("Source").or_else(|| header.find("Origem"));

    let (Some(i_id), Some(i_ver), Some(i_avail)) = (col_id, col_ver, col_avail) else {
        return Vec::new();
    };

    let mut items = Vec::new();
    for line in &lines[idx + 1..] {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("The following")
            || trimmed.contains("upgrades available")
            || trimmed.contains("atualizações disponíveis")
        {
            continue;
        }
        if line.len() <= i_avail {
            continue;
        }

        let slice_col = |start: usize, end: Option<usize>| -> String {
            let chars: Vec<char> = line.chars().collect();
            if start >= chars.len() {
                return String::new();
            }
            let stop = end.unwrap_or(chars.len()).min(chars.len());
            if start >= stop {
                return String::new();
            }
            chars[start..stop].iter().collect::<String>().trim().to_string()
        };

        let name = slice_col(0, Some(i_id));
        let id = slice_col(i_id, Some(i_ver));
        let current_version = slice_col(i_ver, Some(i_avail));
        let available_version = slice_col(i_avail, col_source);
        let source = col_source
            .map(|s| slice_col(s, None))
            .unwrap_or_else(|| "winget".to_string());

        if !name.is_empty()
            && !id.is_empty()
            && !available_version.is_empty()
            && is_stable_trusted_update(&name, &id, &current_version, &available_version, &source)
        {
            items.push(WingetUpdateItem {
                name,
                id,
                current_version,
                available_version,
                source,
            });
        }
    }

    items
}

/// Ensures WR Update only surfaces stable, verified releases (blocks alpha/beta/canary/rc/nightly/dev/preview/unknown).
fn is_stable_trusted_update(
    name: &str,
    id: &str,
    current_version: &str,
    available_version: &str,
    source: &str,
) -> bool {
    let src_low = source.trim().to_ascii_lowercase();
    if !src_low.is_empty() && src_low != "winget" && src_low != "msstore" {
        return false;
    }

    let cur_low = current_version.trim().to_ascii_lowercase();
    let avail_low = available_version.trim().to_ascii_lowercase();
    if avail_low.is_empty()
        || avail_low == "unknown"
        || avail_low == "desconhecido"
        || avail_low == cur_low
    {
        return false;
    }

    const UNSTABLE_TOKENS: [&str; 12] = [
        "alpha",
        "beta",
        "canary",
        "nightly",
        "preview",
        "insider",
        "snapshot",
        "experimental",
        "unstable",
        "-rc",
        ".rc",
        "-dev",
    ];

    let combined = format!(
        "{} {} {}",
        avail_low,
        id.to_ascii_lowercase(),
        name.to_ascii_lowercase()
    );
    for token in UNSTABLE_TOKENS {
        if combined.contains(token) {
            return false;
        }
    }

    true
}

#[tauri::command]
pub async fn check_winget_updates() -> Result<Vec<WingetUpdateItem>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let output = Command::new("winget")
            .args(["upgrade", "--accept-source-agreements"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|_| {
                "O Winget (Gerenciador de Pacotes do Windows) não está disponível neste sistema."
                    .to_string()
            })?;

        let stdout = String::from_utf8_lossy(&output.stdout).to_string();
        Ok(parse_winget_table(&stdout))
    })
    .await
    .map_err(|e| format!("Falha ao executar Winget: {}", e))?
}

#[tauri::command]
pub async fn upgrade_winget_package(package_id: String) -> Result<String, String> {
    // Id do winget: letras, números, ponto, hífen e underline. Nunca começa com "-"
    // (evitaria virar uma opção da linha de comando).
    let id_ok = !package_id.is_empty()
        && package_id.len() <= 128
        && !package_id.starts_with('-')
        && package_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '+'));
    if !id_ok {
        return Err("Identificador de pacote inválido.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let output = Command::new("winget")
            .args([
                "upgrade",
                "--id",
                &package_id,
                "--exact",
                "--silent",
                "--disable-interactivity",
                "--accept-package-agreements",
                "--accept-source-agreements",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao iniciar atualização: {}", e))?;

        if output.status.success() {
            Ok(format!("{} atualizado com sucesso.", package_id))
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let detail = if !stderr.is_empty() { stderr } else { stdout };
            Err(if detail.is_empty() {
                "Não foi possível atualizar este pacote automaticamente.".to_string()
            } else {
                detail
            })
        }
    })
    .await
    .map_err(|e| format!("Erro interno ao atualizar pacote: {}", e))?
}

#[tauri::command]
pub async fn get_program_icons(paths: Vec<String>) -> Result<HashMap<String, String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let valid_paths: Vec<String> = paths
            .into_iter()
            .filter(|p| !p.trim().is_empty() && std::path::Path::new(p).exists())
            .collect();

        if valid_paths.is_empty() {
            return Ok(HashMap::new());
        }

        let input_json = serde_json::to_string(&valid_paths).unwrap_or_else(|_| "[]".to_string());
        let ps_script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing
$rawIn = [Console]::In.ReadToEnd()
$paths = $rawIn | ConvertFrom-Json
$map = @{}
foreach ($p in $paths) {
  if (-not $p -or -not (Test-Path -LiteralPath $p)) { continue }
  try {
    $ico = [System.Drawing.Icon]::ExtractAssociatedIcon($p)
    if ($ico) {
      $bmp = $ico.ToBitmap()
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $b64 = [Convert]::ToBase64String($ms.ToArray())
      $map[$p] = "data:image/png;base64,$b64"
      $ms.Dispose(); $bmp.Dispose(); $ico.Dispose()
    }
  } catch {}
}
$map | ConvertTo-Json -Compress
"#;

        use std::io::Write;
        use std::process::Stdio;

        let mut child = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                ps_script,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Falha ao extrair ícones: {}", e))?;

        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(input_json.as_bytes());
        }

        let output = child
            .wait_with_output()
            .map_err(|e| format!("Falha ao aguardar ícones: {}", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if stdout.is_empty() || stdout == "null" {
            return Ok(HashMap::new());
        }

        Ok(serde_json::from_str::<HashMap<String, String>>(&stdout).unwrap_or_default())
    })
    .await
    .map_err(|e| format!("Erro interno ao extrair ícones: {}", e))?
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UninstallLeftover {
    pub path: String,
    pub label: String,
    pub size_bytes: u64,
}

fn leftover_roots() -> Vec<(&'static str, std::path::PathBuf)> {
    let mut roots = Vec::new();
    if let Some(v) = std::env::var_os("APPDATA") {
        roots.push(("AppData\\Roaming", std::path::PathBuf::from(v)));
    }
    if let Some(v) = std::env::var_os("LOCALAPPDATA") {
        roots.push(("AppData\\Local", std::path::PathBuf::from(v)));
    }
    if let Some(v) = std::env::var_os("PROGRAMDATA") {
        roots.push(("ProgramData", std::path::PathBuf::from(v)));
    }
    roots
}

/// Procura pastas órfãs em AppData/ProgramData relacionadas a um app desinstalado (somente leitura).
#[tauri::command]
pub async fn find_uninstall_leftovers(
    app_name: String,
    publisher: Option<String>,
) -> Result<Vec<UninstallLeftover>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<UninstallLeftover>, String> {
        let mut tokens: Vec<String> = Vec::new();
        for raw in [Some(app_name), publisher] {
            if let Some(s) = raw {
                let norm = s.trim().to_ascii_lowercase();
                if norm.len() >= 4 {
                    tokens.push(norm);
                }
            }
        }
        if tokens.is_empty() {
            return Ok(Vec::new());
        }
        let mut out = Vec::new();
        for (label, root) in leftover_roots() {
            let Ok(rd) = std::fs::read_dir(&root) else {
                continue;
            };
            for entry in rd.flatten() {
                let p = entry.path();
                if !p.is_dir() {
                    continue;
                }
                let name = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if name.len() < 4 || name == "microsoft" || name == "windows" || name == "packages" {
                    continue;
                }
                if tokens.iter().any(|t| name == *t || (t.len() >= 5 && name.contains(t))) {
                    let mut size: u64 = 0;
                    for w in walkdir::WalkDir::new(&p)
                        .max_depth(3)
                        .follow_links(false)
                        .into_iter()
                        .flatten()
                    {
                        if w.file_type().is_file() {
                            size = size.saturating_add(w.metadata().map(|m| m.len()).unwrap_or(0));
                        }
                    }
                    out.push(UninstallLeftover {
                        path: p.to_string_lossy().to_string(),
                        label: format!("{}\\{}", label, p.file_name().unwrap_or_default().to_string_lossy()),
                        size_bytes: size,
                    });
                }
            }
        }
        out.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
        out.truncate(20);
        Ok(out)
    })
    .await
    .map_err(|e| format!("Erro ao procurar sobras: {}", e))?
}

/// Remove apenas pastas confirmadas pelo usuário dentro de AppData/ProgramData.
#[tauri::command]
pub async fn remove_uninstall_leftovers(paths: Vec<String>) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<usize, String> {
        let roots: Vec<std::path::PathBuf> = leftover_roots()
            .into_iter()
            .map(|(_, r)| r)
            .collect();
        let mut removed = 0usize;
        for raw in paths {
            let p = std::path::PathBuf::from(&raw);
            if !p.exists() || !p.is_dir() {
                continue;
            }
            let safe = roots.iter().any(|r| {
                p.starts_with(r) && p != *r && p.parent() == Some(r.as_path())
            });
            if safe && std::fs::remove_dir_all(&p).is_ok() {
                removed += 1;
            }
        }
        Ok(removed)
    })
    .await
    .map_err(|e| format!("Erro ao remover sobras: {}", e))?
}
