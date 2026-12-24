import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  BatteryCharging,
  CheckCircle2,
  ChevronRight,
  FileDown,
  FileText,
  Flame,
  FolderOpen,
  Gauge,
  Globe,
  HardDrive,
  HeartPulse,
  LayoutGrid,
  Loader2,
  MemoryStick,
  Rocket,
  Sliders,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import whaleRocketLogo from "../assets/whale-rocket-logo.png";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import { DuplicateFinderPanel } from "../components/health/DuplicateFinderPanel";
import { SonarInsightsPanel } from "../components/sonar/SonarInsightsPanel";
import {
  OptimizationModal,
  type OptimizeToolId,
} from "../components/OptimizationModals";
import type { AppTheme } from "../components/Sidebar";
import { WhaleLoader } from "../components/WhaleLoader";
import { useTelemetry } from "../context/TelemetryContext";
import { exportFullPcReportPdf } from "../lib/pc-report-pdf";
import type {
  CleanupCategory,
  CleanupResult,
  RamCleanupResult,
} from "../types/cleaner";
import type {
  DiskBenchmarkResult,
  StorageAndBatteryHealth,
} from "../types/diagnostics";
import { formatBytes } from "../types/system";

let diskHealthCache: StorageAndBatteryHealth | null = null;

type CleanupModeId = "basic" | "heavy" | "ram" | "browsers" | "logs";
type ModalStep = "scanning" | "confirm" | "running" | "done";

interface CleanupProps {
  theme: AppTheme;
}

interface ModeSpec {
  id: CleanupModeId;
  title: string;
  subtitle: string;
  description: string;
  highlights: string[];
  accent: "green" | "purple";
  icon: typeof Sparkles;
}

const CLEANUP_MODES: ModeSpec[] = [
  {
    id: "basic",
    title: "Limpeza Básica",
    subtitle: "Segura para o dia a dia",
    description:
      "Remove arquivos temporários e restos de programas sem mexer nos seus arquivos pessoais.",
    highlights: ["Temporários", "Miniaturas", "Relatórios antigos"],
    accent: "green",
    icon: Sparkles,
  },
  {
    id: "heavy",
    title: "Limpeza Pesada",
    subtitle: "Faxina completa do sistema",
    description:
      "Limpa caches antigos do Windows, atualizações, placa de vídeo, navegadores e Lixeira.",
    highlights: ["Caches do sistema", "Atualizações", "Apps & Lixeira"],
    accent: "purple",
    icon: Flame,
  },
  {
    id: "ram",
    title: "Limpeza de RAM",
    subtitle: "Libera memória na hora",
    description:
      "Libera memória parada em segundo plano para deixar o computador mais leve imediatamente.",
    highlights: ["Mais fluidez", "Sem reiniciar", "Instantâneo"],
    accent: "green",
    icon: MemoryStick,
  },
  {
    id: "browsers",
    title: "Limpar Navegadores",
    subtitle: "Mantém senhas e favoritos",
    description:
      "Remove apenas o cache acumulado no Chrome, Edge, Brave, Firefox e Opera.",
    highlights: ["Chrome & Edge", "Brave & Firefox", "Opera"],
    accent: "purple",
    icon: Globe,
  },
  {
    id: "logs",
    title: "Logs & Miniaturas",
    subtitle: "Registros antigos e cache visual",
    description:
      "Remove registros de erro do Windows, logs antigos, prefetch e cache de miniaturas de pastas.",
    highlights: ["Logs do Windows", "Relatórios de Erro", "Miniaturas"],
    accent: "green",
    icon: FileText,
  },
];

const BASIC_IDS = new Set([
  "user_temp",
  "windows_temp",
  "thumbnails",
  "wer_dumps",
]);

const LOGS_IDS = new Set([
  "windows_logs",
  "wer_dumps",
  "thumbnails",
  "prefetch",
]);

