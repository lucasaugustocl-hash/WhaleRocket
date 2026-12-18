//! cofre-host — ponte entre o navegador (mensagens nativas) e o WR Cofre (Whale Rocket).
//!
//! O navegador inicia este programa quando a extensão pede. Ele NÃO decide nada e NÃO guarda
//! nada: só copia, em ordem, cada mensagem do navegador para o canal local do Whale Rocket e a
//! resposta de volta. Toda a autenticação (pareamento e HMAC) acontece na extensão e no app.
//!
//! Formato nos dois lados: 4 bytes (tamanho, little-endian) + JSON em UTF-8.

use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::time::Duration;

/// Maior mensagem aceita (o navegador limita a resposta do programa a 1 MB).
const MAX_FRAME: usize = 256 * 1024;
const ERROR_PIPE_BUSY: i32 = 231;

fn pipe_path() -> String {
    let user: String = std::env::var("USERNAME")
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    format!(r"\\.\pipe\WhaleRocketCofre-{}", user)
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
        return Err(io::Error::new(io::ErrorKind::InvalidData, "mensagem com tamanho inválido"));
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

fn error_frame(code: &str) -> Vec<u8> {
    format!(r#"{{"t":"error","e":"{}"}}"#, code).into_bytes()
}

/// Abre o canal do app; se estiver ocupado no instante, tenta de novo por até ~3 s.
fn connect_pipe() -> io::Result<File> {
    let path = pipe_path();
    let mut last_err = io::Error::new(io::ErrorKind::NotFound, "app fechado");
    for _ in 0..30 {
        match OpenOptions::new().read(true).write(true).open(&path) {
            Ok(f) => return Ok(f),
            Err(e) if e.raw_os_error() == Some(ERROR_PIPE_BUSY) => {
                last_err = e;
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(e) => return Err(e),
        }
    }
    Err(last_err)
}

fn main() {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut input = stdin.lock();
    let mut output = stdout.lock();

    // A conexão com o app abre na primeira mensagem e dura até o navegador fechar a porta.
    let mut pipe: Option<File> = None;

    loop {
        let frame = match read_frame(&mut input) {
            Ok(Some(f)) => f,
            _ => return, // navegador fechou a porta
        };

        if pipe.is_none() {
            match connect_pipe() {
                Ok(p) => pipe = Some(p),
                Err(_) => {
                    let _ = write_frame(&mut output, &error_frame("no_app"));
                    return;
                }
            }
        }
        let Some(p) = pipe.as_mut() else { return };

        if write_frame(p, &frame).is_err() {
            let _ = write_frame(&mut output, &error_frame("no_app"));
            return;
        }
        match read_frame(p) {
            Ok(Some(reply)) => {
                if write_frame(&mut output, &reply).is_err() {
                    return;
                }
            }
            _ => {
                let _ = write_frame(&mut output, &error_frame("no_app"));
                return;
            }
        }
    }
}
