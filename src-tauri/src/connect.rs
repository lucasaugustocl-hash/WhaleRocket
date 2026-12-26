//! WR Connect — servidor local para o app Android "Whale Connect".
//!
//! Leitura (e, se o PC permitir, poucos comandos: ver `connect_cmd.rs`): envia números de desempenho (CPU, GPU, RAM, discos...) ao celular
//! pareado, pela rede local, via WebSocket sobre TLS 1.3 com certificado próprio fixado
//! pelo celular (impressão digital recebida no QR). Protocolo: `connect/PROTOCOLO.md`.
//!
//! Nunca registra chaves, códigos nem dados em log, evento ou erro.

use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{Emitter, Manager};
use tungstenite::protocol::WebSocketConfig;
use tungstenite::Message;

use crate::cofre_bridge::{dpapi_protect, dpapi_unprotect, mac_b64, mac_verify, now_ms, random_bytes, Bridge};
use crate::connect_cmd::{
    is_protected, signed_text, Action, Commander, Control, Executor, LogEntry, Perm, PlanInfo, ProcInfo, Prompt,
};

pub const DEFAULT_PORT: u16 = 47653;
/// Versão do pareamento (QR e `paired`). O app só aceita esta.
const PROTO: u32 = 1;
/// Versão anunciada no `ready`: acrescenta o canal de comandos.
const CMD_PROTO: u32 = 2;
const MAX_SESSIONS: usize = 4; // app, serviço em segundo plano e botões do widget
const MAX_MESSAGE: usize = 64 * 1024;
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const POLL_TICK: Duration = Duration::from_millis(200);
const APPROVAL_WAIT: Duration = Duration::from_secs(60);
const MIN_INTERVAL_MS: u64 = 1000;
const MAX_INTERVAL_MS: u64 = 5000;
const DEFAULT_INTERVAL_MS: u64 = 2000;
const ALERT_COOLDOWN: Duration = Duration::from_secs(300);
const TEMP_CPU_ALERT_C: f64 = 90.0;
const TEMP_GPU_ALERT_C: f64 = 85.0;
const FIREWALL_RULE: &str = "Whale Connect";

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/* ============================================================================
 * Funções puras (testáveis)
 * ========================================================================== */

/// Só aceitamos clientes da rede privada, do próprio PC ou de endereço local de enlace.
pub fn is_allowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_allowed_ip(IpAddr::V4(v4));
            }
            let seg0 = v6.segments()[0];
            v6.is_loopback() || (seg0 & 0xfe00) == 0xfc00 || (seg0 & 0xffc0) == 0xfe80
        }
    }
}

/// Codifica para a URL do QR (letras, números e `-_.~` ficam; o resto vira %XX).
fn pct_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

pub fn fingerprint_of(cert_der: &[u8]) -> String {
    hex(&Sha256::digest(cert_der))
}

fn num(v: &Value, path: &[&str]) -> Option<f64> {
    let mut cur = v;
    for p in path {
        cur = cur.get(*p)?;
    }
    cur.as_f64()
}

fn text(v: &Value, key: &str) -> Value {
    v.get(key).cloned().unwrap_or(Value::Null)
}

