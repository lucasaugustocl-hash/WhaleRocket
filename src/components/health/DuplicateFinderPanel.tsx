import { invoke } from "@tauri-apps/api/core";
import {
  Copy,
  FolderOpen,
  Loader2,
  Search,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { formatBytes } from "../../types/system";

interface DuplicateGroup {
  hash: string;
  sizeBytes: number;
  paths: string[];
  wastedBytes: number;
}

interface DuplicateScanResult {
  folder: string;
  scannedFiles: number;
  groups: DuplicateGroup[];
  totalWastedBytes: number;
}

const SCOPES = [
  { id: "downloads", label: "Downloads" },
  { id: "documents", label: "Documentos" },
  { id: "pictures", label: "Imagens" },
] as const;

export function DuplicateFinderPanel() {
  const [scope, setScope] = useState<(typeof SCOPES)[number]["id"]>("downloads");
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<DuplicateScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const handleScan = async () => {
    setScanning(true);
    setError(null);
    try {
      const res = await invoke<DuplicateScanResult>("find_duplicate_files", {
        scope,
      });
      setResult(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao procurar duplicados."
      );
    } finally {
      setScanning(false);
    }
  };

  const handleDelete = async (path: string) => {
    setDeleting(path);
    setError(null);
    try {
      await invoke("delete_large_file", { path });
      setResult((prev) => {
        if (!prev) return prev;
        const groups = prev.groups
          .map((g) => {
            const paths = g.paths.filter((p) => p !== path);
            return {
              ...g,
              paths,
              wastedBytes: paths.length > 1 ? g.sizeBytes * (paths.length - 1) : 0,
            };
          })
          .filter((g) => g.paths.length > 1);
        return {
          ...prev,
          groups,
          totalWastedBytes: groups.reduce((acc, g) => acc + g.wastedBytes, 0),
        };
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Não foi possível remover o arquivo."
      );
    } finally {
      setDeleting(null);
    }
  };

  return (
    <section className="wr-glass-card rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
            <Copy className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs font-bold text-[var(--text-primary)]">
              Localizador de Arquivos Duplicados (SHA256)
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              Compara conteúdo real — nada é apagado sem sua escolha.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[11px]">
            {SCOPES.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setScope(s.id)}
                className={`cursor-pointer rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  scope === s.id
                    ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleScan()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#22c55e] px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-50"
          >
            {scanning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
            Procurar
          </button>
        </div>
      </div>

      {error && (
        <p className="mt-3 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </p>
      )}

      {result && (
        <div className="mt-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>
              {result.scannedFiles} arquivo(s) analisado(s) em{" "}
              <strong className="text-[var(--text-primary)]">
                {result.folder}
              </strong>
            </span>
            <span className="font-semibold text-[var(--accent-green-text)]">
              {result.groups.length === 0
                ? "Nenhum duplicado encontrado"
                : `${result.groups.length} grupo(s) • ${formatBytes(result.totalWastedBytes)} recuperáveis`}
            </span>
          </div>

          {result.groups.slice(0, 8).map((g) => (
            <div
              key={`${g.hash}-${g.sizeBytes}`}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs"
            >
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-mono text-[var(--text-muted)]">
                  SHA256 {g.hash.slice(0, 12)}…
                </span>
                <span className="font-semibold text-amber-400">
                  {formatBytes(g.sizeBytes)} cada • {g.paths.length} cópias
                </span>
              </div>
              <div className="divide-y divide-[var(--border-subtle)]/60">
                {g.paths.map((p, idx) => (
                  <div
                    key={p}
                    className="flex items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0"
                  >
                    <span className="min-w-0 flex-1 break-words text-[11.5px] text-[var(--text-primary)]">
                      {idx === 0 && (
                        <span className="mr-1.5 rounded bg-[#22c55e]/15 px-1.5 py-0.5 text-[9.5px] font-bold text-[var(--accent-green-text)]">
                          Original
                        </span>
                      )}
                      {p}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        title="Mostrar na pasta"
                        onClick={() => void invoke("reveal_in_explorer", { path: p })}
                        className="cursor-pointer rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </button>
                      {idx > 0 && (
                        <button
                          type="button"
                          title="Excluir cópia"
                          disabled={deleting === p}
                          onClick={() => void handleDelete(p)}
                          className="cursor-pointer rounded-md p-1 text-rose-400 hover:bg-rose-500/15 disabled:opacity-50"
                        >
                          {deleting === p ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
