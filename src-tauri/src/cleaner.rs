use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupCategory {
    pub id: String,
    pub name: String,
    pub description: String,
    pub group: String,
    pub file_count: u64,
    pub total_bytes: u64,
    pub requires_admin_hint: bool,
    pub default_selected: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanedCategoryDetail {
    pub id: String,
    pub name: String,
    pub bytes_freed: u64,
    pub files_removed: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupResult {
    pub bytes_freed: u64,
    pub files_removed: u64,
    pub skipped_in_use: u64,
    pub details: Vec<CleanedCategoryDetail>,
    pub recycle_bin_emptied: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RamCleanupResult {
    pub before_used_bytes: u64,
    pub after_used_bytes: u64,
    pub bytes_freed: u64,
    pub processes_trimmed: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LargeFileItem {
    pub name: String,
    pub path: String,
    pub extension: String,
    pub size_bytes: u64,
    pub modified_ts: u64,
}

struct TargetSpec {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    group: &'static str,
    requires_admin_hint: bool,
    default_selected: bool,
    paths: Vec<PathBuf>,
    file_prefix_filter: Option<&'static str>,
    min_age_days: Option<u64>,
}

fn env_path(var: &str) -> Option<PathBuf> {
    std::env::var_os(var).map(PathBuf::from)
}

fn firefox_cache_paths() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(local) = env_path("LOCALAPPDATA") {
        let profiles = local.join("Mozilla").join("Firefox").join("Profiles");
        if let Ok(entries) = fs::read_dir(profiles) {
            for entry in entries.flatten() {
                let cache2 = entry.path().join("cache2");
                if cache2.exists() {
                    out.push(cache2);
                }
            }
        }
    }
    out
}

fn build_targets() -> Vec<TargetSpec> {
    let local_app = env_path("LOCALAPPDATA");
    let roaming_app = env_path("APPDATA");
    let user_temp = std::env::temp_dir();

    let mut targets = vec![
        TargetSpec {
            id: "user_temp",
            name: "Temporários do Usuário",
            description: "Arquivos temporários criados por aplicativos em execução (%TEMP%).",
            group: "Sistema",
            requires_admin_hint: false,
            default_selected: true,
            paths: vec![user_temp],
            file_prefix_filter: None,
            min_age_days: None,
        },
        TargetSpec {
            id: "windows_temp",
            name: "Temporários do Windows",
            description: "Logs e temporários globais armazenados em C:\\Windows\\Temp.",
            group: "Sistema",
            requires_admin_hint: true,
            default_selected: true,
            paths: vec![PathBuf::from(r"C:\Windows\Temp")],
            file_prefix_filter: None,
            min_age_days: None,
        },
        TargetSpec {
            id: "wer_dumps",
            name: "Relatórios de Erro & Crash Dumps",
            description: "Arquivos de diagnóstico de travamentos do Windows (WER e CrashDumps).",
            group: "Sistema",
            requires_admin_hint: false,
            default_selected: true,
            paths: {
                let mut p = vec![
                    PathBuf::from(r"C:\ProgramData\Microsoft\Windows\WER\ReportQueue"),
                    PathBuf::from(r"C:\ProgramData\Microsoft\Windows\WER\ReportArchive"),
                ];
                if let Some(ref local) = local_app {
                    p.push(local.join("CrashDumps"));
                }
                p
            },
            file_prefix_filter: None,
            min_age_days: None,
        },
        TargetSpec {
            id: "windows_logs",
            name: "Logs Antigos do Sistema",
            description: "Arquivos de log antigos acumulados em C:\\Windows\\Logs (> 14 dias).",
            group: "Sistema",
            requires_admin_hint: true,
            default_selected: false,
            paths: vec![PathBuf::from(r"C:\Windows\Logs")],
            file_prefix_filter: None,
            min_age_days: Some(14),
        },
        TargetSpec {
            id: "windows_update",
            name: "Cache do Windows Update",
            description: "Instaladores antigos de atualizações já aplicadas pelo sistema.",
            group: "Sistema",
            requires_admin_hint: true,
            default_selected: false,
            paths: vec![PathBuf::from(r"C:\Windows\SoftwareDistribution\Download")],
            file_prefix_filter: None,
            min_age_days: Some(7),
        },
        TargetSpec {
            id: "prefetch",
            name: "Cache Prefetch Antigo",
            description: "Registros antigos de inicialização rápida (> 14 dias).",
            group: "Sistema",
            requires_admin_hint: true,
            default_selected: false,
            paths: vec![PathBuf::from(r"C:\Windows\Prefetch")],
            file_prefix_filter: None,
            min_age_days: Some(14),
        },
    ];

    if let Some(ref local) = local_app {
        targets.push(TargetSpec {
            id: "thumbnails",
            name: "Cache de Miniaturas",
            description: "Miniaturas de imagens e vídeos armazenadas pelo Windows Explorer.",
            group: "Sistema",
            requires_admin_hint: false,
            default_selected: true,
            paths: vec![local.join("Microsoft").join("Windows").join("Explorer")],
            file_prefix_filter: Some("thumbcache_"),
            min_age_days: None,
        });

        targets.push(TargetSpec {
            id: "shader_cache",
            name: "Cache de Shaders (DirectX / GPU)",
            description: "Shaders compilados em cache do DirectX, NVIDIA e AMD (recriados automaticamente).",
            group: "Sistema",
            requires_admin_hint: false,
            default_selected: false,
            paths: vec![
                local.join("D3DSCache"),
                local.join("NVIDIA").join("DXCache"),
                local.join("NVIDIA").join("GLCache"),
                local.join("AMD").join("DxCache"),
            ],
            file_prefix_filter: None,
            min_age_days: None,
        });

        targets.push(TargetSpec {
            id: "chrome_cache",
            name: "Cache do Google Chrome",
            description: "Imagens, scripts e cache de páginas salvos pelo navegador.",
            group: "Navegadores",
            requires_admin_hint: false,
            default_selected: true,
            paths: vec![
                local
                    .join("Google")
                    .join("Chrome")
                    .join("User Data")
                    .join("Default")
                    .join("Cache"),
                local
                    .join("Google")
                    .join("Chrome")
                    .join("User Data")
                    .join("Default")
                    .join("Code Cache"),
            ],
            file_prefix_filter: None,
            min_age_days: None,
        });

        targets.push(TargetSpec {
            id: "edge_cache",
            name: "Cache do Microsoft Edge",
            description: "Arquivos em cache de navegação e scripts do Edge.",
            group: "Navegadores",
            requires_admin_hint: false,
            default_selected: true,
            paths: vec![
                local
                    .join("Microsoft")
                    .join("Edge")
                    .join("User Data")
                    .join("Default")
                    .join("Cache"),
                local
                    .join("Microsoft")
                    .join("Edge")
                    .join("User Data")
                    .join("Default")
                    .join("Code Cache"),
            ],
            file_prefix_filter: None,
            min_age_days: None,
        });

        targets.push(TargetSpec {
            id: "brave_cache",
            name: "Cache do Brave",
            description: "Arquivos temporários de navegação armazenados pelo Brave.",
            group: "Navegadores",
            requires_admin_hint: false,
            default_selected: true,
            paths: vec![
                local
                    .join("BraveSoftware")
                    .join("Brave-Browser")
                    .join("User Data")
                    .join("Default")
                    .join("Cache"),
                local
                    .join("BraveSoftware")
                    .join("Brave-Browser")
                    .join("User Data")
                    .join("Default")
                    .join("Code Cache"),
            ],
            file_prefix_filter: None,
            min_age_days: None,
        });

        targets.push(TargetSpec {
            id: "opera_cache",
            name: "Cache do Opera / Opera GX",
            description: "Arquivos de cache de navegação do Opera e Opera GX.",
            group: "Navegadores",
            requires_admin_hint: false,
            default_selected: true,
            paths: vec![
                local
                    .join("Opera Software")
                    .join("Opera Stable")
                    .join("Cache"),
                local
                    .join("Opera Software")
                    .join("Opera GX Stable")
                    .join("Cache"),
            ],
            file_prefix_filter: None,
            min_age_days: None,
        });

        targets.push(TargetSpec {
            id: "gaming_apps_cache",
            name: "Cache do Steam & Spotify",
            description: "Cache web do Steam (htmlcache) e dados temporários de mídia do Spotify.",
            group: "Apps & Jogos",
            requires_admin_hint: false,
            default_selected: false,
            paths: vec![
                local.join("Steam").join("htmlcache"),
                local.join("Spotify").join("Data"),
            ],
            file_prefix_filter: None,
            min_age_days: None,
        });
    }

    if let Some(ref roaming) = roaming_app {
        targets.push(TargetSpec {
            id: "discord_cache",
            name: "Cache do Discord",
            description: "Mídias, imagens e arquivos temporários acumulados em conversas do Discord.",
            group: "Apps & Jogos",
            requires_admin_hint: false,
            default_selected: true,
            paths: vec![
                roaming.join("discord").join("Cache"),
                roaming.join("discord").join("Code Cache"),
                roaming.join("discord").join("GPUCache"),
            ],
            file_prefix_filter: None,
            min_age_days: None,
        });
    }

    let ff_paths = firefox_cache_paths();
    if !ff_paths.is_empty() {
        targets.push(TargetSpec {
            id: "firefox_cache",
            name: "Cache do Mozilla Firefox",
            description: "Arquivos em cache dos perfis locais do Firefox.",
            group: "Navegadores",
            requires_admin_hint: false,
            default_selected: true,
            paths: ff_paths,
            file_prefix_filter: None,
            min_age_days: None,
        });
    }

    targets
}

fn should_include_file(path: &Path, metadata: &fs::Metadata, spec: &TargetSpec) -> bool {
    if !metadata.is_file() {
        return false;
    }

    if let Some(prefix) = spec.file_prefix_filter {
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();
        if !name.starts_with(prefix) {
            return false;
        }
    }

    if let Some(days) = spec.min_age_days {
        if let Ok(modified) = metadata.modified() {
            if let Ok(elapsed) = SystemTime::now().duration_since(modified) {
                if elapsed < Duration::from_secs(days * 86_400) {
                    return false;
                }
            }
        }
    }

    true
}

fn scan_target(spec: &TargetSpec) -> (u64, u64) {
    let mut count = 0u64;
    let mut total_bytes = 0u64;

    for root in &spec.paths {
        if !root.exists() {
            continue;
        }

        for entry in WalkDir::new(root)
            .follow_links(false)
            .into_iter()
            .filter_map(Result::ok)
        {
            if !entry.file_type().is_file() {
                continue;
            }
            if let Ok(meta) = entry.metadata() {
                if should_include_file(entry.path(), &meta, spec) {
                    count += 1;
                    total_bytes += meta.len();
                }
            }
        }
    }

    (count, total_bytes)
}

fn clean_target(spec: &TargetSpec) -> (u64, u64, u64) {
    let mut bytes_freed = 0u64;
    let mut files_removed = 0u64;
    let mut skipped = 0u64;

    for root in &spec.paths {
        if !root.exists() {
            continue;
        }

        let files: Vec<PathBuf> = WalkDir::new(root)
            .follow_links(false)
            .into_iter()
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_file())
            .map(|e| e.into_path())
            .collect();

        for file_path in files {
            let Ok(meta) = fs::metadata(&file_path) else {
                continue;
            };
            if !should_include_file(&file_path, &meta, spec) {
                continue;
            }
            let size = meta.len();
            match fs::remove_file(&file_path) {
                Ok(()) => {
                    bytes_freed += size;
                    files_removed += 1;
                }
                Err(_) => {
                    skipped += 1;
                }
            }
        }

        // Remove empty subdirectories inside the target root, never the root itself.
        let mut dirs: Vec<PathBuf> = WalkDir::new(root)
            .follow_links(false)
            .min_depth(1)
            .into_iter()
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_dir())
            .map(|e| e.into_path())
            .collect();
        dirs.sort_by_key(|d| std::cmp::Reverse(d.components().count()));
        for dir in dirs {
            let _ = fs::remove_dir(dir);
        }
    }

    (bytes_freed, files_removed, skipped)
}

#[tauri::command]
pub async fn scan_cleanup_targets() -> Result<Vec<CleanupCategory>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let targets = build_targets();
        targets
            .into_iter()
            .filter(|spec| spec.paths.iter().any(|p| p.exists()))
            .map(|spec| {
                let (file_count, total_bytes) = scan_target(&spec);
                CleanupCategory {
                    id: spec.id.to_string(),
                    name: spec.name.to_string(),
                    description: spec.description.to_string(),
                    group: spec.group.to_string(),
                    file_count,
                    total_bytes,
                    requires_admin_hint: spec.requires_admin_hint,
                    default_selected: spec.default_selected,
                }
            })
            .collect()
    })
    .await
    .map_err(|e| format!("Falha ao analisar arquivos: {}", e))
}

