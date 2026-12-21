//! WR Cofre — cofre local de senhas e notas, 100% offline e criptografado.
//!
//! Segurança (resumo):
//! - Uma chave de dados aleatória de 256 bits (DK) cifra o conteúdo com XChaCha20-Poly1305.
//! - A DK fica "embrulhada" (cifrada) pela chave derivada da senha mestra com Argon2id e,
//!   opcionalmente, por outra derivada da chave de recuperação. Trocar a senha mestra só
//!   reembrulha a DK.
//! - O cabeçalho inteiro é autenticado (AAD): qualquer alteração no arquivo é detectada.
//! - A chave e os segredos só ficam na memória com o cofre aberto e são apagados ao bloquear.
//! - Nada aqui entra em log, evento ou mensagem de erro.

use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    Key, XChaCha20Poly1305, XNonce,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

const MAGIC: &[u8; 8] = b"WRCOFRE1";
const FORMAT_VERSION: u8 = 1;
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 24;
const KEY_LEN: usize = 32;
/// Chave embrulhada = nonce + chave cifrada + etiqueta de autenticação.
const WRAP_LEN: usize = NONCE_LEN + KEY_LEN + 16;
const WRAP_AAD: &[u8] = b"wrcofre-wrap-v1";
const MAX_ITEMS: usize = 5000;
const CLIPBOARD_CLEAR_SECS: u32 = 20;
const MIN_MASTER_LEN: usize = 8;
const RECOVERY_BYTES: usize = 20;
const B32: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/* ============================================================================
 * Modelo de dados
 * ========================================================================== */

#[derive(Serialize, Deserialize, Clone, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
pub struct CofreField {
    pub label: String,
    pub value: String,
    #[zeroize(skip)]
    #[serde(default)]
    pub secret: bool,
}

