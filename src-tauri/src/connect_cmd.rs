//! WR Connect — canal de comandos (proto 2): permissões, limites, confirmações e registro.
//!
//! O PC decide: o celular só pede. Plano em `connect/PLANO-COMANDOS.md`.
//! Nunca guarda chaves, códigos nem MACs; o registro tem só quem pediu, o quê e o resultado.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, TryRecvError};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::cofre_bridge::now_ms;

const WINDOW: Duration = Duration::from_secs(60);
/// Teto contra disparo automático; tocando na tela não dá para chegar nele.
const MAX_PER_WINDOW: usize = 300;
const MAX_LOG: usize = 100;
const PERMS_FILE: &str = "connect_perms.json";
const LOG_FILE: &str = "connect_actions.json";

fn read_json<T: DeserializeOwned>(path: &Path) -> Option<T> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub enum Perm {
    #[default]
    Read,
    Basic,
    Full,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Action {
    VolumeUp,
    VolumeDown,
    VolumeMute,
    MediaPlay,
    MediaNext,
    MediaPrev,
    Lock,
    GamerOn,
    GamerOff,
    PowerPlan(String),
    Sleep,
    Restart,
    Shutdown,
    Clean,
    /// O nome vem da lista que o próprio PC mandou, nunca do celular.
    Kill { pid: u32, name: String },
}

impl Action {
    pub fn parse(name: &str, args: &str) -> Option<Self> {
        Some(match name {
            "volume.up" => Self::VolumeUp,
            "volume.down" => Self::VolumeDown,
            "volume.mute" => Self::VolumeMute,
            "media.play" => Self::MediaPlay,
            "media.next" => Self::MediaNext,
            "media.prev" => Self::MediaPrev,
            "lock" => Self::Lock,
            "gamer.on" => Self::GamerOn,
            "gamer.off" => Self::GamerOff,
            "power.plan" if !args.is_empty() => Self::PowerPlan(args.to_string()),
            "sleep" => Self::Sleep,
            "restart" => Self::Restart,
            "shutdown" => Self::Shutdown,
            "clean.run" => Self::Clean,
            "process.kill" => Self::Kill { pid: args.parse().ok()?, name: String::new() },
            _ => return None,
        })
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::VolumeUp => "volume.up",
            Self::VolumeDown => "volume.down",
            Self::VolumeMute => "volume.mute",
            Self::MediaPlay => "media.play",
            Self::MediaNext => "media.next",
            Self::MediaPrev => "media.prev",
            Self::Lock => "lock",
            Self::GamerOn => "gamer.on",
            Self::GamerOff => "gamer.off",
            Self::PowerPlan(_) => "power.plan",
            Self::Sleep => "sleep",
            Self::Restart => "restart",
            Self::Shutdown => "shutdown",
            Self::Clean => "clean.run",
            Self::Kill { .. } => "process.kill",
        }
    }

    fn min_perm(&self) -> Perm {
        match self {
            Self::Sleep | Self::Restart | Self::Shutdown | Self::Clean | Self::Kill { .. } => Perm::Full,
            _ => Perm::Basic,
        }
    }

    /// Perigosa: só uma por vez no PC inteiro.
    fn dangerous(&self) -> bool {
        matches!(self, Self::Restart | Self::Shutdown | Self::Kill { .. })
    }

    /// Pode demorar ou esperar alguém: uma por vez em cada conexão.
    fn needs_slot(&self) -> bool {
        self.dangerous() || matches!(self, Self::GamerOn | Self::GamerOff | Self::Clean)
    }

    fn has_countdown(&self) -> bool {
        matches!(self, Self::Restart | Self::Shutdown)
    }

    fn detail(&self) -> &str {
        match self {
            Self::Kill { name, .. } => name,
            _ => "",
        }
    }

    /// Texto mostrado nas janelas do PC.
    pub fn title(&self) -> String {
        match self {
            Self::Restart => "Reiniciar o PC".into(),
            Self::Shutdown => "Desligar o PC".into(),
            Self::Kill { name, .. } => format!("Encerrar o programa {}", name),
            other => other.code().into(),
        }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProcInfo {
    pub pid: u32,
    pub name: String,
    pub cpu: f32,
    pub mem_bytes: u64,
    pub protected: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct PlanInfo {
    pub guid: String,
    pub name: String,
    pub active: bool,
}

/// Nunca encerrados a pedido do celular: Windows, antivírus, anticheat, Whale Rocket e o que está
/// em primeiro plano (normalmente o jogo).
pub fn is_protected(name: &str, pid: u32, own_pid: u32, foreground_pid: u32) -> bool {
    const NAMES: &[&str] = &[
        // Windows
        "system", "registry", "smss.exe", "csrss.exe", "wininit.exe", "winlogon.exe", "services.exe",
        "lsass.exe", "svchost.exe", "dwm.exe", "fontdrvhost.exe", "explorer.exe", "memory compression",
        "secure system", "sihost.exe", "ctfmon.exe", "audiodg.exe", "spoolsv.exe",
        // Antivírus
        "msmpeng.exe", "mpdefendercoreservice.exe", "nissrv.exe", "securityhealthservice.exe",
        "securityhealthsystray.exe", "smartscreen.exe", "avastsvc.exe", "avastui.exe", "avgsvc.exe",
        "avgui.exe", "avp.exe", "avpui.exe", "bdservicehost.exe", "bdagent.exe", "mbamservice.exe",
        "ekrn.exe", "egui.exe", "mcshield.exe", "norton.exe", "nortonsecurity.exe",
        // Anticheat
        "vgc.exe", "vgtray.exe", "easyanticheat.exe", "easyanticheat_eos.exe", "beservice.exe",
        // Whale Rocket
        "whalerocket.exe", "whale rocket suite.exe", "cofre-host.exe",
    ];
    pid <= 4 || pid == own_pid || pid == foreground_pid || NAMES.contains(&name.to_lowercase().as_str())
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PromptKind {
    /// Aprovar ou recusar.
    Approval,
    /// Contagem com botão Cancelar.
    Countdown,
}

#[derive(Serialize, Clone, Debug)]
pub struct Prompt {
    pub kind: PromptKind,
    pub device: String,
    pub title: String,
    pub secs: u64,
}

/// Quem de fato mexe no Windows e mostra janelas. Nos testes é um falso que só anota.
pub trait Executor {
    /// Começa a ação; o resultado chega pelo canal (na hora, para as rápidas).
    fn start(&self, action: &Action) -> Receiver<Result<String, String>>;
    /// Mostra a janela no PC. `false` no canal = recusar ou cancelar.
    fn prompt(&self, prompt: &Prompt) -> (u64, Receiver<bool>);
    fn dismiss(&self, request: u64);
    fn power_plans(&self) -> Vec<PlanInfo>;
    fn processes(&self) -> Vec<ProcInfo>;
    fn countdown(&self) -> Duration {
        Duration::from_secs(30)
    }
    fn approval_wait(&self) -> Duration {
        Duration::from_secs(60)
    }
    /// Quanto esperar antes de responder "em andamento".
    fn job_wait(&self) -> Duration {
        Duration::from_millis(500)
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct LogEntry {
    pub ts: u64,
    pub device: String,
    pub action: String,
    pub detail: String,
    pub status: String,
    /// Pedidos iguais e seguidos viram uma linha só.
    pub count: u32,
}

#[derive(Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Settings {
    /// Servidor do Connect ligado pelo usuário. Nasce ligado (comportamento
    /// histórico); se o usuário desligar, a próxima abertura respeita isso.
    server_enabled: bool,
    remote_enabled: bool,
    levels: HashMap<String, Perm>,
    /// Celulares dispensados da aprovação no PC para reiniciar/desligar (padrão: ninguém).
    power_without_asking: HashSet<String>,
}

impl Default for Settings {
    fn default() -> Self {
        // O interruptor geral nasce ligado; quem trava é o nível de cada celular (Só leitura).
        Self { server_enabled: true, remote_enabled: true, levels: HashMap::new(), power_without_asking: HashSet::new() }
    }
}

#[derive(Default)]
struct Inner {
    settings: Settings,
    log: Vec<LogEntry>,
    recent: HashMap<String, Vec<Instant>>,
}

pub struct Control {
    dir: Option<PathBuf>,
    inner: Mutex<Inner>,
    danger: AtomicBool,
}

/// Texto assinado pelo celular em cada pedido. Os nonces da sessão impedem reaproveitar em outra.
pub fn signed_text(sn: &str, cn: &str, seq: u64, action: &str, args: &str) -> String {
    format!("K|{}|{}|{}|{}|{}", sn, cn, seq, action, args)
}

impl Control {
    /// `dir` = pasta de dados do app; `None` não grava nada (testes).
    pub fn new(dir: Option<&Path>) -> Self {
        let mut inner = Inner::default();
        if let Some(d) = dir {
            // Arquivo ausente ou estragado: volta ao padrão, em que nenhum celular controla.
            inner.settings = read_json(&d.join(PERMS_FILE)).unwrap_or_default();
            inner.log = read_json(&d.join(LOG_FILE)).unwrap_or_default();
        }
        Self { dir: dir.map(Path::to_path_buf), inner: Mutex::new(inner), danger: AtomicBool::new(false) }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn save<T: Serialize>(&self, file: &str, value: &T) {
        let Some(dir) = &self.dir else { return };
        let _ = std::fs::create_dir_all(dir);
        if let Ok(text) = serde_json::to_string(value) {
            let _ = crate::persistencia::write_atomic(&dir.join(file), text);
        }
    }

    /// O usuário deixou o servidor do Connect ligado? (Padrão: sim.)
    pub fn server_enabled(&self) -> bool {
        self.lock().settings.server_enabled
    }

    pub fn set_server_enabled(&self, enabled: bool) {
        let mut g = self.lock();
        g.settings.server_enabled = enabled;
        self.save(PERMS_FILE, &g.settings);
    }

    pub fn remote_enabled(&self) -> bool {
        self.lock().settings.remote_enabled
    }

    pub fn set_remote_enabled(&self, enabled: bool) {
        let mut g = self.lock();
        g.settings.remote_enabled = enabled;
        self.save(PERMS_FILE, &g.settings);
    }

    pub fn level(&self, pair_id: &str) -> Perm {
        self.lock().settings.levels.get(pair_id).copied().unwrap_or_default()
    }

    pub fn set_level(&self, pair_id: &str, level: Perm) {
        let mut g = self.lock();
        g.settings.levels.insert(pair_id.to_string(), level);
        self.save(PERMS_FILE, &g.settings);
    }

    pub fn ask_power(&self, pair_id: &str) -> bool {
        !self.lock().settings.power_without_asking.contains(pair_id)
    }

    pub fn set_ask_power(&self, pair_id: &str, ask: bool) {
        let mut g = self.lock();
        if ask {
            g.settings.power_without_asking.remove(pair_id);
        } else {
            g.settings.power_without_asking.insert(pair_id.to_string());
        }
        self.save(PERMS_FILE, &g.settings);
    }

    pub fn forget(&self, pair_id: &str) {
        let mut g = self.lock();
        g.settings.levels.remove(pair_id);
        g.settings.power_without_asking.remove(pair_id);
        g.recent.remove(pair_id);
        self.save(PERMS_FILE, &g.settings);
    }

    fn allows(&self, pair_id: &str, min: Perm) -> bool {
        self.remote_enabled() && self.level(pair_id) >= min
    }

    /// Grupos de botões que o celular pode mostrar.
    pub fn caps(&self, pair_id: &str) -> Vec<&'static str> {
        let mut caps = Vec::new();
        if self.allows(pair_id, Perm::Basic) {
            caps.extend(["volume", "media", "lock", "gamer", "power_plan"]);
        }
        if self.allows(pair_id, Perm::Full) {
            caps.extend(["sleep", "restart", "shutdown", "clean", "process"]);
        }
        caps
    }

    /// Mais recente primeiro.
    pub fn log(&self) -> Vec<LogEntry> {
        self.lock().log.clone()
    }

    pub fn clear_log(&self) {
        let mut g = self.lock();
        g.log.clear();
        self.save(LOG_FILE, &g.log);
    }

    fn record(&self, device: &str, action: &str, detail: &str, status: &str) {
        let mut g = self.lock();
        let ts = now_ms();
        match g.log.first_mut() {
            Some(e) if e.device == device && e.action == action && e.detail == detail && e.status == status => {
                e.count = e.count.saturating_add(1);
                e.ts = ts;
            }
            _ => {
                let entry = LogEntry {
                    ts,
                    device: device.into(),
                    action: action.into(),
                    detail: detail.into(),
                    status: status.into(),
                    count: 1,
                };
                g.log.insert(0, entry);
                g.log.truncate(MAX_LOG);
            }
        }
        self.save(LOG_FILE, &g.log);
    }

    /// Reserva uma vaga no teto por minuto deste celular.
    fn take_slot(&self, pair_id: &str, now: Instant) -> bool {
        let mut g = self.lock();
        let times = g.recent.entry(pair_id.to_string()).or_default();
        times.retain(|t| now.saturating_duration_since(*t) < WINDOW);
        if times.len() >= MAX_PER_WINDOW {
            return false;
        }
        times.push(now);
        true
    }
}

/// Resposta `cmd_res`.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Reply {
    pub id: String,
    pub status: &'static str,
    pub msg: String,
    /// Segundos da contagem, quando houver.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub secs: Option<u64>,
}

fn reply(id: &str, status: &'static str, msg: impl Into<String>) -> Reply {
    Reply { id: id.into(), status, msg: msg.into(), secs: None }
}

enum Stage {
    Approval { request: u64, rx: Receiver<bool>, deadline: Instant },
    Countdown { request: u64, rx: Receiver<bool>, deadline: Instant },
    Running(Receiver<Result<String, String>>),
}

struct Pending {
    id: String,
    action: Action,
    stage: Stage,
}

/// Comandos de UMA conexão. Se ela cair, o que ainda não começou é cancelado.
/// A assinatura de cada pedido já tem de ter sido conferida por quem chama.
pub struct Commander<'a> {
    control: &'a Control,
    exec: &'a dyn Executor,
    pair_id: &'a str,
    device: &'a str,
    pending: Option<Pending>,
    listed: Vec<ProcInfo>,
}

impl<'a> Commander<'a> {
    pub fn new(control: &'a Control, exec: &'a dyn Executor, pair_id: &'a str, device: &'a str) -> Self {
        Self { control, exec, pair_id, device, pending: None, listed: Vec::new() }
    }

    pub fn power_plans(&self) -> Vec<PlanInfo> {
        if !self.control.allows(self.pair_id, Perm::Basic) {
            return Vec::new();
        }
        self.exec.power_plans()
    }

    /// Lista os programas e guarda: só o que está nela pode ser encerrado.
    pub fn processes(&mut self) -> Vec<ProcInfo> {
        self.listed = if self.control.allows(self.pair_id, Perm::Full) { self.exec.processes() } else { Vec::new() };
        self.listed.clone()
    }

    /// Confere permissão, teto por minuto e argumentos. `Err` = motivo da recusa.
    fn authorize(&self, name: &str, args: &str, now: Instant) -> Result<Action, &'static str> {
        if !self.control.remote_enabled() {
            return Err("Controle remoto desligado no PC.");
        }
        let mut action = Action::parse(name, args).ok_or("Ação desconhecida.")?;
        if self.control.level(self.pair_id) < action.min_perm() {
            return Err("O nível deste celular não permite. Mude no PC.");
        }
        if !self.control.take_slot(self.pair_id, now) {
            return Err("Muitos comandos. Aguarde um instante.");
        }
        match &mut action {
            Action::PowerPlan(guid) if !self.exec.power_plans().iter().any(|p| p.guid == *guid) => {
                return Err("Plano de energia não encontrado.");
            }
            Action::Kill { pid, name } => {
                let found = self.listed.iter().find(|p| p.pid == *pid).ok_or("Atualize a lista de programas.")?;
                if found.protected {
                    return Err("Este programa é protegido.");
                }
                *name = found.name.clone();
            }
            _ => {}
        }
        if action.needs_slot() && self.pending.is_some() {
            return Err("Já há uma ação em andamento.");
        }
        if action.dangerous() && self.control.danger.swap(true, Ordering::SeqCst) {
            return Err("O PC já está tratando outro pedido importante.");
        }
        Ok(action)
    }

    pub fn request(&mut self, id: &str, name: &str, args: &str, now: Instant) -> Reply {
        let action = match self.authorize(name, args, now) {
            Ok(a) => a,
            Err(why) => {
                // Texto desconhecido vindo do celular não entra no registro.
                let label = Action::parse(name, args).map_or("desconhecida", |a| a.code());
                self.control.record(self.device, label, "", "denied");
                return reply(id, "denied", why);
            }
        };
        let ask = match action {
            Action::Kill { .. } => true,
            Action::Restart | Action::Shutdown => self.control.ask_power(self.pair_id),
            _ => false,
        };
        if ask {
            let wait = self.exec.approval_wait();
            let (request, rx) = self.prompt(PromptKind::Approval, &action, wait);
            let stage = Stage::Approval { request, rx, deadline: now + wait };
            self.pending = Some(Pending { id: id.into(), action, stage });
            return reply(id, "needs_approval", "Confirme na tela do PC.");
        }
        self.proceed(id.into(), action, now)
    }

    fn prompt(&self, kind: PromptKind, action: &Action, wait: Duration) -> (u64, Receiver<bool>) {
        let prompt = Prompt { kind, device: self.device.into(), title: action.title(), secs: wait.as_secs() };
        self.exec.prompt(&prompt)
    }

    /// Já confirmado: abre a contagem (reiniciar/desligar) ou executa.
    fn proceed(&mut self, id: String, action: Action, now: Instant) -> Reply {
        if action.has_countdown() {
            let wait = self.exec.countdown();
            let (request, rx) = self.prompt(PromptKind::Countdown, &action, wait);
            let stage = Stage::Countdown { request, rx, deadline: now + wait };
            let mut answer = reply(&id, "pending", format!("{} em {} s.", action.title(), wait.as_secs()));
            answer.secs = Some(wait.as_secs());
            self.pending = Some(Pending { id, action, stage });
            return answer;
        }
        self.run(id, action)
    }

    fn run(&mut self, id: String, action: Action) -> Reply {
        let rx = self.exec.start(&action);
        match rx.recv_timeout(self.exec.job_wait()) {
            Ok(Ok(msg)) => self.finish(&id, &action, "ok", msg),
            Ok(Err(e)) => self.finish(&id, &action, "error", e),
            Err(RecvTimeoutError::Disconnected) => self.finish(&id, &action, "error", "A ação falhou no PC."),
            Err(RecvTimeoutError::Timeout) => {
                let answer = reply(&id, "pending", "Em andamento no PC.");
                self.pending = Some(Pending { id, action, stage: Stage::Running(rx) });
                answer
            }
        }
    }

    /// Fim de um pedido: libera a vaga das perigosas e registra.
    fn finish(&mut self, id: &str, action: &Action, status: &'static str, msg: impl Into<String>) -> Reply {
        if action.dangerous() {
            self.control.danger.store(false, Ordering::SeqCst);
        }
        self.control.record(self.device, action.code(), action.detail(), status);
        reply(id, status, msg)
    }

    /// Chamado a cada volta da sessão: devolve a resposta quando algo pendente mudar.
    pub fn tick(&mut self, now: Instant) -> Option<Reply> {
        let Pending { id, action, stage } = self.pending.take()?;
        let allowed = self.control.allows(self.pair_id, action.min_perm());
        match stage {
            Stage::Approval { request, rx, deadline } => {
                let end = match rx.try_recv() {
                    _ if !allowed => Some(("cancelled", "O PC bloqueou os comandos deste celular.")),
                    Ok(true) => {
                        self.exec.dismiss(request);
                        return Some(self.proceed(id, action, now));
                    }
                    Ok(false) => Some(("denied", "Recusado no PC.")),
                    Err(TryRecvError::Disconnected) => Some(("cancelled", "A janela do PC foi fechada.")),
                    Err(TryRecvError::Empty) if now >= deadline => Some(("cancelled", "Ninguém respondeu no PC.")),
                    Err(TryRecvError::Empty) => None,
                };
                match end {
                    Some((status, msg)) => {
                        self.exec.dismiss(request);
                        Some(self.finish(&id, &action, status, msg))
                    }
                    None => {
                        self.pending = Some(Pending { id, action, stage: Stage::Approval { request, rx, deadline } });
                        None
                    }
                }
            }
            Stage::Countdown { request, rx, deadline } => {
                let stop = match rx.try_recv() {
                    _ if !allowed => Some("O PC bloqueou os comandos deste celular."),
                    Ok(false) | Err(TryRecvError::Disconnected) => Some("Cancelado no PC."),
                    _ => None,
                };
                if let Some(msg) = stop {
                    self.exec.dismiss(request);
                    return Some(self.finish(&id, &action, "cancelled", msg));
                }
                if now >= deadline {
                    self.exec.dismiss(request);
                    return Some(self.run(id, action));
                }
                self.pending = Some(Pending { id, action, stage: Stage::Countdown { request, rx, deadline } });
                None
            }
            Stage::Running(rx) => match rx.try_recv() {
                Ok(Ok(msg)) => Some(self.finish(&id, &action, "ok", msg)),
                Ok(Err(e)) => Some(self.finish(&id, &action, "error", e)),
                Err(TryRecvError::Disconnected) => Some(self.finish(&id, &action, "error", "A ação falhou no PC.")),
                Err(TryRecvError::Empty) => {
                    self.pending = Some(Pending { id, action, stage: Stage::Running(rx) });
                    None
                }
            },
        }
    }

    /// Só dá para desistir do que ainda não começou.
    pub fn cancel(&mut self, id: &str) -> Option<Reply> {
        let pending = self.pending.take_if(|p| p.id == id && !matches!(p.stage, Stage::Running(_)))?;
        if let Stage::Approval { request, .. } | Stage::Countdown { request, .. } = pending.stage {
            self.exec.dismiss(request);
        }
        Some(self.finish(&pending.id, &pending.action, "cancelled", "Cancelado pelo celular."))
    }
}

impl Drop for Commander<'_> {
    /// Conexão caiu: o que esperava confirmação ou contagem não acontece.
    fn drop(&mut self) {
        let Some(Pending { id, action, stage }) = self.pending.take() else { return };
        match stage {
            Stage::Approval { request, .. } | Stage::Countdown { request, .. } => {
                self.exec.dismiss(request);
                self.finish(&id, &action, "cancelled", "");
            }
            // Já começou no PC: não há como desfazer.
            Stage::Running(_) => {
                self.finish(&id, &action, "pending", "");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Sender};

    #[derive(Default)]
    struct Fake {
        done: Mutex<Vec<Action>>,
        prompts: Mutex<Vec<(Prompt, Sender<bool>)>>,
        dismissed: Mutex<Vec<u64>>,
        fail: bool,
        /// Quando ligado, a ação só termina quando o teste mandar o resultado.
        slow: bool,
        jobs: Mutex<Vec<Sender<Result<String, String>>>>,
    }
    impl Executor for Fake {
        fn start(&self, action: &Action) -> Receiver<Result<String, String>> {
            self.done.lock().unwrap().push(action.clone());
            let (tx, rx) = channel();
            if self.slow {
                self.jobs.lock().unwrap().push(tx);
            } else {
                tx.send(if self.fail { Err("falhou".into()) } else { Ok(String::new()) }).unwrap();
            }
            rx
        }
        fn prompt(&self, p: &Prompt) -> (u64, Receiver<bool>) {
            let (tx, rx) = channel();
            let mut g = self.prompts.lock().unwrap();
            g.push((p.clone(), tx));
            (g.len() as u64, rx)
        }
        fn dismiss(&self, request: u64) {
            self.dismissed.lock().unwrap().push(request);
        }
        fn power_plans(&self) -> Vec<PlanInfo> {
            vec![PlanInfo { guid: "g-1".into(), name: "Equilibrado".into(), active: true }]
        }
        fn processes(&self) -> Vec<ProcInfo> {
            let p = |pid, name: &str, protected| ProcInfo { pid, name: name.into(), cpu: 1.0, mem_bytes: 10, protected };
            vec![p(100, "chrome.exe", false), p(200, "lsass.exe", true)]
        }
        fn job_wait(&self) -> Duration {
            Duration::from_millis(5)
        }
    }

    impl Fake {
        fn answer(&self, i: usize, allow: bool) {
            self.prompts.lock().unwrap()[i].1.send(allow).unwrap();
        }
        fn kind(&self, i: usize) -> PromptKind {
            self.prompts.lock().unwrap()[i].0.kind
        }
        fn done(&self) -> Vec<Action> {
            self.done.lock().unwrap().clone()
        }
    }

    fn secs(t0: Instant, s: u64) -> Instant {
        t0 + Duration::from_secs(s)
    }

    fn control(level: Perm) -> Control {
        let c = Control::new(None);
        c.set_level("a", level);
        c
    }

    const BASIC: [(&str, &str); 10] = [
        ("volume.up", ""), ("volume.down", ""), ("volume.mute", ""), ("media.play", ""), ("media.next", ""),
        ("media.prev", ""), ("lock", ""), ("gamer.on", ""), ("gamer.off", ""), ("power.plan", "g-1"),
    ];
    const FULL: [&str; 5] = ["sleep", "restart", "shutdown", "clean.run", "process.kill"];

    #[test]
    fn matriz_de_permissoes() {
        for (level, basic_ok, full_ok) in [(Perm::Read, false, false), (Perm::Basic, true, false), (Perm::Full, true, true)] {
            let (c, fake, t0) = (control(level), Fake::default(), Instant::now());
            let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
            for (i, (name, args)) in BASIC.iter().enumerate() {
                let r = cmd.request("1", name, args, secs(t0, i as u64 * 2));
                assert_eq!(r.status == "ok", basic_ok, "{level:?} {name}: {r:?}");
            }
            // Do Completo, só "suspender" e "limpeza" começam direto.
            let r = cmd.request("2", "sleep", "", secs(t0, 40));
            assert_eq!(r.status == "ok", full_ok, "{level:?} sleep");
            let r = cmd.request("3", "clean.run", "", secs(t0, 42));
            assert_eq!(r.status == "ok", full_ok, "{level:?} clean");
            if !full_ok {
                for (i, name) in FULL.iter().enumerate() {
                    let r = cmd.request("4", name, "100", secs(t0, 50 + i as u64 * 2));
                    assert_eq!(r.status, "denied", "{level:?} {name}");
                }
                assert!(fake.prompts.lock().unwrap().is_empty());
            }
        }
    }

    #[test]
    fn caps_por_nivel_e_interruptor_geral() {
        let c = control(Perm::Read);
        assert!(c.caps("a").is_empty());
        c.set_level("a", Perm::Basic);
        assert_eq!(c.caps("a"), vec!["volume", "media", "lock", "gamer", "power_plan"]);
        c.set_level("a", Perm::Full);
        assert_eq!(c.caps("a").len(), 10);
        c.set_remote_enabled(false);
        assert!(c.caps("a").is_empty());
        let fake = Fake::default();
        let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
        assert_eq!(cmd.request("1", "lock", "", Instant::now()).status, "denied");
        assert!(cmd.processes().is_empty() && cmd.power_plans().is_empty());
        assert!(fake.done().is_empty());
    }

    #[test]
    fn desligar_pede_aprovacao_conta_30s_e_so_entao_executa() {
        let (c, fake, t0) = (control(Perm::Full), Fake::default(), Instant::now());
        let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
        assert_eq!(cmd.request("1", "shutdown", "", t0).status, "needs_approval");
        assert_eq!(fake.kind(0), PromptKind::Approval);
        assert!(cmd.tick(secs(t0, 1)).is_none() && fake.done().is_empty());
        fake.answer(0, true);
        let r = cmd.tick(secs(t0, 2)).unwrap();
        assert_eq!((r.status, r.secs), ("pending", Some(30)));
        assert_eq!(fake.kind(1), PromptKind::Countdown);
        assert!(cmd.tick(secs(t0, 31)).is_none() && fake.done().is_empty());
        assert_eq!(cmd.tick(secs(t0, 32)).unwrap().status, "ok");
        assert_eq!(fake.done(), vec![Action::Shutdown]);
        assert_eq!(*fake.dismissed.lock().unwrap(), vec![1, 2]);
        assert_eq!(c.log()[0].status, "ok");
    }

    #[test]
    fn sem_aprovacao_configurada_vai_direto_para_a_contagem() {
        let (c, fake, t0) = (control(Perm::Full), Fake::default(), Instant::now());
        assert!(c.ask_power("a"));
        c.set_ask_power("a", false);
        let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
        assert_eq!(cmd.request("1", "restart", "", t0).status, "pending");
        assert_eq!(fake.kind(0), PromptKind::Countdown);
        assert!(fake.done().is_empty());
    }

    /// Todo jeito de desistir antes do fim: nada é executado.
    #[test]
    fn recusa_cancelamento_prazo_e_bloqueio_nao_executam() {
        let t0 = Instant::now();
        let case = |what: &str, act: &dyn Fn(&Control, &Fake, &mut Commander) -> Option<Reply>, status: &str| {
            let (c, fake) = (control(Perm::Full), Fake::default());
            c.set_ask_power("a", what != "contagem");
            let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
            cmd.request("1", "restart", "", t0);
            let r = act(&c, &fake, &mut cmd).unwrap_or_else(|| panic!("{what}: sem resposta"));
            assert_eq!(r.status, status, "{what}");
            assert!(cmd.tick(secs(t0, 300)).is_none(), "{what}");
            assert!(fake.done().is_empty(), "{what}");
            assert_eq!(c.log()[0].status, status, "{what}");
        };
        case("recusa", &|_, f, cmd| { f.answer(0, false); cmd.tick(secs(t0, 1)) }, "denied");
        case("sem resposta", &|_, _, cmd| cmd.tick(secs(t0, 61)), "cancelled");
        case("contagem", &|_, f, cmd| { f.answer(0, false); cmd.tick(secs(t0, 1)) }, "cancelled");
        case("celular cancela", &|_, _, cmd| cmd.cancel("1"), "cancelled");
        case("rebaixado", &|c, _, cmd| { c.set_level("a", Perm::Basic); cmd.tick(secs(t0, 1)) }, "cancelled");
        case("interruptor", &|c, _, cmd| { c.set_remote_enabled(false); cmd.tick(secs(t0, 1)) }, "cancelled");
    }

    #[test]
    fn conexao_que_cai_cancela_a_contagem_e_libera_a_vaga() {
        let (c, fake, t0) = (control(Perm::Full), Fake::default(), Instant::now());
        c.set_ask_power("a", false);
        {
            let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
            cmd.request("1", "shutdown", "", t0);
        }
        assert_eq!(*fake.dismissed.lock().unwrap(), vec![1]);
        assert!(fake.done().is_empty());
        assert_eq!(c.log()[0].status, "cancelled");
        let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
        assert_eq!(cmd.request("2", "shutdown", "", secs(t0, 5)).status, "pending");
    }

    #[test]
    fn so_uma_acao_perigosa_por_vez_no_pc() {
        let (c, fake, t0) = (control(Perm::Full), Fake::default(), Instant::now());
        c.set_level("b", Perm::Full);
        let mut first = Commander::new(&c, &fake, "a", "Pixel");
        let mut second = Commander::new(&c, &fake, "b", "Tablet");
        assert_eq!(first.request("1", "restart", "", t0).status, "needs_approval");
        assert_eq!(second.request("2", "shutdown", "", t0).status, "denied");
        // Volume continua funcionando enquanto isso.
        assert_eq!(first.request("3", "volume.up", "", secs(t0, 2)).status, "ok");
        assert_eq!(first.cancel("outro"), None);
        assert_eq!(first.cancel("1").unwrap().status, "cancelled");
        assert_eq!(second.request("4", "shutdown", "", secs(t0, 3)).status, "needs_approval");
    }

    #[test]
    fn encerrar_so_o_que_o_pc_listou_nunca_o_protegido() {
        let (c, fake, t0) = (control(Perm::Full), Fake::default(), Instant::now());
        let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
        assert_eq!(cmd.request("1", "process.kill", "100", t0).status, "denied", "antes de listar");
        assert_eq!(cmd.processes().len(), 2);
        assert_eq!(cmd.request("2", "process.kill", "999", secs(t0, 2)).status, "denied");
        assert_eq!(cmd.request("3", "process.kill", "200", secs(t0, 4)).status, "denied");
        assert_eq!(cmd.request("4", "process.kill", "100", secs(t0, 6)).status, "needs_approval");
        assert!(fake.prompts.lock().unwrap()[0].0.title.contains("chrome.exe"));
        fake.answer(0, true);
        assert_eq!(cmd.tick(secs(t0, 7)).unwrap().status, "ok");
        assert_eq!(fake.done(), vec![Action::Kill { pid: 100, name: "chrome.exe".into() }]);
        assert_eq!(c.log()[0].detail, "chrome.exe");
    }

    #[test]
    fn plano_de_energia_precisa_existir() {
        let (c, fake) = (control(Perm::Basic), Fake::default());
        let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
        assert_eq!(cmd.power_plans().len(), 1);
        assert_eq!(cmd.request("1", "power.plan", "inventado", Instant::now()).status, "denied");
        assert!(fake.done().is_empty());
    }

    #[test]
    fn acao_demorada_responde_em_andamento_e_depois_o_resultado() {
        let (c, t0) = (control(Perm::Full), Instant::now());
        let fake = Fake { slow: true, ..Fake::default() };
        let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
        assert_eq!(cmd.request("1", "clean.run", "", t0).status, "pending");
        assert_eq!(cmd.request("2", "gamer.on", "", secs(t0, 2)).status, "denied");
        assert!(cmd.tick(secs(t0, 3)).is_none());
        fake.jobs.lock().unwrap()[0].send(Ok("120 MB liberados.".into())).unwrap();
        let r = cmd.tick(secs(t0, 4)).unwrap();
        assert_eq!((r.id.as_str(), r.status, r.msg.as_str()), ("1", "ok", "120 MB liberados."));
    }

    #[test]
    fn falha_do_windows_vira_status_error() {
        let c = control(Perm::Basic);
        let fake = Fake { fail: true, ..Fake::default() };
        let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
        let r = cmd.request("1", "lock", "", Instant::now());
        assert_eq!((r.status, r.msg.as_str()), ("error", "falhou"));
        assert_eq!(c.log()[0].status, "error");
    }

    #[test]
    fn acao_desconhecida_nao_leva_o_texto_para_o_registro() {
        let (c, fake) = (control(Perm::Full), Fake::default());
        let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
        assert_eq!(cmd.request("1", "format <c>", "", Instant::now()).status, "denied");
        assert_eq!(c.log()[0].action, "desconhecida");
    }

    #[test]
    fn toques_seguidos_passam_e_so_o_disparo_automatico_e_barrado() {
        let (c, fake, t0) = (control(Perm::Basic), Fake::default(), Instant::now());
        c.set_level("b", Perm::Basic);
        let mut a = Commander::new(&c, &fake, "a", "Pixel");
        let mut b = Commander::new(&c, &fake, "b", "Outro");
        // Apertar o volume várias vezes seguidas não pode ser recusado.
        for i in 0..MAX_PER_WINDOW as u64 {
            let at = t0 + Duration::from_millis(i * 50);
            assert_eq!(a.request("1", "volume.up", "", at).status, "ok", "{i}");
        }
        assert_eq!(a.request("1", "volume.up", "", secs(t0, 30)).status, "denied");
        // O teto é por celular e libera depois de um minuto.
        assert_eq!(b.request("1", "volume.up", "", secs(t0, 30)).status, "ok");
        assert_eq!(a.request("1", "volume.up", "", secs(t0, 90)).status, "ok");
        assert!(MAX_PER_WINDOW >= 300);
    }

    #[test]
    fn registro_junta_repetidos_guarda_cem_e_pode_ser_limpo() {
        let (c, fake, t0) = (control(Perm::Basic), Fake::default(), Instant::now());
        let mut cmd = Commander::new(&c, &fake, "a", "Pixel");
        cmd.request("1", "volume.up", "", t0);
        cmd.request("2", "volume.up", "", secs(t0, 2));
        assert_eq!((c.log().len(), c.log()[0].count), (1, 2));
        for i in 0..120u64 {
            let name = if i % 2 == 0 { "media.next" } else { "media.prev" };
            cmd.request("3", name, "", secs(t0, 100 + i * 5));
        }
        assert_eq!(c.log().len(), MAX_LOG);
        assert_eq!(c.log()[0].action, "media.prev");
        c.clear_log();
        assert!(c.log().is_empty());
    }

    #[test]
    fn escolhas_e_registro_sobrevivem_ao_reinicio() {
        let dir = std::env::temp_dir().join(format!("wr_connect_cmd_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        {
            let c = Control::new(Some(&dir));
            c.set_level("a", Perm::Basic);
            c.set_ask_power("a", false);
            let fake = Fake::default();
            Commander::new(&c, &fake, "a", "Pixel").request("1", "lock", "", Instant::now());
            c.set_remote_enabled(false);
        }
        let c = Control::new(Some(&dir));
        assert_eq!(c.level("a"), Perm::Basic);
        assert!(!c.ask_power("a") && !c.remote_enabled());
        assert_eq!(c.log().len(), 1);
        c.forget("a");
        assert!(c.ask_power("a"));
        assert_eq!(c.level("a"), Perm::Read);
        // Arquivo estragado = ninguém controla.
        std::fs::write(dir.join(PERMS_FILE), "{ isto não é json").unwrap();
        assert_eq!(Control::new(Some(&dir)).level("a"), Perm::Read);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn servidor_desligado_continua_desligado_ao_reabrir() {
        let dir = std::env::temp_dir().join(format!("wr_connect_server_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        // Sem arquivo (quem nunca mexeu): nasce ligado, como sempre foi.
        assert!(Control::new(Some(&dir)).server_enabled());
        // Arquivo antigo, sem o campo novo: continua ligado.
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(PERMS_FILE), "{\"remoteEnabled\":true}").unwrap();
        assert!(Control::new(Some(&dir)).server_enabled());
        // Desligou: a próxima abertura respeita.
        Control::new(Some(&dir)).set_server_enabled(false);
        assert!(!Control::new(Some(&dir)).server_enabled());
        // Ligou de novo: volta a iniciar sozinho.
        Control::new(Some(&dir)).set_server_enabled(true);
        assert!(Control::new(Some(&dir)).server_enabled());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn lista_protegida() {
        for name in ["lsass.exe", "MsMpEng.exe", "vgc.exe", "Whale Rocket Suite.exe", "explorer.exe"] {
            assert!(is_protected(name, 500, 10, 20), "{name}");
        }
        assert!(is_protected("qualquer.exe", 4, 10, 20));
        assert!(is_protected("qualquer.exe", 10, 10, 20), "o próprio app");
        assert!(is_protected("jogo.exe", 20, 10, 20), "primeiro plano");
        assert!(!is_protected("chrome.exe", 500, 10, 20));
    }
}
