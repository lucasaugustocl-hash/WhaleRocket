import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  Copy,
  Fingerprint,
  KeyRound,
  Loader2,
  Lock,
  LockOpen,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { CofreExtensionCard } from "../components/cofre/CofreExtensionCard";
import { CofreVault, type CofreTab } from "../components/cofre/CofreVault";
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, LABEL, StrengthMeter } from "../components/cofre/cofreUi";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import type { AppTheme } from "../components/Sidebar";
import { WrToggleSwitch } from "../components/WrToggleSwitch";
import { errorText, type CofreCreateResult, type CofreStatus } from "../types/cofre";

interface WrCofreProps {
  theme: AppTheme;
}

const TABS: { id: CofreTab; label: string }[] = [
  { id: "items", label: "Itens" },
  { id: "generator", label: "Gerador" },
  { id: "browser", label: "Navegador" },
  { id: "settings", label: "Ajustes" },
];

export function WrCofre({ theme }: WrCofreProps) {
  const [status, setStatus] = useState<CofreStatus | null>(null);
  const [tab, setTab] = useState<CofreTab>("items");
  // Chave de recuperação recém-criada: mostrada uma única vez, até a pessoa confirmar que guardou.
  const [pendingRecovery, setPendingRecovery] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await invoke<CofreStatus>("cofre_status"));
    } catch {
      setStatus({ exists: false, unlocked: false, hasRecovery: false, bioEnabled: false, itemCount: 0, autolockMinutes: 5 });
    }
  }, []);

  useEffect(() => {
    void refresh();
    const unLocked = listen("wr-cofre-locked", () => {
      setTab("items");
      void refresh();
    });
    const unChanged = listen("wr-cofre-changed", () => {
      void refresh();
    });
    return () => {
      unLocked.then((f) => f()).catch(() => {});
      unChanged.then((f) => f()).catch(() => {});
    };
  }, [refresh]);

  const lockNow = useCallback(async () => {
    await invoke("cofre_lock").catch(() => {});
    setTab("items");
    await refresh();
  }, [refresh]);

  const unlocked = Boolean(status?.unlocked) && !pendingRecovery;

  return (
    <div className="space-y-5 pb-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <ModuleWhaleEmblem module="cofre" theme={theme} />
          <div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">WR Cofre</h2>
              {unlocked && (
                <div className="flex items-center gap-0.5 rounded-xl bg-[var(--bg-subtle)] p-0.5">
                  {TABS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id)}
                      className={`cursor-pointer rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                        tab === t.id
                          ? "bg-purple-600 text-white"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Guarde senhas e notas importantes em um cofre protegido por uma senha mestra. Tudo fica só neste computador.
            </p>
          </div>
        </div>

        {unlocked && (
          <button type="button" onClick={() => void lockNow()} className={BTN_SECONDARY}>
            <Lock className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
            Bloquear agora
          </button>
        )}
      </header>

      {!status && (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando…
        </div>
      )}

      {status && pendingRecovery && (
        <RecoveryKeyView
          recoveryKey={pendingRecovery}
          onDone={() => {
            setPendingRecovery(null);
            void refresh();
          }}
        />
      )}

      {status && !pendingRecovery && !status.exists && (
        <CreateVaultView
          onCreated={(result) => {
            if (result.recoveryKey) setPendingRecovery(result.recoveryKey);
            void refresh();
          }}
        />
      )}

      {status && !pendingRecovery && status.exists && !status.unlocked && (
        <LockedView
          hasRecovery={status.hasRecovery}
          bioEnabled={status.bioEnabled}
          onUnlocked={() => void refresh()}
        />
      )}

      {status && unlocked && (
        <CofreVault status={status} tab={tab} onLock={() => void lockNow()} onStatus={() => void refresh()} />
      )}

      {/* Primeira tela: criar, desbloquear ou a lista de itens (até parear um navegador). */}
      {status && !pendingRecovery && (!unlocked || tab === "items") && (
        <CofreExtensionCard key={unlocked ? "aberto" : "fechado"} hideWhenPaired={unlocked} />
      )}
    </div>
  );
}

/* ============================================================================
 * Criar o cofre
 * ========================================================================== */

function CreateVaultView({ onCreated }: { onCreated: (result: CofreCreateResult) => void }) {
  const [master, setMaster] = useState("");
  const [confirm, setConfirm] = useState("");
  const [withRecovery, setWithRecovery] = useState(true);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (master.length < 8) {
      setError("A senha mestra precisa ter pelo menos 8 caracteres.");
      return;
    }
    if (master !== confirm) {
      setError("A confirmação não confere com a senha mestra.");
      return;
    }
    setBusy(true);
    try {
      const result = await invoke<CofreCreateResult>("cofre_create", { master, withRecovery });
      setMaster("");
      setConfirm("");
      onCreated(result);
    } catch (err) {
      setError(errorText(err, "Não foi possível criar o cofre."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="wr-glass-card mx-auto max-w-xl space-y-4 rounded-2xl p-6">
      <div className="flex items-center gap-2.5">
        <ShieldCheck className="h-5 w-5 text-[var(--accent-green-text)]" />
        <h3 className="text-base font-semibold text-[var(--text-primary)]">Criar o seu cofre</h3>
      </div>

      <div className="flex gap-2.5 rounded-xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-200">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          <strong>Atenção:</strong> se você esquecer a senha mestra, <strong>ninguém consegue abrir o cofre</strong>, nem o Whale Rocket. Não existe
          “recuperar senha”.{" "}
          {withRecovery
            ? "A chave de recuperação abaixo é a sua segunda chance — guarde-a fora deste computador."
            : "Sem a chave de recuperação, essa é a sua única chave."}
        </p>
      </div>

      <div>
        <label className={LABEL}>Senha mestra (mínimo 8 caracteres)</label>
        <input
          type="password"
          value={master}
          onChange={(e) => setMaster(e.target.value)}
          className={INPUT}
          autoComplete="new-password"
          autoFocus
        />
        <StrengthMeter password={master} />
      </div>
      <div>
        <label className={LABEL}>Repita a senha mestra</label>
        <input
          type="password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && understood && void submit()}
          className={INPUT}
          autoComplete="new-password"
        />
      </div>

      <WrToggleSwitch checked={withRecovery} onChange={setWithRecovery} label="Gerar chave de recuperação (recomendado)" />

      <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
        <input
          type="checkbox"
          checked={understood}
          onChange={(e) => setUnderstood(e.target.checked)}
          className="mt-0.5 h-4 w-4 cursor-pointer accent-[#22c55e]"
        />
        <span>
          Entendi que não há como recuperar a senha mestra e que o cofre protege o arquivo no disco, mas não protege contra vírus já instalados
          no computador.
        </span>
      </label>

      {error && <p className="text-xs font-medium text-rose-300">{error}</p>}

      <button type="button" onClick={() => void submit()} disabled={busy || !understood || !master} className={`${BTN_PRIMARY} w-full`}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
        {busy ? "Criando o cofre…" : "Criar cofre"}
      </button>
    </section>
  );
}

/* ============================================================================
 * Chave de recuperação (mostrada uma vez)
 * ========================================================================== */

function RecoveryKeyView({ recoveryKey, onDone }: { recoveryKey: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 3000);
    } catch {
      // se não der para copiar, a pessoa ainda pode anotar a chave
    }
  };

  return (
    <section className="wr-glass-card mx-auto max-w-xl space-y-4 rounded-2xl p-6">
      <div className="flex items-center gap-2.5">
        <KeyRound className="h-5 w-5 text-[var(--accent-green-text)]" />
        <h3 className="text-base font-semibold text-[var(--text-primary)]">Sua chave de recuperação</h3>
      </div>
      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        Se um dia você esquecer a senha mestra, esta chave abre o cofre. <strong className="text-[var(--text-primary)]">Ela é mostrada só agora.</strong>{" "}
        Anote em papel ou guarde em um lugar seguro fora deste computador. Quem tiver esta chave consegue abrir o seu cofre.
      </p>
      <div className="rounded-xl bg-[var(--bg-subtle)] px-4 py-4 text-center font-mono text-lg font-bold tracking-widest break-all text-[var(--text-primary)]">
        {recoveryKey}
      </div>
      <button type="button" onClick={() => void copy()} className={BTN_SECONDARY}>
        {copied ? <Check className="h-3.5 w-3.5 text-[var(--accent-green-text)]" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? "Copiada" : "Copiar a chave"}
      </button>
      <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          className="mt-0.5 h-4 w-4 cursor-pointer accent-[#22c55e]"
        />
        <span>Guardei a chave de recuperação em um lugar seguro.</span>
      </label>
      <button type="button" onClick={onDone} disabled={!saved} className={`${BTN_PRIMARY} w-full`}>
        <LockOpen className="h-3.5 w-3.5" />
        Abrir o cofre
      </button>
    </section>
  );
}

/* ============================================================================
 * Cofre bloqueado
 * ========================================================================== */

function LockedView({
  hasRecovery,
  bioEnabled,
  onUnlocked,
}: {
  hasRecovery: boolean;
  bioEnabled: boolean;
  onUnlocked: () => void;
}) {
  const [master, setMaster] = useState("");
  const [recovery, setRecovery] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submitBio = async () => {
    setError(null);
    setBioBusy(true);
    try {
      await invoke("cofre_unlock_bio");
      onUnlocked();
    } catch (err) {
      setError(errorText(err, "Não foi possível abrir com biometria."));
    } finally {
      setBioBusy(false);
    }
  };

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      if (useRecovery) {
        await invoke("cofre_unlock_recovery", { recoveryKey: recovery });
      } else {
        await invoke("cofre_unlock", { master });
      }
      setMaster("");
      setRecovery("");
      onUnlocked();
    } catch (err) {
      setError(errorText(err, "Não foi possível abrir o cofre."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="wr-glass-card mx-auto max-w-sm space-y-4 rounded-2xl p-6 text-center">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--bg-subtle)]">
        <Lock className="h-7 w-7 text-[var(--accent-green-text)]" />
      </span>
      <div>
        <h3 className="text-base font-semibold text-[var(--text-primary)]">Cofre bloqueado</h3>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          {useRecovery
            ? "Digite a sua chave de recuperação."
            : bioEnabled
              ? "Use o Windows Hello ou digite a sua senha mestra."
              : "Digite a sua senha mestra para abrir."}
        </p>
      </div>

      {bioEnabled && !useRecovery && (
        <>
          <button
            type="button"
            onClick={() => void submitBio()}
            disabled={bioBusy || busy}
            className={`${BTN_PRIMARY} w-full`}
          >
            {bioBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Fingerprint className="h-4 w-4" />}
            {bioBusy ? "Aguardando Windows Hello…" : "Abrir com biometria"}
          </button>
          <div className="flex items-center gap-2 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            <span className="h-px flex-1 bg-[var(--border-subtle)]" />
            <span>ou senha mestra</span>
            <span className="h-px flex-1 bg-[var(--border-subtle)]" />
          </div>
        </>
      )}

      <div className="text-left">
        {useRecovery ? (
          <input
            value={recovery}
            onChange={(e) => setRecovery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !busy && void submit()}
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
            className={`${INPUT} text-center font-mono tracking-wider`}
            autoComplete="off"
            autoFocus
          />
        ) : (
          <input
            type="password"
            value={master}
            onChange={(e) => setMaster(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !busy && void submit()}
            placeholder="Senha mestra"
            className={INPUT}
            autoComplete="off"
            autoFocus
          />
        )}
      </div>

      {error && <p className="text-xs font-medium text-rose-300">{error}</p>}

      <button
        type="button"
        onClick={() => void submit()}
        disabled={busy || bioBusy || (useRecovery ? !recovery : !master)}
        className={`${bioEnabled && !useRecovery ? BTN_SECONDARY : BTN_PRIMARY} w-full`}
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LockOpen className="h-3.5 w-3.5" />}
        {busy ? "Abrindo…" : "Abrir cofre"}
      </button>

      {hasRecovery && (
        <button
          type="button"
          onClick={() => {
            setUseRecovery((v) => !v);
            setError(null);
          }}
          className="cursor-pointer text-[11px] font-semibold text-[var(--text-muted)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline"
        >
          {useRecovery ? "Usar a senha mestra" : "Esqueci a senha — usar a chave de recuperação"}
        </button>
      )}
    </section>
  );
}