#[derive(Serialize, Deserialize, Clone, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
pub struct CofreItem {
    #[zeroize(skip)]
    #[serde(default)]
    pub id: String,
    /// "login" | "note" | "card" | "code"
    #[zeroize(skip)]
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub folder: String,
    #[serde(default)]
    pub fields: Vec<CofreField>,
    #[zeroize(skip)]
    #[serde(default)]
    pub favorite: bool,
    #[zeroize(skip)]
    #[serde(default)]
    pub created_at: u64,
    #[zeroize(skip)]
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
struct CofreBody {
    items: Vec<CofreItem>,
}

/// Resumo mostrado na lista: nunca inclui senha, notas nem campos secretos.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CofreItemSummary {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub username: String,
    pub url: String,
    pub folder: String,
    pub favorite: bool,
    pub updated_at: u64,
    pub has_password: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CofreStatus {
    pub exists: bool,
    pub unlocked: bool,
    pub has_recovery: bool,
    pub bio_enabled: bool,
    pub item_count: usize,
    pub autolock_minutes: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CofreCreateResult {
    /// Mostrada uma única vez, só na criação.
    pub recovery_key: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CofreImportResult {
    pub imported: usize,
    pub skipped: usize,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CofreSettings {
    #[serde(default = "default_autolock")]
    autolock_minutes: u32,
}

fn default_autolock() -> u32 {
    5
}

impl Default for CofreSettings {
    fn default() -> Self {
        Self { autolock_minutes: default_autolock() }
    }
}

/* ============================================================================
 * Criptografia (funções puras, sem estado — testáveis)
 * ========================================================================== */

#[derive(Clone, Copy, Debug)]
struct KdfParams {
    m_kib: u32,
    t: u32,
    p: u32,
}

impl KdfParams {
    /// Parâmetros de produção: 64 MiB, 3 passadas.
    const fn production() -> Self {
        Self { m_kib: 65536, t: 3, p: 1 }
    }

    /// Rejeita valores absurdos vindos de um arquivo adulterado.
    fn validate(&self) -> Result<(), String> {
        if self.m_kib < 8 || self.m_kib > 262_144 || self.t < 1 || self.t > 12 || self.p < 1 || self.p > 4 {
            return Err("Arquivo do cofre inválido ou corrompido.".to_string());
        }
        Ok(())
    }
}

#[derive(Clone)]
struct Header {
    kdf: KdfParams,
    salt_pw: [u8; SALT_LEN],
    wrap_pw: Vec<u8>,
    recovery: Option<(Vec<u8>, [u8; SALT_LEN])>, // (wrap, salt)
}

struct OpenVault {
    key: Zeroizing<[u8; KEY_LEN]>,
    header: Header,
    items: Vec<CofreItem>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn random_bytes<const N: usize>() -> Result<[u8; N], String> {
    let mut buf = [0u8; N];
    getrandom::fill(&mut buf).map_err(|_| "Não foi possível gerar números aleatórios seguros.".to_string())?;
    Ok(buf)
}

fn derive_key(secret: &[u8], salt: &[u8; SALT_LEN], kdf: KdfParams) -> Result<Zeroizing<[u8; KEY_LEN]>, String> {
    kdf.validate()?;
    let params = Params::new(kdf.m_kib, kdf.t, kdf.p, Some(KEY_LEN))
        .map_err(|_| "Parâmetros de segurança inválidos.".to_string())?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut out = Zeroizing::new([0u8; KEY_LEN]);
    argon
        .hash_password_into(secret, salt, &mut out[..])
        .map_err(|_| "Falha ao derivar a chave de segurança.".to_string())?;
    Ok(out)
}

/// Cifra `plain` e devolve `nonce || texto cifrado`.
fn seal(key: &[u8; KEY_LEN], plain: &[u8], aad: &[u8]) -> Result<Vec<u8>, String> {
    let nonce_bytes = random_bytes::<NONCE_LEN>()?;
    let cipher = XChaCha20Poly1305::new(Key::from_slice(key));
    let ct = cipher
        .encrypt(XNonce::from_slice(&nonce_bytes), Payload { msg: plain, aad })
        .map_err(|_| "Falha ao proteger os dados.".to_string())?;
    let mut out = Vec::with_capacity(NONCE_LEN + ct.len());
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// Decifra `nonce || texto cifrado`. Erro genérico: não revela se a falha foi senha ou arquivo.
fn open_blob(key: &[u8; KEY_LEN], blob: &[u8], aad: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
    if blob.len() < NONCE_LEN + 16 {
        return Err("Arquivo do cofre inválido ou corrompido.".to_string());
    }
    let (nonce, ct) = blob.split_at(NONCE_LEN);
    let cipher = XChaCha20Poly1305::new(Key::from_slice(key));
    cipher
        .decrypt(XNonce::from_slice(nonce), Payload { msg: ct, aad })
        .map(Zeroizing::new)
        .map_err(|_| "Senha incorreta ou arquivo alterado.".to_string())
}

fn header_to_bytes(h: &Header) -> Vec<u8> {
    let mut out = Vec::with_capacity(8 + 1 + 12 + 1 + SALT_LEN + WRAP_LEN + SALT_LEN + WRAP_LEN);
    out.extend_from_slice(MAGIC);
    out.push(FORMAT_VERSION);
    out.extend_from_slice(&h.kdf.m_kib.to_le_bytes());
    out.extend_from_slice(&h.kdf.t.to_le_bytes());
    out.extend_from_slice(&h.kdf.p.to_le_bytes());
    out.push(if h.recovery.is_some() { 1 } else { 0 });
    out.extend_from_slice(&h.salt_pw);
    out.extend_from_slice(&h.wrap_pw);
    if let Some((wrap, salt)) = &h.recovery {
        out.extend_from_slice(salt);
        out.extend_from_slice(wrap);
    }
    out
}

const BAD_FILE: &str = "Arquivo do cofre inválido ou corrompido.";

/// Lê `n` bytes a partir de `pos` com checagem de limites (arquivo adulterado nunca causa pânico).
fn take<'a>(bytes: &'a [u8], pos: &mut usize, n: usize) -> Result<&'a [u8], String> {
    let end = pos.checked_add(n).ok_or_else(|| BAD_FILE.to_string())?;
    let slice = bytes.get(*pos..end).ok_or_else(|| BAD_FILE.to_string())?;
    *pos = end;
    Ok(slice)
}

fn read_u32(bytes: &[u8], pos: &mut usize) -> Result<u32, String> {
    let s = take(bytes, pos, 4)?;
    Ok(u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

/// Lê o cabeçalho e devolve também o tamanho dele (o corpo cifrado vem depois).
fn parse_header(bytes: &[u8]) -> Result<(Header, usize), String> {
    let mut pos = 0usize;
    if take(bytes, &mut pos, 8)? != MAGIC {
        return Err(BAD_FILE.to_string());
    }
    if take(bytes, &mut pos, 1)?[0] != FORMAT_VERSION {
        return Err("Este cofre foi criado por uma versão mais nova do Whale Rocket.".to_string());
    }
    let m_kib = read_u32(bytes, &mut pos)?;
    let t = read_u32(bytes, &mut pos)?;
    let p = read_u32(bytes, &mut pos)?;
    let kdf = KdfParams { m_kib, t, p };
    kdf.validate()?;
    let flags = take(bytes, &mut pos, 1)?[0];
    let mut salt_pw = [0u8; SALT_LEN];
    salt_pw.copy_from_slice(take(bytes, &mut pos, SALT_LEN)?);
    let wrap_pw = take(bytes, &mut pos, WRAP_LEN)?.to_vec();
    let recovery = if flags & 1 == 1 {
        let mut salt = [0u8; SALT_LEN];
        salt.copy_from_slice(take(bytes, &mut pos, SALT_LEN)?);
        let wrap = take(bytes, &mut pos, WRAP_LEN)?.to_vec();
        Some((wrap, salt))
    } else {
        None
    };
    Ok((Header { kdf, salt_pw, wrap_pw, recovery }, pos))
}

fn seal_vault(header: &Header, key: &[u8; KEY_LEN], items: &[CofreItem]) -> Result<Vec<u8>, String> {
    let header_bytes = header_to_bytes(header);
    let body = Zeroizing::new(
        serde_json::to_vec(&serde_json::json!({ "items": items }))
            .map_err(|_| "Falha ao preparar os dados do cofre.".to_string())?,
    );
    let sealed = seal(key, &body, &header_bytes)?;
    let mut file = header_bytes;
    file.extend_from_slice(&sealed);
    Ok(file)
}

fn open_body(bytes: &[u8], header_len: usize, key: &[u8; KEY_LEN]) -> Result<Vec<CofreItem>, String> {
    let (header_bytes, blob) = bytes.split_at(header_len);
    let plain = open_blob(key, blob, header_bytes)?;
    let mut body: CofreBody =
        serde_json::from_slice(&plain).map_err(|_| "Arquivo do cofre inválido ou corrompido.".to_string())?;
    // `take`: o corpo implementa ZeroizeOnDrop e não permite mover os itens para fora.
    Ok(std::mem::take(&mut body.items))
}

fn validate_master(master: &str) -> Result<(), String> {
    if master.chars().count() < MIN_MASTER_LEN {
        return Err(format!("A senha mestra precisa ter pelo menos {} caracteres.", MIN_MASTER_LEN));
    }
    Ok(())
}

/// Cria um cofre novo (vazio). Devolve o arquivo, a chave de recuperação (se pedida) e a DK.
fn create_vault(
    master: &str,
    with_recovery: bool,
    kdf: KdfParams,
) -> Result<(Vec<u8>, Option<String>, OpenVault), String> {
    validate_master(master)?;
    let key = Zeroizing::new(random_bytes::<KEY_LEN>()?);
    let salt_pw = random_bytes::<SALT_LEN>()?;
    let kek_pw = derive_key(master.as_bytes(), &salt_pw, kdf)?;
    let wrap_pw = seal(&kek_pw, &key[..], WRAP_AAD)?;

    let mut recovery_text = None;
    let mut recovery = None;
    if with_recovery {
        let raw = Zeroizing::new(random_bytes::<RECOVERY_BYTES>()?);
        let salt = random_bytes::<SALT_LEN>()?;
        let kek = derive_key(&raw[..], &salt, kdf)?;
        let wrap = seal(&kek, &key[..], WRAP_AAD)?;
        recovery_text = Some(format_recovery_key(&raw));
        recovery = Some((wrap, salt));
    }

    let header = Header { kdf, salt_pw, wrap_pw, recovery };
    let file = seal_vault(&header, &key, &[])?;
    Ok((file, recovery_text, OpenVault { key, header, items: Vec::new() }))
}

fn unwrap_key(wrap: &[u8], kek: &[u8; KEY_LEN]) -> Result<Zeroizing<[u8; KEY_LEN]>, String> {
    let plain = open_blob(kek, wrap, WRAP_AAD)?;
    if plain.len() != KEY_LEN {
        return Err("Arquivo do cofre inválido ou corrompido.".to_string());
    }
    let mut key = Zeroizing::new([0u8; KEY_LEN]);
    key.copy_from_slice(&plain);
    Ok(key)
}

fn open_with_master(bytes: &[u8], master: &str) -> Result<OpenVault, String> {
    let (header, hlen) = parse_header(bytes)?;
    let kek = derive_key(master.as_bytes(), &header.salt_pw, header.kdf)?;
    let key = unwrap_key(&header.wrap_pw, &kek)?;
    let items = open_body(bytes, hlen, &key)?;
    Ok(OpenVault { key, header, items })
}

fn open_with_key(bytes: &[u8], key: Zeroizing<[u8; KEY_LEN]>) -> Result<OpenVault, String> {
    let (header, hlen) = parse_header(bytes)?;
    let items = open_body(bytes, hlen, &key)?;
    Ok(OpenVault { key, header, items })
}

/* ============================================================================
 * Abertura com biometria (Windows Hello + chave protegida por DPAPI)
 * ========================================================================== */

fn bio_key_path() -> PathBuf {
    data_dir().join("cofre_bio.bin")
}

fn bio_enabled() -> bool {
    bio_key_path().exists()
}

fn clear_bio_key() {
    let _ = std::fs::remove_file(bio_key_path());
}

fn save_bio_key(key: &[u8; KEY_LEN]) -> Result<(), String> {
    let blob = crate::cofre_bridge::dpapi_protect(key)
        .ok_or_else(|| "Não foi possível proteger a chave com o Windows.".to_string())?;
    let path = bio_key_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let tmp = path.with_extension("bin.tmp");
    std::fs::write(&tmp, blob).map_err(|_| "Não foi possível salvar a configuração de biometria.".to_string())?;
    std::fs::rename(&tmp, &path).map_err(|_| "Não foi possível salvar a configuração de biometria.".to_string())?;
    Ok(())
}

fn load_bio_key() -> Result<Zeroizing<[u8; KEY_LEN]>, String> {
    let blob = std::fs::read(bio_key_path())
        .map_err(|_| "A abertura com biometria não está ativada neste computador.".to_string())?;
    let plain = Zeroizing::new(
        crate::cofre_bridge::dpapi_unprotect(&blob)
            .ok_or_else(|| "Não foi possível ler a chave de biometria. Entre com a senha mestra.".to_string())?,
    );
    if plain.len() != KEY_LEN {
        return Err("Chave de biometria inválida. Entre com a senha mestra.".to_string());
    }
    let mut key = Zeroizing::new([0u8; KEY_LEN]);
    key.copy_from_slice(&plain);
    Ok(key)
}

#[cfg(target_os = "windows")]
fn run_winrt_hello_script(script: &str) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-STA", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|_| "Não foi possível consultar o Windows Hello.".to_string())?;
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(target_os = "windows")]
fn windows_hello_available() -> bool {
    let script = r#"
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]
  Function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    $netTask.Result
  }
  [Windows.Security.Credentials.UI.UserConsentVerifier,Windows.Security.Credentials.UI,ContentType=WindowsRuntime] | Out-Null
  $op = [Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()
  $res = Await $op ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])
  Write-Output $res.ToString()
} catch {
  Write-Output 'Unavailable'
}
"#;
    run_winrt_hello_script(script)
        .map(|s| s.eq_ignore_ascii_case("Available"))
        .unwrap_or(false)
}

#[cfg(not(target_os = "windows"))]
fn windows_hello_available() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn windows_hello_verify(prompt: &str) -> Result<(), String> {
    let safe_prompt = prompt.replace('\'', "''");
    let script = format!(
        r#"
try {{
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  }})[0]
  Function Await($WinRtTask, $ResultType) {{
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    $netTask.Result
  }}
  [Windows.Security.Credentials.UI.UserConsentVerifier,Windows.Security.Credentials.UI,ContentType=WindowsRuntime] | Out-Null
  $op = [Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync('{safe_prompt}')
  $res = Await $op ([Windows.Security.Credentials.UI.UserConsentVerificationResult])
  Write-Output $res.ToString()
}} catch {{
  Write-Output 'Error'
}}
"#
    );
    let status = run_winrt_hello_script(&script)?;
    match status.as_str() {
        "Verified" => Ok(()),
        "Canceled" => Err("Verificação cancelada.".to_string()),
        "DeviceNotPresent" | "NotConfiguredForUser" => {
            Err("Configure o Windows Hello (digital, rosto ou PIN) nas configurações do Windows.".to_string())
        }
        "DeviceBusy" => Err("O leitor de biometria está ocupado. Tente novamente.".to_string()),
        "DisabledByPolicy" => Err("O Windows Hello está desativado pelas políticas deste computador.".to_string()),
        "RetriesExhausted" => Err("Muitas tentativas sem sucesso. Use a senha mestra.".to_string()),
        _ => Err("Não foi possível confirmar sua identidade com o Windows Hello.".to_string()),
    }
}

