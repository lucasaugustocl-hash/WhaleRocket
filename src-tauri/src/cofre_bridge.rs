//! Ponte entre o WR Cofre e a extensão do navegador.
//!
//! Caminho: extensão → (mensagens nativas) → `cofre-host.exe` → canal local (named pipe) → este módulo.
//!
//! Segurança (resumo):
//! - O canal local só aceita o usuário atual (DACL) e nunca clientes remotos.
//! - Pareamento: código curto mostrado no app (2 min, 5 tentativas), trocado por uma chave de 256 bits.
//!   As chaves ficam no disco protegidas pelo DPAPI do Windows e, na memória, em `Zeroizing`.
//! - Cada conexão faz autenticação MÚTUA por HMAC-SHA256: o app prova que conhece a chave antes de a
//!   extensão enviar qualquer pedido; pedidos e respostas levam HMAC; números de sequência impedem repetição.
//! - Para entregar ou salvar senhas o cofre precisa estar aberto E o navegador precisa estar
//!   aprovado por você, na janela do Whale Rocket, nesta sessão do cofre (1 hora ou até bloquear).
//! - O app confere o endereço do site de novo antes de entregar qualquer senha.
//! - Nada aqui entra em log ou mensagem de erro.

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use std::io::{self, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};
use zeroize::Zeroizing;

type HmacSha256 = Hmac<Sha256>;

/// ID fixo da extensão (derivado da chave em `extension/keys`). Só ela pode usar o programa auxiliar.
pub const EXTENSION_ID: &str = "dcdakhbpmhidddaeeablnpepgooodikd";
const FIREFOX_ID: &str = "cofre@whalerocket.app";
const HOST_NAME: &str = "com.whalerocket.cofre";

const MAX_FRAME: usize = 256 * 1024;
const MAX_CONNECTIONS: usize = 8;
const CONNECTION_LIFETIME: Duration = Duration::from_secs(180);
const PAIRING_TTL: Duration = Duration::from_secs(120);
const PAIRING_MAX_ATTEMPTS: u32 = 5;
const APPROVAL_TTL: Duration = Duration::from_secs(3600);
const APPROVAL_WAIT: Duration = Duration::from_secs(60);
const FAIL_WINDOW: Duration = Duration::from_secs(60);
const FAIL_LIMIT: usize = 10;
const CODE_ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/* ============================================================================
 * Funções puras (testáveis)
 * ========================================================================== */

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn random_bytes<const N: usize>() -> Option<[u8; N]> {
    let mut buf = [0u8; N];
    getrandom::fill(&mut buf).ok()?;
    Some(buf)
}

fn mac_bytes(key: &[u8], text: &str) -> Option<Vec<u8>> {
    let mut m = HmacSha256::new_from_slice(key).ok()?;
    m.update(text.as_bytes());
    Some(m.finalize().into_bytes().to_vec())
}

pub(crate) fn mac_b64(key: &[u8], text: &str) -> String {
    mac_bytes(key, text).map(|b| B64.encode(b)).unwrap_or_default()
}

/// Confere o HMAC em tempo constante.
pub(crate) fn mac_verify(key: &[u8], text: &str, mac_b64: &str) -> bool {
    let Ok(expected) = B64.decode(mac_b64) else { return false };
    let Ok(mut m) = HmacSha256::new_from_slice(key) else { return false };
    m.update(text.as_bytes());
    m.verify_slice(&expected).is_ok()
}

fn mac_text_server(cn: &str, sn: &str) -> String {
    format!("S|{}|{}", cn, sn)
}
fn mac_text_request(sn: &str, cn: &str, seq: u64, body: &str) -> String {
    format!("C|{}|{}|{}|{}", sn, cn, seq, body)
}
fn mac_text_response(sn: &str, cn: &str, seq: u64, body: &str) -> String {
    format!("R|{}|{}|{}|{}", sn, cn, seq, body)
}

/// Extrai o nome do site de um endereço ou nome de site, sem esquema, porta, caminho nem "www.".
pub fn normalize_host(input: &str) -> String {
    let s = input.trim().to_ascii_lowercase();
    let no_scheme = s.split("://").last().unwrap_or(&s);
    let no_path = no_scheme.split(['/', '?', '#']).next().unwrap_or("");
    let no_user = no_path.rsplit('@').next().unwrap_or("");
    let no_port = if no_user.starts_with('[') {
        no_user.to_string() // IPv6 literal
    } else {
        no_user.split(':').next().unwrap_or("").to_string()
    };
    no_port.trim_start_matches("www.").trim_end_matches('.').to_string()
}

/// O login salvo vale para este site? Igual, ou o site pedido é um subdomínio do salvo.
/// Nunca o contrário (um login de `a.exemplo.com` não vale para `exemplo.com`).
pub fn host_matches(item_url: &str, req_host: &str) -> bool {
    let saved = normalize_host(item_url);
    let wanted = normalize_host(req_host);
    if saved.is_empty() || wanted.is_empty() {
        return false;
    }
    wanted == saved || wanted.ends_with(&format!(".{}", saved))
}

fn normalize_code(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            other => other,
        })
        .collect()
}