/// Monta a mensagem `snapshot` do protocolo a partir das leituras do app.
/// Campos indisponíveis ficam `null`. Entradas no formato (camelCase) dos comandos do app.
pub fn snapshot_from(overview: &Value, thermal: &Value, battery: &Value) -> Value {
    let gpu_thermal = thermal.get("gpus").and_then(|g| g.get(0));
    let gpu_name = overview.get("gpuName").cloned().unwrap_or(Value::Null);
    let has_gpu = !gpu_name.is_null() || overview.get("gpuUsagePercent").map_or(false, |v| !v.is_null());

    let disks: Vec<Value> = overview
        .get("disks")
        .and_then(|d| d.as_array())
        .map(|list| {
            list.iter()
                .enumerate()
                .map(|(i, d)| {
                    let temp = thermal
                        .get("disks")
                        .and_then(|t| t.get(i))
                        .and_then(|t| t.get("valueC"))
                        .cloned()
                        .unwrap_or(Value::Null);
                    json!({
                        "mount": text(d, "mountPoint"),
                        "usage": text(d, "usagePercent"),
                        "freeBytes": text(d, "availableBytes"),
                        "totalBytes": text(d, "totalBytes"),
                        "tempC": temp,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let has_battery = battery.get("hasBattery").and_then(|v| v.as_bool()).unwrap_or(false);

    json!({
        "host": {
            "name": text(overview, "hostname"),
            "os": format!(
                "{} {}",
                overview.get("osName").and_then(|v| v.as_str()).unwrap_or(""),
                overview.get("osVersion").and_then(|v| v.as_str()).unwrap_or("")
            ).trim(),
            "uptime": text(overview, "uptimeSeconds"),
        },
        "cpu": {
            "name": text(overview, "cpuBrand"),
            "usage": text(overview, "cpuUsagePercent"),
            "clockMhz": text(overview, "cpuClockMhz"),
            "tempC": text(thermal, "cpuPackageC"),
            "cores": text(overview, "cpuCores"),
        },
        "gpu": if has_gpu { json!({
            "name": gpu_name,
            "usage": text(overview, "gpuUsagePercent"),
            "vramUsedMb": text(overview, "gpuMemoryUsedMb"),
            "vramTotalMb": text(overview, "gpuMemoryTotalMb"),
            "tempC": gpu_thermal.map(|g| text(g, "coreTempC")).unwrap_or(Value::Null),
            "clockMhz": text(overview, "gpuClockMhz"),
        }) } else { Value::Null },
        "ram": {
            "usage": text(overview, "memoryUsagePercent"),
            "usedBytes": text(overview, "usedMemoryBytes"),
            "totalBytes": text(overview, "totalMemoryBytes"),
        },
        "disks": disks,
        "net": {
            "rx": text(overview, "netRxBytesPerSec"),
            "tx": text(overview, "netTxBytesPerSec"),
        },
        "gaming": Value::Null,
        "processes": top_processes(overview),
        "score": Value::Null,
        "battery": if has_battery { json!({
            "percent": text(battery, "percent"),
            "charging": text(battery, "charging"),
        }) } else { Value::Null },
    })
}

/// Até 5 processos que mais pesam: só nome, CPU e memória (nunca PID, caminho ou linha de comando).
fn top_processes(overview: &Value) -> Value {
    let list: Vec<Value> = overview
        .get("topProcesses")
        .and_then(|p| p.as_array())
        .map(|items| {
            items
                .iter()
                .take(5)
                .filter_map(|p| {
                    let name = p.get("name").and_then(|n| n.as_str())?;
                    Some(json!({
                        "name": name.chars().take(60).collect::<String>(),
                        "cpu": text(p, "cpuPercent"),
                        "memBytes": text(p, "memoryBytes"),
                    }))
                })
                .collect()
        })
        .unwrap_or_default();
    Value::Array(list)
}

/// Bloco `gaming` do snapshot. `null` quando não há sessão de jogo ativa.
/// Entradas no formato (camelCase) de `get_gaming_session_status` e `get_gaming_fps_snapshot`.
pub fn gaming_block(session: &Value, fps: &Value) -> Value {
    if !session.get("active").and_then(|v| v.as_bool()).unwrap_or(false) {
        return Value::Null;
    }
    let history: Vec<Value> = fps
        .get("frametimeHistory")
        .and_then(|h| h.as_array())
        .map(|h| {
            let start = h.len().saturating_sub(60);
            h[start..]
                .iter()
                .filter_map(|v| v.as_f64())
                .map(|v| json!((v * 10.0).round() / 10.0))
                .collect()
        })
        .unwrap_or_default();
    json!({
        "game": text(session, "activeGameName"),
        "startedAt": text(session, "startedAtEpochMs"),
        "fps": text(fps, "fps"),
        "avgFps": text(fps, "avgFps"),
        "low1": text(fps, "onePctLow"),
        "frametimeMs": text(fps, "frametimeMs"),
        "frametimes": history,
        "peakCpuTempC": text(session, "peakCpuTemp"),
        "peakGpuTempC": text(session, "peakGpuTemp"),
        "ramFreedMb": text(session, "ramFreedMb"),
    })
}

/// Ficha resumida do PC (mensagem `hardware`). Sem números de série, MAC nem identificadores.
pub fn hardware_block(specs: &Value) -> Value {
    let list = |key: &str| specs.get(key).and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let ram_modules = list("ramModules");
    let ram_total: u64 = ram_modules.iter().filter_map(|m| m.get("capacityBytes").and_then(|v| v.as_u64())).sum();
    let first_ram = ram_modules.first();
    let cpu = specs.get("cpu").cloned().unwrap_or(Value::Null);
    let board = specs.get("motherboard").cloned().unwrap_or(Value::Null);
    json!({
        "cpu": {
            "name": text(&cpu, "name"),
            "cores": text(&cpu, "cores"),
            "threads": text(&cpu, "logicalProcessors"),
            "maxClockMhz": text(&cpu, "maxClockMhz"),
            "socket": text(&cpu, "socket"),
            "l3CacheKb": text(&cpu, "l3CacheKb"),
        },
        "gpus": list("gpus").iter().map(|g| json!({
            "name": text(g, "name"),
            "vramBytes": text(g, "vramBytes"),
            "driver": text(g, "driverVersion"),
        })).collect::<Vec<_>>(),
        "ram": {
            "totalBytes": ram_total,
            "modules": ram_modules.len(),
            "type": first_ram.map(|m| text(m, "memoryType")).unwrap_or(Value::Null),
            "speedMhz": first_ram.map(|m| text(m, "speedMhz")).unwrap_or(Value::Null),
        },
        "board": {
            "manufacturer": text(&board, "manufacturer"),
            "product": text(&board, "product"),
            "bios": text(&board, "biosVersion"),
        },
        "os": { "caption": text(&board, "osCaption"), "build": text(&board, "osBuild") },
        "disks": list("disks").iter().map(|d| json!({
            "model": text(d, "model"),
            "type": text(d, "mediaType"),
            "bus": text(d, "busType"),
            "sizeBytes": text(d, "sizeBytes"),
            "health": text(d, "healthStatus"),
        })).collect::<Vec<_>>(),
        "monitors": list("monitors").iter().map(|m| json!({
            "name": text(m, "name"),
            "resolution": text(m, "resolution"),
            "refreshHz": text(m, "refreshRateHz"),
            "primary": text(m, "isPrimary"),
        })).collect::<Vec<_>>(),
    })
}

/// Rede do PC (mensagem `network`): conexão e latência. Sem IPs, DNS, IP público nem localização.
pub fn network_block(overview: &Value, pings: &Value) -> Value {
    json!({
        "connected": text(overview, "connected"),
        "type": text(overview, "connectionType"),
        "networkName": text(overview, "networkName"),
        "linkMbps": text(overview, "linkSpeedMbps"),
        "wifiSignal": text(overview, "wifiSignalPercent"),
        "wifiBand": text(overview, "wifiBand"),
        "pings": pings.as_array().map(|items| items.iter().take(8).map(|p| json!({
            "label": text(p, "label"),
            "avgMs": text(p, "avgMs"),
            "jitterMs": text(p, "jitterMs"),
            "lossPercent": text(p, "lossPercent"),
            "online": text(p, "online"),
        })).collect::<Vec<_>>()).unwrap_or_default(),
    })
}

/// Último WR Score calculado pela tela WR Sonar (o PC é quem sabe calculá-lo).
static SCORE: Mutex<Option<u32>> = Mutex::new(None);

/// Temas que o celular também conhece (ids do `AppTheme` do app).
const THEMES: [&str; 9] = [
    "dark", "professional", "nordic", "mocha", "forest", "purple", "crimson", "sunset", "aurora",
];

/// Tema atual do app, para o celular e a extensão do navegador poderem "seguir o tema do PC".
static THEME: Mutex<Option<String>> = Mutex::new(None);
static GLASS_MODE: Mutex<Option<String>> = Mutex::new(None);

/// Aceita só ids conhecidos (nada de texto livre indo para o celular ou extensão).
pub fn valid_theme(id: &str) -> Option<&'static str> {
    THEMES.iter().copied().find(|t| *t == id)
}

pub fn valid_glass_mode(mode: &str) -> Option<&'static str> {
    ["high", "balanced", "solid"].into_iter().find(|m| *m == mode)
}

pub fn set_glass_mode(mode: &str) {
    if let (Some(m), Ok(mut g)) = (valid_glass_mode(mode), GLASS_MODE.lock()) {
        *g = Some(m.to_string());
    }
}

pub fn current_theme() -> String {
    THEME
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(|| "dark".to_string())
}

pub fn current_glass_mode() -> String {
    GLASS_MODE
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(|| "balanced".to_string())
}

#[tauri::command]
pub fn connect_set_theme(theme: String) {
    if let (Some(t), Ok(mut g)) = (valid_theme(&theme), THEME.lock()) {
        *g = Some(t.to_string());
    }
}

#[tauri::command]
pub fn connect_set_score(score: u32) {
    if let Ok(mut g) = SCORE.lock() {
        *g = Some(score.min(100));
    }
}

/// Controla o intervalo mínimo entre alertas do mesmo tipo.
#[derive(Default)]
pub struct AlertState {
    last: Vec<(&'static str, Instant)>,
}

impl AlertState {
    fn ready(&mut self, kind: &'static str, now: Instant) -> bool {
        if let Some(entry) = self.last.iter_mut().find(|(k, _)| *k == kind) {
            if now.duration_since(entry.1) < ALERT_COOLDOWN {
                return false;
            }
            entry.1 = now;
            return true;
        }
        self.last.push((kind, now));
        true
    }
}

/// Alertas a enviar para este snapshot (temperatura alta, com intervalo de 5 min).
pub fn alerts_for(snapshot: &Value, state: &mut AlertState, now: Instant) -> Vec<Value> {
    let mut out = Vec::new();
    let cpu = num(snapshot, &["cpu", "tempC"]);
    let gpu = num(snapshot, &["gpu", "tempC"]);
    let hot_cpu = cpu.map_or(false, |t| t >= TEMP_CPU_ALERT_C);
    let hot_gpu = gpu.map_or(false, |t| t >= TEMP_GPU_ALERT_C);
    if (hot_cpu || hot_gpu) && state.ready("temp_high", now) {
        let msg = if hot_cpu {
            format!("O processador está a {:.0} °C.", cpu.unwrap_or(0.0))
        } else {
            format!("A placa de vídeo está a {:.0} °C.", gpu.unwrap_or(0.0))
        };
        out.push(json!({ "t": "alert", "kind": "temp_high", "msg": msg, "ts": now_ms() }));
    }
    out
}

/* ============================================================================
 * Identidade TLS (certificado próprio)
 * ========================================================================== */

pub struct Identity {
    pub cert_der: Vec<u8>,
    key_der: zeroize::Zeroizing<Vec<u8>>,
    pub fingerprint: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredIdentity {
    cert_der: String,
    protected_key: String, // DPAPI
}

fn generate_identity() -> Result<Identity, String> {
    let ck = rcgen::generate_simple_self_signed(vec!["whale-connect.local".to_string()])
        .map_err(|_| "Não foi possível criar o certificado do Connect.".to_string())?;
    let cert_der = ck.cert.der().to_vec();
    let key_der = zeroize::Zeroizing::new(ck.key_pair.serialize_der());
    Ok(Identity { fingerprint: fingerprint_of(&cert_der), cert_der, key_der })
}

/// Lê o certificado salvo ou cria um novo (a chave privada fica protegida pelo DPAPI).
pub fn load_or_create_identity(path: &Path) -> Result<Identity, String> {
    if let Ok(raw) = std::fs::read_to_string(path) {
        if let Ok(stored) = serde_json::from_str::<StoredIdentity>(&raw) {
            let cert = B64.decode(&stored.cert_der).ok();
            let key = B64.decode(&stored.protected_key).ok().and_then(|b| dpapi_unprotect(&b));
            if let (Some(cert_der), Some(key)) = (cert, key) {
                return Ok(Identity {
                    fingerprint: fingerprint_of(&cert_der),
                    cert_der,
                    key_der: zeroize::Zeroizing::new(key),
                });
            }
        }
    }
    let id = generate_identity()?;
    let protected = dpapi_protect(&id.key_der).ok_or("Não foi possível proteger a chave do Connect.")?;
    let stored = StoredIdentity { cert_der: B64.encode(&id.cert_der), protected_key: B64.encode(protected) };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(path, serde_json::to_string_pretty(&stored).map_err(|_| "Falha ao salvar o certificado.")?)
        .map_err(|_| "Falha ao salvar o certificado do Connect.".to_string())?;
    Ok(id)
}

pub fn tls_config(id: &Identity) -> Result<Arc<rustls::ServerConfig>, String> {
    use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let cfg = rustls::ServerConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|_| "TLS 1.3 indisponível.".to_string())?
        .with_no_client_auth()
        .with_single_cert(
            vec![CertificateDer::from(id.cert_der.clone())],
            PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(id.key_der.to_vec())),
        )
        .map_err(|_| "Certificado do Connect inválido.".to_string())?;
    Ok(Arc::new(cfg))
}

/* ============================================================================
 * Sessão (WebSocket)
 * ========================================================================== */

pub trait ConnectOps: Executor {
    /// Permissões, limites e registro das ações.
    fn control(&self) -> &Control;
    /// Leitura atual do PC (formato de `snapshot_from`).
    fn snapshot(&self) -> Value;
    /// A pessoa aprova este celular no PC? `None` = recusado; senão, o nível escolhido.
    fn approve(&self, device_name: &str) -> Option<Perm>;
    /// O servidor continua ligado?
    fn running(&self) -> bool;
    fn pc_name(&self) -> String;
    /// Ficha do PC (mensagem `hardware`); pode demorar na primeira vez, depois vem do cache.
    fn hardware(&self) -> Value {
        Value::Null
    }
    /// Rede e latência do PC (mensagem `network`).
    fn network(&self) -> Value {
        Value::Null
    }
}

/// Permite ajustar o tempo de espera de leitura do soquete por baixo do TLS.
pub trait Timeouts {
    fn set_read_timeout(&self, d: Option<Duration>);
}
impl Timeouts for TcpStream {
    fn set_read_timeout(&self, d: Option<Duration>) {
        let _ = TcpStream::set_read_timeout(self, d);
    }
}
impl Timeouts for rustls::StreamOwned<rustls::ServerConnection, TcpStream> {
    fn set_read_timeout(&self, d: Option<Duration>) {
        let _ = self.sock.set_read_timeout(d);
    }
}

type Ws<S> = tungstenite::WebSocket<S>;

fn is_timeout(e: &std::io::Error) -> bool {
    matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut)
}

/// `Ok(None)` = nada chegou dentro do tempo; `Err` = fechar a conexão.
fn read_json<S: Read + Write>(ws: &mut Ws<S>) -> Result<Option<Value>, ()> {
    match ws.read() {
        Ok(Message::Text(t)) => {
            if t.len() > MAX_MESSAGE {
                return Err(());
            }
            serde_json::from_str::<Value>(t.as_str()).map(Some).map_err(|_| ())
        }
        Ok(Message::Ping(_)) | Ok(Message::Pong(_)) => Ok(None),
        Ok(_) => Err(()), // binário, fechamento etc.
        Err(tungstenite::Error::Io(e)) if is_timeout(&e) => Ok(None),
        Err(_) => Err(()),
    }
}

fn send_json<S: Read + Write>(ws: &mut Ws<S>, v: &Value) -> Result<(), ()> {
    ws.send(Message::text(v.to_string())).map_err(|_| ())
}

fn err_msg(code: &str) -> Value {
    json!({ "t": "error", "e": code })
}

fn str_field<'a>(v: &'a Value, key: &str, max: usize) -> Option<&'a str> {
    let s = v.get(key)?.as_str()?;
    (s.len() <= max).then_some(s)
}

fn mac_hello(cn: &str, sn: &str) -> String {
    format!("S|{}|{}", cn, sn)
}
fn mac_auth(sn: &str, cn: &str) -> String {
    format!("A|{}|{}", sn, cn)
}

/// Trata uma conexão do início ao fim. `stream` já deve estar com TLS (ou texto puro, nos testes).
pub fn run_session<S: Read + Write + Timeouts>(bridge: &Bridge, stream: S, ops: &dyn ConnectOps) {
    stream.set_read_timeout(Some(HANDSHAKE_TIMEOUT));
    let cfg = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE))
        .max_frame_size(Some(MAX_MESSAGE));
    let Ok(mut ws) = tungstenite::accept_with_config(stream, Some(cfg)) else { return };

    let first = match read_json(&mut ws) {
        Ok(Some(v)) => v,
        _ => return,
    };
    let t = first.get("t").and_then(|v| v.as_str()).unwrap_or("");

    match t {
        "pair" => {
            if bridge.locked_out() {
                let _ = send_json(&mut ws, &err_msg("too_many"));
                return;
            }
            let (Some(code), name) = (str_field(&first, "code", 40), str_field(&first, "name", 80).unwrap_or("")) else {
                let _ = send_json(&mut ws, &err_msg("bad_request"));
                return;
            };
            match bridge.complete_pairing(code, name) {
                Err(e) => {
                    if e == "bad_code" {
                        bridge.register_failure();
                    }
                    let _ = send_json(&mut ws, &err_msg(e));
                }
                Ok(pair) => {
                    let Some(level) = ops.approve(&pair.name) else {
                        bridge.remove_pair(&pair.id);
                        let _ = send_json(&mut ws, &err_msg("denied"));
                        return;
                    };
                    ops.control().set_level(&pair.id, level);
                    let _ = send_json(
                        &mut ws,
                        &json!({
                            "t": "paired", "id": pair.id, "key": B64.encode(&pair.key[..]),
                            "pcName": ops.pc_name(), "proto": PROTO,
                        }),
                    );
                }
            }
        }

        "hello" => {
            if bridge.locked_out() {
                let _ = send_json(&mut ws, &err_msg("too_many"));
                return;
            }
            let (Some(id), Some(cn)) = (str_field(&first, "id", 64), str_field(&first, "cn", 64)) else {
                let _ = send_json(&mut ws, &err_msg("bad_request"));
                return;
            };
            let Some(pair) = bridge.find_pair(id) else {
                bridge.register_failure();
                let _ = send_json(&mut ws, &err_msg("unknown_client"));
                return;
            };
            let Some(sn_raw) = random_bytes::<16>() else { return };
            let sn = B64.encode(sn_raw);
            let mac = mac_b64(&pair.key, &mac_hello(cn, &sn));
            if send_json(&mut ws, &json!({ "t": "hello_ok", "sn": sn, "mac": mac })).is_err() {
                return;
            }
            let auth = match read_json(&mut ws) {
                Ok(Some(v)) => v,
                _ => return,
            };
            let ok = auth.get("t").and_then(|v| v.as_str()) == Some("auth")
                && str_field(&auth, "mac", 128)
                    .map_or(false, |m| mac_verify(&pair.key, &mac_auth(&sn, cn), m));
            if !ok {
                bridge.register_failure();
                let _ = send_json(&mut ws, &err_msg("bad_mac"));
                return;
            }
            let session = SessionKeys { pair_id: &pair.id, name: &pair.name, key: &pair.key[..], sn: &sn, cn };
            stream_loop(bridge, &mut ws, &session, ops);
        }

        _ => {
            let _ = send_json(&mut ws, &err_msg("bad_request"));
        }
    }
}

