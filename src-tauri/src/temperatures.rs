use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::Mutex;
use tauri::Manager;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TempSensor {
    pub name: String,
    pub value_c: f32,
    pub min_c: f32,
    pub max_c: f32,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GpuThermal {
    pub name: String,
    pub core_temp_c: Option<f32>,
    pub hotspot_temp_c: Option<f32>,
    pub power_watts: Option<f32>,
    pub load_percent: Option<f32>,
    #[serde(default)]
    pub clock_mhz: Option<u64>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct ThermalSnapshot {
    pub is_elevated: bool,
    pub cpu_name: String,
    /// Origem da leitura da CPU: "sensor-cpu", "placa-mae", "zona-termica" ou "acpi" (None = sem leitura).
    #[serde(default)]
    pub cpu_source: Option<String>,
    /// Códigos de diagnóstico (ex.: "sem-admin", "pawnio-ausente") explicados na tela de Temperaturas.
    #[serde(default)]
    pub notes: Vec<String>,
    pub cpu_package_c: Option<f32>,
    #[serde(default)]
    pub cpu_clock_mhz: Option<u64>,
    pub cpu_cores: Vec<TempSensor>,
    pub gpus: Vec<GpuThermal>,
    pub disks: Vec<TempSensor>,
}

struct SensorWorker {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

pub struct TemperatureState {
    worker: std::sync::Arc<Mutex<Option<SensorWorker>>>,
}

impl TemperatureState {
    pub fn new() -> Self {
        Self {
            worker: std::sync::Arc::new(Mutex::new(None)),
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.worker.lock() {
            if let Some(mut w) = guard.take() {
                let _ = w.child.kill();
                let _ = w.child.wait();
            }
        }
    }
}

fn find_lhm_dll(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            let next_to_exe = exe_dir
                .join("resources")
                .join("sensors")
                .join("LibreHardwareMonitorLib.dll");
            if next_to_exe.exists() {
                return Some(next_to_exe);
            }
            // Dev mode: target/debug/whalerocket.exe -> ../../resources/sensors/
            if let Some(src_tauri_dir) = exe_dir.parent().and_then(|p| p.parent()) {
                let dev_rel = src_tauri_dir
                    .join("resources")
                    .join("sensors")
                    .join("LibreHardwareMonitorLib.dll");
                if dev_rel.exists() {
                    return Some(dev_rel);
                }
            }
        }
    }

    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir
            .join("resources")
            .join("sensors")
            .join("LibreHardwareMonitorLib.dll");
        if bundled.exists() {
            return Some(bundled);
        }
        let bundled_flat = res_dir.join("sensors").join("LibreHardwareMonitorLib.dll");
        if bundled_flat.exists() {
            return Some(bundled_flat);
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        let dev1 = cwd
            .join("resources")
            .join("sensors")
            .join("LibreHardwareMonitorLib.dll");
        if dev1.exists() {
            return Some(dev1);
        }
        let dev2 = cwd
            .join("src-tauri")
            .join("resources")
            .join("sensors")
            .join("LibreHardwareMonitorLib.dll");
        if dev2.exists() {
            return Some(dev2);
        }
    }

    None
}

fn spawn_worker(dll_path: &PathBuf) -> Result<SensorWorker, String> {
    let worker_script = dll_path
        .parent()
        .map(|p| p.join("worker.ps1"))
        .ok_or_else(|| "Diretório do sensor inválido.".to_string())?;

    if !worker_script.exists() {
        return Err("Script worker.ps1 não encontrado.".to_string());
    }

    let mut child = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            &worker_script.to_string_lossy(),
            "-DllPath",
            &dll_path.to_string_lossy(),
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Falha ao iniciar motor de sensores: {}", e))?;

    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Falha ao abrir canal stdin do sensor.".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Falha ao abrir canal stdout do sensor.".to_string())?;

    Ok(SensorWorker {
        child,
        stdin,
        stdout: BufReader::new(stdout),
    })
}

#[tauri::command]
pub async fn get_temperatures(
    app: tauri::AppHandle,
    state: tauri::State<'_, TemperatureState>,
) -> Result<ThermalSnapshot, String> {
    let dll = find_lhm_dll(&app)
        .ok_or_else(|| "Biblioteca de sensores (LibreHardwareMonitorLib.dll) não encontrada.".to_string())?;
    let worker_arc = std::sync::Arc::clone(&state.worker);

    tauri::async_runtime::spawn_blocking(move || -> Result<ThermalSnapshot, String> {
        let mut guard = worker_arc
            .lock()
            .map_err(|_| "Falha ao acessar estado dos sensores.".to_string())?;

        if guard.is_none() {
            *guard = Some(spawn_worker(&dll)?);
        }

        if let Some(worker) = guard.as_mut() {
            if writeln!(worker.stdin, "tick").is_err() || worker.stdin.flush().is_err() {
                *guard = Some(spawn_worker(&dll)?);
                let w = guard.as_mut().unwrap();
                writeln!(w.stdin, "tick").map_err(|e| format!("Erro de comunicação: {}", e))?;
                w.stdin
                    .flush()
                    .map_err(|e| format!("Erro de comunicação: {}", e))?;
            }

            let w = guard.as_mut().unwrap();
            let mut line = String::new();
            w.stdout
                .read_line(&mut line)
                .map_err(|e| format!("Falha ao ler sensores: {}", e))?;

            let trimmed = line.trim();
            if trimmed.is_empty() {
                *guard = None;
                return Err("Motor de sensores não retornou dados. O PowerShell pode estar restrito por política do Windows ou bloqueado por antivírus.".to_string());
            }

            serde_json::from_str::<ThermalSnapshot>(trimmed)
                .map_err(|e| format!("Falha ao interpretar temperaturas: {}", e))
        } else {
            Err("Motor de sensores indisponível.".to_string())
        }
    })
    .await
    .map_err(|e| format!("Erro ao aguardar sensores: {}", e))?
}