#[tauri::command]
pub async fn run_cleanup(
    category_ids: Vec<String>,
    include_recycle_bin: Option<bool>,
) -> Result<CleanupResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let targets = build_targets();
        let mut total_freed = 0u64;
        let mut total_removed = 0u64;
        let mut total_skipped = 0u64;
        let mut details = Vec::new();

        for spec in targets {
            if category_ids.iter().any(|id| id == spec.id) {
                let (freed, removed, skipped) = clean_target(&spec);
                total_freed += freed;
                total_removed += removed;
                total_skipped += skipped;
                if freed > 0 || removed > 0 {
                    details.push(CleanedCategoryDetail {
                        id: spec.id.to_string(),
                        name: spec.name.to_string(),
                        bytes_freed: freed,
                        files_removed: removed,
                    });
                }
            }
        }

        let mut recycle_bin_emptied = false;
        if include_recycle_bin.unwrap_or(false) {
            recycle_bin_emptied = clear_recycle_bin().unwrap_or(false);
        }

        CleanupResult {
            bytes_freed: total_freed,
            files_removed: total_removed,
            skipped_in_use: total_skipped,
            details,
            recycle_bin_emptied,
        }
    })
    .await
    .map_err(|e| format!("Falha ao executar limpeza: {}", e))
}