/// O que identifica a sessão autenticada, para conferir a assinatura de cada comando.
struct SessionKeys<'a> {
    pair_id: &'a str,
    name: &'a str,
    key: &'a [u8],
    sn: &'a str,
    cn: &'a str,
}

fn send_reply<S: Read + Write>(ws: &mut Ws<S>, reply: &crate::connect_cmd::Reply) -> Result<(), ()> {
    let mut v = serde_json::to_value(reply).map_err(|_| ())?;
    if let Some(obj) = v.as_object_mut() {
        obj.insert("t".into(), json!("cmd_res"));
    }
    send_json(ws, &v)
}

/// Trata um `cmd`. `Err` = fechar a conexão (pedido malformado ou assinatura errada).
fn run_command<S: Read + Write>(
    bridge: &Bridge,
    ws: &mut Ws<S>,
    session: &SessionKeys,
    commander: &mut Commander,
    last_seq: &mut u64,
    m: &Value,
) -> Result<(), ()> {
    let args = match m.get("args") {
        None => Some(""),
        Some(_) => str_field(m, "args", 512),
    };
    let (Some(id), Some(seq), Some(action), Some(args), Some(mac)) = (
        str_field(m, "id", 64),
        m.get("seq").and_then(|v| v.as_u64()),
        str_field(m, "action", 32),
        args,
        str_field(m, "mac", 128),
    ) else {
        let _ = send_json(ws, &err_msg("bad_request"));
        return Err(());
    };
    if !mac_verify(session.key, &signed_text(session.sn, session.cn, seq, action, args), mac) {
        bridge.register_failure();
        let _ = send_json(ws, &err_msg("bad_mac"));
        return Err(());
    }
    if seq <= *last_seq {
        return send_json(ws, &json!({ "t": "cmd_res", "id": id, "status": "denied", "msg": "Pedido repetido." }));
    }
    *last_seq = seq;
    send_reply(ws, &commander.request(id, action, args, Instant::now()))
}

fn stream_loop<S: Read + Write + Timeouts>(bridge: &Bridge, ws: &mut Ws<S>, session: &SessionKeys, ops: &dyn ConnectOps) {
    let pair_id = session.pair_id;
    let mut interval = DEFAULT_INTERVAL_MS;
    let mut access = (ops.control().level(pair_id), ops.control().caps(pair_id));
    let ready = json!({
        "t": "ready", "interval": interval, "proto": CMD_PROTO, "perm": access.0, "caps": access.1,
    });
    if send_json(ws, &ready).is_err() {
        return;
    }
    ws.get_ref().set_read_timeout(Some(POLL_TICK));

    let mut seq: u64 = 0;
    let mut last_cmd_seq: u64 = 0;
    // Ao sair daqui por qualquer motivo, o que ainda esperava confirmação é cancelado.
    let mut commander = Commander::new(ops.control(), ops, pair_id, session.name);
    let mut next_send = Instant::now();
    let mut alerts = AlertState::default();

    loop {
        if !ops.running() {
            let _ = send_json(ws, &json!({ "t": "bye", "reason": "disabled" }));
            break;
        }
        if bridge.find_pair(pair_id).is_none() {
            let _ = send_json(ws, &json!({ "t": "bye", "reason": "revoked" }));
            break;
        }
        // Mudou o nível no PC: o celular atualiza os botões.
        let current = (ops.control().level(pair_id), ops.control().caps(pair_id));
        if current != access {
            access = current;
            if send_json(ws, &json!({ "t": "perm", "perm": access.0, "caps": access.1 })).is_err() {
                break;
            }
        }
        if let Some(reply) = commander.tick(Instant::now()) {
            if send_reply(ws, &reply).is_err() {
                break;
            }
        }
        let now = Instant::now();
        if now >= next_send {
            seq += 1;
            let mut snap = ops.snapshot();
            let extra = alerts_for(&snap, &mut alerts, now);
            if let Some(obj) = snap.as_object_mut() {
                obj.insert("t".into(), json!("snapshot"));
                obj.insert("seq".into(), json!(seq));
                obj.insert("ts".into(), json!(now_ms()));
            }
            if send_json(ws, &snap).is_err() {
                break;
            }
            for a in extra {
                if send_json(ws, &a).is_err() {
                    return;
                }
            }
            next_send = Instant::now() + Duration::from_millis(interval);
        }
        match read_json(ws) {
            Ok(None) => {}
            Ok(Some(m)) => match m.get("t").and_then(|v| v.as_str()) {
                Some("set_interval") => {
                    if let Some(ms) = m.get("ms").and_then(|v| v.as_u64()) {
                        interval = ms.clamp(MIN_INTERVAL_MS, MAX_INTERVAL_MS);
                        next_send = Instant::now();
                    }
                }
                Some("ping") => {
                    if send_json(ws, &json!({ "t": "pong" })).is_err() {
                        break;
                    }
                }
                // Consultas somente leitura (v1): ficha do PC e rede.
                Some("get_hardware") => {
                    if send_json(ws, &json!({ "t": "hardware", "data": ops.hardware() })).is_err() {
                        break;
                    }
                    next_send = Instant::now();
                }
                Some("get_network") => {
                    if send_json(ws, &json!({ "t": "network", "data": ops.network() })).is_err() {
                        break;
                    }
                    next_send = Instant::now();
                }
                // Listas para a aba Controle (vazias sem permissão).
                Some("get_power_plans") => {
                    if send_json(ws, &json!({ "t": "power_plans", "data": commander.power_plans() })).is_err() {
                        break;
                    }
                }
                Some("get_processes") => {
                    if send_json(ws, &json!({ "t": "process_list", "data": commander.processes() })).is_err() {
                        break;
                    }
                }
                Some("cmd") => {
                    if run_command(bridge, ws, session, &mut commander, &mut last_cmd_seq, &m).is_err() {
                        break;
                    }
                }
                // Cancelar só impede: dentro da sessão autenticada não precisa de assinatura.
                Some("cmd_cancel") => {
                    if let Some(reply) = str_field(&m, "id", 64).and_then(|id| commander.cancel(id)) {
                        if send_reply(ws, &reply).is_err() {
                            break;
                        }
                    }
                }
                _ => break, // mensagem fora do protocolo
            },
            Err(()) => break,
        }
    }
}

/* ============================================================================
 * Servidor (aceita conexões)
 * ========================================================================== */

static RUNNING: AtomicBool = AtomicBool::new(false);
static SESSIONS: AtomicUsize = AtomicUsize::new(0);
static NEXT_REQUEST: AtomicU64 = AtomicU64::new(1);
static PENDING: Mutex<Vec<(u64, mpsc::Sender<Option<Perm>>)>> = Mutex::new(Vec::new());

pub struct ConnectState {
    pub bridge: Bridge,
    pub control: Control,
    identity: Mutex<Option<Arc<Identity>>>,
    port: AtomicU16,
    firewall_ok: AtomicBool,
}

impl ConnectState {
    pub fn new(pairs_file: PathBuf) -> Self {
        Self {
            control: Control::new(pairs_file.parent()),
            bridge: Bridge::new(Some(pairs_file)),
            identity: Mutex::new(None),
            port: AtomicU16::new(DEFAULT_PORT),
            firewall_ok: AtomicBool::new(false),
        }
    }

    fn identity(&self) -> Result<Arc<Identity>, String> {
        let mut g = self.identity.lock().map_err(|_| "Estado do Connect indisponível.".to_string())?;
        if let Some(id) = g.as_ref() {
            return Ok(Arc::clone(id));
        }
        let id = Arc::new(load_or_create_identity(&identity_path())?);
        *g = Some(Arc::clone(&id));
        Ok(id)
    }
}

fn identity_path() -> PathBuf {
    crate::cofre::data_dir().join("connect_identity.json")
}

fn pc_name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "PC".to_string())
}

struct AppOps {
    app: tauri::AppHandle,
    cache: Mutex<Option<(Instant, Value)>>,
    hw_cache: Mutex<Option<(Instant, Value)>>,
    net_cache: Mutex<Option<(Instant, Value)>>,
}

/// Devolve o valor em cache se ainda estiver dentro do prazo.
fn cached(slot: &Mutex<Option<(Instant, Value)>>, ttl: Duration) -> Option<Value> {
    let g = slot.lock().ok()?;
    let (t, v) = g.as_ref()?;
    (t.elapsed() < ttl).then(|| v.clone())
}

/// Janelas de confirmação abertas (aprovar/recusar ou contagem com Cancelar).
static ACTION_PROMPTS: Mutex<Vec<(u64, mpsc::Sender<bool>)>> = Mutex::new(Vec::new());

fn foreground_pid() -> u32 {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetForegroundWindow() -> isize;
        fn GetWindowThreadProcessId(hwnd: isize, pid: *mut u32) -> u32;
    }
    let mut pid = 0u32;
    unsafe {
        let _ = GetWindowThreadProcessId(GetForegroundWindow(), &mut pid);
    }
    pid
}