fn generate_code() -> Option<String> {
    let raw = random_bytes::<8>()?;
    Some(raw.iter().map(|b| CODE_ALPHABET[(*b & 31) as usize] as char).collect())
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/* ============================================================================
 * Estado: navegadores pareados, código de pareamento, falhas
 * ========================================================================== */

#[derive(Clone)]
pub struct Pair {
    pub id: String,
    pub name: String,
    pub key: Zeroizing<Vec<u8>>,
    pub created_at: u64,
}

struct PairingSession {
    code: String,
    expires: Instant,
    attempts: u32,
}

/// Registro em disco (a chave vai protegida pelo DPAPI do Windows).
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredPair {
    id: String,
    name: String,
    protected_key: String, // base64 do blob do DPAPI
    created_at: u64,
}

pub struct Bridge {
    pairs: Mutex<Vec<Pair>>,
    pairing: Mutex<Option<PairingSession>>,
    fails: Mutex<Vec<Instant>>,
    store: Option<PathBuf>,
}

impl Bridge {
    pub fn new(store: Option<PathBuf>) -> Self {
        let b = Self {
            pairs: Mutex::new(Vec::new()),
            pairing: Mutex::new(None),
            fails: Mutex::new(Vec::new()),
            store,
        };
        b.load();
        b
    }

    fn load(&self) {
        let Some(path) = &self.store else { return };
        let Ok(raw) = std::fs::read_to_string(path) else { return };
        let Ok(list) = serde_json::from_str::<Vec<StoredPair>>(&raw) else { return };
        let mut out = Vec::new();
        for sp in list {
            let Ok(blob) = B64.decode(&sp.protected_key) else { continue };
            let Some(key) = dpapi_unprotect(&blob) else { continue };
            out.push(Pair { id: sp.id, name: sp.name, key: Zeroizing::new(key), created_at: sp.created_at });
        }
        if let Ok(mut g) = self.pairs.lock() {
            *g = out;
        }
    }

    fn persist(&self, pairs: &[Pair]) {
        let Some(path) = &self.store else { return };
        let stored: Vec<StoredPair> = pairs
            .iter()
            .filter_map(|p| {
                dpapi_protect(&p.key).map(|blob| StoredPair {
                    id: p.id.clone(),
                    name: p.name.clone(),
                    protected_key: B64.encode(blob),
                    created_at: p.created_at,
                })
            })
            .collect();
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(&stored) {
            let _ = std::fs::write(path, json);
        }
    }

    pub fn start_pairing(&self) -> Option<(String, u64)> {
        let code = generate_code()?;
        let mut g = self.pairing.lock().ok()?;
        *g = Some(PairingSession { code: code.clone(), expires: Instant::now() + PAIRING_TTL, attempts: 0 });
        Some((code, PAIRING_TTL.as_secs()))
    }

    pub fn cancel_pairing(&self) {
        if let Ok(mut g) = self.pairing.lock() {
            *g = None;
        }
    }

    pub fn pairing_remaining_secs(&self) -> Option<u64> {
        let g = self.pairing.lock().ok()?;
        let s = g.as_ref()?;
        let left = s.expires.checked_duration_since(Instant::now())?;
        Some(left.as_secs())
    }

    pub fn list_pairs(&self) -> Vec<(String, String, u64)> {
        self.pairs
            .lock()
            .map(|g| g.iter().map(|p| (p.id.clone(), p.name.clone(), p.created_at)).collect())
            .unwrap_or_default()
    }

    pub fn remove_pair(&self, id: &str) {
        if let Ok(mut g) = self.pairs.lock() {
            g.retain(|p| p.id != id);
            self.persist(&g);
        }
    }

    pub(crate) fn find_pair(&self, id: &str) -> Option<Pair> {
        self.pairs.lock().ok()?.iter().find(|p| p.id == id).cloned()
    }

    pub(crate) fn register_failure(&self) {
        if let Ok(mut g) = self.fails.lock() {
            g.push(Instant::now());
        }
    }

    pub(crate) fn locked_out(&self) -> bool {
        let Ok(mut g) = self.fails.lock() else { return true };
        g.retain(|t| t.elapsed() < FAIL_WINDOW);
        g.len() >= FAIL_LIMIT
    }

    /// Troca o código de pareamento por uma chave nova. Erros: no_pairing_open, bad_code, too_many.
    pub(crate) fn complete_pairing(&self, code: &str, name: &str) -> Result<Pair, &'static str> {
        let mut g = self.pairing.lock().map_err(|_| "error")?;
        let Some(session) = g.as_mut() else { return Err("no_pairing_open") };
        if Instant::now() >= session.expires {
            *g = None;
            return Err("no_pairing_open");
        }
        if session.attempts >= PAIRING_MAX_ATTEMPTS {
            *g = None;
            return Err("too_many");
        }
        session.attempts += 1;
        if !constant_time_eq(&normalize_code(code), &session.code) {
            return Err("bad_code");
        }
        *g = None; // uso único
        drop(g);

        let key = random_bytes::<32>().ok_or("error")?;
        let id_raw = random_bytes::<8>().ok_or("error")?;
        let id: String = id_raw.iter().map(|b| format!("{:02x}", b)).collect();
        let mut clean: String = name.chars().filter(|c| !c.is_control()).take(40).collect();
        if clean.trim().is_empty() {
            clean = "Navegador".to_string();
        }
        let pair = Pair { id, name: clean, key: Zeroizing::new(key.to_vec()), created_at: now_ms() };
        let mut pairs = self.pairs.lock().map_err(|_| "error")?;
        pairs.push(pair.clone());
        self.persist(&pairs);
        Ok(pair)
    }
}

/* ============================================================================
 * Operações pedidas pela extensão (abstraídas para testar sem o app)
 * ========================================================================== */

pub struct FoundItem {
    pub id: String,
    pub title: String,
    pub username: String,
    pub url: String,
}

pub trait BridgeOps {
    fn unlocked(&self) -> bool;
    fn find(&self, host: &str) -> Vec<FoundItem>;
    /// (usuário, senha)
    fn get(&self, id: &str, host: &str) -> Result<(Zeroizing<String>, Zeroizing<String>), &'static str>;
    fn save(&self, host: &str, url: &str, username: &str, password: &str, title: &str) -> Result<&'static str, &'static str>;
    fn request_unlock(&self);
    /// A pessoa permite que este navegador use o cofre nesta sessão?
    fn approve(&self, pair_id: &str, pair_name: &str) -> bool;
    fn theme(&self) -> String {
        "dark".to_string()
    }
    fn glass_mode(&self) -> String {
        "balanced".to_string()
    }
    fn lock(&self) {}
    fn copy_item_field(&self, _id: &str, _host: &str, _field: &str) -> Result<u32, &'static str> {
        Err("bad_request")
    }
    fn copy_secret(&self, _text: &str) -> Result<u32, &'static str> {
        Err("bad_request")
    }
}

/// Estado de UMA conexão depois do "hello".
struct ConnAuth {
    pair: Pair,
    sn: String,
    cn: String,
    last_seq: u64,
}

#[derive(Default)]
pub struct Conn {
    auth: Option<ConnAuth>,
}

/// Resultado de tratar uma mensagem: resposta e se a conexão deve fechar.
pub struct Reply {
    pub json: Value,
    pub close: bool,
}

fn err_reply(code: &str, close: bool) -> Reply {
    Reply { json: json!({ "t": "error", "e": code }), close }
}

fn str_field<'a>(v: &'a Value, key: &str, max: usize) -> Option<&'a str> {
    let s = v.get(key)?.as_str()?;
    if s.len() > max {
        return None;
    }
    Some(s)
}

pub fn handle_message(bridge: &Bridge, conn: &mut Conn, msg: &Value, ops: &dyn BridgeOps) -> Reply {
    let t = msg.get("t").and_then(|v| v.as_str()).unwrap_or("");
    match t {
        "pair" => {
            if bridge.locked_out() {
                return err_reply("too_many", true);
            }
            let (Some(code), name) = (str_field(msg, "code", 40), str_field(msg, "name", 80).unwrap_or("")) else {
                return err_reply("bad_request", true);
            };
            match bridge.complete_pairing(code, name) {
                Ok(pair) => Reply {
                    json: json!({ "t": "paired", "id": pair.id, "key": B64.encode(&pair.key[..]) }),
                    close: true,
                },
                Err(e) => {
                    if e == "bad_code" {
                        bridge.register_failure();
                    }
                    err_reply(e, true)
                }
            }
        }

        "hello" => {
            if bridge.locked_out() {
                return err_reply("too_many", true);
            }
            let (Some(id), Some(cn)) = (str_field(msg, "id", 64), str_field(msg, "cn", 64)) else {
                return err_reply("bad_request", true);
            };
            let Some(pair) = bridge.find_pair(id) else {
                bridge.register_failure();
                return err_reply("unknown_client", true);
            };
            let Some(sn_raw) = random_bytes::<16>() else { return err_reply("error", true) };
            let sn = B64.encode(sn_raw);
            let mac = mac_b64(&pair.key, &mac_text_server(cn, &sn));
            conn.auth = Some(ConnAuth { pair, sn: sn.clone(), cn: cn.to_string(), last_seq: 0 });
            Reply { json: json!({ "t": "hello_ok", "sn": sn, "mac": mac }), close: false }
        }

        "req" => {
            let Some(auth) = conn.auth.as_mut() else { return err_reply("not_authenticated", true) };
            let seq = msg.get("seq").and_then(|v| v.as_u64()).unwrap_or(0);
            let (Some(body), Some(mac)) = (str_field(msg, "body", MAX_FRAME), str_field(msg, "mac", 128)) else {
                return err_reply("bad_request", true);
            };
            // Sequência estritamente crescente: um pedido gravado não pode ser repetido.
            if seq != auth.last_seq + 1 {
                bridge.register_failure();
                return err_reply("bad_sequence", true);
            }
            if !mac_verify(&auth.pair.key, &mac_text_request(&auth.sn, &auth.cn, seq, body), mac) {
                bridge.register_failure();
                return err_reply("bad_mac", true);
            }
            auth.last_seq = seq;

            let result = run_op(&auth.pair, body, ops);
            let body_out = match result {
                Ok(data) => json!({ "ok": true, "data": data }),
                Err(e) => json!({ "ok": false, "e": e }),
            }
            .to_string();
            let mac_out = mac_b64(&auth.pair.key, &mac_text_response(&auth.sn, &auth.cn, seq, &body_out));
            Reply { json: json!({ "t": "res", "seq": seq, "body": body_out, "mac": mac_out }), close: false }
        }

        _ => err_reply("bad_request", true),
    }
}