/// Categorias da Limpeza Rocket: a mesma em WR Sonar, widgets, bandeja, limpeza automática e celular.
/// A Lixeira fica de fora de propósito.
pub const SAFE_CLEANUP: [&str; 4] = ["user_temp", "windows_temp", "wer_dumps", "thumbnails"];

#[tauri::command]
pub async fn run_safe_cleanup() -> Result<CleanupResult, String> {
    run_cleanup(SAFE_CLEANUP.iter().map(|s| s.to_string()).collect(), Some(false)).await
}

#[tauri::command]
pub async fn clean_ram() -> Result<RamCleanupResult, String> {
    tauri::async_runtime::spawn_blocking(trim_memory)
        .await
        .map_err(|e| format!("Erro interno ao limpar RAM: {}", e))?
}

#[tauri::command]
pub async fn scan_large_files(min_size_mb: u64) -> Result<Vec<LargeFileItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let min_bytes = min_size_mb.max(10) * 1024 * 1024;
        let mut roots = Vec::new();
        if let Some(home) = env_path("USERPROFILE") {
            roots.push(home.join("Downloads"));
            roots.push(home.join("Desktop"));
            roots.push(home.join("Documents"));
            roots.push(home.join("Videos"));
        }

        let mut found = Vec::new();
        for root in roots {
            if !root.exists() {
                continue;
            }
            for entry in WalkDir::new(root)
                .follow_links(false)
                .max_depth(5)
                .into_iter()
                .filter_map(Result::ok)
            {
                if !entry.file_type().is_file() {
                    continue;
                }
                let Ok(meta) = entry.metadata() else {
                    continue;
                };
                if meta.len() >= min_bytes {
                    let path = entry.path();
                    let name = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("Arquivo")
                        .to_string();
                    let extension = path
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("")
                        .to_uppercase();
                    let modified_ts = meta
                        .modified()
                        .ok()
                        .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_secs())
                        .unwrap_or(0);

                    found.push(LargeFileItem {
                        name,
                        path: path.to_string_lossy().to_string(),
                        extension,
                        size_bytes: meta.len(),
                        modified_ts,
                    });
                }
            }
        }

        found.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
        found.truncate(30);
        found
    })
    .await
    .map_err(|e| format!("Falha ao buscar arquivos grandes: {}", e))
}

