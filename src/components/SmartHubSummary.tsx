import { invoke } from "@tauri-apps/api/core";
import {
  CheckCircle2,
  Flame,
  HardDrive,
  Loader2,
  MemoryStick,
  Power,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTelemetry } from "../context/TelemetryContext";

interface StartupLight {
  enabled: boolean;
}

export function SmartHubSummary() {
  const { overview, thermal } = useTelemetry();
  const [startupEnabledCount, setStartupEnabledCount] = useState<number | null>(
    null
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    invoke<StartupLight[]>("list_startup_items")
      .then((list) => {
        if (Array.isArray(list)) {
          setStartupEnabledCount(list.filter((i) => i.enabled).length);
        }
      })
      .catch(() => {});
  }, []);

  if (!overview) return null;

  const ramPct = overview.memoryUsagePercent ?? 0;
  const cpuTemp =
    thermal?.cpuPackageC ??
    (thermal?.cpuCores.length
      ? Math.max(...thermal.cpuCores.map((c) => c.valueC))
      : null);
  const gpuTemp = thermal?.gpus.find((g) => g.coreTempC !== null)?.coreTempC ?? null;
  const maxTemp = Math.max(cpuTemp ?? 0, gpuTemp ?? 0);
  const lowDisk = overview.disks.find((d) => d.usagePercent >= 85);

  const highRam = ramPct >= 78;
  const highTemp = maxTemp >= 80;
  const heavyStartup = startupEnabledCount !== null && startupEnabledCount >= 6;

  const hasAlert = highRam || highTemp || Boolean(lowDisk) || heavyStartup;

  const runCleanRam = async () => {
    setBusyAction("ram");
    setNotice(null);
    try {
      await invoke("clean_ram");
      setNotice("Memória RAM liberada com sucesso.");
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : "Não foi possível liberar a RAM."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const runRestorePoint = async () => {
    setBusyAction("restore");
    setNotice(null);
    try {
      const msg = await invoke<string>("create_restore_point");
      setNotice(msg || "Ponto de restauração criado.");
    } catch (err) {
      setNotice(
        err instanceof Error
          ? err.message
          : "Não foi possível criar o ponto de restauração."
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section className="wr-glass-card rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#22c55e]/15 text-[var(--accent-green-text)]">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <div>
            <h3 className="text-xs font-bold text-[var(--text-primary)]">
              Resumo Inteligente
            </h3>
            <p className="text-[10.5px] text-[var(--text-muted)]">
              Diagnóstico rápido com ações diretas para o seu PC
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={Boolean(busyAction)}
          onClick={() => void runRestorePoint()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-card-hover)] disabled:opacity-50"
        >
          {busyAction === "restore" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ShieldCheck className="h-3.5 w-3.5 text-sky-400" />
          )}
          Ponto de Restauração
        </button>
      </div>

      <div className="mt-2.5 flex flex-col gap-2">
        {!hasAlert && (
          <div className="flex items-center gap-2.5 rounded-xl bg-[#22c55e]/10 px-3 py-2 text-xs text-[var(--accent-green-text)]">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span className="font-medium">
              Tudo saudável no seu PC — nenhum alerta ativo no momento.
            </span>
          </div>
        )}

        {highRam && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-purple-500/10 px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <MemoryStick className="h-4 w-4 shrink-0 text-[var(--accent-purple-text)]" />
              <span className="text-[var(--text-primary)]">
                RAM em <strong>{ramPct.toFixed(0)}%</strong> — liberar memória
                pode deixar o sistema mais leve.
              </span>
            </div>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void runCleanRam()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#22c55e] px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-50"
            >
              {busyAction === "ram" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : null}
              Liberar RAM
            </button>
          </div>
        )}

        {highTemp && (
          <div className="flex items-center gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-[var(--status-warning)]">
            <Flame className="h-4 w-4 shrink-0" />
            <span>
              Temperatura elevada detectada (
              <strong>{maxTemp.toFixed(0)} °C</strong>) — verifique a ventilação
              ou o fluxo de ar.
            </span>
          </div>
        )}

        {lowDisk && (
          <div className="flex items-center gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-[var(--status-warning)]">
            <HardDrive className="h-4 w-4 shrink-0" />
            <span>
              Unidade <strong>{lowDisk.mountPoint}</strong> está com{" "}
              <strong>{lowDisk.usagePercent.toFixed(0)}%</strong> de uso — vale
              executar uma limpeza no WR Health.
            </span>
          </div>
        )}

        {heavyStartup && (
          <div className="flex items-center gap-2 rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            <Power className="h-4 w-4 shrink-0 text-sky-400" />
            <span>
              <strong>{startupEnabledCount}</strong> programas ativos na
              inicialização do Windows.
            </span>
          </div>
        )}

        {notice && (
          <p className="rounded-lg bg-[var(--bg-subtle)] px-3 py-1.5 text-[11px] font-medium text-[var(--accent-green-text)]">
            {notice}
          </p>
        )}
      </div>
    </section>
  );
}
