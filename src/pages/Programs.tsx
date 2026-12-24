import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUpCircle,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  Cpu,
  FolderOpen,
  Info,
  LayoutGrid,
  Loader2,
  Package,
  RefreshCw,
  Search,
  Shield,
  Square,
  Trash2,
  User,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { UninstallLeftoversModal } from "../components/programs/UninstallLeftoversModal";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import type { AppTheme } from "../components/Sidebar";
import { WhaleLoader } from "../components/WhaleLoader";
import { WrDriversPanel } from "../components/WrUpdatePanel";
import type { InstalledProgram, WingetUpdateItem } from "../types/programs";
import { formatBytes } from "../types/system";

type ScopeFilter = "all" | "Sistema" | "Usuário";
type SortBy = "name" | "size" | "date";

let installedProgramsCache: InstalledProgram[] | null = null;
let wingetUpdatesCache: WingetUpdateItem[] | null = null;
let programIconsCache: Record<string, string> = {};

function parseInstallDateMs(raw: string): number | null {
  const clean = raw.trim();
  if (!/^\d{8}$/.test(clean)) return null;
  const y = Number(clean.slice(0, 4));
  const m = Number(clean.slice(4, 6)) - 1;
  const d = Number(clean.slice(6, 8));
  const ms = new Date(y, m, d).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function formatInstallDate(raw: string): string {
  const clean = raw.trim();
  if (/^\d{8}$/.test(clean)) {
    const y = clean.slice(0, 4);
    const m = clean.slice(4, 6);
    const d = clean.slice(6, 8);
    return `${d}/${m}/${y}`;
  }
  return clean || "—";
}

interface ProgramsProps {
  theme: AppTheme;
}

export async function prefetchInstalledPrograms(): Promise<void> {
  if (installedProgramsCache) return;
  try {
    const list = await invoke<InstalledProgram[]>("list_installed_programs");
    installedProgramsCache = list;
  } catch {
    // ignore prefetch errors
  }
}

export function Programs({ theme }: ProgramsProps) {
  const [activeTab, setActiveTab] = useState<
    "overview" | "updates" | "installed" | "drivers"
  >("overview");
  const [programs, setPrograms] = useState<InstalledProgram[]>(
    () => installedProgramsCache ?? []
  );
  const [icons, setIcons] = useState<Record<string, string>>(
    () => programIconsCache
  );
  const [loadingInstalled, setLoadingInstalled] = useState(
    !installedProgramsCache
  );
  const [query, setQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [recentOnly, setRecentOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortBy>("name");
  const [selectedProgram, setSelectedProgram] =
    useState<InstalledProgram | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [updates, setUpdates] = useState<WingetUpdateItem[]>(
    () => wingetUpdatesCache ?? []
  );
  const [selectedUpdateIds, setSelectedUpdateIds] = useState<Set<string>>(
    new Set()
  );
  const [hasCheckedUpdates, setHasCheckedUpdates] = useState(
    wingetUpdatesCache !== null
  );
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{
    current: number;
    total: number;
    name: string;
  } | null>(null);
  const [updateSuccess, setUpdateSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadIconsForList = useCallback(async (list: InstalledProgram[]) => {
    const missing = Array.from(
      new Set(
        list
          .map((p) => p.iconPath)
          .filter((p) => p && !programIconsCache[p])
      )
    );
    if (missing.length === 0) return;

    try {
      const extracted = await invoke<Record<string, string>>(
        "get_program_icons",
        { paths: missing }
      );
      programIconsCache = { ...programIconsCache, ...extracted };
      setIcons(programIconsCache);
    } catch {
      // fallback to initials silently
    }
  }, []);

  const loadInstalled = useCallback(
    async (force = false) => {
      if (!force && installedProgramsCache) {
        setPrograms(installedProgramsCache);
        setLoadingInstalled(false);
        loadIconsForList(installedProgramsCache);
        return;
      }
      setLoadingInstalled(true);
      setError(null);
      try {
        const list = await invoke<InstalledProgram[]>(
          "list_installed_programs"
        );
        installedProgramsCache = list;
        setPrograms(list);
        loadIconsForList(list);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Não foi possível carregar os programas instalados."
        );
      } finally {
        setLoadingInstalled(false);
      }
    },
    [loadIconsForList]
  );

  const handleCheckUpdates = useCallback(async () => {
    setCheckingUpdates(true);
    setError(null);
    setUpdateSuccess(null);
    try {
      const list = await invoke<WingetUpdateItem[]>("check_winget_updates");
      wingetUpdatesCache = list;
      setUpdates(list);
      setSelectedUpdateIds(new Set(list.map((u) => u.id)));
      setHasCheckedUpdates(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Erro ao verificar atualizações no Winget."
      );
    } finally {
      setCheckingUpdates(false);
    }
  }, []);

  useEffect(() => {
    if (!installedProgramsCache) {
      loadInstalled(false);
    } else {
      loadIconsForList(installedProgramsCache);
    }
    if (!wingetUpdatesCache) {
      handleCheckUpdates();
    } else if (selectedUpdateIds.size === 0 && wingetUpdatesCache.length > 0) {
      setSelectedUpdateIds(new Set(wingetUpdatesCache.map((u) => u.id)));
    }
  }, [loadInstalled, loadIconsForList, handleCheckUpdates]);

  const stats = useMemo(() => {
    let systemCount = 0;
    let userCount = 0;
    let recentCount = 0;
    let latestName = "";
    let latestMs = 0;
    const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;

    for (const p of programs) {
      if (p.scope === "Sistema") systemCount++;
      else userCount++;
      const dt = parseInstallDateMs(p.installDate);
      if (dt !== null) {
        if (dt >= cutoffMs) recentCount++;
        if (dt > latestMs) {
          latestMs = dt;
          latestName = p.name;
        }
      }
    }
    return {
      total: programs.length,
      systemCount,
      userCount,
      recentCount,
      latestName,
    };
  }, [programs]);

  const filteredPrograms = useMemo(() => {
    const q = query.trim().toLowerCase();
    const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const list = programs.filter((p) => {
      if (scopeFilter !== "all" && p.scope !== scopeFilter) return false;
      if (recentOnly) {
        const dt = parseInstallDateMs(p.installDate);
        if (dt === null || dt < cutoffMs) return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.publisher.toLowerCase().includes(q) ||
        p.version.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === "size") return b.estimatedSizeKb - a.estimatedSizeKb;
      if (sortBy === "date") return b.installDate.localeCompare(a.installDate);
      return a.name.localeCompare(b.name, "pt-BR");
    });
  }, [programs, query, scopeFilter, recentOnly, sortBy]);

  const [leftoversTarget, setLeftoversTarget] = useState<{
    name: string;
    publisher?: string;
  } | null>(null);

  const handleUninstall = async (program: InstalledProgram) => {
    setError(null);
    try {
      await invoke("uninstall_program", {
        uninstallString: program.uninstallString,
      });
      setLeftoversTarget({
        name: program.name,
        publisher: program.publisher,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível iniciar o desinstalador."
      );
    }
  };

  const handleRevealPath = async (path: string) => {
    if (!path) return;
    try {
      await invoke("reveal_in_explorer", { path });
    } catch {
      // ignore if path cannot be revealed
    }
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleOpenUpdatesModal = () => {
    setUpdatesOpen(true);
    if (!hasCheckedUpdates && !checkingUpdates) {
      handleCheckUpdates();
    } else if (selectedUpdateIds.size === 0 && updates.length > 0) {
      setSelectedUpdateIds(new Set(updates.map((u) => u.id)));
    }
  };

  const toggleUpdateSelection = (id: string) => {
    setSelectedUpdateIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllUpdates = () => {
    if (selectedUpdateIds.size === updates.length) {
      setSelectedUpdateIds(new Set());
    } else {
      setSelectedUpdateIds(new Set(updates.map((u) => u.id)));
    }
  };

  const handleUpgrade = async (pkg: WingetUpdateItem) => {
    setUpdatingId(pkg.id);
    setError(null);
    setUpdateSuccess(null);
    try {
      const msg = await invoke<string>("upgrade_winget_package", {
        packageId: pkg.id,
      });
      setUpdateSuccess(msg);
      setUpdates((prev) => {
        const next = prev.filter((item) => item.id !== pkg.id);
        wingetUpdatesCache = next;
        return next;
      });
      setSelectedUpdateIds((prev) => {
        const next = new Set(prev);
        next.delete(pkg.id);
        return next;
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Falha ao atualizar o programa."
      );
    } finally {
      setUpdatingId(null);
    }
  };

  const handleUpgradeBatch = async (targets: WingetUpdateItem[]) => {
    if (targets.length === 0) return;
    setError(null);
    setUpdateSuccess(null);
    let successCount = 0;
    const failedNames: string[] = [];

    for (let i = 0; i < targets.length; i++) {
      const pkg = targets[i];
      setUpdatingId(pkg.id);
      setBatchProgress({
        current: i + 1,
        total: targets.length,
        name: pkg.name,
      });
      try {
        await invoke<string>("upgrade_winget_package", {
          packageId: pkg.id,
        });
        successCount++;
        setUpdates((prev) => {
          const next = prev.filter((item) => item.id !== pkg.id);
          wingetUpdatesCache = next;
          return next;
        });
        setSelectedUpdateIds((prev) => {
          const next = new Set(prev);
          next.delete(pkg.id);
          return next;
        });
      } catch {
        failedNames.push(pkg.name);
      }
    }

    setUpdatingId(null);
    setBatchProgress(null);

    if (successCount > 0) {
      setUpdateSuccess(
        `${successCount} programa(s) atualizado(s) com sucesso${
          failedNames.length > 0
            ? ` • ${failedNames.length} não puderam ser atualizados automaticamente.`
            : "."
        }`
      );
    } else if (failedNames.length > 0) {
      setError(
        `Não foi possível atualizar: ${failedNames.join(", ")}. Alguns instaladores exigem fechamento prévio do aplicativo.`
      );
    }
  };

  const systemPct =
    stats.total > 0 ? Math.round((stats.systemCount / stats.total) * 100) : 0;

  return (
    <div className="space-y-5 pb-6">
      {/* Header — WR UpApps compacto com abas sublinhadas */}
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border-subtle)]">
        <div className="flex min-w-0 flex-wrap items-center gap-3 pb-2.5">
          <ModuleWhaleEmblem module="programs" theme={theme} />
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
              WR UpApps
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Atualizações estáveis, programas instalados e drivers oficiais (WHQL).
            </p>
          </div>
        </div>

        <nav className="flex flex-wrap items-center gap-4">
          {(
            [
              { id: "overview", label: "Visão Geral", icon: LayoutGrid },
              { id: "updates", label: "Atualizações", icon: ArrowUpCircle },
              { id: "installed", label: "Instalados", icon: Package },
              { id: "drivers", label: "Drivers", icon: Cpu },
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
                {t.id === "updates" && updates.length > 0 && (
                  <span className="rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                    {updates.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {activeTab === "drivers" ? (
        <WrDriversPanel />
      ) : (
        <>
      {activeTab === "overview" && (
        <>
          {/* Faixa única de resumo V3 com ícones */}
          <section className="wr-glass-card grid grid-cols-1 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-2xl sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
            <div className="flex items-center gap-3 px-4 py-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#22c55e]/15 text-[var(--accent-green-text)]">
                <ArrowUpCircle className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-[var(--text-muted)]">
                  Atualizações
                </p>
                <p
                  className={`text-sm font-bold tabular-nums ${
                    hasCheckedUpdates && updates.length > 0
                      ? "text-[var(--status-warning)]"
                      : "text-[var(--text-primary)]"
                  }`}
                >
                  {checkingUpdates
                    ? "Verificando..."
                    : hasCheckedUpdates
                      ? updates.length === 0
                        ? "Tudo em dia"
                        : `${updates.length} pendente(s)`
                      : "Não verificado"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 px-4 py-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-purple-500/15 text-[var(--accent-purple-text)]">
                <Package className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-[var(--text-muted)]">
                  Instalados
                </p>
                <p className="text-sm font-bold text-[var(--text-primary)] tabular-nums">
                  {stats.total} programas
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 px-4 py-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
                <Cpu className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-[var(--text-muted)]">
                  Drivers (WHQL)
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab("drivers")}
                  className="cursor-pointer text-left text-sm font-bold text-[var(--accent-green-text)] hover:underline"
                >
                  Verificar →
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3 px-4 py-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                <Trash2 className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-[var(--text-muted)]">
                  Desinstalação
                </p>
                <p className="text-sm font-bold text-[var(--text-primary)]">
                  Sobras ativas
                </p>
              </div>
            </div>
          </section>

          {/* Painel único completo com ações rápidas e prévias */}
          <section className="wr-glass-card rounded-2xl p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
              <div className="flex items-center gap-2">
                <ArrowUpCircle className="h-4 w-4 text-[var(--accent-green-text)]" />
                <h3 className="text-xs font-bold text-[var(--text-primary)]">
                  Central WR UpApps
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("updates");
                    handleOpenUpdatesModal();
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#22c55e] px-3 py-1.5 text-[11.5px] font-semibold text-slate-950 hover:bg-[#4ade80]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Verificar Atualizações
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("drivers")}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
                >
                  <Cpu className="h-3.5 w-3.5 text-sky-400" />
                  Drivers
                </button>
              </div>
            </div>

            <div className="divide-y divide-[var(--border-subtle)]/60">
              {hasCheckedUpdates && updates.length > 0 ? (
                updates.slice(0, 5).map((u) => (
                  <div
                    key={u.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#22c55e]/15 text-[var(--accent-green-text)]">
                        <ArrowUpCircle className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="break-words text-[13px] font-semibold leading-snug text-[var(--text-primary)]">
                          {u.name}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                          {u.currentVersion} →{" "}
                          <span className="font-semibold text-[var(--accent-green-text)]">
                            {u.availableVersion}
                          </span>
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab("updates")}
                      className="shrink-0 cursor-pointer rounded-lg border border-[#22c55e]/30 bg-[#22c55e]/12 px-3 py-1.5 text-[11.5px] font-semibold text-[var(--accent-green-text)] hover:bg-[#22c55e]/20"
                    >
                      Atualizar
                    </button>
                  </div>
                ))
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#22c55e]/15 text-[var(--accent-green-text)]">
                      <CheckCircle2 className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                        {hasCheckedUpdates
                          ? "Todos os programas verificados estão atualizados"
                          : "Pronto para verificar atualizações via Winget"}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {stats.systemCount} de sistema • {stats.userCount} de usuário
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("installed")}
                    className="shrink-0 cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
                  >
                    Ver Instalados ({stats.total})
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-2.5 pb-1">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
                    <Cpu className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                      Drivers Oficiais (Vídeo, Rede, Áudio e Chipset)
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Acompanhe versões críticas com assinatura WHQL
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("drivers")}
                  className="shrink-0 cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
                >
                  Abrir
                </button>
              </div>
            </div>
          </section>
        </>
      )}

      {activeTab === "updates" && (
        <section className="wr-glass-card space-y-3 rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Atualizações Disponíveis (Winget)
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Apenas pacotes oficiais e versões estáveis. Clique em atualizar para abrir o instalador seguro.
              </p>
            </div>
            <button
              type="button"
              onClick={handleOpenUpdatesModal}
              disabled={checkingUpdates}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#22c55e] px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-50"
            >
              {checkingUpdates ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {hasCheckedUpdates ? "Verificar novamente" : "Verificar agora"}
            </button>
          </div>

          {!hasCheckedUpdates ? (
            <p className="rounded-xl bg-[var(--bg-subtle)] px-4 py-4 text-center text-xs text-[var(--text-muted)]">
              Clique em <strong>Verificar agora</strong> para buscar atualizações disponíveis neste PC.
            </p>
          ) : updates.length === 0 ? (
            <p className="rounded-xl bg-[#22c55e]/12 px-4 py-4 text-center text-xs font-semibold text-[var(--accent-green-text)]">
              Todos os seus programas verificados estão atualizados!
            </p>
          ) : (
            <div className="space-y-2">
              {updates.map((u) => (
                <div
                  key={u.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-semibold leading-snug text-[var(--text-primary)]">
                      {u.name}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      {u.currentVersion} →{" "}
                      <span className="font-semibold text-[var(--accent-green-text)]">
                        {u.availableVersion}
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleOpenUpdatesModal}
                    className="cursor-pointer rounded-xl bg-[#22c55e] px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-[#4ade80]"
                  >
                    Atualizar
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === "installed" && (
        <>
      {/* Overview Strip */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="wr-glass-card flex min-w-0 flex-col justify-between gap-3 rounded-2xl p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Programas Instalados
            </span>
            <Package className="h-[18px] w-[18px] shrink-0 text-[var(--accent-green-text)]" />
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold tracking-tight text-[var(--text-primary)] tabular-nums">
                {stats.total}
              </span>
              <span className="truncate text-xs text-[var(--text-muted)] tabular-nums">
                {stats.systemCount} sistema • {stats.userCount} usuário
              </span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                className="h-full rounded-full bg-[#22c55e] transition-all duration-500"
                style={{ width: `${systemPct}%` }}
              />
            </div>
          </div>
        </div>

        <div
          className={`wr-glass-card flex min-w-0 flex-col justify-between gap-3 rounded-2xl p-4 transition-colors ${
            recentOnly ? "border-purple-500/45 bg-purple-500/10" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Instalações Recentes
            </span>
            <Calendar className="h-[18px] w-[18px] shrink-0 text-[var(--accent-purple-text)]" />
          </div>
          <div className="flex items-end justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-baseline gap-1.5">
                <span className="text-3xl font-bold tracking-tight text-[var(--text-primary)] tabular-nums">
                  {stats.recentCount}
                </span>
                <span className="text-xs text-[var(--text-muted)]">
                  em 30 dias
                </span>
              </div>
              <p
                className="mt-1 truncate text-xs text-[var(--text-muted)]"
                title={stats.latestName}
              >
                {stats.latestName
                  ? `Último: ${stats.latestName}`
                  : "Nenhuma data recente"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setRecentOnly((prev) => {
                  const next = !prev;
                  if (next) setSortBy("date");
                  return next;
                });
              }}
              className={`shrink-0 cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                recentOnly
                  ? "bg-purple-600 text-white hover:bg-purple-500"
                  : "bg-purple-500/15 text-[var(--accent-purple-text)] hover:bg-purple-500/25"
              }`}
            >
              {recentOnly ? "Ver todos" : "Filtrar"}
            </button>
          </div>
        </div>

        {(() => {
          const hasUpdates = hasCheckedUpdates && updates.length > 0;
          const isAllUpToDate = hasCheckedUpdates && updates.length === 0;

          const cardTheme = hasUpdates
            ? "border-amber-400/45 bg-amber-500/10"
            : isAllUpToDate
              ? "border-[#22c55e]/40 bg-[#22c55e]/10"
              : "";

          const iconColor = hasUpdates
            ? "text-[var(--status-warning)]"
            : "text-[var(--accent-green-text)]";

          const countColor = hasUpdates
            ? "text-[var(--status-warning)]"
            : isAllUpToDate
              ? "text-[var(--accent-green-text)]"
              : "text-[var(--text-primary)]";

          const btnClass = hasUpdates
            ? "bg-amber-400 text-slate-950 hover:bg-amber-300"
            : "bg-[#22c55e] text-slate-950 hover:bg-[#4ade80]";

          return (
            <div
              className={`wr-glass-card flex min-w-0 flex-col justify-between gap-3 rounded-2xl p-4 transition-colors ${cardTheme}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  Atualizações Winget
                </span>
                {checkingUpdates ? (
                  <Loader2
                    className={`h-[18px] w-[18px] shrink-0 animate-spin ${iconColor}`}
                  />
                ) : (
                  <ArrowUpCircle
                    className={`h-[18px] w-[18px] shrink-0 ${iconColor}`}
                  />
                )}
              </div>
              <div className="flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <span
                    className={`text-3xl font-bold tracking-tight tabular-nums ${countColor}`}
                  >
                    {hasCheckedUpdates ? updates.length : "—"}
                  </span>
                  <p className="mt-1 truncate text-xs text-[var(--text-muted)]">
                    {checkingUpdates
                      ? "Verificando pacotes..."
                      : hasUpdates
                        ? "Pacotes com nova versão"
                        : isAllUpToDate
                          ? "Tudo atualizado"
                          : "Aguardando verificação"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenUpdatesModal}
                  className={`shrink-0 cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${btnClass}`}
                >
                  Atualizar
                </button>
              </div>
            </div>
          );
        })()}
      </section>

      {error && (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs text-[var(--status-danger)]">
          {error}
        </div>
      )}

      {updateSuccess && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-xs text-[var(--status-success)]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--status-success)]" />
          <span>{updateSuccess}</span>
        </div>
      )}

      <div className="space-y-4">
        {/* Toolbar */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar por nome, fabricante ou versão..."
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

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-1 items-center rounded-xl bg-[var(--bg-subtle)] p-1 sm:flex-none">
                {(
                  [
                    { id: "all", label: "Todos", count: stats.total },
                    {
                      id: "Sistema",
                      label: "Sistema",
                      count: stats.systemCount,
                    },
                    { id: "Usuário", label: "Usuário", count: stats.userCount },
                  ] as const
                ).map((opt) => {
                  const active = scopeFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setScopeFilter(opt.id)}
                      className={`flex-1 cursor-pointer whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors sm:flex-none ${
                        active
                          ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {opt.label}
                      <span className="ml-1 text-[10px] text-[var(--text-muted)] tabular-nums">
                        {opt.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortBy)}
                aria-label="Ordenar programas"
                className="cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] focus:outline-none"
              >
                <option value="name">Ordem: A–Z</option>
                <option value="size">Maior tamanho</option>
                <option value="date">Mais recentes</option>
              </select>

              <button
                type="button"
                onClick={() => loadInstalled(true)}
                disabled={loadingInstalled}
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-card-hover)] disabled:opacity-50 sm:flex-none"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    loadingInstalled ? "animate-spin" : ""
                  }`}
                />
                Atualizar
              </button>
            </div>
          </div>

          {/* Installed List */}
          <div className="wr-glass-card overflow-hidden rounded-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Package className="h-4 w-4 text-[var(--accent-green-text)]" />
                <h3 className="text-xs font-semibold tracking-wider text-[var(--text-primary)] uppercase">
                  Aplicativos Registrados
                </h3>
              </div>
              <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)] tabular-nums">
                {filteredPrograms.length} exibidos
              </span>
            </div>

            {loadingInstalled && programs.length === 0 ? (
              <div className="p-6">
                <WhaleLoader
                  label="Carregando programas instalados..."
                  sublabel="Consultando aplicativos registrados no Windows."
                />
              </div>
            ) : filteredPrograms.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <Package className="mx-auto h-8 w-8 text-[var(--text-muted)] opacity-60" />
                <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">
                  Nenhum programa encontrado
                </p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Ajuste a busca ou os filtros para ver outros aplicativos.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {filteredPrograms.map((prog) => {
                  const iconSrc = prog.iconPath ? icons[prog.iconPath] : null;
                  const initial = (prog.name.trim()[0] || "P").toUpperCase();
                  const isSystem = prog.scope === "Sistema";

                  return (
                    <div
                      key={prog.id}
                      className="flex items-center justify-between gap-3 px-5 py-3 transition-colors hover:bg-[var(--bg-subtle)]"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedProgram(prog)}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 text-left"
                      >
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--bg-subtle)]">
                          {iconSrc ? (
                            <img
                              src={iconSrc}
                              alt=""
                              className="h-6 w-6 object-contain"
                            />
                          ) : (
                            <span className="text-xs font-semibold text-[var(--accent-purple-text)]">
                              {initial}
                            </span>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className="break-words text-sm font-medium leading-snug text-[var(--text-primary)]"
                              title={prog.name}
                            >
                              {prog.name}
                            </span>
                            {prog.version && (
                              <span className="hidden shrink-0 rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] sm:inline-block">
                                v{prog.version}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                            {isSystem ? (
                              <Shield className="h-3 w-3 shrink-0 text-[var(--accent-purple-text)]" />
                            ) : (
                              <User className="h-3 w-3 shrink-0 text-[var(--accent-green-text)]" />
                            )}
                            <span className="break-words">{prog.publisher}</span>
                            {prog.estimatedSizeKb > 0 && (
                              <span className="shrink-0 tabular-nums">
                                • {formatBytes(prog.estimatedSizeKb * 1024)}
                              </span>
                            )}
                            {prog.installDate && (
                              <span className="hidden shrink-0 items-center gap-1 md:inline-flex">
                                • {formatInstallDate(prog.installDate)}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedProgram(prog)}
                          title="Ver informações do programa"
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
                        >
                          <Info className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
                          <span className="hidden sm:inline">Informações</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleUninstall(prog)}
                          title="Desinstalar programa"
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-[var(--status-danger)] transition-colors hover:bg-rose-500/20"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span className="hidden md:inline">Desinstalar</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        </>
      )}

      {/* Updates Transparent Glass Pop-up Modal */}
      {updatesOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-md"
          onClick={() => {
            if (!batchProgress && updatingId === null) setUpdatesOpen(false);
          }}
        >
          <div
            className="wr-glass-card flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-purple-500/35"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-purple-500/15 text-[var(--accent-purple-text)]">
                  <ArrowUpCircle className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="break-words text-base font-semibold leading-snug text-[var(--text-primary)]">
                    Atualizações de Programas (Winget)
                  </h3>
                  <p className="break-words text-xs leading-snug text-[var(--text-muted)]">
                    {hasCheckedUpdates
                      ? updates.length > 0
                        ? `${updates.length} pacote(s) com atualização disponível`
                        : "Todos os pacotes verificados estão atualizados"
                      : "Verificando versões no repositório oficial da Microsoft"}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={checkingUpdates || updatingId !== null}
                  onClick={handleCheckUpdates}
                  title="Verificar novamente"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      checkingUpdates ? "animate-spin" : ""
                    }`}
                  />
                  <span className="hidden sm:inline">Reverificar</span>
                </button>

                {!batchProgress && updatingId === null && (
                  <button
                    type="button"
                    onClick={() => setUpdatesOpen(false)}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                    aria-label="Fechar"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              {error && (
                <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs text-[var(--status-danger)]">
                  {error}
                </div>
              )}

              {updateSuccess && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-xs text-[var(--status-success)]">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--status-success)]" />
                  <span>{updateSuccess}</span>
                </div>
              )}

              {checkingUpdates ? (
                <div className="py-4">
                  <WhaleLoader
                    label="Verificando atualizações via Winget..."
                    sublabel="Comparando versões instaladas com o repositório oficial."
                  />
                </div>
              ) : batchProgress ? (
                <div className="py-4">
                  <WhaleLoader
                    label={`Atualizando ${batchProgress.current} de ${batchProgress.total}...`}
                    sublabel={`Instalando nova versão de ${batchProgress.name}. Aguarde...`}
                  />
                </div>
              ) : hasCheckedUpdates && updates.length === 0 ? (
                <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-8 text-center text-xs text-[var(--status-success)]">
                  Todos os seus programas compatíveis com o Winget já estão na
                  versão mais recente!
                </div>
              ) : (
                <>
                  {updates.length > 0 && (
                    <div className="flex items-center justify-between gap-2 pb-1">
                      <button
                        type="button"
                        onClick={toggleSelectAllUpdates}
                        className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        {selectedUpdateIds.size === updates.length ? (
                          <CheckSquare className="h-4 w-4 text-[var(--accent-green-text)]" />
                        ) : (
                          <Square className="h-4 w-4 text-[var(--text-muted)]" />
                        )}
                        {selectedUpdateIds.size === updates.length
                          ? "Desmarcar todos"
                          : "Selecionar todos"}
                      </button>
                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        {selectedUpdateIds.size} de {updates.length}{" "}
                        selecionado(s)
                      </span>
                    </div>
                  )}

                  <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
                    {updates.map((pkg) => {
                      const isUpdating = updatingId === pkg.id;
                      const isSelected = selectedUpdateIds.has(pkg.id);

                      return (
                        <div
                          key={pkg.id}
                          className="flex flex-col justify-between gap-3 px-4 py-3 sm:flex-row sm:items-center"
                        >
                          <div className="flex min-w-0 flex-1 items-start gap-3">
                            <button
                              type="button"
                              disabled={updatingId !== null}
                              onClick={() => toggleUpdateSelection(pkg.id)}
                              className="mt-0.5 shrink-0 cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-50"
                              aria-label={`Selecionar ${pkg.name}`}
                            >
                              {isSelected ? (
                                <CheckSquare className="h-4 w-4 text-[var(--accent-green-text)]" />
                              ) : (
                                <Square className="h-4 w-4" />
                              )}
                            </button>

                            <div className="min-w-0 flex-1">
                              <p
                                className="break-words text-sm font-medium leading-snug text-[var(--text-primary)]"
                                title={pkg.name}
                              >
                                {pkg.name}
                              </p>
                              <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                                <span>{pkg.id}</span> •{" "}
                                <span className="text-[var(--text-secondary)]">
                                  {pkg.currentVersion}
                                </span>{" "}
                                &rarr;{" "}
                                <span className="font-semibold text-[var(--status-success)]">
                                  {pkg.availableVersion}
                                </span>
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={updatingId !== null}
                            onClick={() => handleUpgrade(pkg)}
                            className="inline-flex w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-[var(--status-success)] ring-1 ring-emerald-500/25 hover:bg-emerald-500/25 disabled:opacity-50 sm:w-auto"
                          >
                            {isUpdating ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <ArrowUpCircle className="h-3.5 w-3.5" />
                            )}
                            {isUpdating ? "Atualizando..." : "Atualizar"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex flex-col-reverse gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                disabled={batchProgress !== null || updatingId !== null}
                onClick={() => setUpdatesOpen(false)}
                className="w-full cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] disabled:opacity-50 sm:w-auto"
              >
                Fechar
              </button>

              {updates.length > 0 && !checkingUpdates && !batchProgress && (
                <div className="flex flex-col-reverse gap-2 sm:flex-row">
                  <button
                    type="button"
                    disabled={
                      selectedUpdateIds.size === 0 || updatingId !== null
                    }
                    onClick={() =>
                      handleUpgradeBatch(
                        updates.filter((u) => selectedUpdateIds.has(u.id))
                      )
                    }
                    className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-purple-500/40 bg-purple-500/15 px-4 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-purple-500/25 disabled:opacity-45 sm:w-auto"
                  >
                    Atualizar Selecionados ({selectedUpdateIds.size})
                  </button>
                  <button
                    type="button"
                    disabled={updatingId !== null}
                    onClick={() => handleUpgradeBatch(updates)}
                    className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#22c55e] px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-50 sm:w-auto"
                  >
                    <ArrowUpCircle className="h-3.5 w-3.5" />
                    Atualizar Tudo ({updates.length})
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Program Details Transparent Glass Modal */}
      {selectedProgram && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-md"
          onClick={() => setSelectedProgram(null)}
        >
          <div
            className="wr-glass-card flex max-h-[86vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-purple-500/35"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--bg-subtle)]">
                  {selectedProgram.iconPath &&
                  icons[selectedProgram.iconPath] ? (
                    <img
                      src={icons[selectedProgram.iconPath]}
                      alt=""
                      className="h-7 w-7 object-contain"
                    />
                  ) : (
                    <span className="text-sm font-bold text-[var(--accent-purple-text)]">
                      {(selectedProgram.name.trim()[0] || "P").toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <h3
                    className="truncate text-base font-semibold text-[var(--text-primary)]"
                    title={selectedProgram.name}
                  >
                    {selectedProgram.name}
                  </h3>
                  <p className="break-words text-xs leading-snug text-[var(--text-muted)]">
                    {selectedProgram.publisher || "Fabricante não informado"}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedProgram(null)}
                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                aria-label="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4">
                <div className="flex items-center justify-between gap-4 py-2.5 text-xs">
                  <span className="text-[var(--text-muted)]">Versão</span>
                  <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                    {selectedProgram.version || "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5 text-xs">
                  <span className="text-[var(--text-muted)]">Escopo</span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                    {selectedProgram.scope === "Sistema" ? (
                      <Shield className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
                    ) : (
                      <User className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
                    )}
                    {selectedProgram.scope}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5 text-xs">
                  <span className="text-[var(--text-muted)]">
                    Data de Instalação
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)] tabular-nums">
                    <Calendar className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    {formatInstallDate(selectedProgram.installDate)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5 text-xs">
                  <span className="text-[var(--text-muted)]">
                    Tamanho Estimado
                  </span>
                  <span className="font-semibold text-[var(--accent-green-text)] tabular-nums">
                    {selectedProgram.estimatedSizeKb > 0
                      ? formatBytes(selectedProgram.estimatedSizeKb * 1024)
                      : "Não informado"}
                  </span>
                </div>
              </div>

              {selectedProgram.iconPath && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                      Caminho do Executável / Ícone
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText("path", selectedProgram.iconPath)
                      }
                      className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-[var(--accent-purple-text)] hover:underline"
                    >
                      {copiedField === "path" ? (
                        <>
                          <Check className="h-3 w-3" />
                          Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copiar
                        </>
                      )}
                    </button>
                  </div>
                  <p className="break-all rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 font-mono text-[11px] text-[var(--text-secondary)]">
                    {selectedProgram.iconPath}
                  </p>
                </div>
              )}

              {selectedProgram.uninstallString && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                      Comando de Desinstalação
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText(
                          "uninstall",
                          selectedProgram.uninstallString
                        )
                      }
                      className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-[var(--accent-purple-text)] hover:underline"
                    >
                      {copiedField === "uninstall" ? (
                        <>
                          <Check className="h-3 w-3" />
                          Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copiar
                        </>
                      )}
                    </button>
                  </div>
                  <p className="break-all rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 font-mono text-[11px] text-[var(--text-secondary)]">
                    {selectedProgram.uninstallString}
                  </p>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex flex-col-reverse gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5 sm:flex-row sm:justify-between">
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => setSelectedProgram(null)}
                  className="w-full cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] sm:w-auto"
                >
                  Fechar
                </button>
                {selectedProgram.iconPath && (
                  <button
                    type="button"
                    onClick={() => handleRevealPath(selectedProgram.iconPath)}
                    className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] sm:w-auto"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
                    Abrir local
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  const target = selectedProgram;
                  setSelectedProgram(null);
                  handleUninstall(target);
                }}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-rose-500/15 px-4 py-2 text-xs font-semibold text-[var(--status-danger)] ring-1 ring-rose-500/30 hover:bg-rose-500/25 sm:w-auto"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Desinstalar
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
      {leftoversTarget && (
        <UninstallLeftoversModal
          programName={leftoversTarget.name}
          publisher={leftoversTarget.publisher}
          onClose={() => setLeftoversTarget(null)}
        />
      )}
    </div>
  );
}
