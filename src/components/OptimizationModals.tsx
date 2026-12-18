import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  BatteryCharging,
  CheckCircle2,
  FolderOpen,
  HardDrive,
  History,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Sliders,
  TerminalSquare,
  Trash2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import whaleRocketLogo from "../assets/whale-rocket-logo.png";
import type { LargeFileItem, RamCleanupResult } from "../types/cleaner";
import { loadPreferences, savePreferences } from "../types/settings";
import type {
  HeavyProcess,
  PowerPlan,
  SsdTrimResult,
  WindowsTweaks,
} from "../types/optimize";
import { formatBytes } from "../types/system";
import { WhaleLoader } from "./WhaleLoader";

export type OptimizeToolId =
  | "turbo"
  | "ssd"
  | "large-files"
  | "tweaks"
  | "processes"
  | "maintenance";

interface OptimizationModalProps {
  tool: OptimizeToolId | null;
  onClose: () => void;
}

export function OptimizationModal({ tool, onClose }: OptimizationModalProps) {
  if (!tool) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="wr-glass-card flex max-h-[86vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-purple-500/35"
        onClick={(e) => e.stopPropagation()}
      >
        {tool === "turbo" && <TurboModalContent onClose={onClose} />}
        {tool === "ssd" && <SsdTrimModalContent onClose={onClose} />}
        {tool === "large-files" && <LargeFilesModalContent onClose={onClose} />}
        {tool === "tweaks" && <TweaksModalContent onClose={onClose} />}
        {tool === "processes" && <ProcessesModalContent onClose={onClose} />}
        {tool === "maintenance" && <MaintenanceModalContent onClose={onClose} />}
      </div>
    </div>
  );
}