#[cfg(not(target_os = "windows"))]
fn windows_hello_verify(_prompt: &str) -> Result<(), String> {
    Err("O Windows Hello só está disponível no Windows.".to_string())
}

fn open_with_recovery(bytes: &[u8], recovery_text: &str) -> Result<OpenVault, String> {
    let (header, hlen) = parse_header(bytes)?;
    let Some((wrap, salt)) = header.recovery.clone() else {
        return Err("Este cofre foi criado sem chave de recuperação.".to_string());
    };
    let raw = parse_recovery_key(recovery_text)?;
    let kek = derive_key(&raw[..], &salt, header.kdf)?;
    let key = unwrap_key(&wrap, &kek)?;
    let items = open_body(bytes, hlen, &key)?;
    Ok(OpenVault { key, header, items })
}

/// Troca a senha mestra: reembrulha a DK (o conteúdo é recifrado ao salvar).
fn rewrap_master(header: &Header, key: &[u8; KEY_LEN], new_master: &str, kdf: KdfParams) -> Result<Header, String> {
    validate_master(new_master)?;
    let salt_pw = random_bytes::<SALT_LEN>()?;
    let kek = derive_key(new_master.as_bytes(), &salt_pw, kdf)?;
    let wrap_pw = seal(&kek, key, WRAP_AAD)?;
    Ok(Header { kdf, salt_pw, wrap_pw, recovery: header.recovery.clone() })
}

/* ----- chave de recuperação: 160 bits em Base32 (Crockford), ex.: ABCD-EFGH-... ----- */

fn format_recovery_key(raw: &[u8; RECOVERY_BYTES]) -> String {
    let mut out = String::with_capacity(40);
    let (mut buf, mut bits, mut count) = (0u32, 0u32, 0usize);
    for &b in raw.iter() {
        buf = (buf << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            if count > 0 && count % 4 == 0 {
                out.push('-');
            }
            out.push(B32[((buf >> bits) & 31) as usize] as char);
            count += 1;
        }
        buf &= (1u32 << bits) - 1;
    }
    out
}

fn parse_recovery_key(text: &str) -> Result<Zeroizing<[u8; RECOVERY_BYTES]>, String> {
    let bad = || "Chave de recuperação inválida.".to_string();
    let mut raw = Zeroizing::new([0u8; RECOVERY_BYTES]);
    let (mut buf, mut bits, mut idx, mut symbols) = (0u32, 0u32, 0usize, 0usize);
    for c in text.chars() {
        if c == '-' || c.is_whitespace() {
            continue;
        }
        let up = match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            other => other,
        };
        let val = B32.iter().position(|&x| x as char == up).ok_or_else(bad)? as u32;
        symbols += 1;
        buf = (buf << 5) | val;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            if idx >= RECOVERY_BYTES {
                return Err(bad());
            }
            raw[idx] = ((buf >> bits) & 0xFF) as u8;
            idx += 1;
            buf &= (1u32 << bits) - 1;
        }
    }
    if symbols != 32 || idx != RECOVERY_BYTES {
        return Err(bad());
    }
    Ok(raw)
}

/* ============================================================================
 * Importação de CSV (Chrome, Edge, Bitwarden etc.)
 * ========================================================================== */

fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut cell = String::new();
    let mut in_quotes = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    cell.push('"');
                    chars.next();
                } else {
                    in_quotes = false;
                }
            } else {
                cell.push(c);
            }
        } else {
            match c {
                '"' => in_quotes = true,
                ',' => row.push(std::mem::take(&mut cell)),
                '\r' => {}
                '\n' => {
                    row.push(std::mem::take(&mut cell));
                    rows.push(std::mem::take(&mut row));
                }
                _ => cell.push(c),
            }
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows
}

fn host_of(url: &str) -> String {
    let no_scheme = url.split("://").last().unwrap_or(url);
    no_scheme.split('/').next().unwrap_or("").trim_start_matches("www.").to_string()
}

fn items_from_csv(text: &str) -> Vec<CofreItem> {
    let rows = parse_csv(text);
    let Some(head) = rows.first() else { return Vec::new() };
    let lower: Vec<String> = head.iter().map(|h| h.trim().to_lowercase()).collect();
    let find = |names: &[&str]| lower.iter().position(|h| names.contains(&h.as_str()));
    let (i_title, i_url, i_user, i_pass, i_note) = (
        find(&["name", "title"]),
        find(&["url", "login_uri", "website"]),
        find(&["username", "login_username", "user"]),
        find(&["password", "login_password"]),
        find(&["note", "notes"]),
    );
    let get = |r: &Vec<String>, i: Option<usize>| -> String {
        i.and_then(|i| r.get(i)).cloned().unwrap_or_default()
    };
    let now = now_ms();
    let mut out = Vec::new();
    for r in rows.iter().skip(1) {
        let url = get(r, i_url);
        let password = get(r, i_pass);
        let username = get(r, i_user);
        if url.is_empty() && password.is_empty() && username.is_empty() {
            continue;
        }
        let mut title = get(r, i_title);
        if title.trim().is_empty() {
            title = host_of(&url);
        }
        if title.trim().is_empty() {
            title = "Sem título".to_string();
        }
        out.push(CofreItem {
            id: String::new(),
            kind: "login".to_string(),
            title,
            username,
            password,
            url,
            note: get(r, i_note),
            folder: String::new(),
            fields: Vec::new(),
            favorite: false,
            created_at: now,
            updated_at: now,
        });
    }
    out
}

/* ============================================================================
 * Estado e arquivos
 * ========================================================================== */

struct CofreInner {
    key: Option<Zeroizing<[u8; KEY_LEN]>>,
    header: Option<Header>,
    items: Vec<CofreItem>,
}

pub struct CofreState {
    inner: Mutex<CofreInner>,
    last_activity: AtomicU64,
    autolock_minutes: AtomicU32,
    failed_attempts: AtomicU32,
}

impl CofreState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(CofreInner { key: None, header: None, items: Vec::new() }),
            last_activity: AtomicU64::new(now_ms()),
            autolock_minutes: AtomicU32::new(load_settings().autolock_minutes),
            failed_attempts: AtomicU32::new(0),
        }
    }

    fn touch(&self) {
        self.last_activity.store(now_ms(), Ordering::Relaxed);
    }

    fn lock_inner(&self) -> Result<std::sync::MutexGuard<'_, CofreInner>, String> {
        self.inner
            .lock()
            .map_err(|_| "Falha interna ao acessar o cofre.".to_string())
    }

    /// Apaga chave e segredos da memória. Devolve se estava aberto.
    fn lock_vault(&self) -> bool {
        match self.inner.lock() {
            Ok(mut g) => {
                let was = g.key.is_some();
                g.key = None;
                g.items.clear(); // ZeroizeOnDrop apaga cada item
                g.items.shrink_to_fit();
                drop(g);
                // As permissões dadas aos navegadores valem só enquanto o cofre estiver aberto.
                crate::cofre_bridge::on_vault_locked();
                was
            }
            Err(poisoned) => {
                let mut g = poisoned.into_inner();
                g.key = None;
                g.items.clear();
                drop(g);
                crate::cofre_bridge::on_vault_locked();
                true
            }
        }
    }
}

/* ============================================================================
 * Ponte com a extensão do navegador (ver cofre_bridge.rs)
 * ========================================================================== */

pub(crate) fn bridge_unlocked(app: &tauri::AppHandle) -> bool {
    let st = app.state::<CofreState>();
    st.inner.lock().map(|g| g.key.is_some()).unwrap_or(false)
}

/// Logins do site pedido (só título, usuário e endereço: nunca senhas).
pub(crate) fn bridge_find(app: &tauri::AppHandle, host: &str) -> Vec<crate::cofre_bridge::FoundItem> {
    let st = app.state::<CofreState>();
    st.touch();
    let Ok(g) = st.inner.lock() else { return Vec::new() };
    if g.key.is_none() {
        return Vec::new();
    }
    g.items
        .iter()
        .filter(|i| i.kind == "login" && crate::cofre_bridge::host_matches(&i.url, host))
        .map(|i| crate::cofre_bridge::FoundItem {
            id: i.id.clone(),
            title: i.title.clone(),
            username: i.username.clone(),
            url: i.url.clone(),
        })
        .collect()
}