/// Encerra só se o PID ainda for o mesmo programa que foi mostrado e continuar desprotegido.
fn kill_listed(app: &tauri::AppHandle, pid: u32, name: &str) -> Result<String, String> {
    let state = app.state::<crate::system_info::SystemState>();
    let current = {
        let mut sys = state.sys.lock().map_err(|_| "Falha ao acessar processos.".to_string())?;
        let target = sysinfo::Pid::from_u32(pid);
        sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[target]), true);
        sys.process(target).map(|p| p.name().to_string_lossy().to_string())
    };
    if current.as_deref() != Some(name) {
        return Err("Esse programa já foi fechado.".to_string());
    }
    if is_protected(name, pid, std::process::id(), foreground_pid()) {
        return Err("Este programa é protegido e não pode ser encerrado.".to_string());
    }
    crate::optimize::kill_process(state, pid).map(|_| format!("{} encerrado.", name))
}

fn perform(app: &tauri::AppHandle, action: &Action) -> Result<String, String> {
    let key = |k: &str| crate::widgets::send_media_key(k.into()).map(|_| String::new());
    let power = |a: &str| crate::widgets::run_windows_power_action(a.into(), None);
    match action {
        Action::VolumeUp => key("volume_up"),
        Action::VolumeDown => key("volume_down"),
        Action::VolumeMute => key("volume_mute"),
        Action::MediaPlay => key("play_pause"),
        Action::MediaNext => key("next"),
        Action::MediaPrev => key("prev"),
        Action::Lock => power("lock"),
        Action::Sleep => power("sleep"),
        Action::Restart => power("restart"),
        Action::Shutdown => power("shutdown"),
        Action::GamerOn => {
            let state = app.state::<crate::gaming::GamingStudioState>();
            crate::gaming::activate_gaming_mode_internal(app, &state, None).map(|_| "Modo Gamer ligado.".to_string())
        }
        Action::GamerOff => {
            let state = app.state::<crate::gaming::GamingStudioState>();
            crate::gaming::deactivate_gaming_mode_internal(app, &state, true).map(|_| "Modo Gamer desligado.".to_string())
        }
        Action::PowerPlan(guid) => {
            crate::optimize::set_power_plan(guid.clone()).map(|_| "Plano de energia alterado.".to_string())
        }
        Action::Clean => {
            let result = tauri::async_runtime::block_on(crate::cleaner::run_safe_cleanup())?;
            let msg = format!("Limpeza concluída: {} MB liberados.", result.bytes_freed / (1024 * 1024));
            let _ = app.emit("wr-connect-notice", json!({ "msg": msg }));
            Ok(msg)
        }
        Action::Kill { pid, name } => kill_listed(app, *pid, name),
    }
}

impl Executor for AppOps {
    fn start(&self, action: &Action) -> mpsc::Receiver<Result<String, String>> {
        let (tx, rx) = mpsc::channel();
        let (app, action) = (self.app.clone(), action.clone());
        std::thread::spawn(move || {
            let _ = tx.send(perform(&app, &action));
        });
        rx
    }

    fn prompt(&self, prompt: &Prompt) -> (u64, mpsc::Receiver<bool>) {
        let id = NEXT_REQUEST.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        if let Ok(mut g) = ACTION_PROMPTS.lock() {
            g.push((id, tx));
        }
        crate::cofre_bridge::bring_main_window_forward(&self.app);
        let mut payload = serde_json::to_value(prompt).unwrap_or(Value::Null);
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("requestId".into(), json!(id));
        }
        let _ = self.app.emit("wr-connect-action", payload);
        (id, rx)
    }

    fn dismiss(&self, request: u64) {
        if let Ok(mut g) = ACTION_PROMPTS.lock() {
            g.retain(|(i, _)| *i != request);
        }
        let _ = self.app.emit("wr-connect-action-end", json!({ "requestId": request }));
    }

    fn power_plans(&self) -> Vec<PlanInfo> {
        crate::optimize::list_power_plans()
            .unwrap_or_default()
            .into_iter()
            .map(|p| PlanInfo { guid: p.guid, name: p.name, active: p.active })
            .collect()
    }

    fn processes(&self) -> Vec<ProcInfo> {
        let (own, front) = (std::process::id(), foreground_pid());
        crate::optimize::list_heavy_processes(self.app.state::<crate::system_info::SystemState>())
            .unwrap_or_default()
            .into_iter()
            .map(|p| ProcInfo {
                protected: is_protected(&p.name, p.pid, own, front),
                pid: p.pid,
                name: p.name,
                cpu: p.cpu_percent,
                mem_bytes: p.memory_bytes,
            })
            .collect()
    }
}

impl ConnectOps for AppOps {
    fn control(&self) -> &Control {
        &self.app.state::<ConnectState>().inner().control
    }

    fn snapshot(&self) -> Value {
        // Vários celulares na mesma janela de tempo compartilham uma única leitura.
        if let Ok(g) = self.cache.lock() {
            if let Some((t, v)) = g.as_ref() {
                if t.elapsed() < Duration::from_millis(800) {
                    return v.clone();
                }
            }
        }
        let overview = tauri::async_runtime::block_on(crate::system_info::get_system_overview(
            self.app.state::<crate::system_info::SystemState>(),
        ))
        .ok()
        .and_then(|o| serde_json::to_value(o).ok())
        .unwrap_or(Value::Null);
        let thermal = tauri::async_runtime::block_on(crate::temperatures::get_temperatures(
            self.app.clone(),
            self.app.state::<crate::temperatures::TemperatureState>(),
        ))
        .ok()
        .and_then(|t| serde_json::to_value(t).ok())
        .unwrap_or(Value::Null);
        let battery = serde_json::to_value(crate::get_battery_status()).unwrap_or(Value::Null);
        let mut snap = snapshot_from(&overview, &thermal, &battery);
        // Jogo em andamento (WR Gaming) e último WR Score calculado pela tela WR Sonar.
        let gaming_state = self.app.state::<crate::gaming::GamingStudioState>();
        let session = serde_json::to_value(crate::gaming::get_gaming_session_status(gaming_state.clone())).unwrap_or(Value::Null);
        let fps = serde_json::to_value(crate::gaming::get_gaming_fps_snapshot(gaming_state)).unwrap_or(Value::Null);
        if let Some(obj) = snap.as_object_mut() {
            obj.insert("gaming".into(), gaming_block(&session, &fps));
            let score = SCORE.lock().ok().and_then(|g| *g);
            obj.insert("score".into(), score.map(|s| json!(s)).unwrap_or(Value::Null));
            let theme = THEME.lock().ok().and_then(|g| g.clone());
            obj.insert("theme".into(), theme.map(|t| json!(t)).unwrap_or(Value::Null));
            // MAC da placa de rede, para o celular poder ligar o PC (Wake-on-LAN).
            if let Some(host) = obj.get_mut("host").and_then(|h| h.as_object_mut()) {
                host.insert("mac".into(), primary_mac().map(|m| json!(m)).unwrap_or(Value::Null));
            }
        }
        if let Ok(mut g) = self.cache.lock() {
            *g = Some((Instant::now(), snap.clone()));
        }
        snap
    }

    fn hardware(&self) -> Value {
        if let Some(v) = cached(&self.hw_cache, Duration::from_secs(600)) {
            return v;
        }
        let specs = tauri::async_runtime::block_on(crate::hardware::get_hardware_specs())
            .ok()
            .and_then(|s| serde_json::to_value(s).ok())
            .unwrap_or(Value::Null);
        let block = if specs.is_null() { Value::Null } else { hardware_block(&specs) };
        if !block.is_null() {
            if let Ok(mut g) = self.hw_cache.lock() {
                *g = Some((Instant::now(), block.clone()));
            }
        }
        block
    }

    fn network(&self) -> Value {
        if let Some(v) = cached(&self.net_cache, Duration::from_secs(20)) {
            return v;
        }
        let overview = tauri::async_runtime::block_on(crate::network::get_network_overview())
            .ok()
            .and_then(|o| serde_json::to_value(o).ok())
            .unwrap_or(Value::Null);
        let pings = tauri::async_runtime::block_on(crate::network::run_ping_check())
            .ok()
            .and_then(|p| serde_json::to_value(p).ok())
            .unwrap_or(Value::Null);
        let block = network_block(&overview, &pings);
        if let Ok(mut g) = self.net_cache.lock() {
            *g = Some((Instant::now(), block.clone()));
        }
        block
    }

    fn approve(&self, device_name: &str) -> Option<Perm> {
        let id = NEXT_REQUEST.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        if let Ok(mut g) = PENDING.lock() {
            g.push((id, tx));
        }
        crate::cofre_bridge::bring_main_window_forward(&self.app);
        let _ = self.app.emit("wr-connect-approval", json!({ "requestId": id, "name": device_name }));
        let answer = rx.recv_timeout(APPROVAL_WAIT).unwrap_or(None);
        if let Ok(mut g) = PENDING.lock() {
            g.retain(|(i, _)| *i != id);
        }
        answer
    }

    fn running(&self) -> bool {
        RUNNING.load(Ordering::SeqCst)
    }

    fn pc_name(&self) -> String {
        pc_name()
    }
}

struct SessionGuard;
impl SessionGuard {
    fn try_new() -> Option<Self> {
        if SESSIONS.fetch_add(1, Ordering::SeqCst) >= MAX_SESSIONS {
            SESSIONS.fetch_sub(1, Ordering::SeqCst);
            return None;
        }
        Some(Self)
    }
}
impl Drop for SessionGuard {
    fn drop(&mut self) {
        SESSIONS.fetch_sub(1, Ordering::SeqCst);
    }
}

fn handle_connection(app: tauri::AppHandle, cfg: Arc<rustls::ServerConfig>, sock: TcpStream, ops: Arc<AppOps>) {
    let Some(_guard) = SessionGuard::try_new() else { return };
    let _ = sock.set_nonblocking(false);
    let _ = sock.set_nodelay(true);
    let _ = sock.set_write_timeout(Some(Duration::from_secs(5)));
    let Ok(conn) = rustls::ServerConnection::new(cfg) else { return };
    let tls = rustls::StreamOwned::new(conn, sock);
    let state = app.state::<ConnectState>();
    run_session(&state.bridge, tls, ops.as_ref());
}

fn accept_loop(app: tauri::AppHandle, listener: TcpListener, cfg: Arc<rustls::ServerConfig>) {
    let ops = Arc::new(AppOps { app: app.clone(), cache: Mutex::new(None), hw_cache: Mutex::new(None), net_cache: Mutex::new(None) });
    let _ = listener.set_nonblocking(true);
    while RUNNING.load(Ordering::SeqCst) {
        match listener.accept() {
            Ok((sock, addr)) => {
                if !is_allowed_ip(addr.ip()) {
                    continue; // fora da rede privada: descarta sem responder
                }
                let (app2, cfg2, ops2) = (app.clone(), Arc::clone(&cfg), Arc::clone(&ops));
                std::thread::spawn(move || handle_connection(app2, cfg2, sock, ops2));
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(150)),
            Err(_) => std::thread::sleep(Duration::from_millis(500)),
        }
    }
}