#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let target = Path::new(&path);
    if !target.exists() {
        return Err("Arquivo não encontrado.".to_string());
    }
    Command::new("explorer.exe")
        .raw_arg(format!("/select,\"{}\"", path))
        .spawn()
        .map_err(|e| format!("Não foi possível abrir o Explorer: {}", e))?;
    Ok(())
}

/// Envia um arquivo para a Lixeira do Windows (SHFileOperationW com FOF_ALLOWUNDO).
pub(crate) fn move_to_recycle_bin(path: &Path) -> bool {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;

    #[repr(C)]
    struct ShFileOpStruct {
        hwnd: isize,
        w_func: u32,
        p_from: *const u16,
        p_to: *const u16,
        f_flags: u16,
        f_any_aborted: i32,
        h_name_mappings: *mut c_void,
        lpsz_progress_title: *const u16,
    }
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn SHFileOperationW(op: *mut ShFileOpStruct) -> i32;
    }
    const FO_DELETE: u32 = 0x0003;
    const FOF_SILENT: u16 = 0x0004;
    const FOF_NOCONFIRMATION: u16 = 0x0010;
    const FOF_ALLOWUNDO: u16 = 0x0040;
    const FOF_NOERRORUI: u16 = 0x0400;

    // SHFileOperationW não aceita o prefixo \\?\ que o canonicalize devolve.
    let text = path.to_string_lossy();
    let clean = text.strip_prefix(r"\\?\").unwrap_or(&text).to_string();
    let mut wide: Vec<u16> = std::ffi::OsStr::new(&clean).encode_wide().collect();
    wide.push(0);
    wide.push(0); // lista de caminhos termina com duplo nulo

    let mut op = ShFileOpStruct {
        hwnd: 0,
        w_func: FO_DELETE,
        p_from: wide.as_ptr(),
        p_to: std::ptr::null(),
        f_flags: FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT,
        f_any_aborted: 0,
        h_name_mappings: std::ptr::null_mut(),
        lpsz_progress_title: std::ptr::null(),
    };
    let rc = unsafe { SHFileOperationW(&mut op) };
    rc == 0 && op.f_any_aborted == 0
}

