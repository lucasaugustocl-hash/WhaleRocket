//! Verificação de novas versões no GitHub (Releases do repositório público).
//!
//! Regras de segurança:
//! - só aceita instalador hospedado no próprio repositório do Whale Rocket;
//! - só baixa se houver SHA256 publicado e só abre o instalador se o arquivo conferir;
//! - nunca baixa com jogo em tela cheia;
//! - a consulta é opcional (o app desliga pelo botão em Configurações).

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const REPO: &str = "lucasaugustocl-hash/WhaleRocket";
const PREFIXO_DOWNLOAD: &str = "https://github.com/lucasaugustocl-hash/WhaleRocket/releases/download/";

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NovaVersao {
    pub versao: String,
    pub notas: String,
    pub url: String,
    pub arquivo: String,
    pub sha256: String,
    pub pagina: String,
}

/// "v0.11.15", "0.11.15-beta" → (0, 11, 15). Qualquer outra forma → None.
pub fn parse_versao(texto: &str) -> Option<(u32, u32, u32)> {
    let limpo = texto.trim().trim_start_matches(['v', 'V']);
    let base = limpo.split(['-', '+']).next()?;
    let mut partes = base.split('.');
    let a = partes.next()?.parse().ok()?;
    let b = partes.next()?.parse().ok()?;
    let c = partes.next()?.parse().ok()?;
    if partes.next().is_some() {
        return None;
    }
    Some((a, b, c))
}

/// `true` quando `remota` é estritamente maior que `atual`.
pub fn e_mais_nova(atual: &str, remota: &str) -> bool {
    match (parse_versao(atual), parse_versao(remota)) {
        (Some(a), Some(r)) => r > a,
        _ => false,
    }
}

pub fn url_permitida(url: &str) -> bool {
    url.starts_with(PREFIXO_DOWNLOAD)
        && url.ends_with("-Setup.exe")
        && !url.contains("..")
        && !url.contains('\\')
        && !url[PREFIXO_DOWNLOAD.len()..].contains('?')
}

fn sha_valido(s: &str) -> bool {
    s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit())
}

/// Procura o primeiro bloco de 64 hexadecimais depois da palavra SHA256 no texto.
fn sha_das_notas(notas: &str) -> Option<String> {
    let minusculo = notas.to_lowercase();
    let pos = minusculo.find("sha256")?;
    let resto = &minusculo[pos + 6..];
    let mut corrente = String::new();
    for c in resto.chars() {
        if c.is_ascii_hexdigit() {
            corrente.push(c);
        } else {
            if sha_valido(&corrente) {
                return Some(corrente);
            }
            corrente.clear();
        }
    }
    if sha_valido(&corrente) {
        Some(corrente)
    } else {
        None
    }
}

/// Interpreta a resposta de `releases/latest`.
/// `Ok(None)` = já está na versão mais nova (ou a release não serve); `Err` = resposta inválida.
pub fn ler_release(json: &str, atual: &str) -> Result<Option<NovaVersao>, String> {
    let clean = json.trim_start_matches('\u{feff}').trim();
    let v: serde_json::Value =
        serde_json::from_str(clean).map_err(|_| "Resposta do GitHub inválida.".to_string())?;
    if let Some(msg) = v["message"].as_str() {
        if msg.to_ascii_lowercase().contains("rate limit") {
            return Err("Limite temporário de consultas do GitHub atingido neste IP. Tente novamente em alguns minutos.".to_string());
        }
        return Err(format!("GitHub retornou erro: {msg}"));
    }
    if v["draft"].as_bool().unwrap_or(false) || v["prerelease"].as_bool().unwrap_or(false) {
        return Ok(None);
    }
    let tag = v["tag_name"].as_str().ok_or("Release sem versão.")?;
    if parse_versao(tag).is_none() {
        return Err("Versão da release em formato desconhecido.".into());
    }
    if !e_mais_nova(atual, tag) {
        return Ok(None);
    }
    let notas = v["body"].as_str().unwrap_or("").to_string();
    let ativo = v["assets"]
        .as_array()
        .and_then(|lista| {
            lista.iter().find(|a| {
                a["browser_download_url"]
                    .as_str()
                    .map(url_permitida)
                    .unwrap_or(false)
            })
        })
        .ok_or("A release não tem o instalador esperado.")?;
    let url = ativo["browser_download_url"].as_str().unwrap_or("").to_string();
    let arquivo = url.rsplit('/').next().unwrap_or("").to_string();
    let sha256 = ativo["digest"]
        .as_str()
        .and_then(|d| d.strip_prefix("sha256:"))
        .map(|s| s.to_lowercase())
        .filter(|s| sha_valido(s))
        .or_else(|| sha_das_notas(&notas))
        .ok_or("A release não publica o SHA256 do instalador.")?;
    Ok(Some(NovaVersao {
        versao: tag.trim_start_matches(['v', 'V']).to_string(),
        notas,
        url,
        arquivo,
        sha256,
        pagina: format!("https://github.com/{REPO}/releases/tag/{tag}"),
    }))
}