/// (usuário, senha) de um login, só se o endereço do site pedido combinar com o salvo.
pub(crate) fn bridge_get(
    app: &tauri::AppHandle,
    id: &str,
    host: &str,
) -> Result<(Zeroizing<String>, Zeroizing<String>), &'static str> {
    let st = app.state::<CofreState>();
    st.touch();
    let g = st.inner.lock().map_err(|_| "error")?;
    if g.key.is_none() {
        return Err("locked");
    }
    let item = g.items.iter().find(|i| i.id == id).ok_or("not_found")?;
    if item.kind != "login" || !crate::cofre_bridge::host_matches(&item.url, host) {
        return Err("host_mismatch");
    }
    Ok((Zeroizing::new(item.username.clone()), Zeroizing::new(item.password.clone())))
}

/// Salva um login capturado no navegador: cria, atualiza a senha do mesmo site e usuário, ou
/// não faz nada se a senha já é a mesma. Em trocas de senha sem campo de usuário visível,
/// atualiza automaticamente caso exista apenas um login salvo para aquele site.
pub(crate) fn bridge_save(
    app: &tauri::AppHandle,
    host: &str,
    url: &str,
    username: &str,
    password: &str,
    title: &str,
) -> Result<&'static str, &'static str> {
    let st = app.state::<CofreState>();
    st.touch();
    let mut g = st.inner.lock().map_err(|_| "error")?;
    if g.key.is_none() {
        return Err("locked");
    }
    let inner = &mut *g;
    let now = now_ms();
    let clean_user = username.trim();

    let target_idx = if !clean_user.is_empty() {
        inner.items.iter().position(|i| {
            i.kind == "login"
                && crate::cofre_bridge::host_matches(&i.url, host)
                && i.username.trim().eq_ignore_ascii_case(clean_user)
        })
    } else {
        let host_matches_idx: Vec<usize> = inner
            .items
            .iter()
            .enumerate()
            .filter(|(_, i)| i.kind == "login" && crate::cofre_bridge::host_matches(&i.url, host))
            .map(|(idx, _)| idx)
            .collect();
        if host_matches_idx.len() == 1 {
            Some(host_matches_idx[0])
        } else {
            host_matches_idx
                .into_iter()
                .find(|&idx| inner.items[idx].username.trim().is_empty())
        }
    };

    if let Some(idx) = target_idx {
        let existing = &mut inner.items[idx];
        if existing.password == password {
            return Ok("unchanged");
        }
        existing.password = password.to_string();
        existing.updated_at = now;
        persist(inner).map_err(|_| "save_failed")?;
        drop(g);
        let _ = app.emit("wr-cofre-changed", ());
        return Ok("updated");
    }

    if inner.items.len() >= MAX_ITEMS {
        return Err("full");
    }
    let mut item = CofreItem {
        id: new_item_id(),
        kind: "login".to_string(),
        title: if title.trim().is_empty() { host.to_string() } else { title.trim().to_string() },
        username: clean_user.to_string(),
        password: password.to_string(),
        url: if url.trim().is_empty() { format!("https://{}", host) } else { url.to_string() },
        note: String::new(),
        folder: String::new(),
        fields: Vec::new(),
        favorite: false,
        created_at: now,
        updated_at: now,
    };
    sanitize_item(&mut item);
    inner.items.push(item);
    persist(inner).map_err(|_| "save_failed")?;
    drop(g);
    let _ = app.emit("wr-cofre-changed", ());
    Ok("created")
}

/// Bloqueia o cofre a pedido da extensão pareada.
pub(crate) fn bridge_lock(app: &tauri::AppHandle) {
    let st = app.state::<CofreState>();
    if st.lock_vault() {
        let _ = app.emit("wr-cofre-locked", ());
    }
}

/// Copia usuário ou senha de um login para a área de transferência privada (fora do Win+V e WR Clipe, limpa em 20s).
pub(crate) fn bridge_copy_item_field(
    app: &tauri::AppHandle,
    id: &str,
    host: &str,
    field: &str,
) -> Result<u32, &'static str> {
    let st = app.state::<CofreState>();
    st.touch();
    let secret = {
        let g = st.inner.lock().map_err(|_| "error")?;
        if g.key.is_none() {
            return Err("locked");
        }
        let item = g.items.iter().find(|i| i.id == id).ok_or("not_found")?;
        if item.kind != "login" || !crate::cofre_bridge::host_matches(&item.url, host) {
            return Err("host_mismatch");
        }
        let val = match field {
            "username" => &item.username,
            "password" => &item.password,
            _ => return Err("bad_request"),
        };
        if val.is_empty() {
            return Err("empty_field");
        }
        Zeroizing::new(val.clone())
    };
    copy_private(&secret).map_err(|_| "clipboard_busy")?;
    Ok(CLIPBOARD_CLEAR_SECS)
}

/// Copia uma senha gerada pela extensão usando a área de transferência privada do Windows (limpa em 20s).
pub(crate) fn bridge_copy_secret(text: &str) -> Result<u32, &'static str> {
    if text.is_empty() {
        return Err("bad_request");
    }
    copy_private(text).map_err(|_| "clipboard_busy")?;
    Ok(CLIPBOARD_CLEAR_SECS)
}

pub(crate) fn data_dir() -> PathBuf {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return PathBuf::from(appdata).join("WhaleRocket");
    }
    std::env::var_os("USERPROFILE")
        .map(|h| PathBuf::from(h).join(".whalerocket"))
        .unwrap_or_else(|| PathBuf::from("."))
}

fn vault_path() -> PathBuf {
    data_dir().join("cofre.wrvault")
}

fn settings_path() -> PathBuf {
    data_dir().join("cofre_settings.json")
}

fn load_settings() -> CofreSettings {
    let mut s: CofreSettings = std::fs::read_to_string(settings_path())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    if ![1u32, 5, 15, 30, 60].contains(&s.autolock_minutes) {
        s.autolock_minutes = default_autolock();
    }
    s
}

/// Grava com segurança: arquivo temporário + troca, mantendo a cópia anterior em `.bak`.
fn write_vault_file(bytes: &[u8]) -> Result<(), String> {
    let path = vault_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let tmp = path.with_extension("wrvault.tmp");
    std::fs::write(&tmp, bytes).map_err(|_| "Não foi possível salvar o cofre no disco.".to_string())?;
    if path.exists() {
        let _ = std::fs::copy(&path, path.with_extension("wrvault.bak"));
        save_versioned_backup(&path);
    }
    std::fs::rename(&tmp, &path).map_err(|_| "Não foi possível salvar o cofre no disco.".to_string())?;
    Ok(())
}

fn backups_dir() -> PathBuf {
    data_dir().join("cofre-backups")
}

