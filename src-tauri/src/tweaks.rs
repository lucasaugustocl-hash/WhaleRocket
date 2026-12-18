//! Ajustes reversíveis usados pelos modos de otimização: registro com volta exata, placa de
//! vídeo dos jogos, modo de eficiência (EcoQoS) e resumo de FPS.

use serde::{Deserialize, Serialize};
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WRITE};
use winreg::RegKey;

#[derive(Serialize, Deserialize, Clone, Copy)]
pub enum Hive {
    User,
    Machine,
}

#[derive(Serialize, Deserialize, Clone)]
pub enum RegData {
    Number(u32),
    Text(String),
}

#[derive(Serialize, Deserialize, Clone)]
pub struct RegBackup {
    hive: Hive,
    path: String,
    name: String,
    previous: Option<RegData>,
}

fn root(hive: Hive) -> RegKey {
    RegKey::predef(match hive {
        Hive::User => HKEY_CURRENT_USER,
        Hive::Machine => HKEY_LOCAL_MACHINE,
    })
}

pub fn key_exists(hive: Hive, path: &str) -> bool {
    root(hive).open_subkey_with_flags(path, KEY_READ).is_ok()
}

fn write(key: &RegKey, name: &str, data: &RegData) -> bool {
    match data {
        RegData::Number(n) => key.set_value(name, n).is_ok(),
        RegData::Text(s) => key.set_value(name, s).is_ok(),
    }
}

/// Grava um valor e devolve como desfazer. Valor de outro tipo não é tocado.
pub fn set_reversible(hive: Hive, path: &str, name: &str, data: RegData) -> Option<RegBackup> {
    let (key, _) = root(hive).create_subkey_with_flags(path, KEY_READ | KEY_WRITE).ok()?;
    let previous = match key.get_raw_value(name) {
        Err(_) => None,
        Ok(_) => Some(match data {
            RegData::Number(_) => RegData::Number(key.get_value(name).ok()?),
            RegData::Text(_) => RegData::Text(key.get_value(name).ok()?),
        }),
    };
    write(&key, name, &data).then(|| RegBackup { hive, path: path.to_string(), name: name.to_string(), previous })
}

pub fn restore(backups: &[RegBackup]) {
    for b in backups.iter().rev() {
        let Ok(key) = root(b.hive).open_subkey_with_flags(&b.path, KEY_READ | KEY_WRITE) else { continue };
        match &b.previous {
            Some(data) => {
                write(&key, &b.name, data);
            }
            None => {
                let _ = key.delete_value(&b.name);
            }
        }
    }
}

/* ----- Placa de vídeo dos jogos ----- */

pub const GPU_PREFERENCES_KEY: &str = r"Software\Microsoft\DirectX\UserGpuPreferences";
const HIGH_PERFORMANCE: &str = "GpuPreference=2;";

