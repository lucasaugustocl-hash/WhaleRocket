import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  Clipboard,
  Code2,
  Copy,
  CornerDownLeft,
  Download,
  FileText,
  Image as ImageIcon,
  Link2,
  Palette,
  Pencil,
  Pin,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

interface ClipboardEntry {
  id: string;
  text: string;
  pinned: boolean;
  createdAtEpochMs: number;
  kind?: "text" | "image";
  imagePath?: string | null;
  imageMime?: string | null;
}

type ClipFilter = "all" | "pinned" | "images" | "links" | "colors" | "code";
type ClipKind = "image" | "link" | "color" | "code" | "text";

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_COLOR_RE =
  /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i;
const URL_RE = /^https?:\/\/\S+$/i;

function detectClipKind(entry: ClipboardEntry): ClipKind {
  if (entry.kind === "image") return "image";
  const s = entry.text.trim();
  if (!s) return "text";
  if (URL_RE.test(s)) return "link";
  if (HEX_COLOR_RE.test(s) || RGB_COLOR_RE.test(s)) return "color";
  if (
    (s.startsWith("{") && s.endsWith("}")) ||
    (s.startsWith("[") && s.endsWith("]")) ||
    /(^|\s)(SELECT|INSERT|UPDATE|DELETE|const |let |function |import |export |class |def |fn |npm |git |docker |curl )/i.test(
      s
    ) ||
    (s.includes("\n") && /[{}();=>]/.test(s))
  ) {
    return "code";
  }
  return "text";
}

function formatRelativeTime(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 10) return "agora";
  if (diffSec < 60) return `há ${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h}h`;
  const d = Math.floor(h / 24);
  if (d === 1) return "ontem";
  return `há ${d}d`;
}

function previewText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

function expandDynamicVars(raw: string): string {
  if (!raw.includes("{{")) return raw;
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = String(now.getFullYear());
  const hh = String(now.getHours()).padStart(2, "0");
  const min = String(now.getMinutes()).padStart(2, "0");
  const dia = now.toLocaleDateString("pt-BR", { weekday: "long" });
  return raw
    .replace(/\{\{data\}\}/gi, `${dd}/${mm}/${yyyy}`)
    .replace(/\{\{data_iso\}\}/gi, `${yyyy}-${mm}-${dd}`)
    .replace(/\{\{hora\}\}/gi, `${hh}:${min}`)
    .replace(/\{\{dia\}\}/gi, dia);
}

const FILTER_OPTIONS: { id: ClipFilter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "pinned", label: "Fixados" },
  { id: "images", label: "Imagens" },
  { id: "links", label: "Links" },
  { id: "colors", label: "Cores" },
  { id: "code", label: "Código" },
];

