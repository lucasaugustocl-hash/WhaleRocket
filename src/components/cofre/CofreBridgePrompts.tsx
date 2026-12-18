import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Globe, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { BTN_PRIMARY, BTN_SECONDARY } from "./cofreUi";

interface ApprovalRequest {
  requestId: number;
  client: string;
}

/**
 * Avisos globais do WR Cofre: quando um navegador pede para usar o cofre, ou pede que ele seja
 * aberto, a janela do Whale Rocket vem para a frente e mostra isto, em qualquer tela do app.
 */
export function CofreBridgePrompts({ onOpenCofre }: { onOpenCofre: () => void }) {
  const [request, setRequest] = useState<ApprovalRequest | null>(null);

  useEffect(() => {
    const a = listen<ApprovalRequest>("wr-cofre-bridge-approval", (ev) => {
      if (ev.payload) setRequest(ev.payload);
    });
    const b = listen("wr-cofre-request-unlock", () => onOpenCofre());
    return () => {
      a.then((f) => f()).catch(() => {});
      b.then((f) => f()).catch(() => {});
    };
  }, [onOpenCofre]);

  if (!request) return null;

  const answer = (allow: boolean) => {
    invoke("cofre_bridge_approve", { requestId: request.requestId, allow }).catch(() => {});
    setRequest(null);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-md">
      <div className="wr-glass-card w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-app-unfocused)] p-5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#22c55e] text-slate-950">
            <Globe className="h-[18px] w-[18px]" />
          </span>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Usar o cofre no navegador?</h3>
        </div>
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
          O navegador <strong className="text-[var(--text-primary)]">{request.client}</strong> quer usar o seu WR Cofre para salvar e
          preencher senhas. Se foi você que acabou de pedir isso no navegador, pode permitir.
        </p>
        <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-green-text)]" />
          A permissão vale por 1 hora ou até o cofre bloquear. Se você não pediu nada, escolha “Negar”.
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={() => answer(true)} className={`${BTN_PRIMARY} flex-1`}>
            Permitir por 1 hora
          </button>
          <button type="button" onClick={() => answer(false)} className={`${BTN_SECONDARY} flex-1`}>
            Negar
          </button>
        </div>
      </div>
    </div>
  );
}
