//! Energia "de desempenho" com volta garantida: o estado anterior é guardado só pelo primeiro
//! que pede (Modo Gamer ou Modo Rocket automático) e restaurado quando o último solta.

use serde::{Deserialize, Serialize};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;

pub type Overlay = [u8; 16];

pub const ULTIMATE_PLAN: &str = "e9a42b02-d5df-448d-aa00-03f14749eb61";
pub const HIGH_PERF_PLAN: &str = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";
/// Modo de energia "Melhor desempenho" do Windows (ded574b5-45a0-4f42-8737-46345c09c238).
pub const OVERLAY_BEST: Overlay = [
    0xb5, 0x74, 0xd5, 0xde, 0xa0, 0x45, 0x42, 0x4f, 0x87, 0x37, 0x46, 0x34, 0x5c, 0x09, 0xc2, 0x38,
];

pub trait PowerBackend {
    fn active_plan(&mut self) -> Option<String>;
    fn set_plan(&mut self, guid: &str) -> bool;
    fn overlay(&mut self) -> Option<Overlay>;
    fn set_overlay(&mut self, value: Overlay) -> bool;
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Saved {
    plan: Option<String>,
    overlay: Option<Overlay>,
    owners: Vec<String>,
}

pub fn acquire(pc: &mut impl PowerBackend, saved: &mut Option<Saved>, owner: &str) -> bool {
    if let Some(s) = saved {
        if !s.owners.iter().any(|o| o == owner) {
            s.owners.push(owner.to_string());
        }
        return true;
    }
    let before = Saved { plan: pc.active_plan(), overlay: pc.overlay(), owners: vec![owner.to_string()] };
    // O modo do Windows só vale no plano Equilibrado: se não houver plano de desempenho, é ele que conta.
    let plan = pc.set_plan(ULTIMATE_PLAN) || pc.set_plan(HIGH_PERF_PLAN);
    let mode = !plan && pc.set_overlay(OVERLAY_BEST);
    if plan || mode {
        *saved = Some(before);
        true
    } else {
        false
    }
}

pub fn release(pc: &mut impl PowerBackend, saved: &mut Option<Saved>, owner: &str) {
    let Some(s) = saved else { return };
    let before = s.owners.len();
    s.owners.retain(|o| o != owner);
    if s.owners.len() == before || !s.owners.is_empty() {
        return;
    }
    if let Some(s) = saved.take() {
        restore_state(pc, &s);
    }
}

fn restore_state(pc: &mut impl PowerBackend, s: &Saved) {
    if let Some(ref plan) = s.plan {
        pc.set_plan(plan);
    }
    if let Some(overlay) = s.overlay {
        pc.set_overlay(overlay);
    }
}

/* ----- Windows de verdade ----- */

struct Windows;

impl PowerBackend for Windows {
    fn active_plan(&mut self) -> Option<String> {
        let out = Command::new("powercfg.exe")
            .arg("/getactivescheme")
            .creation_flags(0x0800_0000)
            .output()
            .ok()?;
        String::from_utf8_lossy(&out.stdout)
            .split_whitespace()
            .find(|t| t.len() == 36 && t.matches('-').count() == 4)
            .map(str::to_string)
    }
    fn set_plan(&mut self, guid: &str) -> bool {
        Command::new("powercfg.exe")
            .args(["/setactive", guid])
            .creation_flags(0x0800_0000)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }
    fn overlay(&mut self) -> Option<Overlay> {
        crate::suite_pro::read_power_overlay()
    }
    fn set_overlay(&mut self, value: Overlay) -> bool {
        crate::suite_pro::write_power_overlay(value)
    }
}

static STATE: Mutex<Option<Saved>> = Mutex::new(None);

fn file() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("WhaleRocket").join("power_restore.json"))
}

fn persist(saved: &Option<Saved>) {
    let Some(path) = file() else { return };
    match saved.as_ref().and_then(|s| serde_json::to_string(s).ok()) {
        Some(json) => {
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(path, json);
        }
        None => {
            let _ = std::fs::remove_file(path);
        }
    }
}

