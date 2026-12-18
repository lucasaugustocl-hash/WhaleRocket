import { invoke } from "@tauri-apps/api/core";
import { Copy, FolderOpen, Puzzle } from "lucide-react";
import { useEffect, useState } from "react";
import { errorText } from "../../types/cofre";
import { BTN_PRIMARY, BTN_SECONDARY } from "./cofreUi";

interface ExtensionStatus {
  chromiumDir: string | null;
  firefoxDir: string | null;
  pairs: unknown[];
}

/** Instalação do complemento do navegador: aparece na primeira tela do WR Cofre e na aba Navegador. */
export function CofreExtensionCard({ hideWhenPaired = false }: { hideWhenPaired?: boolean }) {
  const [status, setStatus] = useState<ExtensionStatus | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    invoke<ExtensionStatus>("cofre_bridge_status")
      .then((s) => s && setStatus(s))
      .catch(() => {});
  }, []);

  if (hideWhenPaired && (!status || status.pairs.length > 0)) return null;

  const show = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice(null), 5000);
  };

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      show(`${label} copiado.`);
    } catch {
      show("Não foi possível copiar.");
    }
  };

  const openFolder = () =>
    invoke("cofre_bridge_open_folder", { kind: "chromium" }).catch((e) =>
      show(errorText(e, "Não foi possível abrir a pasta."))
    );

  return (
    <section className="wr-glass-card mx-auto w-full max-w-3xl space-y-3 rounded-2xl p-5 text-left">
      <div className="flex items-center gap-2.5">
        <Puzzle className="h-4 w-4 text-[var(--accent-green-text)]" />
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Instalar o complemento no navegador</h3>
      </div>
      <ol className="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-[var(--text-muted)]">
        <li>
          No Chrome, Edge ou Brave, abra <span className="font-mono text-[var(--text-secondary)]">chrome://extensions</span> (no Edge:{" "}
          <span className="font-mono">edge://extensions</span>) e ligue o <strong>Modo do desenvolvedor</strong>.
        </li>
        <li>
          Clique em <strong>Carregar sem compactação</strong> e escolha a pasta do complemento.
        </li>
        <li>Fixe o ícone do WR Cofre na barra e pareie o navegador na aba “Navegador”.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void openFolder()} disabled={!status?.chromiumDir} className={BTN_PRIMARY}>
          <FolderOpen className="h-3.5 w-3.5" />
          Abrir a pasta do complemento
        </button>
        <button type="button" onClick={() => void copy("chrome://extensions", "Endereço")} className={BTN_SECONDARY}>
          <Copy className="h-3.5 w-3.5" />
          Copiar endereço
        </button>
        {status?.chromiumDir && (
          <button type="button" onClick={() => void copy(status.chromiumDir ?? "", "Caminho")} className={BTN_SECONDARY}>
            <Copy className="h-3.5 w-3.5" />
            Copiar caminho
          </button>
        )}
      </div>
      {notice && <p className="text-xs font-medium text-[var(--accent-green-text)]">{notice}</p>}
      <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
        O aviso do navegador sobre modo desenvolvedor é normal. No Firefox o complemento só funciona como temporário (some ao fechar),
        até a assinatura da Mozilla.
      </p>
    </section>
  );
}