/// Marca os jogos para a placa mais forte sem passar por cima da escolha da pessoa.
/// `ours` são os que o app marcou antes; devolve a lista atualizada.
pub fn sync_gpu_preferences(subkey: &str, wanted: &[String], ours: &[String]) -> Vec<String> {
    let Ok((key, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey_with_flags(subkey, KEY_READ | KEY_WRITE) else {
        return ours.to_vec();
    };
    let current = |p: &str| key.get_value::<String, _>(p).ok();
    let mut kept = Vec::new();
    for path in ours {
        if current(path).as_deref() == Some(HIGH_PERFORMANCE) {
            if wanted.contains(path) {
                kept.push(path.clone());
            } else {
                let _ = key.delete_value(path);
            }
        }
    }
    for path in wanted {
        if current(path).is_none() && key.set_value(path, &HIGH_PERFORMANCE).is_ok() {
            kept.push(path.clone());
        }
    }
    kept
}

/* ----- Modo de eficiência ----- */

/// Modo de eficiência do Windows (EcoQoS): o programa continua aberto, só com menos prioridade
/// de energia. Desligar devolve o controle ao Windows.
pub fn set_efficiency_mode(pid: u32, on: bool) -> bool {
    #[repr(C)]
    struct PowerThrottling {
        version: u32,
        control_mask: u32,
        state_mask: u32,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> isize;
        fn SetProcessInformation(process: isize, class: i32, info: *const std::ffi::c_void, size: u32) -> i32;
        fn CloseHandle(handle: isize) -> i32;
    }
    const PROCESS_SET_INFORMATION: u32 = 0x0200;
    const PROCESS_POWER_THROTTLING: i32 = 4;
    const EXECUTION_SPEED: u32 = 1;

    let mask = if on { EXECUTION_SPEED } else { 0 };
    let state = PowerThrottling { version: 1, control_mask: mask, state_mask: mask };
    unsafe {
        let handle = OpenProcess(PROCESS_SET_INFORMATION, 0, pid);
        if handle == 0 {
            return false;
        }
        let ok = SetProcessInformation(
            handle,
            PROCESS_POWER_THROTTLING,
            (&state as *const PowerThrottling).cast(),
            std::mem::size_of::<PowerThrottling>() as u32,
        );
        CloseHandle(handle);
        ok != 0
    }
}

/// Aplica o modo a todos os processos com esses nomes; devolve os nomes encontrados.
pub fn set_efficiency_mode_by_name(names: &[String], on: bool) -> Vec<String> {
    let Ok(mut sys) = sysinfo::System::new() else { return Vec::new() };
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let mut found: Vec<String> = Vec::new();
    for (pid, process) in sys.processes() {
        let name = process.name().to_string_lossy().to_lowercase();
        if names.iter().any(|n| n.trim().eq_ignore_ascii_case(&name))
            && set_efficiency_mode(pid.as_u32(), on)
            && !found.contains(&name)
        {
            found.push(name);
        }
    }
    found
}

/* ----- FPS ----- */

/// Médias de FPS e de 1% low das leituras em que havia um jogo desenhando.
pub fn summarize_fps(samples: &[(f32, f32)]) -> Option<(f32, f32)> {
    let valid: Vec<_> = samples.iter().filter(|(fps, _)| *fps > 0.0).collect();
    if valid.is_empty() {
        return None;
    }
    let n = valid.len() as f32;
    Some((valid.iter().map(|s| s.0).sum::<f32>() / n, valid.iter().map(|s| s.1).sum::<f32>() / n))
}

#[cfg(test)]
mod tests {
    use super::*;
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    fn chave(nome: &str) -> String {
        format!(r"Software\WhaleRocketTeste\{}-{}", nome, std::process::id())
    }
    fn ler(path: &str, name: &str) -> Option<u32> {
        RegKey::predef(HKEY_CURRENT_USER).open_subkey(path).ok()?.get_value(name).ok()
    }
    fn limpar(path: &str) {
        let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(path);
    }

    #[test]
    fn registro_volta_exatamente_ao_que_era() {
        let path = chave("volta");
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(&path).unwrap();
        key.set_value("existia", &0u32).unwrap();
        let a = set_reversible(Hive::User, &path, "existia", RegData::Number(1)).unwrap();
        let b = set_reversible(Hive::User, &path, "novo", RegData::Number(1)).unwrap();
        assert_eq!((ler(&path, "existia"), ler(&path, "novo")), (Some(1), Some(1)));
        restore(&[a, b]);
        assert_eq!((ler(&path, "existia"), ler(&path, "novo")), (Some(0), None));
        limpar(&path);
    }

    #[test]
    fn placa_de_video_nao_sobrescreve_a_escolha_da_pessoa() {
        let path = chave("gpu");
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(&path).unwrap();
        key.set_value(r"C:\j\escolhido.exe", &"GpuPreference=1;").unwrap();
        let jogos = vec![r"C:\j\escolhido.exe".to_string(), r"C:\j\novo.exe".to_string()];

        let nossos = sync_gpu_preferences(&path, &jogos, &[]);
        assert_eq!(nossos, vec![r"C:\j\novo.exe".to_string()]);
        let valor = |n: &str| key.get_value::<String, _>(n).ok();
        assert_eq!(valor(r"C:\j\escolhido.exe").as_deref(), Some("GpuPreference=1;"));
        assert_eq!(valor(r"C:\j\novo.exe").as_deref(), Some("GpuPreference=2;"));

        // Desligar a opção remove só o que o app criou.
        assert!(sync_gpu_preferences(&path, &[], &nossos).is_empty());
        assert_eq!(valor(r"C:\j\novo.exe"), None);
        assert_eq!(valor(r"C:\j\escolhido.exe").as_deref(), Some("GpuPreference=1;"));
        limpar(&path);
    }

    #[test]
    fn modo_de_eficiencia_liga_e_desliga_num_processo() {
        // Usa o próprio processo de teste: nada de mexer em programas abertos.
        assert!(set_efficiency_mode(std::process::id(), true));
        assert!(set_efficiency_mode(std::process::id(), false));
    }

    #[test]
    fn comparacao_de_fps_ignora_leituras_sem_jogo() {
        let amostras = [(0.0, 0.0), (100.0, 80.0), (120.0, 90.0), (0.0, 0.0)];
        assert_eq!(summarize_fps(&amostras), Some((110.0, 85.0)));
        assert_eq!(summarize_fps(&[(0.0, 0.0)]), None);
    }
}