fn run_op(pair: &Pair, body: &str, ops: &dyn BridgeOps) -> Result<Value, &'static str> {
    let req: Value = serde_json::from_str(body).map_err(|_| "bad_request")?;
    let op = req.get("op").and_then(|v| v.as_str()).unwrap_or("");
    let args = req.get("args").cloned().unwrap_or(Value::Null);
    let get = |k: &str, max: usize| -> Option<String> { args.get(k)?.as_str().filter(|s| s.len() <= max).map(|s| s.to_string()) };

    match op {
        "status" => Ok(json!({
            "unlocked": ops.unlocked(),
            "version": 2,
            "theme": ops.theme(),
            "glassMode": ops.glass_mode(),
        })),

        "request_unlock" => {
            ops.request_unlock();
            Ok(json!({ "unlocked": ops.unlocked() }))
        }

        "lock" => {
            ops.lock();
            Ok(json!({ "unlocked": false }))
        }

        "copy_secret" => {
            let text = Zeroizing::new(get("text", 2000).ok_or("bad_request")?);
            let secs = ops.copy_secret(&text)?;
            Ok(json!({ "clearSecs": secs }))
        }

        "copy" => {
            let id = get("id", 80).ok_or("bad_request")?;
            let host = get("host", 253).ok_or("bad_request")?;
            let field = get("field", 24).ok_or("bad_request")?;
            if !ops.unlocked() {
                return Err("locked");
            }
            if !ops.approve(&pair.id, &pair.name) {
                return Err("approval_denied");
            }
            let secs = ops.copy_item_field(&id, &host, &field)?;
            Ok(json!({ "clearSecs": secs }))
        }

        "find" => {
            let host = get("host", 253).ok_or("bad_request")?;
            if !ops.unlocked() {
                return Err("locked");
            }
            if !ops.approve(&pair.id, &pair.name) {
                return Err("approval_denied");
            }
            let items: Vec<Value> = ops
                .find(&host)
                .into_iter()
                .filter(|i| host_matches(&i.url, &host))
                .map(|i| json!({ "id": i.id, "title": i.title, "username": i.username, "url": i.url }))
                .collect();
            Ok(json!({ "items": items }))
        }

        "get" => {
            let id = get("id", 80).ok_or("bad_request")?;
            let host = get("host", 253).ok_or("bad_request")?;
            if !ops.unlocked() {
                return Err("locked");
            }
            if !ops.approve(&pair.id, &pair.name) {
                return Err("approval_denied");
            }
            // O app confere o endereço do site outra vez antes de entregar a senha.
            let (username, password) = ops.get(&id, &host)?;
            Ok(json!({ "username": &*username, "password": &*password }))
        }

        "save" => {
            let host = get("host", 253).ok_or("bad_request")?;
            let url = get("url", 1000).unwrap_or_default();
            let username = get("username", 300).unwrap_or_default();
            let password = get("password", 2000).ok_or("bad_request")?;
            let title = get("title", 200).unwrap_or_else(|| host.clone());
            if password.is_empty() || normalize_host(&host).is_empty() {
                return Err("bad_request");
            }
            if !ops.unlocked() {
                return Err("locked");
            }
            if !ops.approve(&pair.id, &pair.name) {
                return Err("approval_denied");
            }
            let result = ops.save(&host, &url, &username, &password, &title)?;
            Ok(json!({ "result": result }))
        }

        _ => Err("bad_request"),
    }
}

/* ============================================================================
 * DPAPI (proteção das chaves de pareamento no disco)
 * ========================================================================== */

#[repr(C)]
struct DataBlob {
    cb_data: u32,
    pb_data: *mut u8,
}

