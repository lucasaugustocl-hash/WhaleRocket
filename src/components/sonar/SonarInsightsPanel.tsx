import { invoke } from "@tauri-apps/api/core";
import { Activity, AlertTriangle, HardDrive, RefreshCw } from "lucide-react";
import { useState } from "react";

interface CrashEventItem {
  timeCreated: string;
  eventId: number;
  source: string;
  category: string;
  summary: string;
  suggestion: string;
}

interface HealthSnapshot {
  dayKey: string;
  timestampSecs: number;
  ramUsedPct: number;
  diskFreePct: number;
  processCount: number;
  score: number;
}

interface DiskFolderUsage {
  name: string;
  path: string;
  sizeBytes: number;
  percent: number;
}

function formatGb(bytes: number): string {
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(0)} MB`;
}

export function SonarInsightsPanel() {
  const [tab, setTab] = useState<"crashes" | "timeline" | "disk">("crashes");
  const [crashes, setCrashes] = useState<CrashEventItem[]>([]);
  const [timeline, setTimeline] = useState<HealthSnapshot[]>([]);
  const [folders, setFolders] = useState<DiskFolderUsage[]>([]);
  const [loading, setLoading] = useState(false);

  const loadCrashes = async () => {
    setLoading(true);
    try {
      const res = await invoke<CrashEventItem[]>("get_windows_crash_report", {
        limit: 12,
      });
      setCrashes(Array.isArray(res) ? res : []);
    } catch {
      setCrashes([]);
    } finally {
      setLoading(false);
    }
  };

  const loadTimeline = async () => {
    setLoading(true);
    try {
      const res = await invoke<HealthSnapshot[]>("get_health_timeline", {
        days: 30,
      });
      setTimeline(Array.isArray(res) ? res : []);
    } catch {
      setTimeline([]);
    } finally {
      setLoading(false);
    }
  };

  const loadDisk = async () => {
    setLoading(true);
    try {
      const res = await invoke<DiskFolderUsage[]>("scan_disk_usage", {
        rootPath: null,
      });
      setFolders(Array.isArray(res) ? res : []);
    } catch {
      setFolders([]);
    } finally {
      setLoading(false);
    }
  };

  const handleAnalyze = () => {
    if (tab === "crashes") void loadCrashes();
    else if (tab === "timeline") void loadTimeline();
    else void loadDisk();
  };

  return (
    <section className="wr-glass-card rounded-2xl p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "crashes" as const, label: "Quedas & Erros", icon: AlertTriangle },
            { id: "timeline" as const, label: "Histórico (30d)", icon: Activity },
            { id: "disk" as const, label: "Espaço em Disco", icon: HardDrive },
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-[#22c55e] text-slate-950"
                    : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleAnalyze}
          disabled={loading}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {loading ? "Analisando..." : "Analisar"}
        </button>
      </div>

      {tab === "crashes" && (
        <div className="space-y-2">
          {crashes.length === 0 ? (
            <p className="rounded-xl bg-[var(--bg-subtle)] px-3.5 py-3 text-xs text-[var(--text-muted)]">
              Clique em <strong>Analisar</strong> para consultar quedas, telas azuis e travamentos recentes do Windows.
            </p>
          ) : (
            crashes.map((c, idx) => (
              <div
                key={`${c.eventId}-${idx}`}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-300">
                    {c.category} (ID {c.eventId})
                  </span>
                  <span className="text-[10.5px] text-[var(--text-muted)]">
                    {c.timeCreated}
                  </span>
                </div>
                <p className="mt-1 text-[11.5px] text-[var(--text-secondary)]">
                  {c.summary}
                </p>
                <p className="mt-1 text-[10.5px] text-[var(--accent-green-text)]">
                  Dica: {c.suggestion}
                </p>
              </div>
            ))
          )}
        </div>
      )}

      {tab === "timeline" && (
        <div>
          {timeline.length === 0 ? (
            <p className="rounded-xl bg-[var(--bg-subtle)] px-3.5 py-3 text-xs text-[var(--text-muted)]">
              Clique em <strong>Analisar</strong> para carregar sua linha do tempo de saúde dos últimos 30 dias.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {timeline.slice(-10).map((s) => (
                <div
                  key={s.dayKey}
                  className="rounded-xl bg-[var(--bg-subtle)] p-2.5 text-center"
                >
                  <p className="text-lg font-bold text-[var(--accent-green-text)]">
                    {s.score}
                  </p>
                  <p className="text-[10px] text-[var(--text-muted)]">
                    RAM {Math.round(s.ramUsedPct)}% • Disco {Math.round(s.diskFreePct)}%
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "disk" && (
        <div className="space-y-1.5">
          {folders.length === 0 ? (
            <p className="rounded-xl bg-[var(--bg-subtle)] px-3.5 py-3 text-xs text-[var(--text-muted)]">
              Clique em <strong>Analisar</strong> para ver as pastas que mais ocupam espaço na sua pasta de usuário.
            </p>
          ) : (
            folders.map((f) => (
              <div key={f.path} className="rounded-xl bg-[var(--bg-subtle)] px-3 py-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="truncate font-semibold text-[var(--text-primary)]">
                    {f.name}
                  </span>
                  <span className="shrink-0 text-[var(--text-muted)]">
                    {formatGb(f.sizeBytes)} ({f.percent}%)
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/25">
                  <div
                    className="h-full rounded-full bg-[#22c55e]"
                    style={{ width: `${Math.min(100, Math.max(2, f.percent))}%` }}
                  />
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}