/// Mantém até 5 cópias criptografadas versionadas (nunca em texto aberto).
fn save_versioned_backup(src: &Path) {
    let dir = backups_dir();
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let ts = now_ms();
    let dst = dir.join(format!("cofre-{}.wrvault", ts));
    if std::fs::copy(src, &dst).is_err() {
        return;
    }
    let mut entries: Vec<(String, PathBuf)> = std::fs::read_dir(&dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            let name = p.file_name()?.to_str()?.to_string();
            if name.starts_with("cofre-") && name.ends_with(".wrvault") {
                Some((name, p))
            } else {
                None
            }
        })
        .collect();
    entries.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, old_path) in entries.into_iter().skip(5) {
        let _ = std::fs::remove_file(old_path);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CofreBackupInfo {
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub created_at_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CofreHealthItem {
    pub id: String,
    pub title: String,
    pub reason: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CofreHealthReport {
    pub total_logins: usize,
    pub score: u32,
    pub weak_count: usize,
    pub reused_count: usize,
    pub old_count: usize,
    pub empty_count: usize,
    pub issues: Vec<CofreHealthItem>,
}

fn is_weak_password(pw: &str) -> bool {
    if pw.len() < 10 {
        return true;
    }
    let has_upper = pw.chars().any(|c| c.is_ascii_uppercase());
    let has_lower = pw.chars().any(|c| c.is_ascii_lowercase());
    let has_digit = pw.chars().any(|c| c.is_ascii_digit());
    let has_sym = pw.chars().any(|c| !c.is_ascii_alphanumeric());
    let classes = (has_upper as u8) + (has_lower as u8) + (has_digit as u8) + (has_sym as u8);
    classes < 3
}

#[tauri::command]
pub fn cofre_health_report(state: tauri::State<'_, CofreState>) -> Result<CofreHealthReport, String> {
    let g = state.lock_inner()?;
    if g.key.is_none() || g.header.is_none() {
        return Err("O cofre está bloqueado.".to_string());
    }
    let inner = &*g;
    let mut pw_counts: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    let logins: Vec<&CofreItem> = inner.items.iter().filter(|i| i.kind == "login").collect();
    for it in &logins {
        if !it.password.is_empty() {
            *pw_counts.entry(it.password.as_str()).or_insert(0) += 1;
        }
    }
    let now_s = now_ms() / 1000;
    let old_cutoff_secs: u64 = 180 * 24 * 60 * 60;
    let mut weak_count = 0usize;
    let mut reused_count = 0usize;
    let mut old_count = 0usize;
    let mut empty_count = 0usize;
    let mut issues: Vec<CofreHealthItem> = Vec::new();

    for it in &logins {
        let mut reasons: Vec<&str> = Vec::new();
        if it.password.is_empty() {
            empty_count += 1;
            reasons.push("Sem senha");
        } else {
            if is_weak_password(&it.password) {
                weak_count += 1;
                reasons.push("Senha fraca");
            }
            if pw_counts.get(it.password.as_str()).copied().unwrap_or(0) > 1 {
                reused_count += 1;
                reasons.push("Reutilizada");
            }
        }
        let updated_s = if it.updated_at > 1_000_000_000_000 {
            it.updated_at / 1000
        } else {
            it.updated_at
        };
        if updated_s > 0 && now_s.saturating_sub(updated_s) > old_cutoff_secs {
            old_count += 1;
            reasons.push("Antiga (+180 dias)");
        }
        if !reasons.is_empty() && issues.len() < 40 {
            issues.push(CofreHealthItem {
                id: it.id.clone(),
                title: it.title.clone(),
                reason: reasons.join(" • "),
            });
        }
    }

    let penalty = (weak_count * 12 + reused_count * 10 + empty_count * 15 + old_count * 3) as i32;
    let score = (100 - penalty).clamp(0, 100) as u32;
    Ok(CofreHealthReport {
        total_logins: logins.len(),
        score,
        weak_count,
        reused_count,
        old_count,
        empty_count,
        issues,
    })
}

#[tauri::command]
pub fn cofre_list_backups() -> Vec<CofreBackupInfo> {
    let dir = backups_dir();
    let mut out: Vec<CofreBackupInfo> = std::fs::read_dir(&dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            let name = p.file_name()?.to_str()?.to_string();
            if !name.starts_with("cofre-") || !name.ends_with(".wrvault") {
                return None;
            }
            let ts = name
                .trim_start_matches("cofre-")
                .trim_end_matches(".wrvault")
                .parse::<u64>()
                .unwrap_or(0);
            let size_bytes = e.metadata().map(|m| m.len()).unwrap_or(0);
            Some(CofreBackupInfo {
                file_name: name,
                path: p.to_string_lossy().to_string(),
                size_bytes,
                created_at_ms: ts,
            })
        })
        .collect();
    out.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
    out
}

fn read_vault_file() -> Result<Vec<u8>, String> {
    std::fs::read(vault_path()).map_err(|_| "Nenhum cofre encontrado.".to_string())
}

fn persist(inner: &CofreInner) -> Result<(), String> {
    let (Some(key), Some(header)) = (&inner.key, &inner.header) else {
        return Err("O cofre está bloqueado.".to_string());
    };
    let bytes = seal_vault(header, key, &inner.items)?;
    write_vault_file(&bytes)
}

fn install_open_vault(state: &CofreState, open: OpenVault) -> Result<(), String> {
    let mut g = state.lock_inner()?;
    g.key = Some(open.key);
    g.header = Some(open.header);
    g.items = open.items;
    drop(g);
    state.failed_attempts.store(0, Ordering::Relaxed);
    state.touch();
    Ok(())
}

/// Espera um pouco mais a cada erro seguido, para dificultar tentativas em sequência.
fn penalize_failure(state: &CofreState) {
    let n = state.failed_attempts.fetch_add(1, Ordering::Relaxed) + 1;
    let wait = (n.min(6) as u64) * 600;
    std::thread::sleep(std::time::Duration::from_millis(wait));
}

fn require_unlocked<'a>(
    g: &'a mut std::sync::MutexGuard<'_, CofreInner>,
) -> Result<&'a mut CofreInner, String> {
    if g.key.is_none() {
        return Err("O cofre está bloqueado.".to_string());
    }
    Ok(&mut **g)
}

fn new_item_id() -> String {
    let rnd = random_bytes::<4>().unwrap_or([0; 4]);
    format!(
        "it-{}-{:02x}{:02x}{:02x}{:02x}",
        now_ms(),
        rnd[0],
        rnd[1],
        rnd[2],
        rnd[3]
    )
}

fn clamp_text(s: &mut String, max_chars: usize) {
    if s.chars().count() > max_chars {
        *s = s.chars().take(max_chars).collect();
    }
}

fn sanitize_item(item: &mut CofreItem) {
    if !["login", "note", "card", "code"].contains(&item.kind.as_str()) {
        item.kind = "login".to_string();
    }
    clamp_text(&mut item.title, 200);
    clamp_text(&mut item.username, 300);
    clamp_text(&mut item.password, 2000);
    clamp_text(&mut item.url, 1000);
    clamp_text(&mut item.note, 20000);
    clamp_text(&mut item.folder, 80);
    item.fields.truncate(20);
    for f in item.fields.iter_mut() {
        clamp_text(&mut f.label, 80);
        clamp_text(&mut f.value, 2000);
    }
    if item.title.trim().is_empty() {
        item.title = "Sem título".to_string();
    }
}

/* ============================================================================
 * Área de transferência privada (fora do histórico do Windows e do WR Clipe)
 * ========================================================================== */

static PRIVATE_CLIPBOARD_SEQ: AtomicU32 = AtomicU32::new(0);

/// O WR Clipe usa isto para NÃO guardar no histórico o que o Cofre copiou.
pub fn is_private_clipboard_seq(seq: u32) -> bool {
    let known = PRIVATE_CLIPBOARD_SEQ.load(Ordering::Relaxed);
    known != 0 && known == seq
}

#[link(name = "user32")]
unsafe extern "system" {
    fn OpenClipboard(hwnd_new_owner: isize) -> i32;
    fn CloseClipboard() -> i32;
    fn EmptyClipboard() -> i32;
    fn SetClipboardData(u_format: u32, h_mem: isize) -> isize;
    fn RegisterClipboardFormatW(name: *const u16) -> u32;
    fn GetClipboardSequenceNumber() -> u32;
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GlobalAlloc(u_flags: u32, dw_bytes: usize) -> isize;
    fn GlobalLock(h_mem: isize) -> *mut u16;
    fn GlobalUnlock(h_mem: isize) -> i32;
}

fn open_clipboard_retry() -> bool {
    for _ in 0..10 {
        if unsafe { OpenClipboard(0) } != 0 {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(30));
    }
    false
}

unsafe fn put_clipboard_bytes(format: u32, data: &[u8]) {
    unsafe {
        let h = GlobalAlloc(0x0002, data.len().max(1)); // GMEM_MOVEABLE
        if h == 0 {
            return;
        }
        let dst = GlobalLock(h) as *mut u8;
        if dst.is_null() {
            return;
        }
        std::ptr::copy_nonoverlapping(data.as_ptr(), dst, data.len());
        let _ = GlobalUnlock(h);
        let _ = SetClipboardData(format, h);
    }
}

fn register_format(name: &str) -> u32 {
    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe { RegisterClipboardFormatW(wide.as_ptr()) }
}

/// Copia o texto, pede ao Windows para não guardar no histórico/nuvem e limpa após 20 s.
fn copy_private(text: &str) -> Result<(), String> {
    const CF_UNICODETEXT: u32 = 13;
    let mut wide: Vec<u16> = text.encode_utf16().collect();
    wide.push(0);
    let mut bytes: Vec<u8> = Vec::with_capacity(wide.len() * 2);
    for w in &wide {
        bytes.extend_from_slice(&w.to_le_bytes());
    }
    wide.zeroize();

    if !open_clipboard_retry() {
        bytes.zeroize();
        return Err("A área de transferência está ocupada. Tente de novo.".to_string());
    }
    let seq;
    unsafe {
        let _ = EmptyClipboard();
        put_clipboard_bytes(CF_UNICODETEXT, &bytes);
        let zero = 0u32.to_le_bytes();
        let one = 1u32.to_le_bytes();
        put_clipboard_bytes(register_format("ExcludeClipboardContentFromMonitorProcessing"), &one);
        put_clipboard_bytes(register_format("CanIncludeInClipboardHistory"), &zero);
        put_clipboard_bytes(register_format("CanUploadToCloudClipboard"), &zero);
        // Anota o número da cópia ANTES de fechar a área de transferência, para o WR Clipe
        // nunca chegar a ler a senha.
        seq = GetClipboardSequenceNumber();
        PRIVATE_CLIPBOARD_SEQ.store(seq, Ordering::Relaxed);
        let _ = CloseClipboard();
    }
    bytes.zeroize();

    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(CLIPBOARD_CLEAR_SECS as u64));
        // Só limpa se ninguém copiou outra coisa nesse meio tempo.
        if unsafe { GetClipboardSequenceNumber() } == seq && open_clipboard_retry() {
            unsafe {
                let _ = EmptyClipboard();
                let _ = CloseClipboard();
            }
        }
    });
    Ok(())
}