#[link(name = "crypt32")]
unsafe extern "system" {
    fn CryptProtectData(
        data_in: *const DataBlob,
        description: *const u16,
        entropy: *const DataBlob,
        reserved: *mut std::ffi::c_void,
        prompt: *mut std::ffi::c_void,
        flags: u32,
        data_out: *mut DataBlob,
    ) -> i32;
    fn CryptUnprotectData(
        data_in: *const DataBlob,
        description: *mut *mut u16,
        entropy: *const DataBlob,
        reserved: *mut std::ffi::c_void,
        prompt: *mut std::ffi::c_void,
        flags: u32,
        data_out: *mut DataBlob,
    ) -> i32;
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn LocalFree(h: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
}

const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;
const DPAPI_ENTROPY: &[u8] = b"WhaleRocket.Cofre.Bridge.v1";

pub(crate) fn dpapi_protect(data: &[u8]) -> Option<Vec<u8>> {
    unsafe {
        let input = DataBlob { cb_data: data.len() as u32, pb_data: data.as_ptr() as *mut u8 };
        let ent = DataBlob { cb_data: DPAPI_ENTROPY.len() as u32, pb_data: DPAPI_ENTROPY.as_ptr() as *mut u8 };
        let mut out = DataBlob { cb_data: 0, pb_data: std::ptr::null_mut() };
        if CryptProtectData(&input, std::ptr::null(), &ent, std::ptr::null_mut(), std::ptr::null_mut(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) == 0 {
            return None;
        }
        let v = std::slice::from_raw_parts(out.pb_data, out.cb_data as usize).to_vec();
        LocalFree(out.pb_data as *mut std::ffi::c_void);
        Some(v)
    }
}

pub(crate) fn dpapi_unprotect(data: &[u8]) -> Option<Vec<u8>> {
    unsafe {
        let input = DataBlob { cb_data: data.len() as u32, pb_data: data.as_ptr() as *mut u8 };
        let ent = DataBlob { cb_data: DPAPI_ENTROPY.len() as u32, pb_data: DPAPI_ENTROPY.as_ptr() as *mut u8 };
        let mut out = DataBlob { cb_data: 0, pb_data: std::ptr::null_mut() };
        if CryptUnprotectData(&input, std::ptr::null_mut(), &ent, std::ptr::null_mut(), std::ptr::null_mut(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) == 0 {
            return None;
        }
        let v = std::slice::from_raw_parts(out.pb_data, out.cb_data as usize).to_vec();
        LocalFree(out.pb_data as *mut std::ffi::c_void);
        Some(v)
    }
}

/* ============================================================================
 * Canal local (named pipe)
 * ========================================================================== */

#[link(name = "kernel32")]
unsafe extern "system" {
    fn CreateNamedPipeW(
        name: *const u16,
        open_mode: u32,
        pipe_mode: u32,
        max_instances: u32,
        out_buffer: u32,
        in_buffer: u32,
        default_timeout: u32,
        security: *mut SecurityAttributes,
    ) -> isize;
    fn ConnectNamedPipe(h: isize, overlapped: *mut std::ffi::c_void) -> i32;
    fn DisconnectNamedPipe(h: isize) -> i32;
    fn ReadFile(h: isize, buf: *mut u8, n: u32, read: *mut u32, overlapped: *mut std::ffi::c_void) -> i32;
    fn WriteFile(h: isize, buf: *const u8, n: u32, written: *mut u32, overlapped: *mut std::ffi::c_void) -> i32;
    fn FlushFileBuffers(h: isize) -> i32;
    fn CloseHandle(h: isize) -> i32;
    fn CancelIoEx(h: isize, overlapped: *mut std::ffi::c_void) -> i32;
    fn GetLastError() -> u32;
    fn GetCurrentProcess() -> isize;
}

#[link(name = "advapi32")]
unsafe extern "system" {
    fn OpenProcessToken(process: isize, access: u32, token: *mut isize) -> i32;
    fn GetTokenInformation(token: isize, class: u32, info: *mut std::ffi::c_void, len: u32, ret_len: *mut u32) -> i32;
    fn ConvertSidToStringSidW(sid: *mut std::ffi::c_void, out: *mut *mut u16) -> i32;
    fn ConvertStringSecurityDescriptorToSecurityDescriptorW(
        sddl: *const u16,
        revision: u32,
        sd: *mut *mut std::ffi::c_void,
        sd_size: *mut u32,
    ) -> i32;
}

#[repr(C)]
struct SecurityAttributes {
    length: u32,
    security_descriptor: *mut std::ffi::c_void,
    inherit_handle: i32,
}

const INVALID_HANDLE: isize = -1;
const PIPE_ACCESS_DUPLEX: u32 = 0x3;
const FILE_FLAG_FIRST_PIPE_INSTANCE: u32 = 0x0008_0000;
const PIPE_REJECT_REMOTE_CLIENTS: u32 = 0x8;
const PIPE_UNLIMITED_INSTANCES: u32 = 255;
const ERROR_PIPE_CONNECTED: u32 = 535;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn pipe_name() -> String {
    let user: String = std::env::var("USERNAME")
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    format!(r"\\.\pipe\WhaleRocketCofre-{}", user)
}

/// SID (texto) do usuário atual, para a DACL do canal.
fn current_user_sid() -> Option<String> {
    unsafe {
        let mut token: isize = 0;
        if OpenProcessToken(GetCurrentProcess(), 0x8, &mut token) == 0 {
            return None;
        }
        let mut len = 0u32;
        GetTokenInformation(token, 1, std::ptr::null_mut(), 0, &mut len); // TokenUser
        if len == 0 {
            CloseHandle(token);
            return None;
        }
        let mut buf = vec![0u8; len as usize];
        let ok = GetTokenInformation(token, 1, buf.as_mut_ptr() as *mut std::ffi::c_void, len, &mut len);
        CloseHandle(token);
        if ok == 0 {
            return None;
        }
        // TOKEN_USER começa com o ponteiro do SID.
        let sid_ptr = *(buf.as_ptr() as *const *mut std::ffi::c_void);
        let mut out: *mut u16 = std::ptr::null_mut();
        if ConvertSidToStringSidW(sid_ptr, &mut out) == 0 || out.is_null() {
            return None;
        }
        let mut n = 0usize;
        while *out.add(n) != 0 {
            n += 1;
        }
        let s = String::from_utf16_lossy(std::slice::from_raw_parts(out, n));
        LocalFree(out as *mut std::ffi::c_void);
        Some(s)
    }
}

struct PipeConn {
    h: isize,
}

impl Read for PipeConn {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let mut read = 0u32;
        let ok = unsafe { ReadFile(self.h, buf.as_mut_ptr(), buf.len() as u32, &mut read, std::ptr::null_mut()) };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(read as usize)
    }
}

impl Write for PipeConn {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let mut written = 0u32;
        let ok = unsafe { WriteFile(self.h, buf.as_ptr(), buf.len() as u32, &mut written, std::ptr::null_mut()) };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(written as usize)
    }
    fn flush(&mut self) -> io::Result<()> {
        unsafe { FlushFileBuffers(self.h) };
        Ok(())
    }
}

impl Drop for PipeConn {
    fn drop(&mut self) {
        unsafe {
            DisconnectNamedPipe(self.h);
            CloseHandle(self.h);
        }
    }
}

fn read_frame(r: &mut impl Read) -> io::Result<Option<Vec<u8>>> {
    let mut len_buf = [0u8; 4];
    match r.read_exact(&mut len_buf) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }
    let len = u32::from_le_bytes(len_buf) as usize;
    if len == 0 || len > MAX_FRAME {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "tamanho inválido"));
    }
    let mut data = vec![0u8; len];
    r.read_exact(&mut data)?;
    Ok(Some(data))
}

fn write_frame(w: &mut impl Write, data: &[u8]) -> io::Result<()> {
    w.write_all(&(data.len() as u32).to_le_bytes())?;
    w.write_all(data)?;
    w.flush()
}

/* ============================================================================
 * Integração com o app (cofre aberto, aprovação, janela)
 * ========================================================================== */

static APPROVALS: Mutex<Vec<(String, Instant)>> = Mutex::new(Vec::new());
static PENDING: Mutex<Vec<(u64, mpsc::Sender<bool>)>> = Mutex::new(Vec::new());
static APPROVE_LOCK: Mutex<()> = Mutex::new(());
static NEXT_REQUEST: AtomicU64 = AtomicU64::new(1);
static ACTIVE_CONNECTIONS: AtomicUsize = AtomicUsize::new(0);
static PIPE_LISTENING: AtomicBool = AtomicBool::new(false);

/// Chamado quando o cofre bloqueia: as aprovações dos navegadores acabam junto.
pub fn on_vault_locked() {
    if let Ok(mut g) = APPROVALS.lock() {
        g.clear();
    }
}

fn is_approved(pair_id: &str) -> bool {
    let Ok(mut g) = APPROVALS.lock() else { return false };
    g.retain(|(_, until)| *until > Instant::now());
    g.iter().any(|(id, _)| id == pair_id)
}