const OPTIMIZE_TOOLS: {
  id: OptimizeToolId;
  title: string;
  subtitle: string;
  description: string;
  accent: "green" | "purple";
  icon: typeof Rocket;
}[] = [
  {
    id: "turbo",
    title: "Modo Rocket & Energia",
    subtitle: "Mais velocidade em 1 clique",
    description:
      "Ativa o desempenho máximo do PC, libera memória parada e renova a conexão da internet.",
    accent: "purple",
    icon: Rocket,
  },
  {
    id: "ssd",
    title: "Otimizar SSD",
    subtitle: "Manutenção rápida e segura",
    description:
      "Mantém a velocidade de gravação e a vida útil dos seus SSDs sempre em dia.",
    accent: "purple",
    icon: HardDrive,
  },
  {
    id: "large-files",
    title: "Arquivos Grandes",
    subtitle: "Encontre o que ocupa espaço",
    description:
      "Localiza arquivos pesados em Downloads, Vídeos e Documentos para abrir ou apagar.",
    accent: "green",
    icon: FolderOpen,
  },
  {
    id: "tweaks",
    title: "Ajustes do Windows",
    subtitle: "Opções rápidas do sistema",
    description:
      "Ative ou desative o Modo de Jogo, efeitos visuais e inicialização rápida.",
    accent: "purple",
    icon: Sliders,
  },
  {
    id: "processes",
    title: "Processos Pesados",
    subtitle: "Veja o que usa mais memória",
    description:
      "Mostra quais programas consomem mais RAM agora e permite encerrar o que travar.",
    accent: "green",
    icon: Activity,
  },
  {
    id: "maintenance",
    title: "Manutenção do Sistema",
    subtitle: "Backup e reparo do Windows",
    description:
      "Crie pontos de restauração de segurança ou verifique e corrija arquivos do Windows.",
    accent: "purple",
    icon: Wrench,
  },
];

