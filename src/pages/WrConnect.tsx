import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  Loader2,
  Power,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
} from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState } from "react";
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY } from "../components/cofre/cofreUi";
import { ConnectDeckEditor } from "../components/connect/ConnectDeckEditor";
import { ConnectLevelPicker } from "../components/ConnectLevelPicker";
import { ConnectPhoneAppCard } from "../components/ConnectPhoneAppCard";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import type { AppTheme } from "../components/Sidebar";
import { errorText } from "../types/cofre";
import { actionLabel, statusLabel, type ConnectAction, type ConnectLevel } from "../types/connect";

interface ConnectPair {
  id: string;
  name: string;
  createdAt: number;
  level: ConnectLevel;
  askPower: boolean;
}

interface ConnectStatus {
  enabled: boolean;
  port: number;
  fingerprint: string | null;
  ips: string[];
  pairs: ConnectPair[];
  pairingRemainingSecs: number | null;
  firewallOk: boolean;
  connectedDevices: number;
  remoteEnabled: boolean;
  actions: ConnectAction[];
}

interface ConnectPairing {
  code: string;
  secs: number;
  url: string;
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function WrConnect({ theme }: { theme: AppTheme }) {
  const [status, setStatus] = useState<ConnectStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [pairing, setPairing] = useState<ConnectPairing | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const pairCountRef = useRef(0);

  const showNotice = useCallback((text: string, tone: "ok" | "error" = "ok") => {
    setNotice({ text, tone });
    window.setTimeout(() => setNotice(null), 5000);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const s = await invoke<ConnectStatus>("connect_status");
      setStatus(s);
      return s;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(id);
  }, [refresh]);

  // Quando um celular chega pedindo aprovação, a lista muda logo depois: atualiza rápido.
  useEffect(() => {
    const un = listen("wr-connect-approval", () => void refresh());
    return () => {
      un.then((f) => f()).catch(() => {});
    };
  }, [refresh]);

  // Contagem regressiva do código e detecção do novo celular pareado.
  useEffect(() => {
    if (!pairing) return;
    const tick = window.setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    const poll = window.setInterval(async () => {
      const s = await refresh();
      if (s && s.pairs.length > pairCountRef.current) {
        pairCountRef.current = s.pairs.length;
        setPairing(null);
        showNotice("Celular pareado! Agora ele já pode acompanhar este PC.");
      }
    }, 1500);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [pairing, refresh, showNotice]);

  useEffect(() => {
    if (pairing && secondsLeft === 0) {
      setPairing(null);
      void invoke("connect_cancel_pairing").catch(() => {});
    }
  }, [pairing, secondsLeft]);

  useEffect(() => {
    if (!pairing) {
      setQr(null);
      return;
    }
    let alive = true;
    QRCode.toDataURL(pairing.url, { margin: 1, width: 232, errorCorrectionLevel: "M" })
      .then((u) => alive && setQr(u))
      .catch(() => alive && setQr(null));
    return () => {
      alive = false;
    };
  }, [pairing]);

  const toggle = async () => {
    if (!status) return;
    setBusy(true);
    try {
      const next = await invoke<ConnectStatus>("connect_set_enabled", { enabled: !status.enabled });
      setStatus(next);
      if (!next.enabled) setPairing(null);
    } catch (err) {
      showNotice(errorText(err, "Não foi possível alterar o Whale Connect."), "error");
    } finally {
      setBusy(false);
    }
  };

  const startPairing = async () => {
    try {
      const res = await invoke<ConnectPairing>("connect_start_pairing");
      pairCountRef.current = status?.pairs.length ?? 0;
      setPairing(res);
      setSecondsLeft(res.secs);
    } catch (err) {
      showNotice(errorText(err, "Não foi possível gerar o código."), "error");
    }
  };

  const cancelPairing = () => {
    setPairing(null);
    void invoke("connect_cancel_pairing").catch(() => {});
  };

  const remove = async (id: string) => {
    try {
      await invoke("connect_remove_pair", { id });
      setConfirmRemove(null);
      await refresh();
      showNotice("Celular removido. Ele precisa ser pareado de novo para acompanhar o PC.");
    } catch (err) {
      showNotice(errorText(err, "Não foi possível remover."), "error");
    }
  };

  /** Nível, interruptor geral e limpeza do registro devolvem o estado já atualizado. */
  const control = async (command: string, args?: Record<string, unknown>) => {
    try {
      setStatus(await invoke<ConnectStatus>(command, args));
    } catch (err) {
      showNotice(errorText(err, "Não foi possível alterar o controle remoto."), "error");
    }
  };

  const enabled = Boolean(status?.enabled);

  return (
    <div className="space-y-5 pb-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <ModuleWhaleEmblem module="connect" theme={theme} />
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">WR Connect</h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Acompanhe e controle este PC pelo celular Android, na mesma rede Wi-Fi. Cada celular começa como Só leitura.
            </p>
          </div>
        </div>
        <button type="button" onClick={() => void toggle()} disabled={!status || busy} className={enabled ? BTN_SECONDARY : BTN_PRIMARY}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className="h-3.5 w-3.5" />}
          {enabled ? "Desligar o Connect" : "Ligar o Connect"}
        </button>
      </header>

      {notice && (
        <div
          className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
            notice.tone === "ok" ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]" : "bg-rose-500/15 text-[var(--status-danger)]"
          }`}
        >
          {notice.text}
        </div>
      )}

      {!status && (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando…
        </div>
      )}

      {status && (
        <div className="mx-auto grid max-w-3xl grid-cols-1 gap-4">
          <section className="wr-glass-card space-y-3 rounded-2xl p-5">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ${
                  enabled ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]" : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${enabled ? "bg-[#22c55e]" : "bg-[var(--text-muted)]"}`} />
                {enabled ? "Ligado" : "Desligado"}
              </span>
              {enabled && (
                <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-1 text-[var(--text-secondary)]">
                  {status.connectedDevices === 0
                    ? "Nenhum celular conectado agora"
                    : `${status.connectedDevices} celular(es) conectado(s)`}
                </span>
              )}
              {enabled && !status.firewallOk && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-amber-300">
                  <ShieldAlert className="h-3 w-3" />
                  Firewall não liberado automaticamente
                </span>
              )}
            </div>

            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              {enabled
                ? "O PC está visível apenas para a sua rede doméstica (Wi-Fi ou cabo). Nada é enviado para a internet, e senhas e arquivos nunca saem do PC."
                : "O Connect fica desligado até você ligar. Quando ligado, só celulares que você parear conseguem ver os números do PC."}
            </p>