#[tauri::command]
pub fn delete_large_file(path: String) -> Result<u64, String> {
    let target = Path::new(&path);
    if !target.exists() || !target.is_file() {
        return Err("Arquivo não encontrado.".to_string());
    }
    // Resolve "..", atalhos e links simbólicos antes de comparar com a pasta do usuário.
    let user_home = env_path("USERPROFILE")
        .and_then(|p| fs::canonicalize(p).ok())
        .ok_or("Pasta do usuário não encontrada.")?;
    let real = fs::canonicalize(target).map_err(|_| "Arquivo não encontrado.".to_string())?;
    if !real.starts_with(&user_home) || !real.is_file() {
        return Err("Por segurança, apenas arquivos na pasta do usuário podem ser removidos aqui.".to_string());
    }
    let size = fs::metadata(&real).map(|m| m.len()).unwrap_or(0);
    // Vai para a Lixeira (recuperável) em vez de exclusão permanente.
    if !move_to_recycle_bin(&real) {
        return Err("Não foi possível enviar o arquivo para a Lixeira.".to_string());
    }
    Ok(size)
}

#[tauri::command]
pub async fn empty_recycle_bin() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| match clear_recycle_bin() {
        Ok(true) => Ok("Lixeira do Windows esvaziada com sucesso.".to_string()),
        Ok(false) => Err("Não foi possível esvaziar a Lixeira.".to_string()),
        Err(e) => Err(format!("Falha ao esvaziar a Lixeira: {}", e)),
    })
    .await
    .map_err(|e| format!("Erro interno ao esvaziar Lixeira: {}", e))?
}

fn clear_recycle_bin() -> std::io::Result<bool> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-Command",
            "Clear-RecycleBin -Force -ErrorAction SilentlyContinue",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output()?;
    Ok(out.status.success())
}

