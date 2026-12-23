import { invoke } from "@tauri-apps/api/core";
import { History, RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import type { CofreBackupInfo, CofreHealthReport } from "../../types/cofre";

interface Props {
  onRestored?: () => void;
}

export function CofreHealthPanel({ onRestored }: Props) {
  const [health, setHealth] = useState<CofreHealthReport | null>(null);
  const [backups, setBackups] = useState<CofreBackupInfo[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const loadAll = () => {
    invoke<CofreHealthReport>("cofre_health_report")
      .then(setHealth)
      .catch(() => {});
    invoke<CofreBackupInfo[]>("cofre_list_backups")
      .then((list) => setBackups(Array.isArray(list) ? list : []))
      .catch(() => {});
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleRestore = async (path: string) => {
    try {
      await invoke("cofre_import_backup", { path });
      setMsg("Backup restaurado. O cofre foi bloqueado por segurança.");
      onRestored?.();
    } catch {
      setMsg("Não foi possível restaurar este backup.");
    }
  };

  return (
    <div className="space-y-3">
      {health && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {health.score >= 80 ? (
                <ShieldCheck className="h-4 w-4 text-[var(--accent-green-text)]" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-amber-400" />
              )}
              <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                Saúde do Cofre
              </h4>
            </div>
            <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-xs font-bold text-[var(--accent-green-text)]">
              Nota {health.score}/100
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
            <div className="rounded-lg bg-[var(--bg-subtle)] p-2">
              <p className="text-sm font-bold text-[var(--text-primary)]">
                {health.weakCount}
              </p>
              <p className="text-[10px] text-[var(--text-muted)]">Fracas</p>
            </div>
            <div className="rounded-lg bg-[var(--bg-subtle)] p-2">
              <p className="text-sm font-bold text-[var(--text-primary)]">
                {health.reusedCount}
              </p>
              <p className="text-[10px] text-[var(--text-muted)]">Reutilizadas</p>
            </div>
            <div className="rounded-lg bg-[var(--bg-subtle)] p-2">
              <p className="text-sm font-bold text-[var(--text-primary)]">
                {health.oldCount}
              </p>
              <p className="text-[10px] text-[var(--text-muted)]">+180 dias</p>
            </div>
            <div className="rounded-lg bg-[var(--bg-subtle)] p-2">
              <p className="text-sm font-bold text-[var(--text-primary)]">
                {health.emptyCount}
              </p>
              <p className="text-[10px] text-[var(--text-muted)]">Sem senha</p>
            </div>
          </div>

          {health.issues.length > 0 && (
            <div className="mt-2.5 max-h-36 space-y-1 overflow-y-auto">
              {health.issues.slice(0, 8).map((it) => (
                <div
                  key={it.id}
                  className="flex items-center justify-between rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px]"
                >
                  <span className="break-words font-medium leading-snug text-[var(--text-primary)]">
                    {it.title}
                  </span>
                  <span className="shrink-0 text-amber-300">{it.reason}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
        <div className="mb-2 flex items-center gap-2">
          <History className="h-4 w-4 text-[var(--text-secondary)]" />
          <h4 className="text-sm font-semibold text-[var(--text-primary)]">
            Backups Automáticos Locais (últimos 5)
          </h4>
        </div>
        {msg && (
          <p className="mb-2 text-xs font-medium text-[var(--accent-green-text)]">
            {msg}
          </p>
        )}
        {backups.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            As cópias criptografadas aparecem automaticamente assim que você alterar o cofre.
          </p>
        ) : (
          <div className="space-y-1.5">
            {backups.map((b) => (
              <div
                key={b.path}
                className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-subtle)] px-3 py-2 text-xs"
              >
                <span className="truncate text-[var(--text-secondary)]">
                  {new Date(b.createdAtMs).toLocaleString("pt-BR")} •{" "}
                  {Math.max(1, Math.round(b.sizeBytes / 1024))} KB
                </span>
                <button
                  type="button"
                  onClick={() => void handleRestore(b.path)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[var(--bg-card-hover)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[#22c55e]/20 hover:text-[var(--accent-green-text)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Restaurar
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