function ModalHeader({
  title,
  subtitle,
  icon: Icon,
  accent,
  onClose,
}: {
  title: string;
  subtitle: string;
  icon: typeof Rocket;
  accent: "green" | "purple";
  onClose: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
      <div className="flex min-w-0 items-center gap-3">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
            accent === "green"
              ? "bg-[#22c55e]/15 text-[var(--accent-green-text)]"
              : "bg-purple-500/15 text-[var(--accent-purple-text)]"
          }`}
        >
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold text-[var(--text-primary)]">
            {title}
          </h3>
          <p className="truncate text-xs text-[var(--text-muted)]">{subtitle}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
        aria-label="Fechar"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/* 1. Modo Turbo & Energia */
function TurboModalContent({ onClose }: { onClose: () => void }) {
  const [plans, setPlans] = useState<PowerPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [runningTurbo, setRunningTurbo] = useState(false);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    try {
      const list = await invoke<PowerPlan[]>("list_power_plans");
      setPlans(list);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao carregar planos de energia."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPlans();
  }, [loadPlans]);

  const handleSelectPlan = async (guid: string) => {
    setBusyPlan(guid);
    setError(null);
    setSummary(null);
    try {
      await invoke("set_power_plan", { guid });
      setPlans((prev) => prev.map((p) => ({ ...p, active: p.guid === guid })));
      setSummary("Plano de energia alterado com sucesso.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao mudar plano.");
    } finally {
      setBusyPlan(null);
    }
  };

  const handleActivateTurbo = async () => {
    setRunningTurbo(true);
    setError(null);
    setSummary(null);
    try {
      const parts: string[] = [];
      const highPerf = plans.find((p) =>
        /alto desempenho|high performance|ultimate|desempenho máximo/i.test(
          p.name
        )
      );
      if (highPerf && !highPerf.active) {
        await invoke("set_power_plan", { guid: highPerf.guid });
        setPlans((prev) =>
          prev.map((p) => ({ ...p, active: p.guid === highPerf.guid }))
        );
        parts.push(`Plano "${highPerf.name}" ativado`);
      }

      const ramRes = await invoke<RamCleanupResult>("clean_ram");
      parts.push(
        `${formatBytes(ramRes.bytesFreed)} de RAM liberados (${ramRes.processesTrimmed} processos)`
      );

      await invoke<string>("flush_dns_cache");
      parts.push("Cache DNS renovado");

      setSummary(`Modo Rocket concluído: ${parts.join(" • ")}.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Falha ao ativar Modo Rocket."
      );
    } finally {
      setRunningTurbo(false);
    }
  };

  return (
    <>
      <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-purple-600/20 p-1.5">
            <img
              src={whaleRocketLogo}
              alt="Modo Rocket"
              className="h-full w-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold text-[var(--text-primary)]">
              Modo Rocket & Energia
            </h3>
            <p className="truncate text-xs text-[var(--text-muted)]">
              Impulso instantâneo em 1 clique + planos do Windows
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          aria-label="Fechar"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {loading || runningTurbo ? (
          <WhaleLoader
            label={
              runningTurbo
                ? "Ativando Modo Rocket..."
                : "Carregando planos de energia..."
            }
            sublabel={
              runningTurbo
                ? "Otimizando energia, liberando memória RAM e renovando o cache DNS."
                : "Lendo esquemas de energia configurados no Windows."
            }
          />
        ) : (
          <>
            <div className="rounded-xl border border-purple-500/35 bg-purple-500/12 p-4">
              <p className="text-xs font-semibold text-[var(--text-primary)]">
                Modo Rocket em 1 Clique
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                Ativa o melhor plano de desempenho disponível, otimiza os
                Working Sets da RAM e renova o cache DNS imediatamente.
              </p>
              <button
                type="button"
                onClick={handleActivateTurbo}
                className="mt-3 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-purple-500"
              >
                <img
                  src={whaleRocketLogo}
                  alt="Modo Rocket"
                  className="h-4 w-4 object-contain"
                />
                Ativar Modo Rocket agora
              </button>
            </div>

            {summary && (
              <div className="flex items-start gap-2 rounded-xl border border-[#22c55e]/30 bg-[#22c55e]/10 px-3.5 py-2.5 text-xs text-[var(--accent-green-text)]">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{summary}</span>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-[var(--status-danger)]">
                {error}
              </div>
            )}

            <div>
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <BatteryCharging className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
                Planos de Energia do Windows
              </p>
              <div className="space-y-2">
                {plans.map((plan) => (
                  <button
                    key={plan.guid}
                    type="button"
                    disabled={plan.active || busyPlan !== null}
                    onClick={() => handleSelectPlan(plan.guid)}
                    className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left text-xs transition-colors ${
                      plan.active
                        ? "border-purple-500/45 bg-purple-500/15 text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)]"
                    }`}
                  >
                    <span className="truncate font-medium">{plan.name}</span>
                    <span
                      className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                        plan.active
                          ? "bg-[#22c55e]/20 text-[var(--accent-green-text)]"
                          : "bg-[var(--bg-card)] text-[var(--text-muted)]"
                      }`}
                    >
                      {busyPlan === plan.guid
                        ? "Aplicando..."
                        : plan.active
                          ? "Ativo"
                          : "Ativar"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}

/* 2. Otimização de SSD (TRIM) */
function SsdTrimModalContent({ onClose }: { onClose: () => void }) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SsdTrimResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRunTrim = async () => {
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const res = await invoke<SsdTrimResult>("optimize_ssd_trim");
      setResult(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao otimizar SSDs."
      );
    } finally {
      setRunning(false);
    }
  };

  return (
    <>
      <ModalHeader
        title="Otimização de SSD (TRIM)"
        subtitle="ReTrim nativo do Windows para manter velocidade e vida útil"
        icon={HardDrive}
        accent="purple"
        onClose={onClose}
      />
      <div className="space-y-4 p-5">
        {running ? (
          <WhaleLoader
            label="Executando TRIM nos SSDs..."
            sublabel="Informando blocos livres aos controladores NVMe/SATA."
          />
        ) : (
          <>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              Diferente da desfragmentação tradicional (que desgasta SSDs), o
              comando <strong>ReTrim</strong> é 100% seguro e ajuda o
              controlador do seu SSD a manter altas taxas de escrita e menor
              desgaste.
            </p>

            {result && (
              <div className="flex items-start gap-2.5 rounded-xl border border-[#22c55e]/30 bg-[#22c55e]/10 p-3.5 text-xs text-[var(--accent-green-text)]">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">Otimização concluída!</p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    {result.message}
                  </p>
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-[var(--status-danger)]">
                {error}
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={onClose}
                className="w-full cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] sm:w-auto"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={handleRunTrim}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-purple-500 sm:w-auto"
              >
                <HardDrive className="h-4 w-4" />
                Executar TRIM agora
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

const LARGE_FILE_THRESHOLDS: { value: 50 | 100 | 500 | 1024; label: string }[] = [
  { value: 50, label: "50 MB" },
  { value: 100, label: "100 MB" },
  { value: 500, label: "500 MB" },
  { value: 1024, label: "1 GB" },
];

/* 3. Caçador de Arquivos Grandes */
function LargeFilesModalContent({ onClose }: { onClose: () => void }) {
  const [minSizeMb, setMinSizeMb] = useState<50 | 100 | 500 | 1024>(
    () => loadPreferences().largeFileMinMb
  );
  const [files, setFiles] = useState<LargeFileItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [confirmPath, setConfirmPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const scan = useCallback(async (thresholdMb: number) => {
    setLoading(true);
    setError(null);
    try {
      const list = await invoke<LargeFileItem[]>("scan_large_files", {
        minSizeMb: thresholdMb,
      });
      setFiles(list);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao buscar arquivos grandes."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    scan(minSizeMb);
  }, [scan, minSizeMb]);

  const handleThresholdChange = (val: 50 | 100 | 500 | 1024) => {
    setMinSizeMb(val);
    const curr = loadPreferences();
    savePreferences({ ...curr, largeFileMinMb: val });
  };

  const thresholdLabel =
    minSizeMb >= 1024 ? "1 GB" : `${minSizeMb} MB`;

  const handleReveal = async (path: string) => {
    try {
      await invoke("reveal_in_explorer", { path });
    } catch {
      // ignore
    }
  };

  const handleDelete = async (path: string) => {
    try {
      await invoke("delete_large_file", { path });
      setFiles((prev) => prev.filter((f) => f.path !== path));
      setConfirmPath(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Não foi possível excluir o arquivo."
      );
    }
  };

  return (
    <>
      <ModalHeader
        title="Caçador de Arquivos Grandes"
        subtitle={`Arquivos acima de ${thresholdLabel} nas suas pastas de usuário`}
        icon={FolderOpen}
        accent="green"
        onClose={onClose}
      />

      {/* Threshold Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-2.5">
        <span className="text-[11px] font-medium text-[var(--text-muted)]">
          Tamanho mínimo da varredura:
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {LARGE_FILE_THRESHOLDS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              disabled={loading}
              onClick={() => handleThresholdChange(opt.value)}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                minSizeMb === opt.value
                  ? "bg-[#22c55e] text-slate-950"
                  : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-5">
        {loading ? (
          <WhaleLoader
            label="Procurando arquivos pesados..."
            sublabel={`Buscando arquivos acima de ${thresholdLabel} em Downloads, Vídeos, Documentos e Área de Trabalho.`}
          />
        ) : (
          <div className="space-y-3">
            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-[var(--status-danger)]">
                {error}
              </div>
            )}

            {files.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                Nenhum arquivo acima de {thresholdLabel} encontrado nas pastas
                do usuário.
              </p>
            ) : (
              <div className="space-y-2">
                {files.map((f) => (
                  <div
                    key={f.path}
                    className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate text-xs font-semibold text-[var(--text-primary)]"
                        title={f.name}
                      >
                        {f.name}
                      </p>
                      <p
                        className="truncate text-[10px] text-[var(--text-muted)]"
                        title={f.path}
                      >
                        {f.path}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
                      <span className="rounded-md bg-purple-500/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-purple-text)] tabular-nums">
                        {formatBytes(f.sizeBytes)}
                      </span>

                      <button
                        type="button"
                        onClick={() => handleReveal(f.path)}
                        title="Abrir local no Explorer"
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </button>

                      {confirmPath === f.path ? (
                        <button
                          type="button"
                          onClick={() => handleDelete(f.path)}
                          className="cursor-pointer rounded-lg bg-rose-500 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-rose-600"
                        >
                          Confirmar
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmPath(f.path)}
                          title="Excluir arquivo"
                          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-rose-500/15 text-[var(--status-danger)] hover:bg-rose-500/25"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/* 4. Ajustes de Desempenho do Windows */
function TweaksModalContent({ onClose }: { onClose: () => void }) {
  const [tweaks, setTweaks] = useState<WindowsTweaks | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<WindowsTweaks>("get_windows_tweaks")
      .then(setTweaks)
      .catch((err) =>
        setError(
          err instanceof Error ? err.message : "Erro ao carregar ajustes."
        )
      );
  }, []);

  const toggle = async (key: keyof WindowsTweaks) => {
    if (!tweaks) return;
    const nextVal = !tweaks[key];
    setBusyKey(key);
    setError(null);
    setFeedback(null);
    try {
      await invoke<string>("set_windows_tweak", { key, enabled: nextVal });
      setTweaks((prev) => (prev ? { ...prev, [key]: nextVal } : prev));
      setFeedback("Preferência salva no Windows.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Falha ao alterar ajuste."
      );
    } finally {
      setBusyKey(null);
    }
  };

  const ITEMS: {
    key: keyof WindowsTweaks;
    title: string;
    desc: string;
  }[] = [
    {
      key: "gameMode",
      title: "Modo de Jogo do Windows (Game Mode)",
      desc: "Prioriza CPU e GPU para jogos e aplicativos em tela cheia, reduzindo tarefas em segundo plano.",
    },
    {
      key: "visualPerformance",
      title: "Priorizar Desempenho Visual",
      desc: "Reduz animações pesadas do Windows Explorer para respostas mais rápidas em janelas.",
    },
    {
      key: "fastStartup",
      title: "Inicialização Rápida do Windows",
      desc: "Acelera o tempo de boot salvando o estado do kernel ao desligar o PC.",
    },
  ];

  return (
    <>
      <ModalHeader
        title="Ajustes de Desempenho"
        subtitle="Chaves rápidas e 100% reversíveis do Windows"
        icon={Sliders}
        accent="purple"
        onClose={onClose}
      />
      <div className="space-y-3 p-5">
        {!tweaks && !error ? (
          <WhaleLoader
            label="Lendo configurações do Windows..."
            sublabel="Consultando registro de desempenho do sistema."
          />
        ) : (
          <>
            {feedback && (
              <div className="flex items-center gap-2 rounded-xl border border-[#22c55e]/30 bg-[#22c55e]/10 px-3.5 py-2 text-xs text-[var(--accent-green-text)]">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {feedback}
              </div>
            )}
            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-[var(--status-danger)]">
                {error}
              </div>
            )}

            {tweaks &&
              ITEMS.map((item) => {
                const enabled = tweaks[item.key];
                const isBusy = busyKey === item.key;
                return (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[var(--text-primary)]">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                        {item.desc}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => toggle(item.key)}
                      className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
                        enabled ? "bg-[#22c55e]" : "bg-[var(--border-strong)]"
                      }`}
                      aria-pressed={enabled}
                    >
                      <span
                        className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                          enabled ? "translate-x-6" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
          </>
        )}
      </div>
    </>
  );
}

/* 5. Processos Pesados */
function ProcessesModalContent({ onClose }: { onClose: () => void }) {
  const [processes, setProcesses] = useState<HeavyProcess[]>([]);
  const [loading, setLoading] = useState(true);
  const [confirmPid, setConfirmPid] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await invoke<HeavyProcess[]>("list_heavy_processes");
      setProcesses(list);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao listar processos."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleKill = async (pid: number) => {
    try {
      await invoke("kill_process", { pid });
      setProcesses((prev) => prev.filter((p) => p.pid !== pid));
      setConfirmPid(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao encerrar processo."
      );
    }
  };

  return (
    <>
      <ModalHeader
        title="Processos Pesados"
        subtitle="Aplicativos consumindo mais memória RAM neste momento"
        icon={Activity}
        accent="green"
        onClose={onClose}
      />
      <div className="flex-1 overflow-y-auto p-5">
        <div className="mb-3 flex justify-end">
          <button
            type="button"
            onClick={load}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Atualizar lista
          </button>
        </div>

        {loading ? (
          <WhaleLoader
            label="Lendo processos ativos..."
            sublabel="Identificando os maiores consumidores de memória RAM."
          />
        ) : (
          <div className="space-y-2">
            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-[var(--status-danger)]">
                {error}
              </div>
            )}
            {processes.map((proc) => (
              <div
                key={proc.pid}
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                    {proc.name}
                  </p>
                  <p className="text-[10px] text-[var(--text-muted)] tabular-nums">
                    PID {proc.pid} • {formatBytes(proc.memoryBytes)}
                  </p>
                </div>

                {confirmPid === proc.pid ? (
                  <button
                    type="button"
                    onClick={() => handleKill(proc.pid)}
                    className="shrink-0 cursor-pointer rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-600"
                  >
                    Confirmar
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmPid(proc.pid)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-[var(--status-danger)] hover:bg-rose-500/25"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Encerrar
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/* 6. Manutenção do Sistema (Restauração, SFC, DISM) */
function MaintenanceModalContent({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRestore = async () => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const msg = await invoke<string>("create_restore_point");
      setFeedback(msg);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Erro ao criar ponto de restauração."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleIntegrity = async (tool: "sfc" | "dism") => {
    setError(null);
    setFeedback(null);
    try {
      await invoke("run_integrity_tool", { tool });
      setFeedback(
        tool === "sfc"
          ? "Verificação de arquivos do Windows iniciada."
          : "Reparo completo do sistema iniciado."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao abrir ferramenta.");
    }
  };

  return (
    <>
      <ModalHeader
        title="Manutenção do Sistema"
        subtitle="Backup de segurança e reparo oficial de arquivos do Windows"
        icon={Wrench}
        accent="purple"
        onClose={onClose}
      />
      <div className="space-y-3 p-5">
        {busy ? (
          <WhaleLoader
            label="Criando Ponto de Restauração..."
            sublabel="Salvando estado atual do sistema no Windows."
          />
        ) : (
          <>
            {feedback && (
              <div className="flex items-start gap-2 rounded-xl border border-[#22c55e]/30 bg-[#22c55e]/10 p-3 text-xs text-[var(--accent-green-text)]">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{feedback}</span>
              </div>
            )}
            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-[var(--status-danger)]">
                {error}
              </div>
            )}

            <div className="space-y-2.5">
              <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <History className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
                    Ponto de Restauração
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    Cria um ponto de recuperação antes de mudanças importantes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleRestore}
                  className="w-full shrink-0 cursor-pointer rounded-xl bg-[#22c55e] px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] sm:w-auto"
                >
                  Criar backup
                </button>
              </div>

              <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
                    Verificar Arquivos (SFC /scannow)
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    Verifica e corrige arquivos corrompidos do Windows.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleIntegrity("sfc")}
                  className="w-full shrink-0 cursor-pointer rounded-xl bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500 sm:w-auto"
                >
                  Executar SFC
                </button>
              </div>

              <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <TerminalSquare className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
                    Reparar Imagem (DISM)
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    Restaura a saúde da imagem do sistema via Windows Update.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleIntegrity("dism")}
                  className="w-full shrink-0 cursor-pointer rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] sm:w-auto"
                >
                  Executar DISM
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}