pub(crate) fn bring_main_window_forward(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

struct AppOps {
    app: tauri::AppHandle,
}

impl BridgeOps for AppOps {
    fn unlocked(&self) -> bool {
        crate::cofre::bridge_unlocked(&self.app)
    }

    fn find(&self, host: &str) -> Vec<FoundItem> {
        crate::cofre::bridge_find(&self.app, host)
    }

    fn get(&self, id: &str, host: &str) -> Result<(Zeroizing<String>, Zeroizing<String>), &'static str> {
        crate::cofre::bridge_get(&self.app, id, host)
    }

    fn save(&self, host: &str, url: &str, username: &str, password: &str, title: &str) -> Result<&'static str, &'static str> {
        crate::cofre::bridge_save(&self.app, host, url, username, password, title)
    }

    fn request_unlock(&self) {
        bring_main_window_forward(&self.app);
        let _ = self.app.emit("wr-cofre-request-unlock", ());
    }

    fn theme(&self) -> String {
        crate::connect::current_theme()
    }

    fn glass_mode(&self) -> String {
        crate::connect::current_glass_mode()
    }

    fn lock(&self) {
        crate::cofre::bridge_lock(&self.app);
    }

    fn copy_item_field(&self, id: &str, host: &str, field: &str) -> Result<u32, &'static str> {
        crate::cofre::bridge_copy_item_field(&self.app, id, host, field)
    }

    fn copy_secret(&self, text: &str) -> Result<u32, &'static str> {
        crate::cofre::bridge_copy_secret(text)
    }

    fn approve(&self, pair_id: &str, pair_name: &str) -> bool {
        if is_approved(pair_id) {
            return true;
        }
        // Um pedido de cada vez: o segundo já encontra a decisão do primeiro.
        let Ok(_guard) = APPROVE_LOCK.lock() else { return false };
        if is_approved(pair_id) {
            return true;
        }
        let request_id = NEXT_REQUEST.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        if let Ok(mut g) = PENDING.lock() {
            g.push((request_id, tx));
        }
        bring_main_window_forward(&self.app);
        let _ = self.app.emit("wr-cofre-bridge-approval", json!({ "requestId": request_id, "client": pair_name }));
        let allowed = rx.recv_timeout(APPROVAL_WAIT).unwrap_or(false);
        if let Ok(mut g) = PENDING.lock() {
            g.retain(|(id, _)| *id != request_id);
        }
        if allowed {
            if let Ok(mut g) = APPROVALS.lock() {
                g.push((pair_id.to_string(), Instant::now() + APPROVAL_TTL));
            }
        }
        allowed
    }
}

fn handle_connection(app: tauri::AppHandle, mut conn: PipeConn) {
    let done = Arc::new(AtomicBool::new(false));
    // Vigia: uma conexão que fica parada não segura a thread para sempre.
    {
        let done = Arc::clone(&done);
        let h = conn.h;
        std::thread::spawn(move || {
            let start = Instant::now();
            while start.elapsed() < CONNECTION_LIFETIME {
                if done.load(Ordering::Relaxed) {
                    return;
                }
                std::thread::sleep(Duration::from_secs(1));
            }
            if !done.load(Ordering::Relaxed) {
                unsafe { CancelIoEx(h, std::ptr::null_mut()) };
            }
        });
    }

    let bridge = app.state::<Bridge>();
    let ops = AppOps { app: app.clone() };
    let mut state = Conn::default();

    loop {
        let frame = match read_frame(&mut conn) {
            Ok(Some(f)) => f,
            _ => break,
        };
        let Ok(msg) = serde_json::from_slice::<Value>(&frame) else {
            let _ = write_frame(&mut conn, br#"{"t":"error","e":"bad_request"}"#);
            break;
        };
        let reply = handle_message(&bridge, &mut state, &msg, &ops);
        if write_frame(&mut conn, reply.json.to_string().as_bytes()).is_err() || reply.close {
            break;
        }
    }
    done.store(true, Ordering::Relaxed);
    ACTIVE_CONNECTIONS.fetch_sub(1, Ordering::Relaxed);
}

pub fn start_bridge_server(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let name = wide(&pipe_name());
        // DACL: só o usuário atual. Se não der para descobrir o SID, usuários interativos (e a
        // autenticação por HMAC continua valendo).
        let sddl = match current_user_sid() {
            Some(sid) => format!("D:(A;;GRGW;;;{})", sid),
            None => "D:(A;;GRGW;;;IU)".to_string(),
        };
        let sddl_w = wide(&sddl);
        let mut psd: *mut std::ffi::c_void = std::ptr::null_mut();
        let sd_ok = unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl_w.as_ptr(), 1, &mut psd, std::ptr::null_mut()) != 0
        };
        if !sd_ok {
            return; // sem DACL não abrimos o canal
        }
        let mut sa = SecurityAttributes {
            length: std::mem::size_of::<SecurityAttributes>() as u32,
            security_descriptor: psd,
            inherit_handle: 0,
        };

        let mut first = true;
        loop {
            let mut open_mode = PIPE_ACCESS_DUPLEX;
            if first {
                open_mode |= FILE_FLAG_FIRST_PIPE_INSTANCE;
            }
            let h = unsafe {
                CreateNamedPipeW(
                    name.as_ptr(),
                    open_mode,
                    PIPE_REJECT_REMOTE_CLIENTS, // byte, espera, sem clientes remotos
                    PIPE_UNLIMITED_INSTANCES,
                    64 * 1024,
                    64 * 1024,
                    0,
                    &mut sa,
                )
            };
            if h == INVALID_HANDLE {
                // Já existe outro dono do nome (outra instância ou um intruso): tenta de novo depois.
                PIPE_LISTENING.store(false, Ordering::Relaxed);
                std::thread::sleep(Duration::from_secs(5));
                continue;
            }
            first = false;
            PIPE_LISTENING.store(true, Ordering::Relaxed);

            let connected = unsafe { ConnectNamedPipe(h, std::ptr::null_mut()) != 0 || GetLastError() == ERROR_PIPE_CONNECTED };
            if !connected {
                unsafe { CloseHandle(h) };
                continue;
            }
            if ACTIVE_CONNECTIONS.fetch_add(1, Ordering::Relaxed) >= MAX_CONNECTIONS {
                ACTIVE_CONNECTIONS.fetch_sub(1, Ordering::Relaxed);
                drop(PipeConn { h });
                continue;
            }
            let app2 = app.clone();
            std::thread::spawn(move || handle_connection(app2, PipeConn { h }));
        }
    });
}

/* ============================================================================
 * Registro do programa auxiliar nos navegadores
 * ========================================================================== */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostRegistration {
    pub browser: String,
    pub ok: bool,
}

fn install_dir() -> Option<PathBuf> {
    std::env::current_exe().ok()?.parent().map(|p| p.to_path_buf())
}

pub fn host_exe_path() -> Option<PathBuf> {
    let p = install_dir()?.join("cofre-host.exe");
    p.exists().then_some(p)
}

pub fn extension_dir(kind: &str) -> Option<PathBuf> {
    let p = install_dir()?.join("extension").join(kind);
    p.exists().then_some(p)
}

fn manifests_dir() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("APPDATA").map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("WhaleRocket").join("native-host")
}