/// Esvazia o working set de cada processo acessível (nativo, sem PowerShell).
fn trim_memory() -> Result<RamCleanupResult, String> {
    use sysinfo::System;
    let mut sys = System::new().map_err(|e| format!("Falha ao ler memória: {}", e))?;
    sys.refresh_memory();
    let before = sys.used_memory();
    let mut trimmed = 0u32;

    #[cfg(target_os = "windows")]
    {
        // Nativo (sem PowerShell/Add-Type): esvazia o working set de cada processo acessível.
        use sysinfo::ProcessesToUpdate;
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn OpenProcess(access: u32, inherit: i32, pid: u32) -> isize;
            fn CloseHandle(handle: isize) -> i32;
            fn K32EmptyWorkingSet(process: isize) -> i32;
        }
        const PROCESS_QUERY_INFORMATION: u32 = 0x0400;
        const PROCESS_SET_QUOTA: u32 = 0x0100;

        sys.refresh_processes(ProcessesToUpdate::All, true);
        let own = std::process::id();
        for pid in sys.processes().keys() {
            let p = pid.as_u32();
            if p <= 4 || p == own {
                continue;
            }
            unsafe {
                let h = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_SET_QUOTA, 0, p);
                if h != 0 {
                    if K32EmptyWorkingSet(h) != 0 {
                        trimmed += 1;
                    }
                    let _ = CloseHandle(h);
                }
            }
        }
    }

    std::thread::sleep(std::time::Duration::from_millis(350));
    sys.refresh_memory();
    let after = sys.used_memory();
    Ok(RamCleanupResult {
        before_used_bytes: before,
        after_used_bytes: after,
        bytes_freed: before.saturating_sub(after),
        processes_trimmed: trimmed,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub hash: String,
    pub size_bytes: u64,
    pub paths: Vec<String>,
    pub wasted_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateScanResult {
    pub folder: String,
    pub scanned_files: usize,
    pub groups: Vec<DuplicateGroup>,
    pub total_wasted_bytes: u64,
}

fn resolve_user_folder(scope: &str) -> Option<PathBuf> {
    let profile = std::env::var_os("USERPROFILE").map(PathBuf::from)?;
    match scope {
        "downloads" => Some(profile.join("Downloads")),
        "documents" => Some(profile.join("Documents")),
        "pictures" => Some(profile.join("Pictures")),
        _ => Some(profile.join("Downloads")),
    }
}

fn sha256_file_hex(path: &Path) -> Option<String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut file = fs::File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Some(
        hasher
            .finalize()
            .iter()
            .map(|b| format!("{:02x}", b))
            .collect(),
    )
}

#[tauri::command]
pub async fn find_duplicate_files(scope: String) -> Result<DuplicateScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::collections::HashMap;
        let root = resolve_user_folder(&scope)
            .ok_or_else(|| "Não foi possível localizar a pasta do usuário.".to_string())?;
        if !root.exists() {
            return Ok(DuplicateScanResult {
                folder: root.to_string_lossy().to_string(),
                scanned_files: 0,
                groups: Vec::new(),
                total_wasted_bytes: 0,
            });
        }

        let mut by_size: HashMap<u64, Vec<PathBuf>> = HashMap::new();
        let mut stack = vec![(root.clone(), 0usize)];
        let mut scanned = 0usize;
        const MAX_FILES: usize = 3000;
        const MIN_SIZE: u64 = 4 * 1024;

        while let Some((dir, depth)) = stack.pop() {
            if depth > 4 || scanned >= MAX_FILES {
                continue;
            }
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                if scanned >= MAX_FILES {
                    break;
                }
                let path = entry.path();
                let Ok(meta) = entry.metadata() else {
                    continue;
                };
                if meta.is_dir() {
                    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                        if !name.starts_with('.') && name != "node_modules" {
                            stack.push((path, depth + 1));
                        }
                    }
                } else if meta.is_file() && meta.len() >= MIN_SIZE {
                    scanned += 1;
                    by_size.entry(meta.len()).or_default().push(path);
                }
            }
        }

        let mut by_hash: HashMap<(u64, String), Vec<String>> = HashMap::new();
        for (size, paths) in by_size.into_iter().filter(|(_, v)| v.len() > 1) {
            for p in paths {
                if let Some(hash) = sha256_file_hex(&p) {
                    by_hash
                        .entry((size, hash))
                        .or_default()
                        .push(p.to_string_lossy().to_string());
                }
            }
        }

        let mut groups: Vec<DuplicateGroup> = by_hash
            .into_iter()
            .filter(|(_, paths)| paths.len() > 1)
            .map(|((size, hash), mut paths)| {
                paths.sort();
                let wasted = size * ((paths.len() - 1) as u64);
                DuplicateGroup {
                    hash,
                    size_bytes: size,
                    paths,
                    wasted_bytes: wasted,
                }
            })
            .collect();

        groups.sort_by(|a, b| b.wasted_bytes.cmp(&a.wasted_bytes));
        groups.truncate(30);
        let total_wasted: u64 = groups.iter().map(|g| g.wasted_bytes).sum();

        Ok(DuplicateScanResult {
            folder: root.to_string_lossy().to_string(),
            scanned_files: scanned,
            groups,
            total_wasted_bytes: total_wasted,
        })
    })
    .await
    .map_err(|e| format!("Falha ao procurar duplicados: {}", e))?
}

#[tauri::command]
pub fn open_windows_privacy_page(page: String) -> Result<(), String> {
    let uri = match page.as_str() {
        "webcam" => "ms-settings:privacy-webcam",
        "microphone" => "ms-settings:privacy-microphone",
        "location" => "ms-settings:privacy-location",
        "general" => "ms-settings:privacy-general",
        "feedback" => "ms-settings:privacy-feedback",
        "background" => "ms-settings:privacy-appdiagnostics",
        _ => return Err("Página de privacidade inválida.".to_string()),
    };
    std::process::Command::new("explorer.exe")
        .arg(uri)
        .spawn()
        .map_err(|e| format!("Não foi possível abrir as configurações do Windows: {}", e))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toda_categoria_da_limpeza_rocket_existe() {
        let ids: Vec<&str> = build_targets().iter().map(|t| t.id).collect();
        for id in SAFE_CLEANUP {
            assert!(ids.contains(&id), "categoria inexistente: {id}");
        }
    }
}