/// SHA256 do arquivo em hexadecimal minúsculo.
pub fn sha256_do_arquivo(caminho: &Path) -> Result<String, String> {
    let mut f = std::fs::File::open(caminho).map_err(|e| format!("Não foi possível ler o arquivo: {e}"))?;
    let mut h = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf).map_err(|e| format!("Falha ao ler o arquivo: {e}"))?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn pasta_temporaria() -> PathBuf {
    std::env::temp_dir().join("WhaleRocketUpdate")
}

/// Consulta o GitHub. Devolve a versão nova, ou `None` se já está atualizado.
#[tauri::command]
pub async fn update_check() -> Result<Option<NovaVersao>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let script = format!(
            r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
$ProgressPreference = 'SilentlyContinue'
$r = Invoke-WebRequest -UseBasicParsing -Uri 'https://api.github.com/repos/{REPO}/releases/latest' -TimeoutSec 8 -Headers @{{ 'User-Agent' = 'WhaleRocket-Update'; 'Accept' = 'application/vnd.github+json' }}
[Console]::Out.Write($r.Content)
"#
        );
        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|_| "Não foi possível consultar o GitHub.".to_string())?;
        if !out.status.success() {
            return Err("Sem conexão com o GitHub agora.".to_string());
        }
        let corpo = String::from_utf8_lossy(&out.stdout).to_string();
        ler_release(&corpo, env!("CARGO_PKG_VERSION"))
    })
    .await
    .map_err(|_| "Erro interno na verificação.".to_string())?
}

/// Baixa o instalador, confere o SHA256 e só então o abre.
#[tauri::command]
pub async fn update_download_and_open(url: String, sha256: String) -> Result<(), String> {
    if !url_permitida(&url) {
        return Err("Endereço de download não permitido.".into());
    }
    let esperado = sha256.trim().to_lowercase();
    if !sha_valido(&esperado) {
        return Err("SHA256 inválido.".into());
    }
    if crate::is_fullscreen_foreground_active() {
        return Err("Há um jogo em tela cheia. Tente de novo depois de sair do jogo.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let arquivo = url.rsplit('/').next().unwrap_or("Setup.exe").to_string();
        let pasta = pasta_temporaria();
        std::fs::create_dir_all(&pasta).map_err(|e| format!("Não foi possível criar a pasta temporária: {e}"))?;
        let destino = pasta.join(&arquivo);
        let _ = std::fs::remove_file(&destino);
        let script = r#"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest -UseBasicParsing -Uri $env:WR_UPDATE_URL -OutFile $env:WR_UPDATE_DEST -TimeoutSec 600 -Headers @{ 'User-Agent' = 'WhaleRocket-Update' }
"#;
        let st = Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
            .env("WR_UPDATE_URL", &url)
            .env("WR_UPDATE_DEST", &destino)
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|_| "Não foi possível iniciar o download.".to_string())?;
        if !st.success() || !destino.exists() {
            let _ = std::fs::remove_file(&destino);
            return Err("O download não terminou. Verifique a internet e tente de novo.".into());
        }
        let obtido = sha256_do_arquivo(&destino)?;
        if obtido != esperado {
            let _ = std::fs::remove_file(&destino);
            return Err("O arquivo baixado não confere com o SHA256 publicado. Ele foi apagado por segurança.".into());
        }
        Command::new(&destino)
            .spawn()
            .map_err(|_| "Não foi possível abrir o instalador.".to_string())?;
        Ok(())
    })
    .await
    .map_err(|_| "Erro interno no download.".to_string())?
}

#[cfg(test)]
mod testes {
    use super::*;

    const SHA: &str = "f31a3b8b7aacf923fef655a6ad339cc9aa6320d585376e25c2cd76b973307d41";

