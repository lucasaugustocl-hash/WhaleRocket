import { invoke } from "@tauri-apps/api/core";
import { Download, FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { errorText } from "../types/cofre";
import { BTN_PRIMARY } from "./cofre/cofreUi";

/** Instalador do app Android, na primeira tela do WR Connect. */
export function ConnectPhoneAppCard() {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<boolean>("connect_has_phone_app")
      .then((v) => setAvailable(Boolean(v)))
      .catch(() => setAvailable(false));
  }, []);

  const open = () => {
    setError(null);
    invoke("connect_open_phone_app").catch((e) => setError(errorText(e, "Não foi possível abrir a pasta.")));
  };

  return (
    <section className="wr-glass-card space-y-3 rounded-2xl p-5">
      <div className="flex items-center gap-2.5">
        <Download className="h-4 w-4 text-[var(--accent-purple-text)]" />
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Instalar o app no celular Android</h3>
      </div>
      <ol className="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-[var(--text-muted)]">
        <li>
          Copie o arquivo <span className="font-mono text-[var(--text-secondary)]">WR-Connect.apk</span> para o celular (pelo cabo, ou envie
          para você mesmo).
        </li>
        <li>No celular, toque no arquivo e permita a instalação.</li>
        <li>Abra o app, ligue o Connect aqui e escaneie o QR.</li>
      </ol>
      <button type="button" onClick={open} disabled={!available} className={BTN_PRIMARY}>
        <FolderOpen className="h-3.5 w-3.5" />
        Abrir a pasta do instalador
      </button>
      {available === false && (
        <p className="text-[11px] text-amber-300">O instalador do celular não veio nesta instalação. Reinstale o Whale Rocket.</p>
      )}
      {error && <p className="text-xs font-medium text-[var(--status-danger)]">{error}</p>}
    </section>
  );
}