/* ============================================================================
 * Comandos
 * ========================================================================== */

async fn run_blocking<R, F>(app: &tauri::AppHandle, f: F) -> Result<R, String>
where
    R: Send + 'static,
    F: FnOnce(&CofreState) -> Result<R, String> + Send + 'static,
{
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<CofreState>();
        f(&state)
    })
    .await
    .map_err(|_| "Erro interno no cofre.".to_string())?
}

#[tauri::command]
pub async fn cofre_status(app: tauri::AppHandle) -> Result<CofreStatus, String> {
    run_blocking(&app, |st| {
        let exists = vault_path().exists();
        let g = st.lock_inner()?;
        let unlocked = g.key.is_some();
        let has_recovery = match &g.header {
            Some(h) if unlocked => h.recovery.is_some(),
            _ => read_vault_file()
                .ok()
                .and_then(|b| parse_header(&b).ok())
                .map(|(h, _)| h.recovery.is_some())
                .unwrap_or(false),
        };
        Ok(CofreStatus {
            exists,
            unlocked,
            has_recovery,
            bio_enabled: exists && bio_enabled(),
            item_count: g.items.len(),
            autolock_minutes: st.autolock_minutes.load(Ordering::Relaxed),
        })
    })
    .await
}

#[tauri::command]
pub async fn cofre_create(
    app: tauri::AppHandle,
    master: String,
    with_recovery: bool,
) -> Result<CofreCreateResult, String> {
    let master = Zeroizing::new(master);
    run_blocking(&app, move |st| {
        if vault_path().exists() {
            return Err("Já existe um cofre neste computador.".to_string());
        }
        let (file, recovery_key, open) = create_vault(&master, with_recovery, KdfParams::production())?;
        write_vault_file(&file)?;
        install_open_vault(st, open)?;
        Ok(CofreCreateResult { recovery_key })
    })
    .await
}

#[tauri::command]
pub async fn cofre_unlock(app: tauri::AppHandle, master: String) -> Result<CofreStatus, String> {
    let master = Zeroizing::new(master);
    run_blocking(&app, move |st| {
        let bytes = read_vault_file()?;
        match open_with_master(&bytes, &master) {
            Ok(open) => install_open_vault(st, open)?,
            Err(e) => {
                penalize_failure(st);
                return Err(e);
            }
        }
        let g = st.lock_inner()?;
        Ok(CofreStatus {
            exists: true,
            unlocked: true,
            has_recovery: g.header.as_ref().map(|h| h.recovery.is_some()).unwrap_or(false),
            bio_enabled: bio_enabled(),
            item_count: g.items.len(),
            autolock_minutes: st.autolock_minutes.load(Ordering::Relaxed),
        })
    })
    .await
}

#[tauri::command]
pub async fn cofre_unlock_recovery(app: tauri::AppHandle, recovery_key: String) -> Result<CofreStatus, String> {
    let recovery_key = Zeroizing::new(recovery_key);
    run_blocking(&app, move |st| {
        let bytes = read_vault_file()?;
        match open_with_recovery(&bytes, &recovery_key) {
            Ok(open) => install_open_vault(st, open)?,
            Err(e) => {
                penalize_failure(st);
                return Err(e);
            }
        }
        let g = st.lock_inner()?;
        Ok(CofreStatus {
            exists: true,
            unlocked: true,
            has_recovery: true,
            bio_enabled: bio_enabled(),
            item_count: g.items.len(),
            autolock_minutes: st.autolock_minutes.load(Ordering::Relaxed),
        })
    })
    .await
}

#[tauri::command]
pub async fn cofre_bio_available() -> bool {
    tauri::async_runtime::spawn_blocking(windows_hello_available)
        .await
        .unwrap_or(false)
}

