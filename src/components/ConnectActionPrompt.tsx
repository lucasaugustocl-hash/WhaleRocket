import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useEffect, useState } from "react";
import { BTN_DANGER, BTN_SECONDARY } from "./cofre/cofreUi";

interface ActionPrompt {
  requestId: number;
  kind: "approval" | "countdown";
  device: string;
  title: string;
  secs: number;
}

/**
 * Pedidos importantes vindos do celular (reiniciar, desligar, encerrar programa): aprovar,
 * recusar ou cancelar a contagem. O PC é quem decide; fechar o pedido aqui impede a ação.
 */
export function ConnectActionPrompt() {
  const [prompt, setPrompt] = useState<ActionPrompt | null>(null);
  const [left, setLeft] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const subs = [
      listen<ActionPrompt>("wr-connect-action", (ev) => {
        if (!ev.payload) return;
        setPrompt(ev.payload);
        setLeft(ev.payload.secs);
      }),
      listen<{ requestId: number }>("wr-connect-action-end", (ev) => {
        setPrompt((p) => (p && p.requestId === ev.payload?.requestId ? null : p));
      }),
      listen<{ msg: string }>("wr-connect-notice", (ev) => {
        setNotice(ev.payload?.msg ?? null);
        window.setTimeout(() => setNotice(null), 8000);
      }),
    ];
    return () => {
      subs.forEach((s) => s.then((f) => f()).catch(() => {}));
    };
  }, []);

  useEffect(() => {
    if (!prompt) return;
    const id = window.setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(id);
  }, [prompt]);

  const decide = (allow: boolean) => {
    if (!prompt) return;
    invoke("connect_action_decide", { requestId: prompt.requestId, allow }).catch(() => {});
    setPrompt(null);
  };

  return (
    <>
      {notice && (
        <div className="wr-glass-card fixed bottom-4 right-4 z-[71] flex max-w-xs items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-app-unfocused)] px-3.5 py-2.5 text-xs text-[var(--text-primary)]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--accent-green-text)]" />
          {notice}
        </div>
      )}
      {prompt && (
        <div className="fixed inset-0 z-[72] flex items-center justify-center bg-black/60 p-4 backdrop-blur-md">
          <div
            role="alertdialog"
            aria-label={prompt.title}
            className="wr-glass-card w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-app-unfocused)] p-5"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-600 text-white">
                <AlertTriangle className="h-[18px] w-[18px]" />
              </span>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">{prompt.title}?</h3>
            </div>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              Pedido do celular <strong className="text-[var(--text-primary)]">{prompt.device}</strong>.{" "}
              {prompt.kind === "countdown" ? "Salve o que estiver aberto." : "Se não foi você, recuse."}
            </p>
            {prompt.kind === "countdown" ? (
              <>
                <p className="text-center text-3xl font-bold tabular-nums text-[var(--text-primary)]">{left}s</p>
                <button type="button" onClick={() => decide(false)} className={`${BTN_SECONDARY} w-full`}>
                  Cancelar
                </button>
              </>
            ) : (
              <>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Sem resposta, o pedido é cancelado em <span className="tabular-nums">{left}s</span>.
                </p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => decide(true)} className={`${BTN_DANGER} flex-1`}>
                    Permitir
                  </button>
                  <button type="button" onClick={() => decide(false)} className={`${BTN_SECONDARY} flex-1`}>
                    Recusar
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
