//! Gravação atômica de arquivos de configuração.
//!
//! Escreve primeiro num arquivo temporário na mesma pasta e só depois troca
//! pelo destino com `rename`. Se o PC desligar ou o disco encher no meio da
//! gravação, o arquivo anterior continua íntegro — em vez de sobrar um JSON
//! cortado que a leitura seguinte descarta em silêncio, voltando ao padrão e
//! apagando widgets, wallpapers e demais configurações do usuário.

use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

/// Diferencia temporários de gravações simultâneas (ex.: duas janelas salvando).
static NEXT_TMP: AtomicU64 = AtomicU64::new(0);

/// Grava `contents` em `path` de forma atômica (temporário + rename).
pub fn write_atomic(path: &Path, contents: impl AsRef<[u8]>) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "config".to_string());
    let tmp_name = format!(
        ".{}.tmp-{}-{}",
        file_name,
        std::process::id(),
        NEXT_TMP.fetch_add(1, Ordering::Relaxed)
    );
    let tmp = path.with_file_name(tmp_name);

    let result = (|| -> std::io::Result<()> {
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(contents.as_ref())?;
        // Garante que os bytes chegaram ao disco antes de trocar o arquivo.
        file.sync_all()?;
        drop(file);
        std::fs::rename(&tmp, path)
    })();

    if result.is_err() {
        // Não deixa temporário órfão para trás; o destino segue como estava.
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "whalerocket-persistencia-{}-{}",
            tag,
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn cria_e_sobrescreve_sem_deixar_temporario() {
        let dir = temp_dir("cria");
        let path = dir.join("widgets.json");

        write_atomic(&path, b"{\"a\":1}").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\"a\":1}");

        write_atomic(&path, b"{\"a\":2}").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\"a\":2}");

        let leftovers: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".tmp-"))
            .collect();
        assert!(leftovers.is_empty(), "sobrou temporário: {:?}", leftovers);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cria_pasta_pai_quando_nao_existe() {
        let dir = temp_dir("pai");
        let path = dir.join("sub").join("wallpapers.json");
        write_atomic(&path, "ok").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "ok");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