/// Cria os manifestos e as chaves do registro (idempotente). O app roda como administrador, então
/// as chaves ficam em HKLM; se falhar, tenta o usuário atual (HKCU).
pub fn register_native_host() -> Vec<HostRegistration> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    let mut report = Vec::new();
    let Some(exe) = host_exe_path() else {
        return vec![HostRegistration { browser: "programa auxiliar".to_string(), ok: false }];
    };
    let dir = manifests_dir();
    if std::fs::create_dir_all(&dir).is_err() {
        return vec![HostRegistration { browser: "pasta de integração".to_string(), ok: false }];
    }
    let exe_str = exe.to_string_lossy().to_string();

    let chromium = json!({
        "name": HOST_NAME,
        "description": "WR Cofre (Whale Rocket)",
        "path": exe_str,
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{}/", EXTENSION_ID)],
    });
    let firefox = json!({
        "name": HOST_NAME,
        "description": "WR Cofre (Whale Rocket)",
        "path": exe_str,
        "type": "stdio",
        "allowed_extensions": [FIREFOX_ID],
    });
    let chromium_path = dir.join(format!("{}.chromium.json", HOST_NAME));
    let firefox_path = dir.join(format!("{}.firefox.json", HOST_NAME));
    let wrote_c = std::fs::write(&chromium_path, serde_json::to_string_pretty(&chromium).unwrap_or_default()).is_ok();
    let wrote_f = std::fs::write(&firefox_path, serde_json::to_string_pretty(&firefox).unwrap_or_default()).is_ok();

    let targets: [(&str, &str, &PathBuf, bool); 4] = [
        ("Google Chrome", r"SOFTWARE\Google\Chrome\NativeMessagingHosts", &chromium_path, wrote_c),
        ("Microsoft Edge", r"SOFTWARE\Microsoft\Edge\NativeMessagingHosts", &chromium_path, wrote_c),
        ("Brave", r"SOFTWARE\BraveSoftware\Brave-Browser\NativeMessagingHosts", &chromium_path, wrote_c),
        ("Firefox", r"SOFTWARE\Mozilla\NativeMessagingHosts", &firefox_path, wrote_f),
    ];
    for (browser, key_path, manifest, wrote) in targets {
        let full = format!(r"{}\{}", key_path, HOST_NAME);
        let value = manifest.to_string_lossy().to_string();
        let mut ok = false;
        if wrote {
            ok = RegKey::predef(HKEY_LOCAL_MACHINE)
                .create_subkey(&full)
                .and_then(|(k, _)| k.set_value("", &value))
                .is_ok();
            if !ok {
                ok = RegKey::predef(HKEY_CURRENT_USER)
                    .create_subkey(&full)
                    .and_then(|(k, _)| k.set_value("", &value))
                    .is_ok();
            }
        }
        report.push(HostRegistration { browser: browser.to_string(), ok });
    }
    report
}

/// Remove as chaves do registro (usado ao desinstalar).
pub fn unregister_native_host() {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;
    for key_path in [
        r"SOFTWARE\Google\Chrome\NativeMessagingHosts",
        r"SOFTWARE\Microsoft\Edge\NativeMessagingHosts",
        r"SOFTWARE\BraveSoftware\Brave-Browser\NativeMessagingHosts",
        r"SOFTWARE\Mozilla\NativeMessagingHosts",
    ] {
        let full = format!(r"{}\{}", key_path, HOST_NAME);
        let _ = RegKey::predef(HKEY_LOCAL_MACHINE).delete_subkey_all(&full);
        let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(&full);
    }
}