#[tauri::command]
pub async fn cofre_enable_bio(app: tauri::AppHandle) -> Result<(), String> {
    run_blocking(&app, |st| {
        st.touch();
        let key = {
            let mut g = st.lock_inner()?;
            let inner = require_unlocked(&mut g)?;
            Zeroizing::new(**inner.key.as_ref().ok_or_else(|| "O cofre está bloqueado.".to_string())?)
        };
        if !windows_hello_available() {
            return Err("Configure o Windows Hello (digital, rosto ou PIN) nas configurações do Windows.".to_string());
        }
        windows_hello_verify("Confirme sua identidade para ativar a abertura com biometria no WR Cofre.")?;
        save_bio_key(&key)?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn cofre_disable_bio(app: tauri::AppHandle) -> Result<(), String> {
    run_blocking(&app, |st| {
        st.touch();
        clear_bio_key();
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn cofre_unlock_bio(app: tauri::AppHandle) -> Result<CofreStatus, String> {
    run_blocking(&app, |st| {
        if !bio_enabled() {
            return Err("A abertura com biometria não está ativada neste computador.".to_string());
        }
        let bytes = read_vault_file()?;
        windows_hello_verify("Confirme sua identidade para abrir o WR Cofre.")?;
        let key = match load_bio_key() {
            Ok(k) => k,
            Err(e) => {
                clear_bio_key();
                return Err(e);
            }
        };
        let open = match open_with_key(&bytes, key) {
            Ok(o) => o,
            Err(_) => {
                clear_bio_key();
                return Err("O arquivo do cofre mudou. Entre com a senha mestra e ative a biometria novamente.".to_string());
            }
        };
        install_open_vault(st, open)?;
        let g = st.lock_inner()?;
        Ok(CofreStatus {
            exists: true,
            unlocked: true,
            has_recovery: g.header.as_ref().map(|h| h.recovery.is_some()).unwrap_or(false),
            bio_enabled: true,
            item_count: g.items.len(),
            autolock_minutes: st.autolock_minutes.load(Ordering::Relaxed),
        })
    })
    .await
}

#[tauri::command]
pub async fn cofre_lock(app: tauri::AppHandle) -> Result<(), String> {
    run_blocking(&app, |st| {
        st.lock_vault();
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn cofre_touch(app: tauri::AppHandle) -> Result<(), String> {
    run_blocking(&app, |st| {
        st.touch();
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn cofre_list(app: tauri::AppHandle) -> Result<Vec<CofreItemSummary>, String> {
    run_blocking(&app, |st| {
        st.touch();
        let mut g = st.lock_inner()?;
        let inner = require_unlocked(&mut g)?;
        Ok(inner
            .items
            .iter()
            .map(|i| CofreItemSummary {
                id: i.id.clone(),
                kind: i.kind.clone(),
                title: i.title.clone(),
                username: i.username.clone(),
                url: i.url.clone(),
                folder: i.folder.clone(),
                favorite: i.favorite,
                updated_at: i.updated_at,
                has_password: !i.password.is_empty(),
            })
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn cofre_get_item(app: tauri::AppHandle, id: String) -> Result<CofreItem, String> {
    run_blocking(&app, move |st| {
        st.touch();
        let mut g = st.lock_inner()?;
        let inner = require_unlocked(&mut g)?;
        inner
            .items
            .iter()
            .find(|i| i.id == id)
            .cloned()
            .ok_or_else(|| "Item não encontrado.".to_string())
    })
    .await
}

#[tauri::command]
pub async fn cofre_save_item(app: tauri::AppHandle, item: CofreItem) -> Result<CofreItemSummary, String> {
    run_blocking(&app, move |st| {
        st.touch();
        let mut item = item;
        sanitize_item(&mut item);
        let mut g = st.lock_inner()?;
        let inner = require_unlocked(&mut g)?;
        let now = now_ms();
        item.updated_at = now;
        if item.id.is_empty() {
            if inner.items.len() >= MAX_ITEMS {
                return Err("O cofre atingiu o limite de itens.".to_string());
            }
            item.id = new_item_id();
            item.created_at = now;
            inner.items.push(item.clone());
        } else if let Some(slot) = inner.items.iter_mut().find(|i| i.id == item.id) {
            item.created_at = slot.created_at;
            *slot = item.clone();
        } else {
            return Err("Item não encontrado.".to_string());
        }
        persist(inner)?;
        Ok(CofreItemSummary {
            id: item.id.clone(),
            kind: item.kind.clone(),
            title: item.title.clone(),
            username: item.username.clone(),
            url: item.url.clone(),
            folder: item.folder.clone(),
            favorite: item.favorite,
            updated_at: item.updated_at,
            has_password: !item.password.is_empty(),
        })
    })
    .await
}

#[tauri::command]
pub async fn cofre_delete_item(app: tauri::AppHandle, id: String) -> Result<(), String> {
    run_blocking(&app, move |st| {
        st.touch();
        let mut g = st.lock_inner()?;
        let inner = require_unlocked(&mut g)?;
        let before = inner.items.len();
        inner.items.retain(|i| i.id != id);
        if inner.items.len() == before {
            return Err("Item não encontrado.".to_string());
        }
        persist(inner)
    })
    .await
}

/// Copia um campo para a área de transferência (limpa em 20 s). `field`: "password",
/// "username", "url", "note" ou "field:N". Devolve os segundos até a limpeza.
#[tauri::command]
pub async fn cofre_copy_field(app: tauri::AppHandle, id: String, field: String) -> Result<u32, String> {
    run_blocking(&app, move |st| {
        st.touch();
        let text: Zeroizing<String> = {
            let mut g = st.lock_inner()?;
            let inner = require_unlocked(&mut g)?;
            let item = inner
                .items
                .iter()
                .find(|i| i.id == id)
                .ok_or_else(|| "Item não encontrado.".to_string())?;
            let value = match field.as_str() {
                "password" => item.password.clone(),
                "username" => item.username.clone(),
                "url" => item.url.clone(),
                "note" => item.note.clone(),
                other => {
                    let idx = other
                        .strip_prefix("field:")
                        .and_then(|n| n.parse::<usize>().ok())
                        .ok_or_else(|| "Campo inválido.".to_string())?;
                    item.fields
                        .get(idx)
                        .map(|f| f.value.clone())
                        .ok_or_else(|| "Campo inválido.".to_string())?
                }
            };
            Zeroizing::new(value)
        };
        if text.is_empty() {
            return Err("Este campo está vazio.".to_string());
        }
        copy_private(&text)?;
        Ok(CLIPBOARD_CLEAR_SECS)
    })
    .await
}

/// Copia um texto qualquer (ex.: senha recém-gerada) pelo mesmo caminho privado. Só com o cofre aberto.
#[tauri::command]
pub async fn cofre_copy_text(app: tauri::AppHandle, text: String) -> Result<u32, String> {
    let text = Zeroizing::new(text);
    run_blocking(&app, move |st| {
        st.touch();
        {
            let g = st.lock_inner()?;
            if g.key.is_none() {
                return Err("O cofre está bloqueado.".to_string());
            }
        }
        if text.is_empty() {
            return Err("Não há nada para copiar.".to_string());
        }
        copy_private(&text)?;
        Ok(CLIPBOARD_CLEAR_SECS)
    })
    .await
}

#[tauri::command]
pub async fn cofre_change_master(
    app: tauri::AppHandle,
    old_master: String,
    new_master: String,
) -> Result<(), String> {
    let old_master = Zeroizing::new(old_master);
    let new_master = Zeroizing::new(new_master);
    run_blocking(&app, move |st| {
        st.touch();
        validate_master(&new_master)?;
        // Confere a senha atual de verdade (não basta o cofre estar aberto).
        let bytes = read_vault_file()?;
        if let Err(e) = open_with_master(&bytes, &old_master) {
            penalize_failure(st);
            return Err(e);
        }
        let (header, key) = {
            let g = st.lock_inner()?;
            match (&g.header, &g.key) {
                (Some(h), Some(k)) => (h.clone(), Zeroizing::new(**k)),
                _ => return Err("O cofre está bloqueado.".to_string()),
            }
        };
        let new_header = rewrap_master(&header, &key, &new_master, KdfParams::production())?;
        let mut g = st.lock_inner()?;
        g.header = Some(new_header);
        persist(&g)
    })
    .await
}

#[tauri::command]
pub async fn cofre_set_autolock(app: tauri::AppHandle, minutes: u32) -> Result<u32, String> {
    run_blocking(&app, move |st| {
        let minutes = if [1u32, 5, 15, 30, 60].contains(&minutes) { minutes } else { default_autolock() };
        st.autolock_minutes.store(minutes, Ordering::Relaxed);
        let settings = CofreSettings { autolock_minutes: minutes };
        if let Ok(json) = serde_json::to_string_pretty(&settings) {
            let _ = std::fs::create_dir_all(data_dir());
            let _ = std::fs::write(settings_path(), json);
        }
        st.touch();
        Ok(minutes)
    })
    .await
}

/// Copia o arquivo (já criptografado) para Documentos\WR Cofre Backups. Só abre com a senha
/// mestra (ou a chave de recuperação).
#[tauri::command]
pub async fn cofre_export_backup(app: tauri::AppHandle) -> Result<String, String> {
    run_blocking(&app, |st| {
        st.touch();
        let bytes = read_vault_file()?;
        let docs = std::env::var_os("USERPROFILE")
            .map(|h| PathBuf::from(h).join("Documents"))
            .ok_or_else(|| "Pasta Documentos não encontrada.".to_string())?;
        let dir = docs.join("WR Cofre Backups");
        std::fs::create_dir_all(&dir).map_err(|_| "Não foi possível criar a pasta de backup.".to_string())?;
        let secs = now_ms() / 1000;
        let file = dir.join(format!("cofre-{}.wrvault", secs));
        std::fs::write(&file, bytes).map_err(|_| "Não foi possível gravar o backup.".to_string())?;
        Ok(file.to_string_lossy().to_string())
    })
    .await
}

/// Restaura um backup: confere o arquivo, guarda o cofre atual em `.bak` e bloqueia.
#[tauri::command]
pub async fn cofre_import_backup(app: tauri::AppHandle, path: String) -> Result<(), String> {
    run_blocking(&app, move |st| {
        let bytes = std::fs::read(&path).map_err(|_| "Não foi possível ler o arquivo.".to_string())?;
        parse_header(&bytes)?; // só aceita arquivos de cofre válidos
        write_vault_file(&bytes)?;
        clear_bio_key();
        st.lock_vault();
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn cofre_pick_file(kind: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
        use std::os::windows::process::CommandExt;
        let (title, filter) = if kind == "vault" {
            ("Escolher backup do cofre", "Cofre Whale Rocket (*.wrvault)|*.wrvault")
        } else {
            ("Escolher arquivo CSV de senhas", "Arquivo CSV (*.csv)|*.csv")
        };
        let script = format!(
            r#"
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.Opacity = 0
$owner.ShowInTaskbar = $false
$owner.StartPosition = 'CenterScreen'
$owner.Show()
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '{title}'
$dlg.Filter = '{filter}'
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) {{
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  Write-Output $dlg.FileName
}}
"#
        );
        let out = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-STA", "-Command", &script])
            .creation_flags(0x0800_0000)
            .output()
            .map_err(|_| "Não foi possível abrir o seletor de arquivos.".to_string())?;
        let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
        Ok(if path.is_empty() { None } else { Some(path) })
    })
    .await
    .map_err(|_| "Erro ao escolher o arquivo.".to_string())?
}

/// Importa senhas de um CSV (Chrome, Edge, Bitwarden...). Com `delete_after`, o CSV (que fica
/// em texto aberto) é enviado para a Lixeira.
#[tauri::command]
pub async fn cofre_import_csv(
    app: tauri::AppHandle,
    path: String,
    delete_after: bool,
) -> Result<CofreImportResult, String> {
    run_blocking(&app, move |st| {
        st.touch();
        let raw = Zeroizing::new(
            std::fs::read_to_string(&path).map_err(|_| "Não foi possível ler o arquivo CSV.".to_string())?,
        );
        let incoming = items_from_csv(&raw);
        if incoming.is_empty() {
            return Err("Nenhuma senha encontrada neste arquivo.".to_string());
        }
        let mut g = st.lock_inner()?;
        let inner = require_unlocked(&mut g)?;
        let (mut imported, mut skipped) = (0usize, 0usize);
        for mut item in incoming {
            let dup = inner.items.iter().any(|e| {
                e.url.eq_ignore_ascii_case(&item.url)
                    && e.username == item.username
                    && e.title.eq_ignore_ascii_case(&item.title)
            });
            if dup || inner.items.len() >= MAX_ITEMS {
                skipped += 1;
                continue;
            }
            sanitize_item(&mut item);
            item.id = new_item_id();
            inner.items.push(item);
            imported += 1;
        }
        if imported > 0 {
            persist(inner)?;
        }
        drop(g);
        if delete_after {
            let _ = crate::cleaner::move_to_recycle_bin(Path::new(&path));
        }
        Ok(CofreImportResult { imported, skipped })
    })
    .await
}

/* ============================================================================
 * Bloqueio automático
 * ========================================================================== */

/// Bloqueia agora e avisa a interface (usado ao ir para a bandeja).
pub fn lock_now(app: &tauri::AppHandle) {
    let state = app.state::<CofreState>();
    if state.lock_vault() {
        let _ = app.emit("wr-cofre-locked", ());
    }
}

pub fn start_cofre_background(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(5));
        let state = app.state::<CofreState>();
        let unlocked = state.inner.lock().map(|g| g.key.is_some()).unwrap_or(false);
        if !unlocked {
            continue;
        }
        let limit_ms = state.autolock_minutes.load(Ordering::Relaxed) as u64 * 60_000;
        if now_ms().saturating_sub(state.last_activity.load(Ordering::Relaxed)) >= limit_ms {
            lock_now(&app);
        }
    });
}

/* ============================================================================
 * Testes de criptografia
 * ========================================================================== */

#[cfg(test)]
mod tests {
    use super::*;

    fn fast() -> KdfParams {
        KdfParams { m_kib: 8, t: 1, p: 1 }
    }

    fn sample_item(title: &str, pass: &str) -> CofreItem {
        CofreItem {
            id: "it-1".into(),
            kind: "login".into(),
            title: title.into(),
            username: "lucas".into(),
            password: pass.into(),
            url: "https://exemplo.com".into(),
            note: "nota".into(),
            folder: "Pessoal".into(),
            fields: vec![CofreField { label: "PIN".into(), value: "1234".into(), secret: true }],
            favorite: true,
            created_at: 1,
            updated_at: 2,
        }
    }

    #[test]
    fn cria_e_abre_com_a_senha_mestra() {
        let (file, rec, open) = create_vault("senha-mestra-forte", false, fast()).unwrap();
        assert!(rec.is_none());
        assert!(open.items.is_empty());
        let reopened = open_with_master(&file, "senha-mestra-forte").unwrap();
        assert_eq!(reopened.key[..], open.key[..]);
    }

    #[test]
    fn senha_errada_e_recusada() {
        let (file, _, _) = create_vault("senha-mestra-forte", false, fast()).unwrap();
        assert!(open_with_master(&file, "senha-mestra-fort3").is_err());
        assert!(open_with_master(&file, "").is_err());
    }

    #[test]
    fn senha_mestra_curta_e_recusada() {
        assert!(create_vault("curta", false, fast()).is_err());
    }

    #[test]
    fn itens_voltam_iguais_depois_de_salvar_e_abrir() {
        let (_, _, open) = create_vault("senha-mestra-forte", false, fast()).unwrap();
        let items = vec![sample_item("Banco", "S3nh@ Muito Longa ç ã 😀")];
        let file = seal_vault(&open.header, &open.key, &items).unwrap();
        let reopened = open_with_master(&file, "senha-mestra-forte").unwrap();
        assert_eq!(reopened.items.len(), 1);
        assert_eq!(reopened.items[0].password, "S3nh@ Muito Longa ç ã 😀");
        assert_eq!(reopened.items[0].fields[0].value, "1234");
    }

    #[test]
    fn o_arquivo_nao_contem_segredos_em_texto_aberto() {
        let (_, _, open) = create_vault("senha-mestra-forte", false, fast()).unwrap();
        let items = vec![sample_item("TituloSecreto", "SenhaSuperSecreta123")];
        let file = seal_vault(&open.header, &open.key, &items).unwrap();
        let text = String::from_utf8_lossy(&file);
        assert!(!text.contains("SenhaSuperSecreta123"));
        assert!(!text.contains("TituloSecreto"));
        assert!(!text.contains("exemplo.com"));
    }

    #[test]
    fn alteracao_no_corpo_e_detectada() {
        let (_, _, open) = create_vault("senha-mestra-forte", false, fast()).unwrap();
        let mut file = seal_vault(&open.header, &open.key, &[sample_item("A", "B")]).unwrap();
        let last = file.len() - 1;
        file[last] ^= 0x01;
        assert!(open_with_master(&file, "senha-mestra-forte").is_err());
    }

    #[test]
    fn alteracao_no_cabecalho_e_detectada() {
        let (file, _, _) = create_vault("senha-mestra-forte", true, fast()).unwrap();
        // Byte de flags (posição 8 + 1 + 12 = 21): ligar/desligar a recuperação deve falhar.
        let mut tampered = file.clone();
        tampered[21] ^= 0x01;
        assert!(open_with_master(&tampered, "senha-mestra-forte").is_err());
        // Parâmetro do Argon2 alterado.
        let mut tampered = file.clone();
        tampered[9] ^= 0x01;
        assert!(open_with_master(&tampered, "senha-mestra-forte").is_err());
    }

    #[test]
    fn arquivo_truncado_ou_invalido_nao_derruba_o_app() {
        let (file, _, _) = create_vault("senha-mestra-forte", true, fast()).unwrap();
        for n in [0usize, 4, 8, 20, 60, file.len() - 1] {
            assert!(open_with_master(&file[..n], "senha-mestra-forte").is_err());
        }
        assert!(open_with_master(b"lixo qualquer que nao e um cofre", "x").is_err());
    }

    #[test]
    fn parametros_absurdos_sao_recusados() {
        let (file, _, _) = create_vault("senha-mestra-forte", false, fast()).unwrap();
        let mut tampered = file.clone();
        tampered[9..13].copy_from_slice(&u32::MAX.to_le_bytes()); // m_kib enorme
        assert!(parse_header(&tampered).is_err());
    }

    #[test]
    fn chave_de_recuperacao_abre_o_cofre() {
        let (file, rec, _) = create_vault("senha-mestra-forte", true, fast()).unwrap();
        let rec = rec.expect("deveria gerar a chave de recuperação");
        assert_eq!(rec.len(), 32 + 7); // 32 símbolos + 7 hífens
        assert!(open_with_recovery(&file, &rec).is_ok());
        // Aceita minúsculas, espaços e confusões comuns (O/0, I/L/1).
        let sloppy = rec.to_lowercase().replace('-', " ").replace('0', "o").replace('1', "l");
        assert!(open_with_recovery(&file, &sloppy).is_ok());
        assert!(open_with_recovery(&file, "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA").is_err());
        assert!(open_with_recovery(&file, "curta").is_err());
    }

    #[test]
    fn sem_recuperacao_a_chave_nao_funciona() {
        let (file, _, _) = create_vault("senha-mestra-forte", false, fast()).unwrap();
        assert!(open_with_recovery(&file, "0000-0000-0000-0000-0000-0000-0000-0000").is_err());
    }

    #[test]
    fn trocar_a_senha_mestra_mantem_os_dados() {
        let (_, _, open) = create_vault("senha-mestra-forte", true, fast()).unwrap();
        let items = vec![sample_item("Banco", "abc123")];
        let new_header = rewrap_master(&open.header, &open.key, "outra-senha-forte", fast()).unwrap();
        let file = seal_vault(&new_header, &open.key, &items).unwrap();
        assert!(open_with_master(&file, "senha-mestra-forte").is_err());
        let reopened = open_with_master(&file, "outra-senha-forte").unwrap();
        assert_eq!(reopened.items[0].password, "abc123");
    }

    #[test]
    fn mesma_senha_gera_arquivos_diferentes() {
        let (a, _, _) = create_vault("senha-mestra-forte", false, fast()).unwrap();
        let (b, _, _) = create_vault("senha-mestra-forte", false, fast()).unwrap();
        assert_ne!(a, b);
    }

    #[test]
    fn csv_do_chrome_e_lido_com_aspas_e_virgulas() {
        let csv = "name,url,username,password,note\r\n\
                   Banco,https://www.banco.com/login,ana,\"s,e\"\"nha\",\"linha1\nlinha2\"\r\n\
                   ,https://www.site.org/,joao,abc,\r\n";
        let items = items_from_csv(csv);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].password, "s,e\"nha");
        assert_eq!(items[0].note, "linha1\nlinha2");
        assert_eq!(items[1].title, "site.org"); // título vazio vira o domínio
    }

    #[test]
    fn csv_vazio_ou_sem_colunas_nao_quebra() {
        assert!(items_from_csv("").is_empty());
        assert!(items_from_csv("coluna_a,coluna_b\n1,2\n").is_empty());
    }

    #[test]
    fn formato_da_chave_de_recuperacao_e_reversivel() {
        let raw = random_bytes::<RECOVERY_BYTES>().unwrap();
        let text = format_recovery_key(&raw);
        let back = parse_recovery_key(&text).unwrap();
        assert_eq!(back[..], raw[..]);
    }

    #[test]
    fn itens_sao_saneados() {
        let mut it = sample_item(&"x".repeat(500), "p");
        it.kind = "invalido".into();
        sanitize_item(&mut it);
        assert_eq!(it.kind, "login");
        assert_eq!(it.title.chars().count(), 200);
    }
}