    fn release(tag: &str, pre: bool, digest: Option<&str>, body: &str, url: &str) -> String {
        let digest = digest.map(|d| format!(r#","digest":"{d}""#)).unwrap_or_default();
        serde_json::json!({
            "tag_name": tag, "prerelease": pre, "draft": false, "body": body,
            "assets": [ { "name": "x", "browser_download_url": url } ]
        })
        .to_string()
        .replace(r#""name":"x""#, &format!(r#""name":"x"{digest}"#))
    }

    fn url(tag: &str) -> String {
        format!("{PREFIXO_DOWNLOAD}{tag}/WhaleRocketSuite-{}-Beta-Setup.exe", tag.trim_start_matches('v'))
    }

    #[test]
    fn le_versao_com_e_sem_v() {
        assert_eq!(parse_versao("v0.11.15"), Some((0, 11, 15)));
        assert_eq!(parse_versao("0.11.15-beta"), Some((0, 11, 15)));
        assert_eq!(parse_versao("lixo"), None);
        assert_eq!(parse_versao("1.2"), None);
        assert_eq!(parse_versao("1.2.3.4"), None);
    }

    #[test]
    fn compara_numericamente_e_nao_por_texto() {
        assert!(e_mais_nova("0.11.15", "v0.11.16"));
        assert!(e_mais_nova("0.9.9", "0.11.0"));
        assert!(!e_mais_nova("0.11.15", "v0.11.15"));
        assert!(!e_mais_nova("0.11.15", "v0.11.9"));
        assert!(!e_mais_nova("0.11.15", "lixo"));
    }

    #[test]
    fn so_aceita_download_do_proprio_repositorio() {
        assert!(url_permitida(&url("v0.11.16")));
        assert!(!url_permitida("https://evil.example/releases/download/v1/a-Setup.exe"));
        assert!(!url_permitida("https://github.com/outro/repo/releases/download/v1/a-Setup.exe"));
        assert!(!url_permitida(&format!("{PREFIXO_DOWNLOAD}v1/a.zip")));
        assert!(!url_permitida(&format!("{PREFIXO_DOWNLOAD}../x/a-Setup.exe")));
    }

    #[test]
    fn release_mais_nova_usa_o_digest_do_github() {
        let j = release("v0.11.16", false, Some(&format!("sha256:{}", SHA.to_uppercase())), "notas", &url("v0.11.16"));
        let n = ler_release(&j, "0.11.15").unwrap().unwrap();
        assert_eq!(n.versao, "0.11.16");
        assert_eq!(n.sha256, SHA);
        assert_eq!(n.arquivo, "WhaleRocketSuite-0.11.16-Beta-Setup.exe");
    }

    #[test]
    fn sem_digest_usa_o_sha_das_notas() {
        let j = release("v0.11.16", false, None, &format!("**SHA256:** `{SHA}`\nmais texto"), &url("v0.11.16"));
        assert_eq!(ler_release(&j, "0.11.15").unwrap().unwrap().sha256, SHA);
    }

    #[test]
    fn sem_sha_publicado_recusa() {
        let j = release("v0.11.16", false, None, "sem hash", &url("v0.11.16"));
        assert!(ler_release(&j, "0.11.15").is_err());
    }

    #[test]
    fn versao_igual_ou_antiga_nao_avisa() {
        let j = release("v0.11.15", false, Some(&format!("sha256:{SHA}")), "", &url("v0.11.15"));
        assert_eq!(ler_release(&j, "0.11.15").unwrap(), None);
    }

    #[test]
    fn pre_lancamento_nao_avisa() {
        let j = release("v0.12.0", true, Some(&format!("sha256:{SHA}")), "", &url("v0.12.0"));
        assert_eq!(ler_release(&j, "0.11.15").unwrap(), None);
    }

    #[test]
    fn instalador_de_fora_do_repositorio_e_recusado() {
        let j = release("v0.11.16", false, Some(&format!("sha256:{SHA}")), "", "https://evil.example/a-Setup.exe");
        assert!(ler_release(&j, "0.11.15").is_err());
    }

    #[test]
    fn resposta_quebrada_da_erro() {
        assert!(ler_release("<html>", "0.11.15").is_err());
    }

    #[test]
    fn confere_sha256_de_arquivo() {
        let p = std::env::temp_dir().join("wr_update_teste_sha.bin");
        std::fs::write(&p, b"abc").unwrap();
        assert_eq!(
            sha256_do_arquivo(&p).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let _ = std::fs::remove_file(&p);
    }
}