export function WrPaletteWindow() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ClipFilter>("all");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [clipHistory, setClipHistory] = useState<ClipboardEntry[]>([]);
  const [imgCache, setImgCache] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<HTMLTextAreaElement>(null);
  const fileImportRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);

  const applySavedTheme = (syncNative = false) => {
    try {
      const theme = localStorage.getItem("wr_theme") || "dark";
      const glassMode = localStorage.getItem("wr_glass_mode") || "balanced";
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.glass = glassMode;
      if (syncNative) {
        invoke("set_window_theme", { theme, glassMode }).catch(() => {});
      }
    } catch {
      document.documentElement.dataset.theme = "dark";
      document.documentElement.dataset.glass = "balanced";
    }
  };

  const refreshClipboard = () => {
    invoke<ClipboardEntry[]>("get_clipboard_history")
      .then((list) => setClipHistory(Array.isArray(list) ? list : []))
      .catch(() => {});
  };

  useEffect(() => {
    applySavedTheme(true);
    refreshClipboard();
    window.setTimeout(() => inputRef.current?.focus(), 40);

    const unlistenOpen = listen("wr-palette-opened", () => {
      setQuery("");
      setSelectedIdx(0);
      setCopiedId(null);
      setEditingId(null);
      setConfirmClear(false);
      setFeedback(null);
      applySavedTheme(true);
      refreshClipboard();
      window.setTimeout(() => inputRef.current?.focus(), 30);
    });

    const unlistenTheme = listen<{ theme: string; glassMode?: string }>(
      "wr-theme-changed",
      (ev) => {
        if (ev.payload?.theme) {
          document.documentElement.dataset.theme = ev.payload.theme;
        }
        if (ev.payload?.glassMode) {
          document.documentElement.dataset.glass = ev.payload.glassMode;
        }
      }
    );

    return () => {
      unlistenOpen.then((fn) => fn());
      unlistenTheme.then((fn) => fn());
    };
  }, []);

  // Load thumbnails lazily for visible image entries
  useEffect(() => {
    for (const entry of clipHistory) {
      if (entry.kind === "image" && !imgCache[entry.id]) {
        invoke<string>("read_clipboard_image_data_url", { id: entry.id })
          .then((url) => {
            if (url) {
              setImgCache((prev) => ({ ...prev, [entry.id]: url }));
            }
          })
          .catch(() => {});
      }
    }
  }, [clipHistory, imgCache]);

  const hidePalette = () => {
    setConfirmClear(false);
    setEditingId(null);
    invoke("hide_wr_palette").catch(() => {});
  };

  const enriched = useMemo(() => {
    const sorted = [...clipHistory].sort((a, b) => {
      if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
      return (b.createdAtEpochMs || 0) - (a.createdAtEpochMs || 0);
    });
    return sorted.map((entry) => ({
      ...entry,
      detectedKind: detectClipKind(entry),
      preview: previewText(entry.text),
    }));
  }, [clipHistory]);

  const counts = useMemo(
    () => ({
      all: enriched.length,
      pinned: enriched.filter((e) => e.pinned).length,
      images: enriched.filter((e) => e.detectedKind === "image").length,
      links: enriched.filter((e) => e.detectedKind === "link").length,
      colors: enriched.filter((e) => e.detectedKind === "color").length,
      code: enriched.filter((e) => e.detectedKind === "code").length,
      unpinned: enriched.filter((e) => !e.pinned).length,
    }),
    [enriched]
  );

  const filteredClips = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enriched.filter((entry) => {
      if (filter === "pinned" && !entry.pinned) return false;
      if (filter === "images" && entry.detectedKind !== "image") return false;
      if (filter === "links" && entry.detectedKind !== "link") return false;
      if (filter === "colors" && entry.detectedKind !== "color") return false;
      if (filter === "code" && entry.detectedKind !== "code") return false;
      if (!q) return true;
      return entry.text.toLowerCase().includes(q);
    });
  }, [enriched, filter, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query, filter]);

  useEffect(() => {
    const el = itemRefs.current[selectedIdx];
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [selectedIdx]);

  const selectedClip = filteredClips[selectedIdx] ?? null;

  const showToast = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 1650);
  };

  const handlePasteClip = async (entry: ClipboardEntry) => {
    try {
      await invoke("paste_clipboard_entry", {
        text: entry.kind === "image" ? null : entry.text,
        imageId: entry.kind === "image" ? entry.id : null,
      });
    } catch {
      await handleCopyClip(entry, true);
    }
  };

  const handleCopyClip = async (
    entry: ClipboardEntry,
    closeAfter = false,
    e?: React.MouseEvent
  ) => {
    if (e) e.stopPropagation();
    try {
      if (entry.kind === "image") {
        await invoke("copy_clipboard_image", { id: entry.id });
      } else {
        await invoke("copy_clipboard_entry", { text: expandDynamicVars(entry.text) });
      }
    } catch {
      if (entry.kind !== "image") {
        try {
          await navigator.clipboard.writeText(expandDynamicVars(entry.text));
        } catch {
          showToast("Não foi possível copiar.");
          return;
        }
      } else {
        showToast("Não foi possível copiar a imagem.");
        return;
      }
    }
    setCopiedId(entry.id);
    if (closeAfter) {
      showToast("Copiado!");
      window.setTimeout(() => hidePalette(), 260);
    } else {
      showToast("Copiado!");
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === entry.id ? null : cur));
      }, 1400);
    }
  };

  const handlePinClip = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    try {
      const updated = await invoke<ClipboardEntry[]>(
        "toggle_pin_clipboard_entry",
        { id }
      );
      if (Array.isArray(updated)) setClipHistory(updated);
    } catch {
      // ignore
    }
  };

  const handleStartEdit = (e: React.MouseEvent, entry: ClipboardEntry) => {
    e.stopPropagation();
    if (entry.kind === "image") return;
    setEditingId(entry.id);
    setEditingText(entry.text);
    window.setTimeout(() => editRef.current?.focus(), 20);
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    const clean = editingText.trim();
    if (!clean) {
      setEditingId(null);
      return;
    }
    try {
      const updated = await invoke<ClipboardEntry[]>(
        "update_clipboard_entry_text",
        { id: editingId, text: clean }
      );
      if (Array.isArray(updated)) {
        setClipHistory(updated);
        showToast("Snippet atualizado!");
      }
    } catch {
      // ignore
    } finally {
      setEditingId(null);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  };

  const handleAddPinnedFromQuery = async () => {
    const text = query.trim();
    if (!text) return;
    try {
      const updated = await invoke<ClipboardEntry[]>("add_pinned_snippet", {
        text,
      });
      if (Array.isArray(updated)) {
        setClipHistory(updated);
        setQuery("");
        showToast("Fixado na área de transferência!");
      }
    } catch {
      // ignore
    }
  };

  const handleDeleteClip = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    try {
      const updated = await invoke<ClipboardEntry[]>("delete_clipboard_entry", {
        id,
      });
      if (Array.isArray(updated)) setClipHistory(updated);
    } catch {
      // ignore
    }
  };

  const handleClearUnpinned = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 3200);
      return;
    }
    setConfirmClear(false);
    try {
      const updated = await invoke<ClipboardEntry[]>("clear_unpinned_clipboard");
      if (Array.isArray(updated)) {
        setClipHistory(updated);
        showToast("Itens não fixados removidos.");
      }
    } catch {
      // ignore
    }
  };

  const handleExportPinned = async () => {
    try {
      const json = await invoke<string>("export_pinned_snippets");
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "whalerocket-snippets.json";
      a.click();
      URL.revokeObjectURL(url);
      showToast("Snippets exportados!");
    } catch {
      showToast("Nenhum snippet para exportar.");
    }
  };

  const handleImportPinnedFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const json = await file.text();
      const updated = await invoke<ClipboardEntry[]>("import_pinned_snippets", {
        json,
      });
      if (Array.isArray(updated)) {
        setClipHistory(updated);
        showToast("Snippets importados!");
      }
    } catch {
      showToast("Arquivo inválido para importação.");
    }
  };

  const renderKindIcon = (entry: ClipboardEntry, kind: ClipKind) => {
    if (kind === "image") {
      const url = imgCache[entry.id];
      if (url) {
        return (
          <img
            src={url}
            alt="Prévia"
            className="h-7 w-7 rounded-md object-cover"
          />
        );
      }
      return <ImageIcon className="h-4 w-4 shrink-0 text-fuchsia-400" />;
    }
    if (kind === "color") {
      return (
        <span
          className="h-4 w-4 shrink-0 rounded-md border border-white/25 shadow-inner"
          style={{ backgroundColor: entry.text.trim() }}
          title={entry.text.trim()}
        />
      );
    }
    if (kind === "link") {
      return <Link2 className="h-4 w-4 shrink-0 text-sky-400" />;
    }
    if (kind === "code") {
      return <Code2 className="h-4 w-4 shrink-0 text-amber-400" />;
    }
    return <FileText className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />;
  };

  const kindLabel = (kind: ClipKind) => {
    if (kind === "image") return "Imagem";
    if (kind === "color") return "Cor";
    if (kind === "link") return "Link";
    if (kind === "code") return "Código";
    return "Texto";
  };

  const selectedLineCount = selectedClip
    ? selectedClip.text.split(/\r?\n/).length
    : 0;

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-2xl select-none"
      style={{
        backdropFilter: "blur(24px)",
        WebkitBackdropFilter: "blur(24px)",
      }}
      onKeyDown={(e) => {
        if (editingId) {
          if (e.key === "Escape") {
            e.preventDefault();
            setEditingId(null);
            window.setTimeout(() => inputRef.current?.focus(), 20);
          } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void handleSaveEdit();
          }
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          hidePalette();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          setSelectedIdx((prev) =>
            filteredClips.length ? (prev + 1) % filteredClips.length : 0
          );
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setSelectedIdx((prev) =>
            filteredClips.length
              ? (prev - 1 + filteredClips.length) % filteredClips.length
              : 0
          );
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (selectedClip) {
            void handlePasteClip(selectedClip);
          } else if (query.trim()) {
            void handleAddPinnedFromQuery();
          }
        } else if ((e.ctrlKey || e.metaKey) && /^[1-9]$/.test(e.key)) {
          const targetIdx = Number(e.key) - 1;
          const target = filteredClips[targetIdx];
          if (target) {
            e.preventDefault();
            void handlePasteClip(target);
          }
        }
      }}
    >
      <input
        ref={fileImportRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => void handleImportPinnedFile(e)}
      />

      {/* Header: Search Bar */}
      <div className="border-b border-[var(--border-subtle)] px-4 pt-3 pb-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-[var(--accent-green-text)]">
            <Clipboard className="h-4 w-4" />
          </div>
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar na área de transferência ou digitar snippet..."
            className="w-full bg-transparent text-[13.5px] font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
            autoFocus
          />
          {query && (
            <button
              type="button"
              onClick={() => void handleAddPinnedFromQuery()}
              title="Salvar e fixar este texto"
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[#22c55e]/20 px-2 py-1 text-[11px] font-semibold text-[var(--accent-green-text)] transition-colors hover:bg-[#22c55e]/30"
            >
              <Plus className="h-3 w-3" />
              Fixar
            </button>
          )}
          <button
            type="button"
            onClick={hidePalette}
            title="Fechar (Esc)"
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Quick Command Bar Strip (Ambientes, RAM, Awake, Restauração) */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2">
          <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Ações
          </span>
          {(
            [
              {
                label: "Gamer",
                cmd: "apply_environment_mode",
                args: { mode: "gamer" },
                ok: "Modo Gamer ativado.",
              },
              {
                label: "Equilibrado",
                cmd: "apply_environment_mode",
                args: { mode: "balanced" },
                ok: "Modo Equilibrado ativado.",
              },
              {
                label: "Economia",
                cmd: "apply_environment_mode",
                args: { mode: "eco" },
                ok: "Modo Economia ativado.",
              },
              {
                label: "Liberar RAM",
                cmd: "clean_ram",
                args: undefined,
                ok: "Memória RAM liberada.",
              },
              {
                label: "Awake 1h",
                cmd: "set_awake_mode",
                args: { enabled: true, durationMinutes: 60, keepScreenOn: true },
                ok: "Awake ligado por 1h.",
              },
              {
                label: "Ponto Rest.",
                cmd: "create_restore_point",
                args: undefined,
                ok: "Ponto de restauração criado.",
              },
            ] as const
          ).map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={() => {
                invoke(a.cmd, a.args)
                  .then(() => setFeedback(a.ok))
                  .catch((err) =>
                    setFeedback(
                      err instanceof Error ? err.message : "Falha ao executar ação."
                    )
                  );
              }}
              className="cursor-pointer rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--text-secondary)] transition-colors hover:border-[#22c55e]/45 hover:bg-[#22c55e]/15 hover:text-[var(--text-primary)]"
            >
              {a.label}
            </button>
          ))}
        </div>

        {/* Filter Pills + Export/Import + Clear */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.id;
              const count = counts[opt.id];
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilter(opt.id)}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-all ${
                    active
                      ? "bg-[#22c55e] text-slate-950 shadow-sm"
                      : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {opt.id === "colors" && <Palette className="h-2.5 w-2.5" />}
                  {opt.label}
                  <span className={active ? "opacity-75" : "opacity-55"}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {counts.pinned > 0 && (
              <button
                type="button"
                onClick={() => void handleExportPinned()}
                title="Exportar snippets fixados (JSON)"
                className="cursor-pointer rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => fileImportRef.current?.click()}
              title="Importar snippets fixados (JSON)"
              className="cursor-pointer rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <Upload className="h-3.5 w-3.5" />
            </button>
            {counts.unpinned > 0 && (
              <button
                type="button"
                onClick={() => void handleClearUnpinned()}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
                  confirmClear
                    ? "bg-rose-500/25 text-rose-300"
                    : "text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-300"
                }`}
              >
                <Trash2 className="h-3 w-3" />
                {confirmClear ? "Confirmar?" : "Limpar"}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div className="mx-3 mt-2 rounded-xl bg-[#22c55e]/18 px-3 py-1.5 text-center text-[11.5px] font-semibold text-[var(--accent-green-text)]">
          {feedback}
        </div>
      )}

      {/* Clipboard List */}
      <div className="flex-1 space-y-1 overflow-y-auto px-2.5 py-2">
        {filteredClips.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center text-[var(--text-muted)]">
            <Clipboard className="mb-2 h-7 w-7 opacity-45" />
            <p className="text-xs font-semibold text-[var(--text-secondary)]">
              {query.trim()
                ? `Nenhum item encontrado para "${query}"`
                : filter === "all"
                ? "Sua área de transferência está vazia"
                : "Nenhum item neste filtro"}
            </p>
            <p className="mt-1 text-[11px] opacity-80">
              {query.trim()
                ? "Pressione Enter para salvar e fixar esse texto como snippet."
                : "Copie qualquer texto, link, código ou imagem (Ctrl+C) e ele aparecerá aqui."}
            </p>
          </div>
        ) : (
          filteredClips.map((entry, idx) => {
            const active = idx === selectedIdx;
            const isCopied = copiedId === entry.id;
            const isEditing = editingId === entry.id;
            const relTime = formatRelativeTime(entry.createdAtEpochMs);
            return (
              <div
                key={entry.id}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => {
                  if (!isEditing) void handlePasteClip(entry);
                }}
                className={`group flex w-full cursor-pointer flex-col gap-2 rounded-xl border px-3 py-2 text-left transition-all ${
                  active
                    ? "border-[#22c55e]/45 bg-[var(--bg-card-active)]"
                    : "border-transparent bg-transparent hover:bg-[var(--bg-subtle)]"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--bg-subtle)]">
                    {renderKindIcon(entry, entry.detectedKind)}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                      {entry.preview || entry.text}
                    </p>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                      {entry.pinned && (
                        <span className="font-semibold text-amber-400">
                          Fixado •
                        </span>
                      )}
                      <span>{kindLabel(entry.detectedKind)}</span>
                      {entry.detectedKind !== "image" && (
                        <>
                          <span>•</span>
                          <span>{entry.text.length} car.</span>
                        </>
                      )}
                      {relTime && (
                        <>
                          <span>•</span>
                          <span>{relTime}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {idx < 9 && (
                      <span className="hidden rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[var(--text-muted)] sm:inline">
                        ^{idx + 1}
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={(e) => void handleCopyClip(entry, false, e)}
                      title="Apenas copiar (sem fechar)"
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                        isCopied
                          ? "bg-[#22c55e]/25 text-[var(--accent-green-text)]"
                          : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[#22c55e]/20 hover:text-[var(--accent-green-text)]"
                      }`}
                    >
                      {isCopied ? (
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

                    {entry.detectedKind !== "image" && (
                      <button
                        type="button"
                        onClick={(e) => handleStartEdit(e, entry)}
                        title="Editar texto"
                        className="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={(e) => void handlePinClip(e, entry.id)}
                      title={entry.pinned ? "Desafixar" : "Fixar"}
                      className={`cursor-pointer rounded-lg p-1.5 transition-colors ${
                        entry.pinned
                          ? "bg-amber-400/20 text-amber-400"
                          : "text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={(e) => void handleDeleteClip(e, entry.id)}
                      title="Remover"
                      className="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {isEditing && (
                  <div
                    className="space-y-1.5 pt-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <textarea
                      ref={editRef}
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      rows={3}
                      className="w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-2 font-mono text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[#22c55e]/60"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(null);
                          window.setTimeout(() => inputRef.current?.focus(), 20);
                        }}
                        className="cursor-pointer rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)]"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveEdit()}
                        className="cursor-pointer rounded-lg bg-[#22c55e] px-2.5 py-1 text-[10.5px] font-semibold text-slate-950 hover:bg-[#4ade80]"
                      >
                        Salvar (Ctrl+↵)
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Selected Item Preview */}
      {selectedClip && !editingId && (
        <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Prévia • {kindLabel(selectedClip.detectedKind)}
              {selectedClip.detectedKind !== "image" &&
                ` • ${selectedLineCount} ${
                  selectedLineCount === 1 ? "linha" : "linhas"
                }`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handlePasteClip(selectedClip)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[#22c55e]/20 px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent-green-text)] transition-colors hover:bg-[#22c55e]/30"
              >
                <CornerDownLeft className="h-3 w-3" />
                Colar direto
              </button>
              <button
                type="button"
                onClick={() => void handleCopyClip(selectedClip, false)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)]"
              >
                <Copy className="h-3 w-3" />
                Copiar
              </button>
            </div>
          </div>

          {selectedClip.detectedKind === "image" ? (
            imgCache[selectedClip.id] ? (
              <img
                src={imgCache[selectedClip.id]}
                alt="Prévia da imagem"
                className="max-h-20 rounded-lg border border-[var(--border-subtle)] object-contain"
              />
            ) : (
              <p className="text-[11px] text-[var(--text-muted)]">
                Carregando prévia da imagem...
              </p>
            )
          ) : (
            <pre className="max-h-16 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-snug text-[var(--text-secondary)]">
              {selectedClip.text}
            </pre>
          )}
        </div>
      )}

      {/* Footer Hints */}
      <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-black/15 px-4 py-1.5 text-[10px] text-[var(--text-muted)]">
        <div className="flex items-center gap-3">
          <span>↑↓ Navegar</span>
          <span>↵ Colar direto</span>
          <span>Ctrl+1..9 Colar</span>
          <span>Esc Fechar</span>
        </div>
        <span className="font-semibold">WR Palette</span>
      </div>
    </div>
  );
}