fn run_netsh(args: &[&str]) -> bool {
    use std::os::windows::process::CommandExt;
    std::process::Command::new("netsh")
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// Libera a porta só para o perfil de rede Privado.
fn firewall_allow(port: u16) -> bool {
    let _ = run_netsh(&["advfirewall", "firewall", "delete", "rule", &format!("name={}", FIREWALL_RULE)]);
    run_netsh(&[
        "advfirewall", "firewall", "add", "rule",
        &format!("name={}", FIREWALL_RULE),
        "dir=in", "action=allow", "protocol=TCP",
        &format!("localport={}", port),
        "profile=private",
    ])
}

fn firewall_remove() {
    let _ = run_netsh(&["advfirewall", "firewall", "delete", "rule", &format!("name={}", FIREWALL_RULE)]);
}

fn local_ips() -> Vec<String> {
    let Ok(nets) = sysinfo::Networks::new_with_refreshed_list() else { return Vec::new() };
    let mut out: Vec<String> = Vec::new();
    for (_, data) in nets.iter() {
        for ipn in data.ip_networks() {
            if let IpAddr::V4(v4) = ipn.addr {
                if v4.is_private() && v4 != Ipv4Addr::LOCALHOST {
                    let s = v4.to_string();
                    if !out.contains(&s) {
                        out.push(s);
                    }
                }
            }
        }
    }
    out.sort();
    out
}

/// Adaptadores virtuais (VPN, VM, Hyper-V...) não servem para Wake-on-LAN.
fn is_virtual_adapter(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    ["vethernet", "vmware", "virtualbox", "hyper-v", "vpn", "tap", "tailscale", "zerotier", "loopback", "bluetooth", "wsl", "docker"]
        .iter()
        .any(|k| n.contains(k))
}

fn mac_text(octets: &[u8]) -> Option<String> {
    if octets.len() != 6 || octets.iter().all(|b| *b == 0) {
        return None;
    }
    Some(octets.iter().map(|b| format!("{:02X}", b)).collect::<Vec<_>>().join(":"))
}

/// MAC da placa de rede física que tem endereço da rede local (usado pelo celular no Wake-on-LAN).
/// Atualiza no máximo a cada 5 minutos.
fn primary_mac() -> Option<String> {
    static CACHE: Mutex<Option<(Instant, Option<String>)>> = Mutex::new(None);
    if let Ok(g) = CACHE.lock() {
        if let Some((t, v)) = g.as_ref() {
            if t.elapsed() < Duration::from_secs(300) {
                return v.clone();
            }
        }
    }
    let found = (|| {
        let nets = sysinfo::Networks::new_with_refreshed_list().ok()?;
        for (name, data) in nets.iter() {
            if is_virtual_adapter(&name.to_string_lossy()) {
                continue;
            }
            let has_lan = data
                .ip_networks()
                .iter()
                .any(|n| matches!(n.addr, IpAddr::V4(v4) if v4.is_private() && v4 != Ipv4Addr::LOCALHOST));
            if has_lan {
                if let Some(m) = mac_text(&data.mac_address().0) {
                    return Some(m);
                }
            }
        }
        None
    })();
    if let Ok(mut g) = CACHE.lock() {
        *g = Some((Instant::now(), found.clone()));
    }
    found
}

pub fn stop_server() {
    RUNNING.store(false, Ordering::SeqCst);
    firewall_remove();
}

/* ============================================================================
 * Comandos do app
 * ========================================================================== */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectPair {
    id: String,
    name: String,
    created_at: u64,
    level: Perm,
    /// Reiniciar/desligar pede aprovação no PC antes da contagem.
    ask_power: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectStatus {
    enabled: bool,
    port: u16,
    fingerprint: Option<String>,
    ips: Vec<String>,
    pairs: Vec<ConnectPair>,
    pairing_remaining_secs: Option<u64>,
    firewall_ok: bool,
    connected_devices: usize,
    remote_enabled: bool,
    actions: Vec<LogEntry>,
}

fn status_of(state: &ConnectState) -> ConnectStatus {
    ConnectStatus {
        enabled: RUNNING.load(Ordering::SeqCst),
        port: state.port.load(Ordering::SeqCst),
        fingerprint: state.identity.lock().ok().and_then(|g| g.as_ref().map(|i| i.fingerprint.clone())),
        ips: local_ips(),
        pairs: state
            .bridge
            .list_pairs()
            .into_iter()
            .map(|(id, name, created_at)| {
                let level = state.control.level(&id);
                let ask_power = state.control.ask_power(&id);
                ConnectPair { id, name, created_at, level, ask_power }
            })
            .collect(),
        pairing_remaining_secs: state.bridge.pairing_remaining_secs(),
        firewall_ok: state.firewall_ok.load(Ordering::SeqCst),
        connected_devices: SESSIONS.load(Ordering::SeqCst),
        remote_enabled: state.control.remote_enabled(),
        actions: state.control.log(),
    }
}

/// Instalador do app Android que acompanha o programa (vai no pacote do instalador).
fn phone_app_in(install_dir: &Path) -> Option<PathBuf> {
    let apk = install_dir.join("app-celular").join("WR-Connect.apk");
    apk.is_file().then_some(apk)
}

fn phone_app() -> Option<PathBuf> {
    phone_app_in(std::env::current_exe().ok()?.parent()?)
}

#[tauri::command]
pub fn connect_has_phone_app() -> bool {
    phone_app().is_some()
}

#[tauri::command]
pub fn connect_open_phone_app() -> Result<(), String> {
    let apk = phone_app()
        .ok_or_else(|| "O instalador do celular não foi encontrado. Reinstale o Whale Rocket.".to_string())?;
    let dir = apk.parent().ok_or_else(|| "Pasta indisponível.".to_string())?;
    std::process::Command::new("explorer.exe")
        .arg(dir)
        .spawn()
        .map_err(|_| "Não foi possível abrir a pasta.".to_string())?;
    Ok(())
}

#[tauri::command]
pub fn connect_status(state: tauri::State<'_, ConnectState>) -> ConnectStatus {
    status_of(&state)
}

fn start_server_sync(app: &tauri::AppHandle, state: &ConnectState) -> Result<bool, String> {
    if RUNNING.load(Ordering::SeqCst) {
        return Ok(state.firewall_ok.load(Ordering::SeqCst));
    }
    let identity = state.identity()?;
    let cfg = tls_config(&identity)?;
    let port = state.port.load(Ordering::SeqCst);
    let listener = TcpListener::bind(("0.0.0.0", port))
        .map_err(|_| format!("Não foi possível usar a porta {}. Outro programa pode estar usando.", port))?;
    RUNNING.store(true, Ordering::SeqCst);
    let fw = firewall_allow(port);
    state.firewall_ok.store(fw, Ordering::SeqCst);
    let app2 = app.clone();
    std::thread::spawn(move || accept_loop(app2, listener, cfg));
    Ok(fw)
}

/// Liga o servidor do WR Connect quando o aplicativo abre, se o usuário
/// deixou ele ligado. Quem desligou na tela WR Connect continua desligado
/// nas próximas aberturas, até ligar de novo manualmente.
pub fn start_connect_on_startup(app: tauri::AppHandle) {
    let state = app.state::<ConnectState>();
    if !state.control.server_enabled() {
        return;
    }
    let _ = start_server_sync(&app, &state);
}

#[tauri::command]
pub async fn connect_set_enabled(
    app: tauri::AppHandle,
    state: tauri::State<'_, ConnectState>,
    enabled: bool,
) -> Result<ConnectStatus, String> {
    if !enabled {
        // Persiste a escolha: desligado continua desligado ao reabrir o app.
        state.control.set_server_enabled(false);
        stop_server();
        state.firewall_ok.store(false, Ordering::SeqCst);
        state.bridge.cancel_pairing();
        return Ok(status_of(&state));
    }
    // Persiste a escolha: ligado volta a iniciar sozinho nas próximas aberturas.
    state.control.set_server_enabled(true);
    if RUNNING.load(Ordering::SeqCst) {
        return Ok(status_of(&state));
    }
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let st = app_clone.state::<ConnectState>();
        start_server_sync(&app_clone, &st)
    })
    .await
    .map_err(|_| "Falha ao iniciar o WR Connect.".to_string())??;
    Ok(status_of(&state))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectPairing {
    code: String,
    secs: u64,
    url: String,
}

#[tauri::command]
pub fn connect_start_pairing(state: tauri::State<'_, ConnectState>) -> Result<ConnectPairing, String> {
    if !RUNNING.load(Ordering::SeqCst) {
        return Err("Ative o Whale Connect antes de parear um celular.".into());
    }
    let identity = state.identity()?;
    let (code, secs) = state.bridge.start_pairing().ok_or("Não foi possível gerar o código.")?;
    let ips = local_ips();
    if ips.is_empty() {
        state.bridge.cancel_pairing();
        return Err("Nenhuma rede local encontrada. Conecte o PC ao Wi-Fi ou à rede por cabo.".into());
    }
    let url = format!(
        "whaleconnect://pair?v={}&h={}&p={}&fp={}&c={}&n={}",
        PROTO,
        ips.join(","),
        state.port.load(Ordering::SeqCst),
        identity.fingerprint,
        code,
        pct_encode(&pc_name()),
    );
    Ok(ConnectPairing { code, secs, url })
}

#[tauri::command]
pub fn connect_cancel_pairing(state: tauri::State<'_, ConnectState>) {
    state.bridge.cancel_pairing();
}

#[tauri::command]
pub fn connect_remove_pair(state: tauri::State<'_, ConnectState>, id: String) {
    state.bridge.remove_pair(&id);
    state.control.forget(&id);
}

#[tauri::command]
pub fn connect_set_level(state: tauri::State<'_, ConnectState>, id: String, level: Perm) -> ConnectStatus {
    if state.bridge.find_pair(&id).is_some() {
        state.control.set_level(&id, level);
    }
    status_of(&state)
}

#[tauri::command]
pub fn connect_set_ask_power(state: tauri::State<'_, ConnectState>, id: String, ask: bool) -> ConnectStatus {
    if state.bridge.find_pair(&id).is_some() {
        state.control.set_ask_power(&id, ask);
    }
    status_of(&state)
}

/// Resposta da janela de uma ação: `false` recusa o pedido ou cancela a contagem.
#[tauri::command]
pub fn connect_action_decide(request_id: u64, allow: bool) {
    if let Ok(g) = ACTION_PROMPTS.lock() {
        if let Some((_, tx)) = g.iter().find(|(i, _)| *i == request_id) {
            let _ = tx.send(allow);
        }
    }
}

/// Interruptor geral "Controle remoto".
#[tauri::command]
pub fn connect_set_remote(state: tauri::State<'_, ConnectState>, enabled: bool) -> ConnectStatus {
    state.control.set_remote_enabled(enabled);
    status_of(&state)
}

#[tauri::command]
pub fn connect_clear_actions(state: tauri::State<'_, ConnectState>) -> ConnectStatus {
    state.control.clear_log();
    status_of(&state)
}

#[tauri::command]
pub fn connect_approve(request_id: u64, allow: bool, level: Option<Perm>) {
    if let Ok(g) = PENDING.lock() {
        if let Some((_, tx)) = g.iter().find(|(i, _)| *i == request_id) {
            let _ = tx.send(allow.then(|| level.unwrap_or_default()));
        }
    }
}

/* ============================================================================
 * Testes
 * ========================================================================== */

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::atomic::AtomicBool;

    struct MockOps {
        approve: bool,
        level: Perm,
        running: AtomicBool,
        control: Arc<Control>,
        /// Executor falso: só anota, nunca mexe no Windows.
        done: Mutex<Vec<Action>>,
        prompts: Mutex<Vec<mpsc::Sender<bool>>>,
    }
    impl Executor for MockOps {
        fn start(&self, action: &Action) -> mpsc::Receiver<Result<String, String>> {
            self.done.lock().unwrap().push(action.clone());
            let (tx, rx) = mpsc::channel();
            let _ = tx.send(Ok(String::new()));
            rx
        }
        fn prompt(&self, _p: &Prompt) -> (u64, mpsc::Receiver<bool>) {
            let (tx, rx) = mpsc::channel();
            self.prompts.lock().unwrap().push(tx);
            (self.prompts.lock().unwrap().len() as u64, rx)
        }
        fn dismiss(&self, _request: u64) {}
        fn power_plans(&self) -> Vec<PlanInfo> {
            vec![PlanInfo { guid: "g-1".into(), name: "Equilibrado".into(), active: true }]
        }
        fn processes(&self) -> Vec<ProcInfo> {
            vec![ProcInfo { pid: 100, name: "chrome.exe".into(), cpu: 1.0, mem_bytes: 10, protected: false }]
        }
        fn countdown(&self) -> Duration {
            Duration::from_millis(400)
        }
    }
    impl MockOps {
        fn new(approve: bool) -> Self {
            Self {
                approve,
                level: Perm::Read,
                running: AtomicBool::new(true),
                control: Arc::new(Control::new(None)),
                done: Mutex::new(Vec::new()),
                prompts: Mutex::new(Vec::new()),
            }
        }
    }
    impl ConnectOps for MockOps {
        fn control(&self) -> &Control {
            &self.control
        }
        fn snapshot(&self) -> Value {
            json!({ "cpu": { "usage": 10.0, "tempC": 50.0 }, "ram": { "usage": 40 } })
        }
        fn approve(&self, _name: &str) -> Option<Perm> {
            self.approve.then_some(self.level)
        }
        fn running(&self) -> bool {
            self.running.load(Ordering::SeqCst)
        }
        fn pc_name(&self) -> String {
            "PC-TESTE".into()
        }
        fn hardware(&self) -> Value {
            json!({ "cpu": { "name": "CPU de teste" } })
        }
        fn network(&self) -> Value {
            json!({ "type": "Wi-Fi", "pings": [] })
        }
    }

    type Client = tungstenite::WebSocket<TcpStream>;

    /// Sobe um servidor de texto puro numa porta livre e atende UMA conexão.
    fn serve_once(bridge: Arc<Bridge>, ops: Arc<MockOps>) -> (u16, std::thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let h = std::thread::spawn(move || {
            let (sock, _) = listener.accept().unwrap();
            run_session(&bridge, sock, ops.as_ref());
        });
        (port, h)
    }

    fn connect(port: u16) -> Client {
        let sock = TcpStream::connect(("127.0.0.1", port)).unwrap();
        sock.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let (ws, _) = tungstenite::client("ws://127.0.0.1/v1/stream", sock).unwrap();
        ws
    }

    fn send(ws: &mut Client, v: Value) {
        ws.send(Message::text(v.to_string())).unwrap();
    }

    fn recv(ws: &mut Client) -> Value {
        loop {
            match ws.read().unwrap() {
                Message::Text(t) => return serde_json::from_str(t.as_str()).unwrap(),
                _ => continue,
            }
        }
    }

    fn pair_device(bridge: &Arc<Bridge>, approve: bool) -> Value {
        let (code, _) = bridge.start_pairing().unwrap();
        let (port, h) = serve_once(Arc::clone(bridge), Arc::new(MockOps::new(approve)));
        let mut ws = connect(port);
        send(&mut ws, json!({ "t": "pair", "code": code, "name": "Pixel de teste" }));
        let r = recv(&mut ws);
        h.join().unwrap();
        r
    }

    #[test]
    fn pareia_e_recebe_snapshots_com_autenticacao_mutua() {
        let bridge = Arc::new(Bridge::new(None));
        let paired = pair_device(&bridge, true);
        assert_eq!(paired["t"], "paired");
        let id = paired["id"].as_str().unwrap().to_string();
        let key = B64.decode(paired["key"].as_str().unwrap()).unwrap();
        assert_eq!(key.len(), 32);

        let ops = Arc::new(MockOps::new(true));
        let (port, h) = serve_once(Arc::clone(&bridge), Arc::clone(&ops));
        let mut ws = connect(port);
        let cn = B64.encode([7u8; 16]);
        send(&mut ws, json!({ "t": "hello", "id": id, "cn": cn }));
        let ok = recv(&mut ws);
        assert_eq!(ok["t"], "hello_ok");
        let sn = ok["sn"].as_str().unwrap();
        assert!(mac_verify(&key, &mac_hello(&cn, sn), ok["mac"].as_str().unwrap()));
        send(&mut ws, json!({ "t": "auth", "mac": mac_b64(&key, &mac_auth(sn, &cn)) }));
        assert_eq!(recv(&mut ws)["t"], "ready");

        let s1 = recv(&mut ws);
        assert_eq!(s1["t"], "snapshot");
        assert_eq!(s1["seq"], 1);
        assert_eq!(s1["cpu"]["usage"], 10.0);

        send(&mut ws, json!({ "t": "ping" }));
        loop {
            let m = recv(&mut ws);
            if m["t"] == "pong" {
                break;
            }
        }

        // Consultas somente leitura: ficha do PC e rede.
        send(&mut ws, json!({ "t": "get_hardware" }));
        loop {
            let m = recv(&mut ws);
            if m["t"] == "hardware" {
                assert_eq!(m["data"]["cpu"]["name"], "CPU de teste");
                break;
            }
        }
        send(&mut ws, json!({ "t": "get_network" }));
        loop {
            let m = recv(&mut ws);
            if m["t"] == "network" {
                assert_eq!(m["data"]["type"], "Wi-Fi");
                break;
            }
        }

        // Revogar derruba a conexão com aviso.
        bridge.remove_pair(&id);
        loop {
            let m = recv(&mut ws);
            if m["t"] == "bye" {
                assert_eq!(m["reason"], "revoked");
                break;
            }
        }
        h.join().unwrap();
    }

    #[test]
    fn celular_negado_no_pc_nao_recebe_chave_e_nao_fica_pareado() {
        let bridge = Arc::new(Bridge::new(None));
        let r = pair_device(&bridge, false);
        assert_eq!(r["t"], "error");
        assert_eq!(r["e"], "denied");
        assert!(bridge.list_pairs().is_empty());
    }

    #[test]
    fn codigo_errado_e_recusado() {
        let bridge = Arc::new(Bridge::new(None));
        bridge.start_pairing().unwrap();
        let (port, h) = serve_once(Arc::clone(&bridge), Arc::new(MockOps::new(true)));
        let mut ws = connect(port);
        send(&mut ws, json!({ "t": "pair", "code": "00000000", "name": "x" }));
        let r = recv(&mut ws);
        h.join().unwrap();
        assert_eq!(r["e"], "bad_code");
    }

    #[test]
    fn autenticacao_com_mac_errado_e_recusada() {
        let bridge = Arc::new(Bridge::new(None));
        let paired = pair_device(&bridge, true);
        let id = paired["id"].as_str().unwrap().to_string();

        let (port, h) = serve_once(Arc::clone(&bridge), Arc::new(MockOps::new(true)));
        let mut ws = connect(port);
        send(&mut ws, json!({ "t": "hello", "id": id, "cn": "AAAA" }));
        assert_eq!(recv(&mut ws)["t"], "hello_ok");
        send(&mut ws, json!({ "t": "auth", "mac": B64.encode([0u8; 32]) }));
        assert_eq!(recv(&mut ws)["e"], "bad_mac");
        h.join().unwrap();
    }

    #[test]
    fn aparelho_desconhecido_e_recusado() {
        let bridge = Arc::new(Bridge::new(None));
        let (port, h) = serve_once(Arc::clone(&bridge), Arc::new(MockOps::new(true)));
        let mut ws = connect(port);
        send(&mut ws, json!({ "t": "hello", "id": "naoexiste", "cn": "AAAA" }));
        assert_eq!(recv(&mut ws)["e"], "unknown_client");
        h.join().unwrap();
    }

    #[test]
    fn desligar_o_servidor_avisa_o_celular() {
        let bridge = Arc::new(Bridge::new(None));
        let paired = pair_device(&bridge, true);
        let id = paired["id"].as_str().unwrap().to_string();
        let key = B64.decode(paired["key"].as_str().unwrap()).unwrap();

        let ops = Arc::new(MockOps::new(true));
        let (port, h) = serve_once(Arc::clone(&bridge), Arc::clone(&ops));
        let mut ws = connect(port);
        send(&mut ws, json!({ "t": "hello", "id": id, "cn": "AAAA" }));
        let ok = recv(&mut ws);
        let sn = ok["sn"].as_str().unwrap().to_string();
        send(&mut ws, json!({ "t": "auth", "mac": mac_b64(&key, &mac_auth(&sn, "AAAA")) }));
        assert_eq!(recv(&mut ws)["t"], "ready");
        ops.running.store(false, Ordering::SeqCst);
        loop {
            let m = recv(&mut ws);
            if m["t"] == "bye" {
                assert_eq!(m["reason"], "disabled");
                break;
            }
        }
        h.join().unwrap();
    }

    /* ---- canal de comandos ---- */

    /// Celular pareado e autenticado, já depois do `ready`.
    struct Session {
        ws: Client,
        key: Vec<u8>,
        sn: String,
        ready: Value,
        ops: Arc<MockOps>,
        server: std::thread::JoinHandle<()>,
    }

    impl Session {
        fn open(level: Perm) -> Self {
            let bridge = Arc::new(Bridge::new(None));
            let paired = pair_device(&bridge, true);
            let id = paired["id"].as_str().unwrap().to_string();
            let key = B64.decode(paired["key"].as_str().unwrap()).unwrap();
            let ops = Arc::new(MockOps::new(true));
            ops.control.set_level(&id, level);
            let (port, server) = serve_once(bridge, Arc::clone(&ops));
            let mut ws = connect(port);
            send(&mut ws, json!({ "t": "hello", "id": id, "cn": "AAAA" }));
            let sn = recv(&mut ws)["sn"].as_str().unwrap().to_string();
            send(&mut ws, json!({ "t": "auth", "mac": mac_b64(&key, &mac_auth(&sn, "AAAA")) }));
            let ready = recv(&mut ws);
            assert_eq!(ready["t"], "ready");
            Self { ws, key, sn, ready, ops, server }
        }

        fn cmd(&self, seq: u64, action: &str) -> Value {
            let mac = mac_b64(&self.key, &signed_text(&self.sn, "AAAA", seq, action, ""));
            json!({ "t": "cmd", "id": format!("p{seq}"), "seq": seq, "action": action, "mac": mac })
        }

        /// Próxima resposta que não seja leitura periódica.
        fn reply(&mut self) -> Value {
            loop {
                let m = recv(&mut self.ws);
                if m["t"] != "snapshot" && m["t"] != "alert" {
                    return m;
                }
            }
        }

        fn close(mut self) {
            let _ = self.ws.close(None);
            let _ = self.ws.flush();
            drop(self.ws);
            self.server.join().unwrap();
        }
    }

    #[test]
    fn ready_informa_nivel_e_botoes_liberados() {
        let s = Session::open(Perm::Read);
        assert_eq!(s.ready["proto"], 2);
        assert_eq!(s.ready["perm"], "read");
        assert_eq!(s.ready["caps"], json!([]));
        s.close();
        let s = Session::open(Perm::Basic);
        assert_eq!(s.ready["perm"], "basic");
        assert_eq!(s.ready["caps"], json!(["volume", "media", "lock", "gamer", "power_plan"]));
        s.close();
    }

    #[test]
    fn comando_assinado_executa_uma_vez_e_repetido_e_negado() {
        let mut s = Session::open(Perm::Basic);
        let pedido = s.cmd(1, "volume.up");
        send(&mut s.ws, pedido.clone());
        let r = s.reply();
        assert_eq!((r["t"].as_str(), r["id"].as_str(), r["status"].as_str()), (Some("cmd_res"), Some("p1"), Some("ok")));
        // Mesmo pedido de novo (replay): nada acontece.
        std::thread::sleep(Duration::from_millis(1100));
        send(&mut s.ws, pedido);
        assert_eq!(s.reply()["status"], "denied");
        assert_eq!(*s.ops.done.lock().unwrap(), vec![Action::VolumeUp]);
        s.close();
    }

    #[test]
    fn celular_so_leitura_recebe_negado_e_continua_conectado() {
        let mut s = Session::open(Perm::Read);
        let pedido = s.cmd(1, "lock");
        send(&mut s.ws, pedido);
        assert_eq!(s.reply()["status"], "denied");
        send(&mut s.ws, json!({ "t": "ping" }));
        assert_eq!(s.reply()["t"], "pong");
        assert!(s.ops.done.lock().unwrap().is_empty());
        s.close();
    }

    #[test]
    fn comando_com_assinatura_errada_derruba_e_nao_executa() {
        let mut s = Session::open(Perm::Full);
        // Assinatura de "volume.up" colada num pedido de bloquear.
        let mut pedido = s.cmd(1, "volume.up");
        pedido["action"] = json!("lock");
        send(&mut s.ws, pedido);
        assert_eq!(s.reply()["e"], "bad_mac");
        assert!(s.ops.done.lock().unwrap().is_empty());
        s.server.join().unwrap();
    }

    #[test]
    fn listas_e_mudanca_de_nivel_chegam_ao_celular() {
        let mut s = Session::open(Perm::Full);
        send(&mut s.ws, json!({ "t": "get_processes" }));
        let r = s.reply();
        assert_eq!((r["t"].as_str(), r["data"][0]["memBytes"].as_u64()), (Some("process_list"), Some(10)));
        send(&mut s.ws, json!({ "t": "get_power_plans" }));
        assert_eq!(s.reply()["data"][0]["guid"], "g-1");
        s.ops.control.set_remote_enabled(false);
        let r = s.reply();
        assert_eq!((r["t"].as_str(), r["perm"].as_str()), (Some("perm"), Some("full")));
        assert_eq!(r["caps"], json!([]));
        s.close();
    }

    #[test]
    fn reiniciar_pede_aprovacao_conta_e_pode_ser_cancelado_pelo_celular() {
        let mut s = Session::open(Perm::Full);
        let pedido = s.cmd(1, "restart");
        send(&mut s.ws, pedido);
        assert_eq!(s.reply()["status"], "needs_approval");
        s.ops.prompts.lock().unwrap()[0].send(true).unwrap();
        let r = s.reply();
        assert_eq!((r["status"].as_str(), r["id"].as_str()), (Some("pending"), Some("p1")));
        send(&mut s.ws, json!({ "t": "cmd_cancel", "id": "p1" }));
        assert_eq!(s.reply()["status"], "cancelled");
        std::thread::sleep(Duration::from_millis(600));
        assert!(s.ops.done.lock().unwrap().is_empty());
        s.close();
    }

    #[test]
    fn contagem_chega_ao_fim_e_manda_o_resultado() {
        let mut s = Session::open(Perm::Full);
        let pedido = s.cmd(1, "shutdown");
        send(&mut s.ws, pedido);
        assert_eq!(s.reply()["status"], "needs_approval");
        s.ops.prompts.lock().unwrap()[0].send(true).unwrap();
        assert_eq!(s.reply()["status"], "pending");
        assert_eq!(s.reply()["status"], "ok");
        assert_eq!(*s.ops.done.lock().unwrap(), vec![Action::Shutdown]);
        s.close();
    }

    #[test]
    fn nivel_escolhido_na_aprovacao_fica_gravado() {
        let bridge = Arc::new(Bridge::new(None));
        let (code, _) = bridge.start_pairing().unwrap();
        let mut ops = MockOps::new(true);
        ops.level = Perm::Basic;
        let ops = Arc::new(ops);
        let (port, h) = serve_once(Arc::clone(&bridge), Arc::clone(&ops));
        let mut ws = connect(port);
        send(&mut ws, json!({ "t": "pair", "code": code, "name": "Pixel" }));
        let r = recv(&mut ws);
        h.join().unwrap();
        // O formato do pareamento continua na versão 1 (o app atual só aceita ela).
        assert_eq!(r["proto"], 1);
        assert_eq!(ops.control.level(r["id"].as_str().unwrap()), Perm::Basic);
    }

    #[test]
    fn so_rede_privada_e_aceita() {
        assert!(is_allowed_ip("192.168.0.10".parse().unwrap()));
        assert!(is_allowed_ip("10.1.2.3".parse().unwrap()));
        assert!(is_allowed_ip("172.16.5.5".parse().unwrap()));
        assert!(is_allowed_ip("127.0.0.1".parse().unwrap()));
        assert!(is_allowed_ip("169.254.1.1".parse().unwrap()));
        assert!(is_allowed_ip("::1".parse().unwrap()));
        assert!(is_allowed_ip("fd12::1".parse().unwrap()));
        assert!(is_allowed_ip("fe80::1".parse().unwrap()));
        assert!(is_allowed_ip("::ffff:192.168.1.5".parse().unwrap()));
        assert!(!is_allowed_ip("8.8.8.8".parse().unwrap()));
        assert!(!is_allowed_ip("172.32.0.1".parse().unwrap()));
        assert!(!is_allowed_ip("2001:db8::1".parse().unwrap()));
        assert!(!is_allowed_ip("::ffff:8.8.8.8".parse().unwrap()));
    }

    #[test]
    fn url_do_qr_codifica_o_nome() {
        assert_eq!(pct_encode("PC da Ana"), "PC%20da%20Ana");
        assert_eq!(pct_encode("A-b_c.d~1"), "A-b_c.d~1");
        assert_eq!(pct_encode("a&b=c"), "a%26b%3Dc");
    }

    #[test]
    fn alerta_de_temperatura_respeita_o_intervalo() {
        let snap = json!({ "cpu": { "tempC": 95.0 }, "gpu": { "tempC": 50.0 } });
        let mut st = AlertState::default();
        let t0 = Instant::now();
        assert_eq!(alerts_for(&snap, &mut st, t0).len(), 1);
        assert!(alerts_for(&snap, &mut st, t0 + Duration::from_secs(60)).is_empty());
        assert_eq!(alerts_for(&snap, &mut st, t0 + ALERT_COOLDOWN + Duration::from_secs(1)).len(), 1);
        let frio = json!({ "cpu": { "tempC": 50.0 }, "gpu": null });
        assert!(alerts_for(&frio, &mut AlertState::default(), t0).is_empty());
    }

    #[test]
    fn snapshot_usa_null_quando_nao_ha_dado() {
        let overview = json!({
            "hostname": "PC", "osName": "Windows 11", "osVersion": "26300", "uptimeSeconds": 10,
            "cpuBrand": "CPU", "cpuUsagePercent": 12.5, "cpuClockMhz": null, "cpuCores": 8,
            "memoryUsagePercent": 40.0, "usedMemoryBytes": 4, "totalMemoryBytes": 10,
            "gpuName": null, "gpuUsagePercent": null,
            "netRxBytesPerSec": 1, "netTxBytesPerSec": 2,
            "disks": [{ "mountPoint": "C:\\", "usagePercent": 60.0, "availableBytes": 5, "totalBytes": 10 }]
        });
        let thermal = json!({ "cpuPackageC": 55.0, "gpus": [], "disks": [{ "valueC": 38.0 }] });
        let battery = json!({ "hasBattery": false, "percent": null, "charging": null });
        let s = snapshot_from(&overview, &thermal, &battery);
        assert_eq!(s["host"]["os"], "Windows 11 26300");
        assert_eq!(s["cpu"]["tempC"], 55.0);
        assert!(s["cpu"]["clockMhz"].is_null());
        assert!(s["gpu"].is_null());
        assert!(s["battery"].is_null());
        assert_eq!(s["disks"][0]["tempC"], 38.0);
        assert_eq!(s["ram"]["usage"], 40.0);
    }

    #[test]
    fn so_temas_conhecidos_vao_para_o_celular() {
        for t in [
            "dark",
            "professional",
            "nordic",
            "mocha",
            "forest",
            "purple",
            "crimson",
            "sunset",
            "aurora",
        ] {
            assert_eq!(valid_theme(t), Some(t));
        }
        assert_eq!(valid_theme("light"), None);
        assert_eq!(valid_theme("futuristic"), None);
        assert_eq!(valid_theme("<script>"), None);
        assert_eq!(valid_theme(""), None);
        assert_eq!(valid_theme("Dark"), None);
    }

    #[test]
    fn processos_so_nome_cpu_e_memoria_ate_cinco() {
        let overview = json!({ "topProcesses": [
            { "pid": 1, "name": "a.exe", "cpuPercent": 5.0, "memoryBytes": 100 },
            { "pid": 2, "name": "b.exe", "cpuPercent": 4.0, "memoryBytes": 90 },
            { "pid": 3, "name": "c.exe", "cpuPercent": 3.0, "memoryBytes": 80 },
            { "pid": 4, "name": "d.exe", "cpuPercent": 2.0, "memoryBytes": 70 },
            { "pid": 5, "name": "e.exe", "cpuPercent": 1.0, "memoryBytes": 60 },
            { "pid": 6, "name": "f.exe", "cpuPercent": 0.5, "memoryBytes": 50 }
        ]});
        let p = top_processes(&overview);
        assert_eq!(p.as_array().unwrap().len(), 5);
        assert_eq!(p[0]["name"], "a.exe");
        assert_eq!(p[0]["memBytes"], 100);
        assert!(p[0].get("pid").is_none());
        assert_eq!(top_processes(&json!({})), json!([]));
    }

    #[test]
    fn gaming_so_com_sessao_ativa_e_ultimos_60_quadros() {
        let parado = json!({ "active": false });
        assert!(gaming_block(&parado, &json!({})).is_null());
        let sessao = json!({ "active": true, "activeGameName": "Valorant", "startedAtEpochMs": 1000,
            "peakCpuTemp": 80.0, "peakGpuTemp": 70.0, "ramFreedMb": 512 });
        let historico: Vec<f64> = (0..100).map(|i| i as f64 + 0.04).collect();
        let fps = json!({ "fps": 144.0, "avgFps": 140.0, "onePctLow": 100.0, "frametimeMs": 6.9, "frametimeHistory": historico });
        let g = gaming_block(&sessao, &fps);
        assert_eq!(g["game"], "Valorant");
        assert_eq!(g["fps"], 144.0);
        assert_eq!(g["low1"], 100.0);
        assert_eq!(g["frametimes"].as_array().unwrap().len(), 60);
        assert_eq!(g["frametimes"][59], 99.0);
        assert_eq!(g["peakGpuTempC"], 70.0);
    }

    #[test]
    fn ficha_do_pc_nao_leva_serial_nem_mac() {
        let specs = json!({
            "cpu": { "name": "CPU X", "cores": 8, "logicalProcessors": 16, "maxClockMhz": 4800, "socket": "AM5", "l3CacheKb": 32768 },
            "gpus": [{ "name": "GPU Y", "vramBytes": 8, "driverVersion": "1.0", "resolution": "1920x1080" }],
            "ramModules": [
                { "capacityBytes": 8, "speedMhz": 3200, "memoryType": "DDR4", "partNumber": "ABC", "slot": "A1" },
                { "capacityBytes": 8, "speedMhz": 3200, "memoryType": "DDR4", "partNumber": "ABC", "slot": "A2" }
            ],
            "motherboard": { "manufacturer": "ASUS", "product": "B650", "serialNumber": "SN123", "biosVersion": "1.2", "osCaption": "Windows 11", "osBuild": "26300" },
            "disks": [{ "model": "SSD", "mediaType": "SSD", "busType": "NVMe", "sizeBytes": 1000, "healthStatus": "Healthy", "serialNumber": "DISKSN" }],
            "network": [{ "name": "Wi-Fi", "macAddress": "AA:BB" }],
            "monitors": [{ "name": "Monitor", "resolution": "1920x1080", "refreshRateHz": 144, "isPrimary": true }]
        });
        let h = hardware_block(&specs);
        assert_eq!(h["cpu"]["threads"], 16);
        assert_eq!(h["ram"]["totalBytes"], 16);
        assert_eq!(h["ram"]["modules"], 2);
        assert_eq!(h["disks"][0]["type"], "SSD");
        assert_eq!(h["monitors"][0]["refreshHz"], 144);
        let texto = h.to_string();
        assert!(!texto.contains("SN123") && !texto.contains("DISKSN") && !texto.contains("AA:BB") && !texto.contains("ABC"));
        // Sem dado nenhum, não quebra.
        assert_eq!(hardware_block(&json!({}))["ram"]["totalBytes"], 0);
    }

    #[test]
    fn rede_nao_leva_ip_dns_nem_localizacao() {
        let overview = json!({ "connected": true, "connectionType": "Wi-Fi", "networkName": "Casa", "linkSpeedMbps": 866,
            "wifiSignalPercent": 80, "wifiBand": "5 GHz", "localIp": "192.168.0.8", "publicIp": "200.1.1.1",
            "dnsServers": ["8.8.8.8"], "location": "Cidade", "isp": "Provedor" });
        let pings = json!([{ "label": "Google", "host": "8.8.8.8", "avgMs": 12.0, "jitterMs": 1.0, "lossPercent": 0, "online": true }]);
        let n = network_block(&overview, &pings);
        assert_eq!(n["networkName"], "Casa");
        assert_eq!(n["pings"][0]["avgMs"], 12.0);
        let texto = n.to_string();
        for proibido in ["192.168.0.8", "200.1.1.1", "8.8.8.8", "Cidade", "Provedor"] {
            assert!(!texto.contains(proibido), "{proibido}");
        }
        assert_eq!(network_block(&Value::Null, &Value::Null)["pings"], json!([]));
    }

    #[test]
    fn certificado_e_estavel_ao_recarregar() {
        let dir = std::env::temp_dir().join(format!("wr_connect_test_{}", now_ms()));
        let path = dir.join("id.json");
        let a = load_or_create_identity(&path).unwrap();
        let b = load_or_create_identity(&path).unwrap();
        assert_eq!(a.fingerprint, b.fingerprint);
        assert_eq!(a.fingerprint.len(), 64);
        // O arquivo não guarda a chave privada em texto puro.
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(!raw.contains(&B64.encode(&a.key_der[..])));
        let _ = std::fs::remove_dir_all(dir);
    }

    /* ---- TLS de ponta a ponta, com o celular fixando a impressão digital ---- */

    #[derive(Debug)]
    struct PinVerifier {
        fp: String,
        algs: rustls::crypto::WebPkiSupportedAlgorithms,
    }
    impl rustls::client::danger::ServerCertVerifier for PinVerifier {
        fn verify_server_cert(
            &self,
            end_entity: &rustls::pki_types::CertificateDer<'_>,
            _i: &[rustls::pki_types::CertificateDer<'_>],
            _n: &rustls::pki_types::ServerName<'_>,
            _o: &[u8],
            _t: rustls::pki_types::UnixTime,
        ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
            if fingerprint_of(end_entity.as_ref()) == self.fp {
                Ok(rustls::client::danger::ServerCertVerified::assertion())
            } else {
                Err(rustls::Error::General("impressão digital diferente".into()))
            }
        }
        fn verify_tls12_signature(
            &self,
            _m: &[u8],
            _c: &rustls::pki_types::CertificateDer<'_>,
            _d: &rustls::DigitallySignedStruct,
        ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
            Err(rustls::Error::General("TLS 1.2 não aceito".into()))
        }
        fn verify_tls13_signature(
            &self,
            m: &[u8],
            c: &rustls::pki_types::CertificateDer<'_>,
            d: &rustls::DigitallySignedStruct,
        ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
            rustls::crypto::verify_tls13_signature(m, c, d, &self.algs)
        }
        fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
            self.algs.supported_schemes()
        }
    }

    fn tls_client(fp: &str, port: u16) -> Result<tungstenite::WebSocket<rustls::StreamOwned<rustls::ClientConnection, TcpStream>>, String> {
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let cfg = rustls::ClientConfig::builder_with_provider(Arc::clone(&provider))
            .with_protocol_versions(&[&rustls::version::TLS13])
            .unwrap()
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(PinVerifier {
                fp: fp.to_string(),
                algs: provider.signature_verification_algorithms,
            }))
            .with_no_client_auth();
        let name = rustls::pki_types::ServerName::try_from("whale-connect.local").unwrap();
        let conn = rustls::ClientConnection::new(Arc::new(cfg), name).unwrap();
        let sock = TcpStream::connect(("127.0.0.1", port)).map_err(|e| e.to_string())?;
        sock.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let tls = rustls::StreamOwned::new(conn, sock);
        tungstenite::client("wss://whale-connect.local/v1/stream", tls)
            .map(|(ws, _)| ws)
            .map_err(|e| e.to_string())
    }

    #[test]
    fn tls_so_funciona_com_a_impressao_digital_certa() {
        let id = generate_identity().unwrap();
        let cfg = tls_config(&id).unwrap();
        let bridge = Arc::new(Bridge::new(None));
        let (code, _) = bridge.start_pairing().unwrap();

        // Duas conexões: a primeira com impressão errada (deve falhar), a segunda certa.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let b2 = Arc::clone(&bridge);
        let srv = std::thread::spawn(move || {
            for _ in 0..2 {
                let (sock, _) = listener.accept().unwrap();
                let conn = rustls::ServerConnection::new(Arc::clone(&cfg)).unwrap();
                let tls = rustls::StreamOwned::new(conn, sock);
                run_session(&b2, tls, &MockOps::new(true));
            }
        });

        assert!(tls_client(&"0".repeat(64), port).is_err());

        let mut ws = tls_client(&id.fingerprint, port).expect("deveria conectar");
        ws.send(Message::text(json!({ "t": "pair", "code": code, "name": "Pixel" }).to_string())).unwrap();
        let r = loop {
            if let Message::Text(t) = ws.read().unwrap() {
                break serde_json::from_str::<Value>(t.as_str()).unwrap();
            }
        };
        assert_eq!(r["t"], "paired");
        srv.join().unwrap();
    }
}