            {enabled && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <Wifi className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
                  {status.ips.length > 0 ? status.ips.join(" • ") : "Sem rede local encontrada"}
                </span>
                <span>Porta {status.port}</span>
              </div>
            )}

            {enabled && !status.firewallOk && (
              <p className="text-[11px] leading-relaxed text-amber-300">
                Não consegui liberar a porta {status.port} no Firewall do Windows. Se o celular não achar o PC, abra o Whale Rocket
                como administrador e ligue o Connect de novo.
              </p>
            )}
          </section>

          <ConnectPhoneAppCard />

          {enabled && (
            <section className="wr-glass-card space-y-3 rounded-2xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Parear um celular</h3>
                {!pairing && (
                  <button type="button" onClick={() => void startPairing()} className={BTN_PRIMARY}>
                    <QrCode className="h-3.5 w-3.5" />
                    Gerar QR de pareamento
                  </button>
                )}
              </div>

              {!pairing && (
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                  No celular, abra o app Whale Connect e escaneie o QR. Você ainda precisará aprovar o celular aqui no PC.
                </p>
              )}

              {pairing && (
                <div className="flex flex-wrap items-center gap-5">
                  <div className="rounded-xl bg-white p-2">
                    {qr ? (
                      <img src={qr} alt="QR de pareamento do Whale Connect" className="h-[232px] w-[232px]" />
                    ) : (
                      <div className="flex h-[232px] w-[232px] items-center justify-center">
                        <Loader2 className="h-5 w-5 animate-spin text-slate-500" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-[200px] flex-1 space-y-2">
                    <p className="text-[11px] font-semibold text-[var(--text-muted)]">Código (caso o app peça)</p>
                    <p className="font-mono text-2xl font-bold tracking-[0.25em] text-[var(--text-primary)]">{pairing.code}</p>
                    <p className="text-xs text-[var(--text-muted)]">
                      Vale por mais <strong className="tabular-nums text-[var(--text-secondary)]">{secondsLeft}s</strong> e só pode ser usado uma vez.
                    </p>
                    <button type="button" onClick={cancelPairing} className={BTN_SECONDARY}>
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          <section className="wr-glass-card space-y-3 rounded-2xl p-5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Celulares pareados</h3>
            {status.pairs.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Nenhum celular pareado ainda.</p>
            ) : (
              <ul className="space-y-2">
                {status.pairs.map((p) => (
                  <li key={p.id} className="space-y-2 rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2.5">
                    <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Smartphone className="h-4 w-4 shrink-0 text-[var(--accent-purple-text)]" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[var(--text-primary)]">{p.name}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">Pareado em {formatDate(p.createdAt)}</p>
                      </div>
                    </div>
                    {confirmRemove === p.id ? (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button type="button" onClick={() => void remove(p.id)} className={BTN_DANGER}>
                          <Check className="h-3.5 w-3.5" />
                          Remover
                        </button>
                        <button type="button" onClick={() => setConfirmRemove(null)} className={BTN_SECONDARY}>
                          Manter
                        </button>
                      </div>
                    ) : (
                      <button type="button" onClick={() => setConfirmRemove(p.id)} className={BTN_SECONDARY}>
                        <Trash2 className="h-3.5 w-3.5" />
                        Remover
                      </button>
                    )}
                    </div>
                    <ConnectLevelPicker value={p.level} onChange={(level) => void control("connect_set_level", { id: p.id, level })} />
                    {p.level === "full" && (
                      <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={p.askPower}
                          onChange={(e) => void control("connect_set_ask_power", { id: p.id, ask: e.target.checked })}
                          className="h-3.5 w-3.5 accent-purple-600"
                        />
                        Pedir minha aprovação aqui antes de reiniciar ou desligar
                      </label>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-green-text)]" />
              Ao remover um celular, ele é desconectado na hora e perde o acesso até ser pareado de novo.
            </p>
          </section>

          <section className="wr-glass-card space-y-3 rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Controle remoto</h3>
              <button
                type="button"
                onClick={() => void control("connect_set_remote", { enabled: !status.remoteEnabled })}
                className={status.remoteEnabled ? BTN_SECONDARY : BTN_PRIMARY}
              >
                <Power className="h-3.5 w-3.5" />
                {status.remoteEnabled ? "Bloquear todos os comandos" : "Liberar comandos"}
              </button>
            </div>
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              {status.remoteEnabled
                ? "Cada celular faz só o que o nível dele permite. Reiniciar e desligar têm 30 segundos para você cancelar."
                : "Comandos bloqueados: nenhum celular consegue mexer no PC, seja qual for o nível."}
            </p>

            <div className="flex items-center justify-between gap-2 pt-1">
              <p className="text-[11px] font-semibold text-[var(--text-secondary)]">Ações recebidas</p>
              {status.actions.length > 0 && (
                <button type="button" onClick={() => void control("connect_clear_actions")} className={BTN_SECONDARY}>
                  <Trash2 className="h-3.5 w-3.5" />
                  Limpar
                </button>
              )}
            </div>
            {status.actions.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Nenhum comando recebido.</p>
            ) : (
              <ul className="max-h-56 space-y-1 overflow-y-auto">
                {status.actions.map((a, i) => (
                  <li key={`${a.ts}-${i}`} className="flex items-center justify-between gap-3 rounded-lg bg-[var(--bg-subtle)] px-3 py-1.5 text-[11px]">
                    <span className="min-w-0 truncate text-[var(--text-secondary)]">
                      {actionLabel(a.action)}
                      {a.detail && ` ${a.detail}`}
                      {a.count > 1 && ` (${a.count}x)`} • {a.device}
                    </span>
                    <span className="shrink-0 text-[var(--text-muted)]">
                      <span className={a.status === "ok" ? "text-[var(--accent-green-text)]" : "text-[var(--status-danger)]"}>
                        {statusLabel(a.status)}
                      </span>{" "}
                      • {new Date(a.ts).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <ConnectDeckEditor />
        </div>
      )}
    </div>
  );
}