/* ============================================================================
 * Comandos (tela do WR Cofre → Navegador)
 * ========================================================================== */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairInfo {
    pub id: String,
    pub name: String,
    pub created_at: u64,
    pub approved: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeStatus {
    pub listening: bool,
    pub pairs: Vec<PairInfo>,
    pub pairing_code: Option<String>,
    pub pairing_expires_in: Option<u64>,
    pub host_installed: bool,
    pub chromium_dir: Option<String>,
    pub firefox_dir: Option<String>,
    pub extension_id: String,
}

#[tauri::command]
pub fn cofre_bridge_status(bridge: tauri::State<'_, Bridge>) -> BridgeStatus {
    let pairs = bridge
        .list_pairs()
        .into_iter()
        .map(|(id, name, created_at)| PairInfo { approved: is_approved(&id), id, name, created_at })
        .collect();
    let remaining = bridge.pairing_remaining_secs();
    BridgeStatus {
        listening: PIPE_LISTENING.load(Ordering::Relaxed),
        pairs,
        pairing_code: None, // o código só é mostrado por `cofre_bridge_start_pairing`
        pairing_expires_in: remaining,
        host_installed: host_exe_path().is_some(),
        chromium_dir: extension_dir("chromium").map(|p| p.to_string_lossy().to_string()),
        firefox_dir: extension_dir("firefox").map(|p| p.to_string_lossy().to_string()),
        extension_id: EXTENSION_ID.to_string(),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingCode {
    pub code: String,
    pub expires_in: u64,
}

/// Gera um código de pareamento novo (2 minutos). Só com o cofre aberto.
#[tauri::command]
pub fn cofre_bridge_start_pairing(app: tauri::AppHandle, bridge: tauri::State<'_, Bridge>) -> Result<PairingCode, String> {
    if !crate::cofre::bridge_unlocked(&app) {
        return Err("Abra o cofre para parear um navegador.".to_string());
    }
    let (code, ttl) = bridge
        .start_pairing()
        .ok_or_else(|| "Não foi possível gerar o código.".to_string())?;
    Ok(PairingCode { code: format!("{}-{}", &code[..4], &code[4..]), expires_in: ttl })
}

#[tauri::command]
pub fn cofre_bridge_cancel_pairing(bridge: tauri::State<'_, Bridge>) {
    bridge.cancel_pairing();
}

#[tauri::command]
pub fn cofre_bridge_remove_pair(bridge: tauri::State<'_, Bridge>, id: String) {
    bridge.remove_pair(&id);
    if let Ok(mut g) = APPROVALS.lock() {
        g.retain(|(pid, _)| *pid != id);
    }
}

/// Resposta da janela de aprovação: permitir ou negar o uso do cofre pelo navegador.
#[tauri::command]
pub fn cofre_bridge_approve(request_id: u64, allow: bool) {
    if let Ok(g) = PENDING.lock() {
        if let Some((_, tx)) = g.iter().find(|(id, _)| *id == request_id) {
            let _ = tx.send(allow);
        }
    }
}

#[tauri::command]
pub fn cofre_bridge_repair() -> Vec<HostRegistration> {
    register_native_host()
}

/// Abre a pasta da extensão no Explorer (`kind`: "chromium" ou "firefox").
#[tauri::command]
pub fn cofre_bridge_open_folder(kind: String) -> Result<(), String> {
    let dir = extension_dir(if kind == "firefox" { "firefox" } else { "chromium" })
        .ok_or_else(|| "A pasta da extensão não foi encontrada. Reinstale o Whale Rocket.".to_string())?;
    std::process::Command::new("explorer.exe")
        .arg(dir)
        .spawn()
        .map_err(|_| "Não foi possível abrir a pasta.".to_string())?;
    Ok(())
}

/// Inicia o canal local e registra o programa auxiliar nos navegadores.
pub fn start_bridge(app: tauri::AppHandle) {
    let report = register_native_host();
    let _ = report; // o estado detalhado aparece na tela (Reparar integração)
    start_bridge_server(app);
}

/* ============================================================================
 * Testes
 * ========================================================================== */

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    struct MockOps {
        unlocked: AtomicBool,
        approve: AtomicBool,
        saved: Mutex<Vec<(String, String, String)>>,
    }

    impl MockOps {
        fn new(unlocked: bool, approve: bool) -> Self {
            Self { unlocked: AtomicBool::new(unlocked), approve: AtomicBool::new(approve), saved: Mutex::new(Vec::new()) }
        }
    }

    impl BridgeOps for MockOps {
        fn unlocked(&self) -> bool {
            self.unlocked.load(Ordering::Relaxed)
        }
        fn find(&self, _host: &str) -> Vec<FoundItem> {
            vec![
                FoundItem { id: "1".into(), title: "Banco".into(), username: "ana".into(), url: "https://www.banco.com/login".into() },
                FoundItem { id: "2".into(), title: "Outro".into(), username: "bia".into(), url: "https://outro.com".into() },
            ]
        }
        fn get(&self, id: &str, host: &str) -> Result<(Zeroizing<String>, Zeroizing<String>), &'static str> {
            if id != "1" {
                return Err("not_found");
            }
            if !host_matches("https://www.banco.com/login", host) {
                return Err("host_mismatch");
            }
            Ok((Zeroizing::new("ana".to_string()), Zeroizing::new("s3nha!".to_string())))
        }
        fn save(&self, host: &str, _url: &str, username: &str, password: &str, _title: &str) -> Result<&'static str, &'static str> {
            self.saved.lock().unwrap().push((host.into(), username.into(), password.into()));
            Ok("created")
        }
        fn request_unlock(&self) {}
        fn approve(&self, _id: &str, _name: &str) -> bool {
            self.approve.load(Ordering::Relaxed)
        }
    }

    // Cliente de teste: faz o mesmo que a extensão (JS) faz.
    struct TestClient {
        key: Vec<u8>,
        id: String,
        cn: String,
        sn: String,
        seq: u64,
    }

    fn pair_client(bridge: &Bridge, ops: &MockOps) -> TestClient {
        let (code, _) = bridge.start_pairing().unwrap();
        let mut conn = Conn::default();
        let r = handle_message(bridge, &mut conn, &json!({ "t": "pair", "code": code.to_lowercase(), "name": "Chrome" }), ops);
        assert_eq!(r.json["t"], "paired", "{:?}", r.json);
        TestClient {
            key: B64.decode(r.json["key"].as_str().unwrap()).unwrap(),
            id: r.json["id"].as_str().unwrap().to_string(),
            cn: String::new(),
            sn: String::new(),
            seq: 0,
        }
    }

    fn connect(bridge: &Bridge, ops: &MockOps, c: &mut TestClient) -> Conn {
        let mut conn = Conn::default();
        c.cn = B64.encode(random_bytes::<16>().unwrap());
        c.seq = 0;
        let r = handle_message(bridge, &mut conn, &json!({ "t": "hello", "id": c.id, "cn": c.cn }), ops);
        assert_eq!(r.json["t"], "hello_ok", "{:?}", r.json);
        c.sn = r.json["sn"].as_str().unwrap().to_string();
        // O servidor precisa provar que conhece a chave.
        assert!(mac_verify(&c.key, &mac_text_server(&c.cn, &c.sn), r.json["mac"].as_str().unwrap()));
        conn
    }

    fn request(bridge: &Bridge, ops: &MockOps, conn: &mut Conn, c: &mut TestClient, op: &str, args: Value) -> Reply {
        c.seq += 1;
        let body = json!({ "op": op, "args": args }).to_string();
        let mac = mac_b64(&c.key, &mac_text_request(&c.sn, &c.cn, c.seq, &body));
        handle_message(bridge, conn, &json!({ "t": "req", "seq": c.seq, "body": body, "mac": mac }), ops)
    }

    /// Faz o pedido e confere o HMAC da resposta (sem emprestar `c` duas vezes ao mesmo tempo).
    macro_rules! op {
        ($b:expr, $o:expr, $conn:expr, $c:expr, $op:expr, $args:expr) => {{
            let r = request($b, $o, $conn, &mut $c, $op, $args);
            parse_res(&$c, &r)
        }};
    }

    fn parse_res(c: &TestClient, r: &Reply) -> Value {
        assert_eq!(r.json["t"], "res", "{:?}", r.json);
        let body = r.json["body"].as_str().unwrap();
        assert!(mac_verify(&c.key, &mac_text_response(&c.sn, &c.cn, c.seq, body), r.json["mac"].as_str().unwrap()), "MAC da resposta inválido");
        serde_json::from_str(body).unwrap()
    }

    #[test]
    fn pareia_e_conversa_com_autenticacao_mutua() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        let mut c = pair_client(&bridge, &ops);
        let mut conn = connect(&bridge, &ops, &mut c);
        let r = request(&bridge, &ops, &mut conn, &mut c, "status", json!({}));
        let v = parse_res(&c, &r);
        assert_eq!(v["ok"], true);
        assert_eq!(v["data"]["unlocked"], true);
        assert_eq!(v["data"]["theme"], "dark");
        assert_eq!(v["data"]["glassMode"], "balanced");
    }

    #[test]
    fn codigo_errado_e_recusado_e_conta_tentativas() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        bridge.start_pairing().unwrap();
        let mut conn = Conn::default();
        let r = handle_message(&bridge, &mut conn, &json!({ "t": "pair", "code": "ZZZZ-ZZZZ", "name": "X" }), &ops);
        assert_eq!(r.json["e"], "bad_code");
        // sem sessão aberta
        let b2 = Bridge::new(None);
        let r = handle_message(&b2, &mut Conn::default(), &json!({ "t": "pair", "code": "AAAA-AAAA", "name": "X" }), &ops);
        assert_eq!(r.json["e"], "no_pairing_open");
    }

    #[test]
    fn apos_cinco_erros_o_codigo_e_cancelado() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        let (code, _) = bridge.start_pairing().unwrap();
        for _ in 0..5 {
            let r = handle_message(&bridge, &mut Conn::default(), &json!({ "t": "pair", "code": "00000000", "name": "X" }), &ops);
            assert_eq!(r.json["e"], "bad_code");
        }
        // o código certo já não vale mais
        let r = handle_message(&bridge, &mut Conn::default(), &json!({ "t": "pair", "code": code, "name": "X" }), &ops);
        assert!(r.json["e"] == "too_many" || r.json["e"] == "no_pairing_open", "{:?}", r.json);
    }

    #[test]
    fn codigo_so_vale_uma_vez() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        let (code, _) = bridge.start_pairing().unwrap();
        let r1 = handle_message(&bridge, &mut Conn::default(), &json!({ "t": "pair", "code": code, "name": "A" }), &ops);
        assert_eq!(r1.json["t"], "paired");
        let r2 = handle_message(&bridge, &mut Conn::default(), &json!({ "t": "pair", "code": code, "name": "B" }), &ops);
        assert_eq!(r2.json["e"], "no_pairing_open");
    }

    #[test]
    fn cliente_desconhecido_e_recusado() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        let r = handle_message(&bridge, &mut Conn::default(), &json!({ "t": "hello", "id": "naoexiste", "cn": "abc" }), &ops);
        assert_eq!(r.json["e"], "unknown_client");
        assert!(r.close);
    }

    #[test]
    fn pedido_com_mac_errado_e_recusado() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        let mut c = pair_client(&bridge, &ops);
        let mut conn = connect(&bridge, &ops, &mut c);
        let body = json!({ "op": "status", "args": {} }).to_string();
        let r = handle_message(&bridge, &mut conn, &json!({ "t": "req", "seq": 1, "body": body, "mac": B64.encode([0u8; 32]) }), &ops);
        assert_eq!(r.json["e"], "bad_mac");
        assert!(r.close);
    }

    #[test]
    fn corpo_alterado_depois_de_assinado_e_recusado() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        let mut c = pair_client(&bridge, &ops);
        let mut conn = connect(&bridge, &ops, &mut c);
        let body = json!({ "op": "find", "args": { "host": "banco.com" } }).to_string();
        let mac = mac_b64(&c.key, &mac_text_request(&c.sn, &c.cn, 1, &body));
        let tampered = body.replace("banco.com", "evil.com");
        let r = handle_message(&bridge, &mut conn, &json!({ "t": "req", "seq": 1, "body": tampered, "mac": mac }), &ops);
        assert_eq!(r.json["e"], "bad_mac");
    }

    #[test]
    fn repetir_o_mesmo_pedido_e_recusado() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        let mut c = pair_client(&bridge, &ops);
        let mut conn = connect(&bridge, &ops, &mut c);
        let body = json!({ "op": "status", "args": {} }).to_string();
        let mac = mac_b64(&c.key, &mac_text_request(&c.sn, &c.cn, 1, &body));
        let msg = json!({ "t": "req", "seq": 1, "body": body, "mac": mac });
        assert_eq!(handle_message(&bridge, &mut conn, &msg, &ops).json["t"], "res");
        let again = handle_message(&bridge, &mut conn, &msg, &ops);
        assert_eq!(again.json["e"], "bad_sequence");
    }

    #[test]
    fn pedido_gravado_em_outra_conexao_nao_serve() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        let mut c = pair_client(&bridge, &ops);
        let mut conn1 = connect(&bridge, &ops, &mut c);
        let body = json!({ "op": "status", "args": {} }).to_string();
        let mac = mac_b64(&c.key, &mac_text_request(&c.sn, &c.cn, 1, &body));
        let recorded = json!({ "t": "req", "seq": 1, "body": body, "mac": mac });
        assert_eq!(handle_message(&bridge, &mut conn1, &recorded, &ops).json["t"], "res");
        // Nova conexão (novo sn): o pedido gravado não confere.
        let mut conn2 = connect(&bridge, &ops, &mut c);
        let r = handle_message(&bridge, &mut conn2, &recorded, &ops);
        assert_eq!(r.json["e"], "bad_mac");
    }

    #[test]
    fn pedido_sem_hello_e_recusado() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        let r = handle_message(&bridge, &mut Conn::default(), &json!({ "t": "req", "seq": 1, "body": "{}", "mac": "x" }), &ops);
        assert_eq!(r.json["e"], "not_authenticated");
    }

    #[test]
    fn find_so_devolve_logins_do_site_pedido() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        let mut c = pair_client(&bridge, &ops);
        let mut conn = connect(&bridge, &ops, &mut c);
        let r = request(&bridge, &ops, &mut conn, &mut c, "find", json!({ "host": "login.banco.com" }));
        let v = parse_res(&c, &r);
        let items = v["data"]["items"].as_array().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["id"], "1");
    }

    #[test]
    fn get_entrega_a_senha_so_para_o_site_certo() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        let mut c = pair_client(&bridge, &ops);
        let mut conn = connect(&bridge, &ops, &mut c);
        let ok = op!(&bridge, &ops, &mut conn, c, "get", json!({ "id": "1", "host": "banco.com" }));
        assert_eq!(ok["ok"], true);
        assert_eq!(ok["data"]["password"], "s3nha!");
        let bad = op!(&bridge, &ops, &mut conn, c, "get", json!({ "id": "1", "host": "banco.com.evil.com" }));
        assert_eq!(bad["ok"], false);
        assert_eq!(bad["e"], "host_mismatch");
    }

    #[test]
    fn cofre_bloqueado_nao_entrega_nada() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(false, true));
        let mut c = pair_client(&bridge, &ops);
        let mut conn = connect(&bridge, &ops, &mut c);
        for (op, args) in [
            ("find", json!({ "host": "banco.com" })),
            ("get", json!({ "id": "1", "host": "banco.com" })),
            ("save", json!({ "host": "x.com", "password": "p" })),
        ] {
            let v = op!(&bridge, &ops, &mut conn, c, op, args);
            assert_eq!(v["e"], "locked", "op {}", op);
        }
    }

    #[test]
    fn sem_aprovacao_nao_entrega_nada() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, false));
        let mut c = pair_client(&bridge, &ops);
        let mut conn = connect(&bridge, &ops, &mut c);
        let v = op!(&bridge, &ops, &mut conn, c, "get", json!({ "id": "1", "host": "banco.com" }));
        assert_eq!(v["e"], "approval_denied");
        let v = op!(&bridge, &ops, &mut conn, c, "save", json!({ "host": "x.com", "password": "p" }));
        assert_eq!(v["e"], "approval_denied");
    }

    #[test]
    fn salvar_chega_ao_cofre() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        let mut c = pair_client(&bridge, &ops);
        let mut conn = connect(&bridge, &ops, &mut c);
        let v = op!(
            &bridge,
            &ops,
            &mut conn,
            c,
            "save",
            json!({ "host": "site.com", "url": "https://site.com", "username": "lu", "password": "abc" })
        );
        assert_eq!(v["data"]["result"], "created");
        assert_eq!(ops.saved.lock().unwrap().len(), 1);
        // senha vazia nunca é salva
        let v = op!(&bridge, &ops, &mut conn, c, "save", json!({ "host": "site.com", "password": "" }));
        assert_eq!(v["e"], "bad_request");
    }

    #[test]
    fn muitas_falhas_bloqueiam_novas_tentativas() {
        let (bridge, ops) = (Bridge::new(None), MockOps::new(true, true));
        for _ in 0..FAIL_LIMIT {
            let _ = handle_message(&bridge, &mut Conn::default(), &json!({ "t": "hello", "id": "x", "cn": "y" }), &ops);
        }
        let r = handle_message(&bridge, &mut Conn::default(), &json!({ "t": "hello", "id": "x", "cn": "y" }), &ops);
        assert_eq!(r.json["e"], "too_many");
    }

    #[test]
    fn casamento_de_enderecos() {
        assert!(host_matches("https://www.banco.com/login", "banco.com"));
        assert!(host_matches("https://banco.com", "www.banco.com"));
        assert!(host_matches("banco.com", "conta.banco.com")); // subdomínio do salvo
        assert!(!host_matches("https://conta.banco.com", "banco.com")); // o contrário não
        assert!(!host_matches("https://banco.com", "banco.com.evil.com"));
        assert!(!host_matches("https://banco.com", "evilbanco.com"));
        assert!(!host_matches("", "banco.com"));
        assert!(!host_matches("https://banco.com", ""));
        assert_eq!(normalize_host("HTTPS://user:pw@WWW.Exemplo.com:8443/a?b#c"), "exemplo.com");
    }

    #[test]
    fn vetores_fixos_do_hmac_para_a_extensao() {
        // A extensão (JS) calcula o mesmo valor; ver extension/tests/protocol.test.mjs.
        let key = [7u8; 32];
        // Valor calculado pelo JavaScript da extensão (protocol.test.mjs imprime VETOR_HMAC_JS).
        assert_eq!(
            mac_b64(&key, &mac_text_request("c24=", "Y24=", 1, r#"{"op":"status","args":{}}"#)),
            "3MiP6jIOYNIgSTfsIg5Ufh/o5oZFt0zMIFVhRyUSoHQ="
        );
    }

    #[test]
    fn dpapi_ida_e_volta() {
        let secret = [42u8; 32];
        let blob = dpapi_protect(&secret).expect("proteger");
        assert_ne!(&blob[..], &secret[..]);
        assert_eq!(dpapi_unprotect(&blob).expect("abrir"), secret.to_vec());
    }

    #[test]
    fn frames_sao_lidos_e_escritos() {
        let mut buf: Vec<u8> = Vec::new();
        write_frame(&mut buf, b"{\"a\":1}").unwrap();
        let mut cur = std::io::Cursor::new(buf);
        assert_eq!(read_frame(&mut cur).unwrap().unwrap(), b"{\"a\":1}");
        assert!(read_frame(&mut cur).unwrap().is_none());
        // tamanho absurdo é recusado
        let mut bad = std::io::Cursor::new(u32::MAX.to_le_bytes().to_vec());
        assert!(read_frame(&mut bad).is_err());
    }
}