#[cfg(test)]
mod wol_tests {
    use super::*;

    #[test]
    fn mac_em_texto() {
        assert_eq!(mac_text(&[0xAA, 0xBB, 0xCC, 0x01, 0x02, 0x0F]).as_deref(), Some("AA:BB:CC:01:02:0F"));
        assert_eq!(mac_text(&[0; 6]), None);
        assert_eq!(mac_text(&[1, 2, 3]), None);
    }

    #[test]
    fn adaptadores_virtuais_sao_ignorados() {
        assert!(is_virtual_adapter("vEthernet (WSL)"));
        assert!(is_virtual_adapter("VMware Network Adapter VMnet8"));
        assert!(is_virtual_adapter("Tailscale"));
        assert!(!is_virtual_adapter("Ethernet"));
        assert!(!is_virtual_adapter("Wi-Fi"));
    }
}

#[cfg(test)]
mod phone_app_tests {
    use super::*;

    #[test]
    fn app_do_celular_so_aparece_quando_o_instalador_existe() {
        let dir = std::env::temp_dir().join("wr_app_celular_teste");
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(phone_app_in(&dir), None);
        std::fs::create_dir_all(dir.join("app-celular")).unwrap();
        assert_eq!(phone_app_in(&dir), None, "pasta vazia não conta");
        std::fs::write(dir.join("app-celular").join("WR-Connect.apk"), b"x").unwrap();
        assert_eq!(phone_app_in(&dir), Some(dir.join("app-celular").join("WR-Connect.apk")));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