export function Cleanup({ theme }: CleanupProps) {
  const { overview, thermal } = useTelemetry();
  const [activeMode, setActiveMode] = useState<ModeSpec | null>(null);
  const [activeOptTool, setActiveOptTool] = useState<OptimizeToolId | null>(
    null
  );
  const [step, setStep] = useState<ModalStep>("confirm");

  const [modeCategories, setModeCategories] = useState<CleanupCategory[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [includeRecycleBin, setIncludeRecycleBin] = useState(false);

  const [fileResult, setFileResult] = useState<CleanupResult | null>(null);
  const [ramResult, setRamResult] = useState<RamCleanupResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<
    "overview" | "cleanup" | "disks" | "stability"
  >("overview");
  const [diskHealth, setDiskHealth] = useState<StorageAndBatteryHealth | null>(
    () => diskHealthCache
  );
  const [runningBench, setRunningBench] = useState(false);
  const [benchResult, setBenchResult] = useState<DiskBenchmarkResult | null>(
    null
  );
  const [benchError, setBenchError] = useState<string | null>(null);
  const [exportingLaudo, setExportingLaudo] = useState(false);
  const [laudoNotice, setLaudoNotice] = useState<string | null>(null);

  useEffect(() => {
    if (diskHealthCache) return;
    invoke<StorageAndBatteryHealth>("get_storage_and_battery_health")
      .then((res) => {
        diskHealthCache = res;
        setDiskHealth(res);
      })
      .catch(() => {});
  }, []);

  const handleRunDiskBenchmark = async () => {
    setRunningBench(true);
    setBenchError(null);
    try {
      const res = await invoke<DiskBenchmarkResult>("run_disk_benchmark", {
        driveLetter: null,
      });
      setBenchResult(res);
    } catch (err) {
      setBenchError(
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : "Não foi possível medir a velocidade do disco."
      );
    } finally {
      setRunningBench(false);
    }
  };

  const handleExportLaudoRocket = async () => {
    if (!overview) return;
    setExportingLaudo(true);
    setLaudoNotice(null);
    try {
      const primaryDisk = overview.disks[0];
      let score = 100;
      if (primaryDisk && primaryDisk.usagePercent >= 90) score -= 20;
      if (overview.memoryUsagePercent >= 88) score -= 15;
      const saved = await exportFullPcReportPdf({
        overview,
        thermal,
        wrScore: Math.max(20, score),
        scoreSummary: "Relatório gerado pelo WR Health (Laudo Rocket).",
        benchmark: benchResult,
      });
      if (saved) {
        setLaudoNotice(`Laudo Rocket salvo em: ${saved}`);
        window.setTimeout(() => setLaudoNotice(null), 6000);
      }
    } catch {
      setLaudoNotice("Não foi possível gerar o Laudo Rocket agora.");
      window.setTimeout(() => setLaudoNotice(null), 4000);
    } finally {
      setExportingLaudo(false);
    }
  };

  const selectedSummary = useMemo(() => {
    let bytes = 0;
    let files = 0;
    for (const cat of modeCategories) {
      if (selectedIds.has(cat.id)) {
        bytes += cat.totalBytes;
        files += cat.fileCount;
      }
    }
    return { bytes, files };
  }, [modeCategories, selectedIds]);

  const openModeModal = async (mode: ModeSpec) => {
    setActiveMode(mode);
    setError(null);
    setFileResult(null);
    setRamResult(null);
    setIncludeRecycleBin(mode.id === "heavy");

    if (mode.id === "ram") {
      setModeCategories([]);
      setSelectedIds(new Set());
      setStep("confirm");
      return;
    }

    setStep("scanning");
    try {
      const all = await invoke<CleanupCategory[]>("scan_cleanup_targets");
      const filtered = all.filter((cat) => {
        if (mode.id === "basic") return BASIC_IDS.has(cat.id);
        if (mode.id === "logs") return LOGS_IDS.has(cat.id);
        if (mode.id === "browsers") return cat.group === "Navegadores";
        return true; // heavy = all categories
      });
      setModeCategories(filtered);
      setSelectedIds(
        new Set(filtered.filter((c) => c.totalBytes > 0).map((c) => c.id))
      );
      setStep("confirm");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível analisar os arquivos."
      );
      setStep("confirm");
    }
  };

  const closeModal = () => {
    if (step === "running") return;
    setActiveMode(null);
    setError(null);
  };

  const toggleCategory = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirmClean = async () => {
    if (!activeMode) return;
    setStep("running");
    setError(null);

    try {
      if (activeMode.id === "ram") {
        const res = await invoke<RamCleanupResult>("clean_ram");
        setRamResult(res);
      } else {
        const res = await invoke<CleanupResult>("run_cleanup", {
          categoryIds: Array.from(selectedIds),
          includeRecycleBin,
        });
        setFileResult(res);
      }
      setStep("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha durante a limpeza.");
      setStep("confirm");
    }
  };

  return (
    <div className="space-y-5 pb-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border-subtle)]">
        <div className="flex min-w-0 flex-wrap items-center gap-3 pb-2.5">
          <ModuleWhaleEmblem module="cleanup" theme={theme} />
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
              WR Health
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Saúde dos discos, limpeza segura e estabilidade do Windows.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5">
          <nav className="flex flex-wrap items-center gap-4">
            {(
              [
                { id: "overview", label: "Visão Geral", icon: LayoutGrid },
                { id: "cleanup", label: "Limpeza", icon: Sparkles },
                { id: "disks", label: "Discos & Bateria", icon: HardDrive },
                { id: "stability", label: "Estabilidade", icon: Activity },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 border-b-2 pb-2.5 text-xs font-semibold transition-colors ${
                    active
                      ? "border-[#22c55e] text-[var(--text-primary)]"
                      : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  {t.label}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={handleExportLaudoRocket}
            disabled={exportingLaudo || !overview}
            className="mb-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-card-hover)] disabled:opacity-50"
          >
            {exportingLaudo ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileDown className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
            )}
            Laudo PDF
          </button>
        </div>
      </header>

      {laudoNotice && (
        <div className="flex items-center gap-2 rounded-xl border border-[#22c55e]/30 bg-[#22c55e]/12 px-4 py-2.5 text-xs font-medium text-[var(--accent-green-text)]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{laudoNotice}</span>
        </div>
      )}

      {activeTab === "overview" && (
        <>
          {/* Faixa única de resumo V3 com ícones */}
          <section className="wr-glass-card grid grid-cols-1 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-2xl sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
            <div className="flex items-center gap-3 px-4 py-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#22c55e]/15 text-[var(--accent-green-text)]">
                <HeartPulse className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-[var(--text-muted)]">
                  Discos (SMART)
                </p>
                <p className="text-sm font-bold text-[var(--text-primary)]">
                  {diskHealth && diskHealth.disks.length > 0
                    ? diskHealth.disks.every((d) => d.healthStatus === "Saudável")
                      ? "Saudável"
                      : "Atenção"
                    : "Verificando..."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 px-4 py-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
                <BatteryCharging className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-[var(--text-muted)]">
                  Energia / Bateria
                </p>
                <p className="text-sm font-bold text-[var(--text-primary)]">
                  {diskHealth?.battery
                    ? `${diskHealth.battery.healthPercent ?? diskHealth.battery.chargePercent}%`
                    : "Tomada (Desktop)"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 px-4 py-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-purple-500/15 text-[var(--accent-purple-text)]">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-[var(--text-muted)]">
                  Limpeza Segura
                </p>
                <p className="text-sm font-bold text-[var(--text-primary)]">
                  {CLEANUP_MODES.length} modos prontos
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 px-4 py-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                <Activity className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-[var(--text-muted)]">
                  Estabilidade
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab("stability")}
                  className="cursor-pointer text-left text-sm font-bold text-[var(--accent-green-text)] hover:underline"
                >
                  Ver histórico →
                </button>
              </div>
            </div>
          </section>

          {/* Tela única completa em 2 colunas com ícones */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-[1.45fr_1fr]">
            {/* Coluna esquerda: Ações de Limpeza & Otimização */}
            <div className="wr-glass-card rounded-2xl p-4">
              <div className="mb-2 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[var(--accent-green-text)]" />
                  <h3 className="text-xs font-bold text-[var(--text-primary)]">
                    Ações de Limpeza & Otimização
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("cleanup")}
                  className="cursor-pointer text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  Ver tudo →
                </button>
              </div>

              <div className="divide-y divide-[var(--border-subtle)]/60">
                {CLEANUP_MODES.slice(0, 4).map((mode) => {
                  const Icon = mode.icon;
                  const isGreen = mode.accent === "green";
                  return (
                    <div
                      key={mode.id}
                      className="flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                            isGreen
                              ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]"
                              : "bg-purple-500/15 text-[var(--accent-purple-text)]"
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="break-words text-[13px] font-semibold leading-snug text-[var(--text-primary)]">
                            {mode.title}
                          </p>
                          <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                            {mode.subtitle}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openModeModal(mode)}
                        className={`shrink-0 cursor-pointer rounded-lg border px-3 py-1.5 text-[11.5px] font-semibold transition-colors ${
                          isGreen
                            ? "border-[#22c55e]/30 bg-[#22c55e]/12 text-[var(--accent-green-text)] hover:bg-[#22c55e]/20"
                            : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
                        }`}
                      >
                        Executar
                      </button>
                    </div>
                  );
                })}

                <div className="flex items-center justify-between gap-3 pt-2.5 pb-1">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-purple-500/15 text-[var(--accent-purple-text)]">
                      <img
                        src={whaleRocketLogo}
                        alt="Modo Rocket"
                        className="h-4 w-4 object-contain"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold leading-snug text-[var(--text-primary)]">
                        Modo Rocket (Energia + RAM + DNS)
                      </p>
                      <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                        Otimização completa em um clique
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveOptTool("turbo")}
                    className="shrink-0 cursor-pointer rounded-lg bg-purple-600 px-3 py-1.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-purple-500"
                  >
                    Ativar
                  </button>
                </div>
              </div>
            </div>

            {/* Coluna direita: Discos & Estabilidade */}
            <div className="wr-glass-card rounded-2xl p-4">
              <div className="mb-3 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
                <div className="flex items-center gap-2">
                  <HardDrive className="h-4 w-4 text-sky-400" />
                  <h3 className="text-xs font-bold text-[var(--text-primary)]">
                    Discos & Estabilidade
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("disks")}
                  className="cursor-pointer text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  Detalhes →
                </button>
              </div>

              <div className="space-y-3">
                {diskHealth && diskHealth.disks.length > 0 ? (
                  diskHealth.disks.slice(0, 3).map((d) => {
                    const lifePct =
                      d.lifeRemainingPercent ??
                      (d.wearPercent != null ? 100 - d.wearPercent : 100);
                    const healthy = d.healthStatus === "Saudável";
                    return (
                      <div key={d.friendlyName}>
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="break-words font-semibold text-[var(--text-primary)]">
                            {d.friendlyName}
                          </span>
                          <span
                            className={`shrink-0 text-[11px] font-semibold ${
                              healthy
                                ? "text-[var(--accent-green-text)]"
                                : "text-amber-400"
                            }`}
                          >
                            {d.sizeGb} GB • {d.healthStatus}
                            {d.temperatureC ? ` • ${d.temperatureC}°C` : ""}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className={`h-full rounded-full ${
                              healthy ? "bg-[#22c55e]" : "bg-amber-400"
                            }`}
                            style={{
                              width: `${Math.max(8, Math.min(100, lifePct))}%`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <p className="rounded-xl bg-[var(--bg-subtle)] px-3 py-2.5 text-xs text-[var(--text-muted)]">
                    Verificando sensores SMART dos discos...
                  </p>
                )}

                <div className="divide-y divide-[var(--border-subtle)]/60 border-t border-[var(--border-subtle)] pt-2">
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
                        <Activity className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                          Estabilidade do Windows
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Quedas, telas azuis e histórico de 30 dias
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab("stability")}
                      className="shrink-0 cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
                    >
                      Abrir
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3 py-2.5 last:pb-0">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                        <Gauge className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                          Discos, Bateria & Benchmark
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Saúde detalhada e teste de velocidade do SSD
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab("disks")}
                      className="shrink-0 cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
                    >
                      Testar
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </>
      )}

      {activeTab === "cleanup" && (
      <>

      {/* 2 Side-by-Side Categories with Compact Separate Buttons */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Column 1: Limpeza & Memória */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
              <h3 className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                Limpeza & Memória
              </h3>
            </div>
            <span className="text-[10.5px] text-[var(--text-muted)]">
              {CLEANUP_MODES.length} modos
            </span>
          </div>

          <div className="space-y-2">
            {CLEANUP_MODES.map((mode) => {
              const Icon = mode.icon;
              const isGreen = mode.accent === "green";
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => openModeModal(mode)}
                  className="wr-glass-card-interactive group flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-all active:scale-[0.99]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        isGreen
                          ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]"
                          : "bg-purple-500/15 text-[var(--accent-purple-text)]"
                      }`}
                    >
                      <Icon className="h-4 w-4" strokeWidth={2.1} />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {mode.title}
                      </p>
                      <p className="truncate text-[11px] text-[var(--text-muted)]">
                        {mode.subtitle}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--text-primary)]" />
                </button>
              );
            })}
          </div>
        </div>

        {/* Column 2: Otimização & Sistema */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <Sliders className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
              <h3 className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                Otimização & Sistema
              </h3>
            </div>
            <span className="text-[10.5px] text-[var(--text-muted)]">
              {OPTIMIZE_TOOLS.filter((t) => t.id !== "turbo").length} ferramentas
            </span>
          </div>

          <div className="space-y-2">
            {OPTIMIZE_TOOLS.filter((t) => t.id !== "turbo").map((tool) => {
              const Icon = tool.icon;
              const isGreen = tool.accent === "green";
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => setActiveOptTool(tool.id)}
                  className="wr-glass-card-interactive group flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-all active:scale-[0.99]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        isGreen
                          ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]"
                          : "bg-purple-500/15 text-[var(--accent-purple-text)]"
                      }`}
                    >
                      <Icon className="h-4 w-4" strokeWidth={2.1} />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {tool.title}
                      </p>
                      <p className="truncate text-[11px] text-[var(--text-muted)]">
                        {tool.subtitle}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--text-primary)]" />
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <DuplicateFinderPanel />
      </>
      )}

      {activeTab === "disks" && (
      /* Disk SMART Health, Battery Health (Notebooks) & Disk Speed Benchmark */
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Disk Health (SMART) + Battery */}
        <div className="wr-glass-card rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HeartPulse className="h-4 w-4 text-[var(--accent-green-text)]" />
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Saúde dos Discos (SMART)
              </h3>
            </div>
            {diskHealth?.battery && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#22c55e]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[var(--accent-green-text)]">
                <BatteryCharging className="h-3 w-3" />
                Bateria{" "}
                {diskHealth.battery.healthPercent ??
                  diskHealth.battery.chargePercent}
                %
              </span>
            )}
          </div>

          {diskHealth && diskHealth.disks.length > 0 ? (
            <div className="space-y-2.5">
              {diskHealth.disks.map((d, i) => (
                <div
                  key={`${d.friendlyName}-${i}`}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="break-words font-semibold leading-snug text-[var(--text-primary)]">
                      {d.friendlyName}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        d.healthStatus === "Saudável"
                          ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]"
                          : "bg-amber-500/15 text-[var(--status-warning)]"
                      }`}
                    >
                      {d.healthStatus}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)] tabular-nums">
                    <span>
                      {d.mediaType} • {d.sizeGb.toFixed(0)} GB
                    </span>
                    {d.lifeRemainingPercent !== null && (
                      <span className="font-semibold text-[var(--accent-green-text)]">
                        Vida útil: {d.lifeRemainingPercent}%
                      </span>
                    )}
                    {d.temperatureC !== null && (
                      <span>Temp.: {d.temperatureC}°C</span>
                    )}
                    {d.powerOnHours !== null && (
                      <span>
                        {d.powerOnHours.toLocaleString("pt-BR")}h de uso
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">
              Lendo sensores SMART dos discos instalados...
            </p>
          )}

          {diskHealth?.battery && (
            <div className="mt-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">
                  Saúde da Bateria ({diskHealth.battery.status})
                </span>
                <span className="font-bold text-[var(--accent-green-text)] tabular-nums">
                  {diskHealth.battery.healthPercent !== null
                    ? `${diskHealth.battery.healthPercent}% de capacidade`
                    : `${diskHealth.battery.chargePercent}% carga`}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-[var(--text-muted)] tabular-nums">
                {diskHealth.battery.fullChargeCapacityMwh &&
                  diskHealth.battery.designCapacityMwh && (
                    <span>
                      Atual: {diskHealth.battery.fullChargeCapacityMwh} mWh /
                      Original: {diskHealth.battery.designCapacityMwh} mWh
                    </span>
                  )}
                {diskHealth.battery.cycleCount !== null && (
                  <span>{diskHealth.battery.cycleCount} ciclos</span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Disk Speed Benchmark */}
        <div className="wr-glass-card flex flex-col justify-between rounded-2xl p-5">
          <div>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gauge className="h-4 w-4 text-[var(--accent-purple-text)]" />
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Teste de Velocidade dos Discos
                </h3>
              </div>
              <button
                type="button"
                onClick={handleRunDiskBenchmark}
                disabled={runningBench}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50"
              >
                {runningBench ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Gauge className="h-3.5 w-3.5" />
                )}
                {runningBench ? "Testando..." : "Testar Discos"}
              </button>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Avalia o desempenho real de leitura e escrita do disco principal
              em poucos segundos, sem afetar seus arquivos.
            </p>
          </div>

          {benchError && (
            <div className="mt-3 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-[var(--status-danger)]">
              {benchError}
            </div>
          )}

          {benchResult ? (
            <div className="mt-4 space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-muted)]">
                  Disco {benchResult.drive}
                </span>
                <span className="rounded-full bg-purple-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-purple-text)]">
                  {benchResult.rating}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="rounded-lg bg-[var(--bg-card)] px-3 py-2">
                  <span className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                    Leitura
                  </span>
                  <p className="mt-0.5 text-lg font-bold text-[var(--accent-green-text)] tabular-nums">
                    {benchResult.readMbS.toFixed(0)}{" "}
                    <span className="text-xs font-medium text-[var(--text-muted)]">
                      MB/s
                    </span>
                  </p>
                </div>
                <div className="rounded-lg bg-[var(--bg-card)] px-3 py-2">
                  <span className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                    Escrita
                  </span>
                  <p className="mt-0.5 text-lg font-bold text-[var(--accent-purple-text)] tabular-nums">
                    {benchResult.writeMbS.toFixed(0)}{" "}
                    <span className="text-xs font-medium text-[var(--text-muted)]">
                      MB/s
                    </span>
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-xl border border-dashed border-[var(--border-subtle)] px-4 py-4 text-center text-xs text-[var(--text-muted)]">
              Clique em <strong>Testar Discos</strong> para medir a velocidade
              real de leitura e escrita.
            </div>
          )}
        </div>
      </section>
      )}

      {activeTab === "stability" && (
        <div className="space-y-4">
          <div className="wr-glass-card rounded-2xl p-4">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Diagnóstico de Estabilidade & Espaço
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Traduzimos os registros técnicos do Windows (quedas inesperadas, telas azuis, driver de vídeo e travamentos) para explicações diretas com dicas práticas.
            </p>
          </div>
          <SonarInsightsPanel />
        </div>
      )}

      {/* Optimization Glass Pop-ups */}
      <OptimizationModal
        tool={activeOptTool}
        onClose={() => setActiveOptTool(null)}
      />

      {/* Transparent Glass Pop-up Modal */}
      {activeMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-md"
          onClick={closeModal}
        >
          <div
            className="wr-glass-card relative w-full max-w-lg overflow-hidden rounded-2xl p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                  {activeMode.title}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  {activeMode.subtitle}
                </p>
              </div>
              {step !== "running" && (
                <button
                  type="button"
                  onClick={closeModal}
                  className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {error && (
              <div className="mt-4 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-[var(--status-danger)]">
                {error}
              </div>
            )}

            {/* Step 1: Scanning */}
            {step === "scanning" && (
              <div className="mt-4">
                <WhaleLoader
                  label="Analisando arquivos..."
                  sublabel="Verificando o espaço disponível para limpeza com segurança."
                />
              </div>
            )}

            {/* Step 2: Confirmation */}
            {step === "confirm" && (
              <div className="mt-5 space-y-4">
                {activeMode.id === "ram" ? (
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4 text-xs text-[var(--text-secondary)]">
                    <p className="font-semibold text-[var(--text-primary)]">
                      O que será feito:
                    </p>
                    <p className="mt-1.5 leading-relaxed text-[var(--text-muted)]">
                      O Whale Rocket vai solicitar ao Windows a liberação de
                      memória RAM ociosa (Working Sets) dos processos abertos,
                      sem fechar nenhum programa seu.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3">
                      <div>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Total selecionado
                        </p>
                        <p className="text-lg font-bold text-[var(--text-primary)]">
                          {formatBytes(selectedSummary.bytes)}
                        </p>
                      </div>
                      <span className="rounded-lg bg-[#22c55e]/15 px-2.5 py-1 text-xs font-semibold text-[var(--accent-green-text)]">
                        {selectedSummary.files.toLocaleString("pt-BR")} arquivos
                      </span>
                    </div>

                    <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                      {modeCategories.map((cat) => {
                        const checked = selectedIds.has(cat.id);
                        return (
                          <label
                            key={cat.id}
                            className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2.5 cursor-pointer hover:bg-[var(--bg-card-hover)]"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleCategory(cat.id)}
                                className="h-4 w-4 accent-[#22c55e] cursor-pointer"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                                    {cat.name}
                                  </span>
                                </div>
                                <p className="text-[10px] text-[var(--text-muted)]">
                                  {cat.fileCount.toLocaleString("pt-BR")}{" "}
                                  arquivos
                                </p>
                              </div>
                            </div>
                            <span className="shrink-0 text-xs font-semibold text-[var(--text-primary)]">
                              {formatBytes(cat.totalBytes)}
                            </span>
                          </label>
                        );
                      })}

                      {activeMode.id === "heavy" && (
                        <label className="flex items-center justify-between gap-3 rounded-xl border border-purple-500/25 bg-purple-500/10 px-3.5 py-2.5 cursor-pointer">
                          <div className="flex items-center gap-2.5">
                            <input
                              type="checkbox"
                              checked={includeRecycleBin}
                              onChange={(e) =>
                                setIncludeRecycleBin(e.target.checked)
                              }
                              className="h-4 w-4 accent-[#22c55e] cursor-pointer"
                            />
                            <div>
                              <span className="text-xs font-medium text-[var(--text-primary)]">
                                Esvaziar Lixeira do Windows
                              </span>
                              <p className="text-[10px] text-[var(--text-muted)]">
                                Remove permanentemente os itens da Lixeira
                              </p>
                            </div>
                          </div>
                          <Trash2 className="h-4 w-4 text-[var(--accent-purple-text)]" />
                        </label>
                      )}
                    </div>
                  </>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-2.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={
                      activeMode.id !== "ram" &&
                      selectedIds.size === 0 &&
                      !includeRecycleBin
                    }
                    onClick={handleConfirmClean}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#22c55e] px-5 py-2.5 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-40 cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Confirmar e Limpar
                  </button>
                </div>
              </div>
            )}

            {/* Step 3: Running with New Whale Logo Loader */}
            {step === "running" && (
              <div className="mt-4">
                <WhaleLoader
                  label={
                    activeMode.id === "ram"
                      ? "Otimizando memória RAM..."
                      : "Limpando arquivos selecionados..."
                  }
                  sublabel="Não feche a janela — finalizando limpeza com segurança."
                />
              </div>
            )}

            {/* Step 4: Completion Report */}
            {step === "done" && (
              <div className="mt-5 space-y-4">
                <div className="flex items-center gap-3 rounded-2xl border border-[#22c55e]/30 bg-[#22c55e]/10 p-4">
                  <CheckCircle2 className="h-7 w-7 shrink-0 text-[var(--accent-green-text)]" />
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      Limpeza finalizada com sucesso!
                    </p>
                    {ramResult && (
                      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        <strong>{formatBytes(ramResult.bytesFreed)}</strong> de
                        RAM liberados em{" "}
                        <strong>{ramResult.processesTrimmed}</strong> processos.
                      </p>
                    )}
                    {fileResult && (
                      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        <strong>{formatBytes(fileResult.bytesFreed)}</strong>{" "}
                        liberados •{" "}
                        <strong>
                          {fileResult.filesRemoved.toLocaleString("pt-BR")}
                        </strong>{" "}
                        arquivos removidos.
                      </p>
                    )}
                  </div>
                </div>

                {/* Detailed breakdown of what was cleaned */}
                {ramResult && (
                  <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-1 text-xs">
                    <div className="flex items-center justify-between py-2.5">
                      <span className="text-[var(--text-muted)]">
                        RAM em uso antes
                      </span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {formatBytes(ramResult.beforeUsedBytes)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-2.5">
                      <span className="text-[var(--text-muted)]">
                        RAM em uso agora
                      </span>
                      <span className="font-semibold text-[var(--accent-green-text)]">
                        {formatBytes(ramResult.afterUsedBytes)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-2.5">
                      <span className="text-[var(--text-muted)]">
                        Processos otimizados
                      </span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {ramResult.processesTrimmed}
                      </span>
                    </div>
                  </div>
                )}

                {fileResult && (
                  <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                    {fileResult.details.length === 0 &&
                    !fileResult.recycleBinEmptied ? (
                      <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5 text-center text-xs text-[var(--text-muted)]">
                        O sistema já estava limpo — nenhum arquivo adicional foi
                        removido.
                      </p>
                    ) : (
                      <>
                        {fileResult.details.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2.5 text-xs"
                          >
                            <div>
                              <p className="font-medium text-[var(--text-primary)]">
                                {item.name}
                              </p>
                              <p className="text-[10px] text-[var(--text-muted)]">
                                {item.filesRemoved.toLocaleString("pt-BR")}{" "}
                                arquivos removidos
                              </p>
                            </div>
                            <span className="font-semibold text-[var(--accent-green-text)]">
                              {formatBytes(item.bytesFreed)}
                            </span>
                          </div>
                        ))}
                        {fileResult.recycleBinEmptied && (
                          <div className="flex items-center justify-between rounded-xl border border-purple-500/25 bg-purple-500/10 px-3.5 py-2.5 text-xs">
                            <span className="font-medium text-[var(--text-primary)]">
                              Lixeira do Windows
                            </span>
                            <span className="font-semibold text-[var(--accent-purple-text)]">
                              Esvaziada
                            </span>
                          </div>
                        )}
                      </>
                    )}

                    {fileResult.skippedInUse > 0 && (
                      <p className="pt-1 text-[11px] text-[var(--text-muted)]">
                        * {fileResult.skippedInUse.toLocaleString("pt-BR")}{" "}
                        arquivos em uso pelo sistema foram preservados com
                        segurança.
                      </p>
                    )}
                  </div>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="rounded-xl bg-[#22c55e] px-5 py-2.5 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] cursor-pointer"
                  >
                    Concluir
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
