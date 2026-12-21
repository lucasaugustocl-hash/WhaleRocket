import { invoke } from "@tauri-apps/api/core";
import { FolderSearch, Loader2, Trash2, X } from "lucide-react";
import { useState } from "react";

interface UninstallLeftover {
  path: string;
  label: string;
  sizeBytes: number;
}

interface Props {
  programName: string;
  publisher?: string;
  onClose: () => void;
}

function formatSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function UninstallLeftoversModal({
  programName,
  publisher,
  onClose,
}: Props) {
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [items, setItems] = useState<UninstallLeftover[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [resultMsg, setResultMsg] = useState<string | null>(null);

  const scan = async () => {
    setScanning(true);
    setResultMsg(null);
    try {
      const res = await invoke<UninstallLeftover[]>("find_uninstall_leftovers", {
        appName: programName,
        publisher: publisher || null,
      });
      const list = Array.isArray(res) ? res : [];
      setItems(list);
      const nextSel: Record<string, boolean> = {};
      for (const it of list) nextSel[it.path] = false;
      setSelected(nextSel);
      setScanned(true);
    } catch {
      setResultMsg("Não foi possível procurar sobras.");
    } finally {
      setScanning(false);
    }
  };

  const removeSelected = async () => {
    const paths = Object.entries(selected)
      .filter(([, checked]) => checked)
      .map(([p]) => p);
    if (paths.length === 0) return;
    try {
      const count = await invoke<number>("remove_uninstall_leftovers", { paths });
      setItems((prev) => prev.filter((it) => !paths.includes(it.path)));
      setSelected({});
      setResultMsg(`${count} pasta(s) removida(s) com segurança.`);
    } catch {
      setResultMsg("Não foi possível remover as pastas selecionadas.");
    }
  };

  const selectedCount = Object.values(selected).filter(Boolean).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
      <div className="wr-glass-card w-full max-w-lg rounded-2xl border border-[var(--border-strong)] p-5 shadow-2xl">
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Sobras após desinstalar: {programName}
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Quando o desinstalador terminar, clique em procurar para revisar pastas residuais em AppData e ProgramData. Nada é apagado sem você marcar.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {resultMsg && (
          <p className="mb-3 rounded-xl bg-[#22c55e]/15 px-3 py-2 text-xs font-semibold text-[var(--accent-green-text)]">
            {resultMsg}
          </p>
        )}

        {!scanned ? (
          <button
            type="button"
            onClick={() => void scan()}
            disabled={scanning}
            className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#22c55e] px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-60"
          >
            {scanning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FolderSearch className="h-4 w-4" />
            )}
            {scanning ? "Procurando sobras..." : "Procurar sobras agora"}
          </button>
        ) : items.length === 0 ? (
          <p className="rounded-xl bg-[var(--bg-subtle)] px-3.5 py-3 text-center text-xs text-[var(--text-muted)]">
            Nenhuma pasta residual encontrada para {programName}.
          </p>
        ) : (
          <div className="space-y-2">
            <div className="max-h-56 space-y-1.5 overflow-y-auto">
              {items.map((it) => (
                <label
                  key={it.path}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={Boolean(selected[it.path])}
                      onChange={(e) =>
                        setSelected((prev) => ({
                          ...prev,
                          [it.path]: e.target.checked,
                        }))
                      }
                    />
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {it.label}
                    </span>
                  </div>
                  <span className="shrink-0 text-[var(--text-muted)]">
                    {formatSize(it.sizeBytes)}
                  </span>
                </label>
              ))}
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)]"
              >
                Fechar
              </button>
              <button
                type="button"
                disabled={selectedCount === 0}
                onClick={() => void removeSelected()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-rose-500/85 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-45"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remover ({selectedCount})
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
