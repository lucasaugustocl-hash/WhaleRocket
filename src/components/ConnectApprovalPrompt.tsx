import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ShieldCheck, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import type { ConnectLevel } from "../types/connect";
import { BTN_PRIMARY, BTN_SECONDARY } from "./cofre/cofreUi";
import { ConnectLevelPicker } from "./ConnectLevelPicker";

interface ApprovalRequest {
  requestId: number;
  name: string;
}

/**
 * Aviso global do WR Connect: um celular acabou de usar o código de pareamento e pede para
 * acompanhar este PC. A janela vem para a frente e a pessoa decide.
 */
export function ConnectApprovalPrompt() {
  const [request, setRequest] = useState<ApprovalRequest | null>(null);

  const [level, setLevel] = useState<ConnectLevel>("read");

  useEffect(() => {
    const un = listen<ApprovalRequest>("wr-connect-approval", (ev) => {
      if (!ev.payload) return;
      setLevel("read"); // todo pedido novo começa no nível mais seguro
      setRequest(ev.payload);
    });
    return () => {
      un.then((f) => f()).catch(() => {});
    };
  }, []);

  if (!request) return null;

  const answer = (allow: boolean) => {
    invoke("connect_approve", { requestId: request.requestId, allow, level }).catch(() => {});
    setRequest(null);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-md">
      <div className="wr-glass-card w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-app-unfocused)] p-5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-600 text-white">
            <Smartphone className="h-[18px] w-[18px]" />
          </span>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Aprovar este celular?</h3>
        </div>
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
          O celular <strong className="text-[var(--text-primary)]">{request.name}</strong> quer acompanhar este PC: uso de CPU, GPU, memória,
          discos e temperaturas. Se foi você que acabou de escanear o QR, pode aprovar.
        </p>
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-[var(--text-secondary)]">O que este celular pode fazer</p>
          <ConnectLevelPicker value={level} onChange={setLevel} />
        </div>
        <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-green-text)]" />
          Você pode mudar o nível ou remover o acesso quando quiser, na tela WR Connect.
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={() => answer(true)} className={`${BTN_PRIMARY} flex-1`}>
            Aprovar
          </button>
          <button type="button" onClick={() => answer(false)} className={`${BTN_SECONDARY} flex-1`}>
            Negar
          </button>
        </div>
      </div>
    </div>
  );
}
