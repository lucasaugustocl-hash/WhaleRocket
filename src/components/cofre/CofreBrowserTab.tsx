import { invoke } from "@tauri-apps/api/core";
import { Check, Globe, Loader2, RefreshCw, ShieldAlert, Trash2, Wrench } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { errorText } from "../../types/cofre";
import { CofreExtensionCard } from "./CofreExtensionCard";
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY } from "./cofreUi";

interface PairInfo {
  id: string;
  name: string;
  createdAt: number;
  approved: boolean;
}

interface BridgeStatus {
  listening: boolean;
  pairs: PairInfo[];
  pairingExpiresIn: number | null;
  hostInstalled: boolean;
  chromiumDir: string | null;
  firefoxDir: string | null;
  extensionId: string;
}

interface HostRegistration {
  browser: string;
  ok: boolean;
}

interface PairingCode {
  code: string;
  expiresIn: number;
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function CofreBrowserTab({
  showNotice,
}: {
  showNotice: (text: string, tone?: "ok" | "error") => void;
}) {
  const [status, setStatus] = useState<BridgeStatus | null>(null);
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [repairing, setRepairing] = useState(false);
  const [repairReport, setRepairReport] = useState<HostRegistration[] | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const pairCountRef = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const s = await invoke<BridgeStatus>("cofre_bridge_status");
      setStatus(s);
      return s;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh().then((s) => {
      pairCountRef.current = s?.pairs.length ?? 0;
    });
  }, [refresh]);

  // Enquanto há um código aberto: contagem regressiva e verificação de novo pareamento.
  useEffect(() => {
    if (!pairing) return;
    const tick = window.setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    const poll = window.setInterval(async () => {
      const s = await refresh();
      if (s && s.pairs.length > pairCountRef.current) {
        pairCountRef.current = s.pairs.length;
        setPairing(null);
        showNotice("Navegador pareado! Agora ele já pode salvar e preencher senhas.");
      }
    }, 2000);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [pairing, refresh, showNotice]);

  useEffect(() => {
    if (pairing && secondsLeft === 0) {
      setPairing(null);
      void invoke("cofre_bridge_cancel_pairing").catch(() => {});
    }
  }, [pairing, secondsLeft]);

  const startPairing = async () => {
    try {
      const res = await invoke<PairingCode>("cofre_bridge_start_pairing");
      pairCountRef.current = status?.pairs.length ?? 0;
      setPairing(res);
      setSecondsLeft(res.expiresIn);
    } catch (err) {
      showNotice(errorText(err, "Não foi possível gerar o código."), "error");
    }
  };

  const repair = async () => {
    setRepairing(true);
    try {
      const report = await invoke<HostRegistration[]>("cofre_bridge_repair");
      setRepairReport(report);
      await refresh();
    } catch (err) {
      showNotice(errorText(err, "Não foi possível reparar a integração."), "error");
    } finally {
      setRepairing(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await invoke("cofre_bridge_remove_pair", { id });
      setConfirmRemove(null);
      await refresh();
      showNotice("Navegador removido. Ele precisa ser pareado de novo para usar o cofre.");
    } catch (err) {
      showNotice(errorText(err, "Não foi possível remover."), "error");
    }
  };

  return (
    <div className="mx-auto grid max-w-3xl grid-cols-1 gap-4">
      <section className="wr-glass-card space-y-3 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Integração com os navegadores</h3>
          <button type="button" onClick={() => void repair()} disabled={repairing} className={BTN_SECONDARY}>
            {repairing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wrench className="h-3.5 w-3.5" />}
            Reparar integração
          </button>
        </div>
        <p className="text-xs leading-relaxed text-[var(--text-muted)]">
          A extensão WR Cofre conversa com o Whale Rocket por um canal local, que só o seu usuário acessa. Nada passa pela internet.
        </p>
        <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
          <span className={`rounded-full px-2.5 py-1 ${status?.hostInstalled ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]" : "bg-amber-500/15 text-amber-300"}`}>
            Programa auxiliar: {status?.hostInstalled ? "instalado" : "não encontrado"}
          </span>
          <span className={`rounded-full px-2.5 py-1 ${status?.listening ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]" : "bg-amber-500/15 text-amber-300"}`}>
            Canal local: {status?.listening ? "ativo" : "inativo"}
          </span>
        </div>
        {repairReport && (
          <ul className="space-y-1 text-xs text-[var(--text-secondary)]">
            {repairReport.map((r) => (
              <li key={r.browser} className="flex items-center gap-1.5">
                {r.ok ? <Check className="h-3.5 w-3.5 text-[var(--accent-green-text)]" /> : <ShieldAlert className="h-3.5 w-3.5 text-amber-300" />}
                {r.browser}: {r.ok ? "registrado" : "não foi possível registrar"}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="wr-glass-card space-y-3 rounded-2xl p-5">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Navegadores pareados</h3>
        {status && status.pairs.length === 0 && (
          <p className="text-xs text-[var(--text-muted)]">Nenhum navegador pareado ainda.</p>
        )}
        {status?.pairs.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg-subtle)] px-3 py-2.5">
            <div className="flex items-center gap-2.5">
              <Globe className="h-4 w-4 text-[var(--accent-green-text)]" />
              <div>
                <div className="text-sm font-semibold text-[var(--text-primary)]">{p.name}</div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Pareado em {formatDate(p.createdAt)} • {p.approved ? "liberado nesta sessão" : "pede sua permissão ao usar"}
                </div>
              </div>
            </div>
            {confirmRemove === p.id ? (
              <span className="flex items-center gap-2">
                <button type="button" onClick={() => void remove(p.id)} className={BTN_DANGER}>
                  Sim, remover
                </button>
                <button type="button" onClick={() => setConfirmRemove(null)} className={BTN_SECONDARY}>
                  Cancelar
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => setConfirmRemove(p.id)} className={BTN_DANGER}>
                <Trash2 className="h-3.5 w-3.5" />
                Remover
              </button>
            )}
          </div>
        ))}

        {pairing ? (
          <div className="rounded-xl border border-[#22c55e]/35 bg-[#22c55e]/10 p-4 text-center">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">Digite este código na extensão</div>
            <div className="mt-1 font-mono text-3xl font-bold tracking-[0.25em] text-[var(--text-primary)]">{pairing.code}</div>
            <div className="mt-1 text-[11px] text-[var(--text-muted)]">
              Vale por {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")} e só pode ser usado uma vez.
            </div>
            <button
              type="button"
              onClick={() => {
                setPairing(null);
                void invoke("cofre_bridge_cancel_pairing").catch(() => {});
              }}
              className={`${BTN_SECONDARY} mt-3`}
            >
              Cancelar
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => void startPairing()} className={BTN_PRIMARY}>
            <RefreshCw className="h-3.5 w-3.5" />
            Parear navegador
          </button>
        )}
      </section>

      <CofreExtensionCard />

      <section className="wr-glass-card space-y-2 rounded-2xl p-5">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Como a extensão protege você</h3>
        <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-[var(--text-muted)]">
          <li>A senha mestra nunca é digitada no navegador: o cofre é aberto só na janela do Whale Rocket.</li>
          <li>Cada navegador precisa ser pareado com um código e depois liberado por você, por 1 hora ou até o cofre bloquear.</li>
          <li>A extensão não preenche nada sozinha: só quando você clica em “Preencher”, e só em páginas HTTPS.</li>
          <li>O Whale Rocket confere o endereço do site antes de entregar qualquer senha, para não cair em sites falsos.</li>
          <li>Se você já usa o gerenciador de senhas do navegador, desligue-o para não salvar as senhas em dois lugares.</li>
        </ul>
      </section>
    </div>
  );
}