pub fn begin(owner: &str) -> bool {
    let Ok(mut state) = STATE.lock() else { return false };
    let applied = acquire(&mut Windows, &mut state, owner);
    persist(&state);
    applied
}

pub fn end(owner: &str) {
    let Ok(mut state) = STATE.lock() else { return };
    release(&mut Windows, &mut state, owner);
    persist(&state);
}

/// A pessoa escolheu um modo de energia: o estado guardado deixa de valer.
pub fn forget() {
    if let Ok(mut state) = STATE.lock() {
        *state = None;
        persist(&state);
    }
}

/// Devolve o que sobrou (app fechado no meio de um jogo, queda de energia, saída ou desinstalação).
pub fn recover() {
    let Ok(mut state) = STATE.lock() else { return };
    let left = state.take().or_else(|| {
        let raw = std::fs::read_to_string(file()?).ok()?;
        serde_json::from_str::<Saved>(&raw).ok()
    });
    if let Some(s) = left {
        restore_state(&mut Windows, &s);
    }
    persist(&state);
}

#[tauri::command]
pub async fn begin_power_boost() -> bool {
    tauri::async_runtime::spawn_blocking(|| begin("auto")).await.unwrap_or(false)
}

#[tauri::command]
pub async fn end_power_boost() {
    let _ = tauri::async_runtime::spawn_blocking(|| end("auto")).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Pc {
        plan: String,
        overlay: Overlay,
        has_high_perf: bool,
    }

    impl PowerBackend for Pc {
        fn active_plan(&mut self) -> Option<String> {
            Some(self.plan.clone())
        }
        fn set_plan(&mut self, guid: &str) -> bool {
            if !self.has_high_perf && (guid == ULTIMATE_PLAN || guid == HIGH_PERF_PLAN) {
                return false;
            }
            self.plan = guid.to_string();
            true
        }
        fn overlay(&mut self) -> Option<Overlay> {
            Some(self.overlay)
        }
        fn set_overlay(&mut self, value: Overlay) -> bool {
            self.overlay = value;
            true
        }
    }

    const ANTES: Overlay = [7; 16];

    fn pc(has_high_perf: bool) -> Pc {
        Pc { plan: "equilibrado".into(), overlay: ANTES, has_high_perf }
    }

    #[test]
    fn pc_sem_alto_desempenho_usa_o_modo_de_energia_do_windows() {
        let (mut pc, mut saved) = (pc(false), None);
        assert!(acquire(&mut pc, &mut saved, "jogo"));
        assert_eq!(pc.overlay, OVERLAY_BEST);
        release(&mut pc, &mut saved, "jogo");
        assert_eq!((pc.plan.as_str(), pc.overlay), ("equilibrado", ANTES));
        assert!(saved.is_none());
    }

    #[test]
    fn ativar_duas_vezes_nao_perde_o_estado_anterior() {
        let (mut pc, mut saved) = (pc(true), None);
        acquire(&mut pc, &mut saved, "jogo");
        acquire(&mut pc, &mut saved, "jogo");
        release(&mut pc, &mut saved, "jogo");
        assert_eq!(pc.plan, "equilibrado");
    }

    #[test]
    fn so_volta_ao_normal_quando_o_ultimo_solta() {
        for (primeiro, segundo) in [("jogo", "auto"), ("auto", "jogo")] {
            let (mut pc, mut saved) = (pc(true), None);
            acquire(&mut pc, &mut saved, primeiro);
            acquire(&mut pc, &mut saved, segundo);
            release(&mut pc, &mut saved, primeiro);
            assert_eq!(pc.plan, ULTIMATE_PLAN);
            release(&mut pc, &mut saved, segundo);
            assert_eq!((pc.plan.as_str(), pc.overlay), ("equilibrado", ANTES));
        }
    }

    #[test]
    fn soltar_sem_ter_pedido_nao_mexe_em_nada() {
        let (mut pc, mut saved) = (pc(true), None);
        release(&mut pc, &mut saved, "auto");
        assert_eq!((pc.plan.as_str(), pc.overlay), ("equilibrado", ANTES));
    }
}
