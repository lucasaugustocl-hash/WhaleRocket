import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  EyeOff,
  Loader2,
  Radar,
  Rocket,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import type { AppTheme } from "../components/Sidebar";
import { SuiteProQuickBar } from "../components/SuiteProQuickBar";
import { WhaleLoader } from "../components/WhaleLoader";
import { useTelemetry } from "../context/TelemetryContext";
import { Dashboard } from "./Dashboard";
import type {
  BackgroundAuditSnapshot,
  StorageAndBatteryHealth,
} from "../types/diagnostics";
import type { WingetUpdateItem } from "../types/programs";
import type { StartupItem } from "../types/startup";
import { formatBytes, formatUptime, type NavSection } from "../types/system";

let sonarUpdatesCache: WingetUpdateItem[] | null = null;

interface WrSonarProps {
  theme: AppTheme;
  pollIntervalMs?: number;
  onNavigate: (section: NavSection) => void;
}

interface SonarCheck {
  id: string;
  title: string;
  detail: string;
  tip?: string;
  ok: boolean;
  penalty: number;
  actionLabel?: string;
  actionKind?: "rocket_cleanup" | "nav_startup" | "nav_health" | "nav_programs";
}

const IGNORED_TIPS_KEY = "whalerocket_sonar_ignored_tips_v1";
const SCORE_SEGMENTS = 24;

