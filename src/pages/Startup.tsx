import { invoke } from "@tauri-apps/api/core";
import {
  AppWindow,
  Flame,
  Gauge,
  Leaf,
  Power,
  PowerOff,
  RefreshCw,
  Search,
  Shield,
  TriangleAlert,
  User,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import type { AppTheme } from "../components/Sidebar";
import { WhaleLoader } from "../components/WhaleLoader";
import type { BackgroundAuditSnapshot } from "../types/diagnostics";
import type { StartupItem } from "../types/startup";

type StartupTab = "startup" | "tasks" | "services";
let backgroundAuditCache: BackgroundAuditSnapshot | null = null;

type FilterStatus = "all" | "enabled" | "disabled";
type ImpactLevel = "Alto" | "Médio" | "Baixo";

const IMPACT_ORDER: ImpactLevel[] = ["Alto", "Médio", "Baixo"];

const IMPACT_META: Record<
  ImpactLevel,
  {
    title: string;
    hint: string;
    icon: typeof Flame;
    iconColor: string;
    pill: string;
    dot: string;
  }
> = {
  Alto: {
    title: "Alto Impacto",
    hint: "Atrasam mais o carregamento do Windows",
    icon: Flame,
    iconColor: "text-[var(--status-danger)]",
    pill: "bg-rose-500/15 text-[var(--status-danger)]",
    dot: "bg-rose-500",
  },
  Médio: {
    title: "Médio Impacto",
    hint: "Influência moderada na inicialização",
    icon: Gauge,
    iconColor: "text-[var(--status-warning)]",
    pill: "bg-amber-500/15 text-[var(--status-warning)]",
    dot: "bg-amber-400",
  },
  Baixo: {
    title: "Baixo Impacto",
    hint: "Leves, quase não afetam o boot",
    icon: Leaf,
    iconColor: "text-[var(--accent-green-text)]",
    pill: "bg-[#22c55e]/15 text-[var(--accent-green-text)]",
    dot: "bg-[#22c55e]",
  },
};

function normalizeImpact(value: string): ImpactLevel {
  if (value === "Alto" || value === "Médio") return value;
  return "Baixo";
}

/** Extracts the executable path from a raw startup command line. */
function extractExePath(command: string): string {
  const raw = command.trim();
  if (!raw) return "";
  if (raw.startsWith('"')) {
    const end = raw.indexOf('"', 1);
    return end > 1 ? raw.slice(1, end) : "";
  }
  const lower = raw.toLowerCase();
  const exeIdx = lower.indexOf(".exe");
  if (exeIdx > 0) return raw.slice(0, exeIdx + 4);
  return raw.split(" ")[0] ?? "";
}

let startupCache: StartupItem[] | null = null;
let startupIconsCache: Record<string, string> = {};

export async function prefetchStartupItems(): Promise<void> {
  if (startupCache) return;
  try {
    const list = await invoke<StartupItem[]>("list_startup_items");
    startupCache = list;
  } catch {
    // ignore prefetch errors
  }
}

interface StartupProps {
  theme: AppTheme;
}

export function Startup({ theme }: StartupProps) {
  const [items, setItems] = useState<StartupItem[]>(() => startupCache ?? []);
  const [icons, setIcons] = useState<Record<string, string>>(
    () => startupIconsCache
  );
  const [loading, setLoading] = useState(!startupCache);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterStatus>("all");
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<StartupTab>("startup");
  const [audit, setAudit] = useState<BackgroundAuditSnapshot | null>(
    () => backgroundAuditCache
  );
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [togglingTaskKey, setTogglingTaskKey] = useState<string | null>(null);

  const loadAudit = useCallback(async (force = false) => {
    if (!force && backgroundAuditCache) {
      setAudit(backgroundAuditCache);
      return;
    }
    setLoadingAudit(true);
    try {
      const snap = await invoke<BackgroundAuditSnapshot>(
        "list_scheduled_tasks_and_services"
      );
      backgroundAuditCache = snap;
      setAudit(snap);
    } catch {
      // ignore
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== "startup" && !audit && !loadingAudit) {
      loadAudit(false);
    }
  }, [activeTab, audit, loadingAudit, loadAudit]);

  const handleToggleTask = async (
    taskName: string,
    taskPath: string,
    enable: boolean
  ) => {
    const key = `${taskPath}${taskName}`;
    setTogglingTaskKey(key);
    try {
      await invoke("toggle_scheduled_task", { taskName, taskPath, enable });
      await loadAudit(true);
    } catch (err) {
      setError(
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : "Não foi possível alterar a tarefa agendada."
      );
    } finally {
      setTogglingTaskKey(null);
    }
  };

  const loadIcons = useCallback(async (list: StartupItem[]) => {
    const missing = Array.from(
      new Set(
        list
          .map((i) => extractExePath(i.command))
          .filter((p) => p && !(p in startupIconsCache))
      )
    );
    if (missing.length === 0) return;
    try {
      const extracted = await invoke<Record<string, string>>(
        "get_program_icons",
        { paths: missing }
      );
      startupIconsCache = { ...startupIconsCache, ...extracted };
      setIcons(startupIconsCache);
    } catch {
      // Icons are optional; fallback glyph is shown
    }
  }, []);

  const loadItems = useCallback(
    async (force = false) => {
      if (!force && startupCache) {
        setItems(startupCache);
        setLoading(false);
        loadIcons(startupCache);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const list = await invoke<StartupItem[]>("list_startup_items");
        startupCache = list;
        setItems(list);
        loadIcons(list);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Não foi possível carregar os itens de inicialização."
        );
      } finally {
        setLoading(false);
      }
    },
    [loadIcons]
  );

  useEffect(() => {
    loadItems(false);
  }, [loadItems]);

  const handleToggle = async (item: StartupItem) => {
    const nextState = !item.enabled;
    setTogglingId(item.id);
    setError(null);
    try {
      await invoke("toggle_startup_item", {
        id: item.id,
        enabled: nextState,
      });
      setItems((prev) => {
        const updated = prev.map((entry) =>
          entry.id === item.id ? { ...entry, enabled: nextState } : entry
        );
        startupCache = updated;
        return updated;
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível alterar este item."
      );
    } finally {
      setTogglingId(null);
    }
  };

  const stats = useMemo(() => {
    const enabled = items.filter((i) => i.enabled).length;
    const highImpactEnabled = items.filter(
      (i) => i.enabled && normalizeImpact(i.impact) === "Alto"
    ).length;
    return {
      total: items.length,
      enabled,
      disabled: items.length - enabled,
      highImpactEnabled,
    };
  }, [items]);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = items.filter((item) => {
      if (filter === "enabled" && !item.enabled) return false;
      if (filter === "disabled" && item.enabled) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.command.toLowerCase().includes(q) ||
        item.source.toLowerCase().includes(q)
      );
    });

    return IMPACT_ORDER.map((level) => ({
      level,
      items: filtered
        .filter((i) => normalizeImpact(i.impact) === level)
        .sort((a, b) =>
          a.enabled === b.enabled
            ? a.name.localeCompare(b.name, "pt-BR")
            : a.enabled
              ? -1
              : 1
        ),
    })).filter((g) => g.items.length > 0);
  }, [items, query, filter]);

  const visibleCount = grouped.reduce((acc, g) => acc + g.items.length, 0);
  const enabledPct =
    stats.total > 0 ? Math.round((stats.enabled / stats.total) * 100) : 0;

  return (
    <div className="space-y-5 pb-6">
      {/* Header com abas ao lado do título */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3.5">
          <ModuleWhaleEmblem module="startup" theme={theme} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                Inicialização
              </h2>
              <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] p-1">
                {(
                  [
                    { id: "startup", label: `Programas (${items.length})` },
                    {
                      id: "tasks",
                      label: `Tarefas${audit ? ` (${audit.tasks.length})` : ""}`,
                    },
                    {
                      id: "services",
                      label: `Serviços${audit ? ` (${audit.services.length})` : ""}`,
                    },
                  ] as { id: StartupTab; label: string }[]
                ).map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                        active
                          ? "bg-[#22c55e] text-slate-950 shadow-sm"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {activeTab === "startup"
                ? "Escolha quais programas abrem junto com o Windows para deixar o boot mais rápido."
                : activeTab === "tasks"
                  ? "Gerencie rotinas agendadas de terceiros que iniciam em segundo plano fora da lista comum."
                  : "Audite serviços em segundo plano instalados por outros programas no sistema."}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            activeTab === "startup" ? loadItems(true) : loadAudit(true)
          }
          disabled={activeTab === "startup" ? loading : loadingAudit}
          className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-card-hover)] disabled:opacity-50 sm:w-auto"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${
              (activeTab === "startup" ? loading : loadingAudit)
                ? "animate-spin"
                : ""
            }`}
          />
          Atualizar
        </button>
      </header>

      {activeTab === "tasks" && (
        <section className="wr-glass-card rounded-2xl p-5">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Tarefas Agendadas de Terceiros
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Rotinas ocultas agendadas no Windows (atualizadores e agentes de
              programas) que rodam fora da inicialização comum.
            </p>
          </div>

          {loadingAudit && !audit ? (
            <div className="py-6">
              <WhaleLoader
                label="Lendo tarefas agendadas..."
                sublabel="Consultando Agendador de Tarefas do Windows."
              />
            </div>
          ) : audit && audit.tasks.length > 0 ? (
            <div className="divide-y divide-[var(--border-subtle)]">
              {audit.tasks.map((t) => {
                const key = `${t.taskPath}${t.taskName}`;
                const busy = togglingTaskKey === key;
                return (
                  <div
                    key={key}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {t.taskName}
                      </p>
                      <p className="truncate text-[11px] text-[var(--text-muted)]">
                        {t.command || t.taskPath} • {t.state}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={t.enabled}
                      disabled={busy}
                      onClick={() =>
                        handleToggleTask(t.taskName, t.taskPath, !t.enabled)
                      }
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-45 ${
                        t.enabled ? "bg-[#22c55e]" : "bg-[var(--border-strong)]"
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                          t.enabled ? "translate-x-6" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="py-4 text-center text-xs text-[var(--text-muted)]">
              Nenhuma tarefa agendada de terceiros encontrada.
            </p>
          )}
        </section>
      )}

      {activeTab === "services" && (
        <section className="wr-glass-card rounded-2xl p-5">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Serviços de Terceiros em Execução
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Serviços instalados fora do núcleo do Windows que estão ativos em
              segundo plano agora.
            </p>
          </div>

          {loadingAudit && !audit ? (
            <div className="py-6">
              <WhaleLoader
                label="Lendo serviços ativos..."
                sublabel="Verificando serviços em segundo plano."
              />
            </div>
          ) : audit && audit.services.length > 0 ? (
            <div className="divide-y divide-[var(--border-subtle)]">
              {audit.services.map((s) => (
                <div
                  key={s.name}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {s.displayName}
                    </p>
                    <p className="truncate text-[11px] text-[var(--text-muted)]">
                      {s.name} • {s.pathName}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#22c55e]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[var(--accent-green-text)]">
                    {s.startMode}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-4 text-center text-xs text-[var(--text-muted)]">
              Nenhum serviço de terceiros em execução encontrado.
            </p>
          )}
        </section>
      )}

      {activeTab === "startup" && (
        <>
      {/* Overview Strip */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="wr-glass-card flex min-w-0 flex-col justify-between gap-3 rounded-2xl p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Iniciando com o Windows
            </span>
            <Power className="h-[18px] w-[18px] shrink-0 text-[var(--accent-green-text)]" />
          </div>
          <div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-bold tracking-tight text-[var(--text-primary)] tabular-nums">
                {stats.enabled}
              </span>
              <span className="text-sm font-medium text-[var(--text-muted)] tabular-nums">
                / {stats.total}
              </span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                className="h-full rounded-full bg-[#22c55e] transition-all duration-500"
                style={{ width: `${enabledPct}%` }}
              />
            </div>
          </div>
        </div>

        <div className="wr-glass-card flex min-w-0 flex-col justify-between gap-3 rounded-2xl p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Alto impacto ativos
            </span>
            <Flame className="h-[18px] w-[18px] shrink-0 text-[var(--status-danger)]" />
          </div>
          <div>
            <span className="text-3xl font-bold tracking-tight text-[var(--text-primary)] tabular-nums">
              {stats.highImpactEnabled}
            </span>
            <p className="mt-1 truncate text-xs text-[var(--text-muted)]">
              {stats.highImpactEnabled > 0
                ? "Candidatos a desativar"
                : "Inicialização otimizada"}
            </p>
          </div>
        </div>

        <div className="wr-glass-card flex min-w-0 flex-col justify-between gap-3 rounded-2xl p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Desativados
            </span>
            <PowerOff className="h-[18px] w-[18px] shrink-0 text-[var(--accent-purple-text)]" />
          </div>
          <div>
            <span className="text-3xl font-bold tracking-tight text-[var(--text-primary)] tabular-nums">
              {stats.disabled}
            </span>
            <p className="mt-1 truncate text-xs text-[var(--text-muted)]">
              Podem ser reativados a qualquer momento
            </p>
          </div>
        </div>
      </section>

      {/* Recommendation banner */}
      {stats.highImpactEnabled > 0 && !loading && (
        <section className="wr-glass-card flex flex-col justify-between gap-3 rounded-2xl border border-amber-400/25 p-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 items-start gap-3">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {stats.highImpactEnabled} programa(s) de alto impacto ativos
              </p>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Desativar os que você não usa logo ao ligar o PC deixa o
                Windows pronto mais rápido.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setFilter("enabled");
              setQuery("");
            }}
            className="inline-flex w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-amber-500/15 px-4 py-2 text-xs font-semibold text-[var(--status-warning)] transition-colors hover:bg-amber-500/25 sm:w-auto"
          >
            <Flame className="h-3.5 w-3.5" />
            Revisar ativos
          </button>
        </section>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs text-[var(--status-danger)]">
          {error}
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por nome, caminho ou origem..."
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] py-2.5 pl-9 pr-9 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-purple-500/50 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              aria-label="Limpar busca"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex w-full items-center rounded-xl bg-[var(--bg-subtle)] p-1 sm:w-auto">
          {(
            [
              { id: "all", label: "Todos", count: stats.total },
              { id: "enabled", label: "Ativos", count: stats.enabled },
              { id: "disabled", label: "Desativados", count: stats.disabled },
            ] as const
          ).map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`flex-1 cursor-pointer whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors sm:flex-none ${
                  active
                    ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {opt.label}
                <span className="ml-1.5 text-[10px] text-[var(--text-muted)] tabular-nums">
                  {opt.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Grouped list */}
      {loading && items.length === 0 ? (
        <div className="wr-glass-card rounded-2xl p-6">
          <WhaleLoader
            label="Lendo inicialização do Windows..."
            sublabel="Mapeando aplicativos no Registro e na pasta Inicializar."
          />
        </div>
      ) : visibleCount === 0 ? (
        <div className="wr-glass-card rounded-2xl px-6 py-12 text-center">
          <AppWindow className="mx-auto h-8 w-8 text-[var(--text-muted)] opacity-60" />
          <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">
            Nenhum item encontrado
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Ajuste a busca ou o filtro para ver outros programas.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {grouped.map((group) => {
            const meta = IMPACT_META[group.level];
            const GroupIcon = meta.icon;
            const activeInGroup = group.items.filter((i) => i.enabled).length;

            return (
              <section
                key={group.level}
                className="wr-glass-card overflow-hidden rounded-2xl"
              >
                <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <GroupIcon className={`h-4 w-4 shrink-0 ${meta.iconColor}`} />
                    <div className="min-w-0">
                      <h3 className="text-xs font-semibold tracking-wider text-[var(--text-primary)] uppercase">
                        {meta.title}
                      </h3>
                      <p className="hidden truncate text-[11px] text-[var(--text-muted)] sm:block">
                        {meta.hint}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)] tabular-nums">
                    {activeInGroup}/{group.items.length} ativos
                  </span>
                </div>

                <div className="divide-y divide-[var(--border-subtle)]">
                  {group.items.map((item) => {
                    const isBusy = togglingId === item.id;
                    const exePath = extractExePath(item.command);
                    const iconSrc = exePath ? icons[exePath] : undefined;
                    const isSystem = item.scope === "Sistema";

                    return (
                      <div
                        key={item.id}
                        className={`flex items-center justify-between gap-3 px-5 py-3 transition-colors hover:bg-[var(--bg-subtle)] ${
                          item.enabled ? "" : "opacity-60"
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3.5">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-subtle)]">
                            {iconSrc ? (
                              <img
                                src={
                                  iconSrc.startsWith("data:")
                                    ? iconSrc
                                    : `data:image/png;base64,${iconSrc}`
                                }
                                alt=""
                                className={`h-6 w-6 object-contain ${
                                  item.enabled ? "" : "grayscale"
                                }`}
                              />
                            ) : (
                              <AppWindow className="h-[18px] w-[18px] text-[var(--text-muted)]" />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className="truncate text-sm font-medium text-[var(--text-primary)]"
                                title={item.name}
                              >
                                {item.name}
                              </span>
                              <span
                                className={`hidden shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold sm:inline-flex ${meta.pill}`}
                              >
                                <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                                {group.level}
                              </span>
                            </div>
                            <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                              {isSystem ? (
                                <Shield className="h-3 w-3 shrink-0 text-[var(--status-warning)]" />
                              ) : (
                                <User className="h-3 w-3 shrink-0" />
                              )}
                              <span className="shrink-0">
                                {item.source} • {item.scope}
                              </span>
                              <span className="hidden truncate opacity-75 md:inline" title={item.command}>
                                — {item.command}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-3">
                          <span
                            className={`hidden text-[11px] font-medium lg:inline ${
                              item.enabled
                                ? "text-[var(--accent-green-text)]"
                                : "text-[var(--text-muted)]"
                            }`}
                          >
                            {isBusy
                              ? "Aplicando..."
                              : item.enabled
                                ? "Ativo"
                                : "Desativado"}
                          </span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={item.enabled}
                            aria-label={`${item.enabled ? "Desativar" : "Ativar"} ${item.name}`}
                            disabled={isBusy}
                            onClick={() => handleToggle(item)}
                            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
                              item.enabled
                                ? "bg-[#22c55e]"
                                : "bg-[var(--border-strong)]"
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                item.enabled ? "translate-x-6" : "translate-x-1"
                              }`}
                            />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
        </>
      )}
    </div>
  );
}