function loadIgnoredTips(): string[] {
  try {
    const raw = localStorage.getItem(IGNORED_TIPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

function saveIgnoredTips(ids: string[]) {
  localStorage.setItem(IGNORED_TIPS_KEY, JSON.stringify(ids));
}

export function WrSonar({
  theme,
  pollIntervalMs = 2000,
  onNavigate,
}: WrSonarProps) {
  const { overview } = useTelemetry();
  const [subTab, setSubTab] = useState<"indicadores" | "score">("indicadores");
  const [ignoredIds, setIgnoredIds] = useState<string[]>(loadIgnoredTips);
  const [startupItems, setStartupItems] = useState<StartupItem[] | null>(null);
  const [storageHealth, setStorageHealth] =
    useState<StorageAndBatteryHealth | null>(null);
  const [bgAudit, setBgAudit] = useState<BackgroundAuditSnapshot | null>(null);
  const [wingetUpdates, setWingetUpdates] = useState<WingetUpdateItem[] | null>(
    () => sonarUpdatesCache
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [scoreBeforeOpt, setScoreBeforeOpt] = useState<number | null>(null);

  useEffect(() => {
    invoke<StartupItem[]>("list_startup_items")
      .then(setStartupItems)
      .catch(() => {});
    invoke<StorageAndBatteryHealth>("get_storage_and_battery_health")
      .then(setStorageHealth)
      .catch(() => {});
    invoke<BackgroundAuditSnapshot>("list_scheduled_tasks_and_services")
      .then(setBgAudit)
      .catch(() => {});
    if (!sonarUpdatesCache) {
      invoke<WingetUpdateItem[]>("check_winget_updates")
        .then((list) => {
          sonarUpdatesCache = list;
          setWingetUpdates(list);
        })
        .catch(() => {});
    }
  }, []);

  // Stable, non-volatile health checks ONLY (no live CPU/GPU/RAM/temp spikes)
  const checks: SonarCheck[] = useMemo(() => {
    if (!overview) return [];
    const list: SonarCheck[] = [];

    // 1. Primary Disk Free Space (stable)
    const primaryDisk = overview.disks[0];
    if (primaryDisk) {
      const freePct = 100 - primaryDisk.usagePercent;
      const lowSpace = freePct <= 15;
      const warnSpace = freePct <= 25;
      list.push({
        id: "disk_space",
        title: lowSpace
          ? `Pouco espaço livre no disco ${primaryDisk.mountPoint} (${freePct.toFixed(0)}%)`
          : warnSpace
            ? `Disco ${primaryDisk.mountPoint} com espaço moderado (${freePct.toFixed(0)}% livre)`
            : `Bom espaço livre no disco ${primaryDisk.mountPoint} (${freePct.toFixed(0)}%)`,
        detail: `${formatBytes(primaryDisk.availableBytes)} livres de ${formatBytes(
          primaryDisk.totalBytes
        )}.`,
        tip:
          lowSpace || warnSpace
            ? "Execute uma limpeza de arquivos temporários ou revise arquivos grandes no WR Health para manter o Windows ágil."
            : undefined,
        ok: !lowSpace && !warnSpace,
        penalty: lowSpace ? 22 : warnSpace ? 10 : 0,
        actionLabel: lowSpace || warnSpace ? "Limpeza Rocket" : undefined,
        actionKind: lowSpace || warnSpace ? "rocket_cleanup" : undefined,
      });
    }

    // 2. Physical Disks SMART Health (stable)
    if (storageHealth && storageHealth.disks.length > 0) {
      const badDisk = storageHealth.disks.find(
        (d) => d.healthStatus !== "Saudável"
      );
      list.push({
        id: "disk_smart",
        title: badDisk
          ? `Alerta SMART no disco ${badDisk.friendlyName}`
          : `Todos os discos físicos saudáveis (${storageHealth.disks.length})`,
        detail: badDisk
          ? `Status reportado: ${badDisk.healthStatus}.`
          : "Nenhum sinal de falha física ou desgaste crítico nos discos.",
        tip: badDisk
          ? "Faça backup dos arquivos importantes e acompanhe a saúde dos discos no WR Health."
          : undefined,
        ok: !badDisk,
        penalty: badDisk ? 25 : 0,
        actionLabel: badDisk ? "Ver no WR Health" : undefined,
        actionKind: badDisk ? "nav_health" : undefined,
      });
    }

    // 3. Notebook Battery Health (stable — only shown on notebooks)
    if (storageHealth?.battery && storageHealth.battery.healthPercent !== null) {
      const battPct = storageHealth.battery.healthPercent;
      const worn = battPct < 65;
      list.push({
        id: "battery_health",
        title: worn
          ? `Desgaste elevado na bateria (${battPct}% de saúde)`
          : `Saúde da bateria preservada (${battPct}%)`,
        detail:
          storageHealth.battery.cycleCount !== null
            ? `${storageHealth.battery.cycleCount} ciclos registrados.`
            : `Status: ${storageHealth.battery.status}.`,
        tip: worn
          ? "Evite descarregar totalmente a bateria com frequência e consulte o estado completo no WR Health."
          : undefined,
        ok: !worn,
        penalty: worn ? 12 : 0,
        actionLabel: worn ? "Ver no WR Health" : undefined,
        actionKind: worn ? "nav_health" : undefined,
      });
    }

    // 4. Startup High-Impact Apps (stable)
    if (startupItems) {
      const highImpactCount = startupItems.filter(
        (i) => i.enabled && i.impact === "Alto"
      ).length;
      const heavy = highImpactCount >= 4;
      list.push({
        id: "startup_impact",
        title: heavy
          ? `${highImpactCount} programas pesados iniciando com o Windows`
          : `Inicialização do Windows enxuta (${highImpactCount} de alto impacto)`,
        detail: heavy
          ? "Programas de alto impacto deixam o carregamento inicial mais lento."
          : "Quantidade equilibrada de programas abrindo ao ligar o PC.",
        tip: heavy
          ? "Desative aplicativos que você não precisa imediatamente ao ligar o computador."
          : undefined,
        ok: !heavy,
        penalty: heavy ? 16 : 0,
        actionLabel: heavy ? "Gerenciar Inicialização" : undefined,
        actionKind: heavy ? "nav_startup" : undefined,
      });
    }

    // 5. Third-party Active Scheduled Tasks (stable)
    if (bgAudit) {
      const enabledTasks = bgAudit.tasks.filter((t) => t.enabled).length;
      const tooManyTasks = enabledTasks >= 15;
      list.push({
        id: "scheduled_tasks",
        title: tooManyTasks
          ? `${enabledTasks} tarefas agendadas de terceiros ativas`
          : `Tarefas agendadas sob controle (${enabledTasks} ativas)`,
        detail: tooManyTasks
          ? "Muitos atualizadores e agentes de fundo rodam periodicamente no Windows."
          : "Nível normal de tarefas agendadas fora do núcleo do sistema.",
        tip: tooManyTasks
          ? "Revise e desative tarefas que não usa mais na aba Tarefas Agendadas em Inicialização."
          : undefined,
        ok: !tooManyTasks,
        penalty: tooManyTasks ? 10 : 0,
        actionLabel: tooManyTasks ? "Ver Tarefas Agendadas" : undefined,
        actionKind: tooManyTasks ? "nav_startup" : undefined,
      });
    }

    // 6. Outdated Programs (Winget updates available — stable)
    if (wingetUpdates !== null) {
      const count = wingetUpdates.length;
      const hasUpdates = count > 0;
      const sampleNames = wingetUpdates
        .slice(0, 3)
        .map((u) => u.name)
        .join(", ");
      list.push({
        id: "outdated_programs",
        title: hasUpdates
          ? `${count} programa${count > 1 ? "s" : ""} com atualização disponível`
          : "Programas instalados atualizados",
        detail: hasUpdates
          ? `Exemplos: ${sampleNames}${count > 3 ? ` e mais ${count - 3}` : ""}.`
          : "Nenhuma atualização pendente encontrada nos seus aplicativos.",
        tip: hasUpdates
          ? "Manter os programas atualizados corrige falhas de segurança e melhora o desempenho."
          : undefined,
        ok: !hasUpdates,
        penalty: count >= 4 ? 12 : count >= 1 ? 6 : 0,
        actionLabel: hasUpdates ? "Atualizar Programas" : undefined,
        actionKind: hasUpdates ? "nav_programs" : undefined,
      });
    }

    // 7. System Uptime without reboot (stable)
    const longUptime = overview.uptimeSeconds >= 5 * 86400;
    list.push({
      id: "uptime",
      title: longUptime
        ? `PC ligado há ${formatUptime(overview.uptimeSeconds)} sem reiniciar`
        : `Ciclo de reinicialização saudável (${formatUptime(overview.uptimeSeconds)})`,
      detail: longUptime
        ? "Ficar muitos dias sem reiniciar acumula arquivos temporários e atualizações pendentes."
        : "Tempo de atividade dentro do ideal para estabilidade do Windows.",
      tip: longUptime
        ? "Reinicie o computador quando for conveniente para aplicar atualizações e renovar o sistema."
        : undefined,
      ok: !longUptime,
      penalty: longUptime ? 10 : 0,
    });

    return list;
  }, [overview, storageHealth, startupItems, bgAudit, wingetUpdates]);

  const goodChecks = useMemo(() => checks.filter((c) => c.ok), [checks]);
  const issueChecks = useMemo(
    () => checks.filter((c) => !c.ok && !ignoredIds.includes(c.id)),
    [checks, ignoredIds]
  );
  const ignoredIssueCount = useMemo(
    () => checks.filter((c) => !c.ok && ignoredIds.includes(c.id)).length,
    [checks, ignoredIds]
  );

  // Linear, stable score recalculated whenever issues are resolved or ignored
  const wrScore = useMemo(() => {
    const totalPenalty = issueChecks.reduce((sum, c) => sum + c.penalty, 0);
    return Math.max(20, Math.min(100, 100 - totalPenalty));
  }, [issueChecks]);

  // Informa o score ao WR Connect (celular). Só depois que as verificações existem (senão seria 100 falso).
  useEffect(() => {
    if (checks.length === 0) return;
    localStorage.setItem("wr-sonar-score", String(wrScore)); // lido pelo widget WR Sonar
    void invoke("connect_set_score", { score: wrScore }).catch(() => {});
  }, [checks.length, wrScore]);

  const activeSegments = Math.round((wrScore / 100) * SCORE_SEGMENTS);

  const scoreMeta =
    wrScore >= 85
      ? {
          tag: "Saudável",
          isHealthy: true,
          barColor: "bg-[#22c55e]",
          badge: "bg-[#22c55e]/15 text-[var(--accent-green-text)] ring-[#22c55e]/35",
          text: "Estrutura do sistema, discos e inicialização em ótimo estado.",
        }
      : wrScore >= 65
        ? {
            tag: "Bom",
            isHealthy: true,
            barColor: "bg-purple-500",
            badge: "bg-purple-500/15 text-[var(--accent-purple-text)] ring-purple-500/35",
            text: "PC bem configurado, com poucos ajustes recomendados abaixo.",
          }
        : {
            tag: "Atenção",
            isHealthy: false,
            barColor: "bg-amber-400",
            badge: "bg-amber-500/15 text-[var(--status-warning)] ring-amber-400/35",
            text: "Alguns fatores estruturais merecem atenção para manter o PC rápido.",
          };

  const handleIgnoreTip = (id: string) => {
    const next = Array.from(new Set([...ignoredIds, id]));
    setIgnoredIds(next);
    saveIgnoredTips(next);
  };

  const handleRestoreIgnored = () => {
    setIgnoredIds([]);
    saveIgnoredTips([]);
  };

  const runQuickAction = async (kind: SonarCheck["actionKind"]) => {
    if (!kind) return;
    if (kind === "nav_startup") {
      onNavigate("startup");
      return;
    }
    if (kind === "nav_health") {
      onNavigate("cleanup");
      return;
    }
    if (kind === "nav_programs") {
      onNavigate("programs");
      return;
    }

    setScoreBeforeOpt(wrScore);
    setBusyAction(kind);
    setNotice(null);
    try {
      const [diskRes, ramRes] = await Promise.all([
        invoke<{ bytesFreed: number }>("run_safe_cleanup").catch(() => ({ bytesFreed: 0 })),
        invoke<{ bytesFreed: number }>("clean_ram").catch(() => ({
          bytesFreed: 0,
        })),
      ]);
      await invoke("flush_dns_cache").catch(() => {});
      const diskMb = ((diskRes?.bytesFreed ?? 0) / (1024 * 1024)).toFixed(1);
      const ramMb = ((ramRes?.bytesFreed ?? 0) / (1024 * 1024)).toFixed(0);
      setNotice(
        `Otimização concluída! ${diskMb} MB limpos, ${ramMb} MB de RAM liberados e DNS renovado.`
      );
      window.setTimeout(() => setNotice(null), 6500);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-5 pb-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <ModuleWhaleEmblem module="sonar" theme={theme} />
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              WR Sonar
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {subTab === "indicadores"
                ? "Acompanhe CPU, GPU, memória, discos e gráficos do seu PC em tempo real."
                : "Avalie a saúde geral do seu PC e aplique melhorias práticas em poucos cliques."}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 rounded-2xl bg-[var(--bg-subtle)] p-1">
          <button
            type="button"
            onClick={() => setSubTab("indicadores")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
              subTab === "indicadores"
                ? "bg-[#22c55e] text-slate-950 shadow-sm"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Indicadores
          </button>
          <button
            type="button"
            onClick={() => setSubTab("score")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
              subTab === "score"
                ? "bg-purple-600 text-white shadow-sm"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Radar className="h-3.5 w-3.5" />
            Score
          </button>
        </div>
      </header>

      <SuiteProQuickBar />

      {subTab === "indicadores" ? (
        <Dashboard
          theme={theme}
          pollIntervalMs={pollIntervalMs}
          embedded={true}
        />
      ) : !overview ? (
        <div className="wr-glass-card flex min-h-[320px] items-center justify-center rounded-2xl p-8">
          <WhaleLoader
            label="Calibrando WR Sonar..."
            sublabel="Analisando discos, inicialização e estabilidade do Windows."
          />
        </div>
      ) : (
        <div className="space-y-5">
      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-[#22c55e]/30 bg-[#22c55e]/12 px-4 py-2.5 text-xs font-medium text-[var(--accent-green-text)]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Modern Linear Editorial Score Card (No circle/donut!) + Prominent Right Optimize Button */}
      <section className="wr-glass-card flex flex-col justify-between gap-6 rounded-2xl p-6 lg:flex-row lg:items-center">
        <div className="min-w-0 flex-1 space-y-4">
          <div className="flex flex-wrap items-baseline gap-3">
            <div className="flex items-baseline gap-1 leading-none">
              <span className="text-5xl font-extrabold tracking-tight text-[var(--text-primary)] tabular-nums">
                {wrScore}
              </span>
              <span className="text-base font-semibold text-[var(--text-muted)]">
                / 100
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${scoreMeta.badge}`}
              >
                {scoreMeta.isHealthy ? (
                  <ShieldCheck className="h-3.5 w-3.5" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5" />
                )}
                {scoreMeta.tag}
              </span>

              {scoreBeforeOpt !== null && wrScore > scoreBeforeOpt && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#22c55e]/15 px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-green-text)]">
                  <Sparkles className="h-3 w-3" />+{wrScore - scoreBeforeOpt} pts
                </span>
              )}
            </div>
          </div>

          {/* Modern Segmented Precision Bar (Sonar Spectrum Style) */}
          <div className="space-y-2">
            <div
              className="flex h-4 items-end gap-1"
              role="progressbar"
              aria-valuenow={wrScore}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Pontuação do PC: ${wrScore} de 100`}
            >
              {Array.from({ length: SCORE_SEGMENTS }).map((_, idx) => {
                const filled = idx < activeSegments;
                const isTip = idx === activeSegments - 1 && activeSegments > 0;
                return (
                  <span
                    key={idx}
                    className={`flex-1 rounded-sm transition-all duration-300 ${
                      isTip
                        ? "h-4"
                        : filled
                          ? "h-3"
                          : "h-2 bg-[var(--border-subtle)] opacity-55"
                    } ${filled ? scoreMeta.barColor : ""}`}
                  />
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[var(--text-muted)]">{scoreMeta.text}</span>
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1 font-medium text-[var(--accent-green-text)]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {goodChecks.length} bons
                </span>
                <span className="inline-flex items-center gap-1 font-medium text-[var(--status-warning)]">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {issueChecks.length} atenção
                </span>
                {ignoredIssueCount > 0 && (
                  <button
                    type="button"
                    onClick={handleRestoreIgnored}
                    className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] underline hover:text-[var(--text-primary)]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Restaurar {ignoredIssueCount} ignorada(s)
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Prominent Right-Side Optimize All CTA */}
        <div className="flex shrink-0 flex-col items-stretch lg:items-end">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => runQuickAction("rocket_cleanup")}
            className="inline-flex cursor-pointer items-center justify-center gap-3 rounded-2xl bg-[#22c55e] px-6 py-4 text-left text-slate-950 shadow-lg shadow-[#22c55e]/20 transition-all hover:bg-[#4ade80] active:scale-[0.98] disabled:opacity-50"
          >
            {busyAction === "rocket_cleanup" ? (
              <Loader2 className="h-5 w-5 shrink-0 animate-spin" />
            ) : (
              <Rocket className="h-5 w-5 shrink-0" />
            )}
            <div>
              <p className="text-sm font-extrabold leading-tight">
                Otimizar Tudo
              </p>
              <p className="mt-0.5 text-[11px] font-medium text-slate-900/80">
                Temporários • RAM • DNS
              </p>
            </div>
          </button>
        </div>
      </section>

      {/* Exclusive Split: What Needs Attention (Tips) vs What is Good */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Needs Attention + Stable Tips + Quick Actions + Ignore */}
        <div className="wr-glass-card rounded-2xl p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-[var(--status-warning)]" />
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                O que pode melhorar & Dicas
              </h3>
            </div>
            <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-warning)] tabular-nums">
              {issueChecks.length}
            </span>
          </div>

          {issueChecks.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-subtle)] px-4 py-8 text-center">
              <CheckCircle2 className="h-8 w-8 text-[var(--accent-green-text)]" />
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                Nenhum ponto de atenção ativo!
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                Os itens estruturais do computador estão todos em dia.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {issueChecks.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-amber-400/20 bg-[var(--bg-subtle)] p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-[var(--text-primary)]">
                      {item.title}
                    </p>
                    <span className="shrink-0 rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-[var(--status-danger)] tabular-nums">
                      -{item.penalty} pts
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                    {item.detail}
                  </p>
                  {item.tip && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                      <strong>Dica:</strong> {item.tip}
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    {item.actionLabel && item.actionKind ? (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => runQuickAction(item.actionKind)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#22c55e] px-3 py-1.5 text-[11px] font-semibold text-slate-950 transition-colors hover:bg-[#4ade80] disabled:opacity-50"
                      >
                        {busyAction === item.actionKind ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <ArrowRight className="h-3 w-3" />
                        )}
                        {item.actionLabel}
                      </button>
                    ) : (
                      <span />
                    )}

                    <button
                      type="button"
                      onClick={() => handleIgnoreTip(item.id)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
                    >
                      <EyeOff className="h-3 w-3" />
                      Ignorar dica
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* What is Good (Exclusive healthy list) */}
        <div className="wr-glass-card rounded-2xl p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[var(--accent-green-text)]" />
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                O que está bom no seu PC
              </h3>
            </div>
            <span className="rounded-full bg-[#22c55e]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-green-text)] tabular-nums">
              {goodChecks.length}
            </span>
          </div>

          <div className="space-y-2.5">
            {goodChecks.map((item) => (
              <div
                key={item.id}
                className="flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-3"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-green-text)]" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    {item.detail}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
        </div>
      )}
    </div>
  );
}
