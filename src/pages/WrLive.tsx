import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUpRight,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Download,
  EyeOff,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Monitor,
  Pencil,
  RotateCcw,
  ScanText,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Video,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import whaleRocketLogo from "../assets/whale-rocket-logo.png";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import type { AppTheme } from "../components/Sidebar";
import { WhaleLoader } from "../components/WhaleLoader";
import type { OverlayCapturePayload } from "../components/WrLiveOverlayWindow";
import { formatBytes } from "../types/system";

type AnnotationTool = "arrow" | "rect" | "pen" | "pixelate";

interface AnnotationShape {
  tool: AnnotationTool;
  color: string;
  points: { x: number; y: number }[];
}

export interface LiveCaptureItem {
  id: string;
  kind: "photo" | "video";
  name: string;
  url: string;
  createdAt: string;
  width: number;
  height: number;
  sizeBytes: number;
  durationSec?: number;
  savedPath?: string;
}

let sessionCapturesCache: LiveCaptureItem[] = [];
let liveFolderSettingsCache: LiveFolderSettings | null = null;

export async function prefetchWrLiveData(): Promise<void> {
  await Promise.allSettled([
    invoke<LiveFolderSettings>("get_live_folder_settings")
      .then((f) => {
        liveFolderSettingsCache = f;
      })
      .catch(() => {}),
    invoke<PersistedCaptureItem[]>("list_recent_live_captures", { limit: 20 })
      .then((diskItems) => {
        if (!diskItems) return;
        sessionCapturesCache = diskItems
          .map((d) => ({
            id: `disk-${d.savedPath}`,
            kind: (d.kind === "video" ? "video" : "photo") as "photo" | "video",
            name: d.name,
            url: d.dataUrl,
            createdAt: formatCaptureTimestamp(d.modifiedEpochMs),
            width: d.width,
            height: d.height,
            sizeBytes: d.sizeBytes,
            savedPath: d.savedPath,
          }))
          .slice(0, 20);
      })
      .catch(() => {}),
  ]);
}

const ANNOTATION_COLORS = [
  { id: "green", hex: "#22c55e", label: "Verde" },
  { id: "purple", hex: "#a855f7", label: "Roxo" },
  { id: "rose", hex: "#f43f5e", label: "Vermelho" },
  { id: "amber", hex: "#facc15", label: "Amarelo" },
  { id: "white", hex: "#ffffff", label: "Branco" },
];

function formatDuration(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

interface LiveFolderSettings {
  photosDir: string;
  videosDir: string;
}

interface PersistedCaptureItem {
  kind: "photo" | "video";
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  savedPath: string;
  modifiedEpochMs: number;
}

function formatCaptureTimestamp(ms: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (sameDay) {
    return d.toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return d.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface WrLiveProps {
  theme: AppTheme;
  embedded?: boolean;
}

export function WrLive({ theme, embedded = false }: WrLiveProps) {
  const [folderSettings, setFolderSettings] =
    useState<LiveFolderSettings | null>(() => liveFolderSettingsCache);
  const [pickingFolder, setPickingFolder] = useState<"photo" | "video" | null>(
    null
  );
  const [launchingMode, setLaunchingMode] = useState<"photo" | "video" | null>(
    null
  );

  // Studio preferences (synced with Overlay window)
  const [defaultWatermark, setDefaultWatermark] = useState(() => {
    try {
      const raw = localStorage.getItem("whalerocket_live_watermark");
      return raw === null ? true : raw === "1";
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const sync = () => {
      try {
        const raw = localStorage.getItem("whalerocket_live_watermark");
        setDefaultWatermark(raw === null ? true : raw === "1");
      } catch {}
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  // OCR Modal state
  const [ocrResult, setOcrResult] = useState<{
    text: string;
    imageUrl: string;
    loading: boolean;
  } | null>(null);
  const [ocrCopied, setOcrCopied] = useState(false);

  // Session gallery & active modal item
  const [captures, setCaptures] = useState<LiveCaptureItem[]>(
    () => sessionCapturesCache
  );
  const [activeItem, setActiveItem] = useState<LiveCaptureItem | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const addCapture = useCallback((item: LiveCaptureItem) => {
    const key = item.savedPath?.toLowerCase();
    const filtered = key
      ? sessionCapturesCache.filter((c) => c.savedPath?.toLowerCase() !== key)
      : sessionCapturesCache;
    sessionCapturesCache = [item, ...filtered].slice(0, 20);
    setCaptures(sessionCapturesCache);
  }, []);

  const loadPersistedGallery = useCallback(async () => {
    try {
      const diskItems = await invoke<PersistedCaptureItem[]>(
        "list_recent_live_captures",
        { limit: 20 }
      );
      if (!diskItems) return;

      const mapped: LiveCaptureItem[] = diskItems.map((d) => ({
        id: `disk-${d.savedPath}`,
        kind: d.kind === "video" ? "video" : "photo",
        name: d.name,
        url: d.dataUrl,
        createdAt: formatCaptureTimestamp(d.modifiedEpochMs),
        width: d.width,
        height: d.height,
        sizeBytes: d.sizeBytes,
        savedPath: d.savedPath,
      }));

      // Preserve any already-loaded video dataUrls in memory
      const prevByPath = new Map(
        sessionCapturesCache
          .filter((c) => c.savedPath)
          .map((c) => [c.savedPath!.toLowerCase(), c])
      );
      const merged = mapped
        .map((m) => {
          const prev = m.savedPath
            ? prevByPath.get(m.savedPath.toLowerCase())
            : undefined;
          if (prev && !m.url && prev.url) {
            return {
              ...m,
              url: prev.url,
              width: m.width || prev.width,
              height: m.height || prev.height,
              durationSec: prev.durationSec,
            };
          }
          return m;
        })
        .slice(0, 20);

      sessionCapturesCache = merged;
      setCaptures(merged);
    } catch {
      // ignore disk read errors
    }
  }, []);

  const handleOpenGalleryItem = async (item: LiveCaptureItem) => {
    if (item.url) {
      setActiveItem(item);
      return;
    }
    if (!item.savedPath) return;
    try {
      const dataUrl = await invoke<string>("load_live_media_data_url", {
        path: item.savedPath,
      });
      const updated = { ...item, url: dataUrl };
      sessionCapturesCache = sessionCapturesCache.map((c) =>
        c.id === item.id ? updated : c
      );
      setCaptures(sessionCapturesCache);
      setActiveItem(updated);
    } catch {
      invoke("reveal_in_explorer", { path: item.savedPath }).catch(() => {});
    }
  };

  const removeCapture = (id: string) => {
    sessionCapturesCache = sessionCapturesCache.filter((c) => c.id !== id);
    setCaptures(sessionCapturesCache);
    if (activeItem?.id === id) setActiveItem(null);
  };

  const consumeOverlayPayload = useCallback(
    (p: OverlayCapturePayload) => {
      const now = new Date();
      const item: LiveCaptureItem = {
        id: `${p.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: p.kind === "video" ? "video" : "photo",
        name: p.name,
        url: p.dataUrl,
        createdAt: now.toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
        width: p.width,
        height: p.height,
        sizeBytes: p.sizeBytes,
        durationSec: p.durationSec,
        savedPath: p.savedPath,
      };
      addCapture(item);
    },
    [addCapture]
  );

  // Load folder settings & drain overlay captures on focus.
  // IMPORTANT: Never close the overlay or stop recording when leaving the WR Live tab!
  useEffect(() => {
    invoke<LiveFolderSettings>("get_live_folder_settings")
      .then((s) => setFolderSettings(s))
      .catch(() => {});

    loadPersistedGallery();

    const drainOverlayQueue = async () => {
      try {
        const list = await invoke<OverlayCapturePayload[]>(
          "take_pending_overlay_captures"
        );
        if (list && list.length > 0) {
          list.forEach(consumeOverlayPayload);
        }
      } catch {
        // ignore
      }
    };

    drainOverlayQueue();
    const pollQueue = window.setInterval(drainOverlayQueue, 1500);
    window.addEventListener("focus", drainOverlayQueue);

    return () => {
      clearInterval(pollQueue);
      window.removeEventListener("focus", drainOverlayQueue);
    };
  }, [consumeOverlayPayload, loadPersistedGallery]);

  const handleLaunchOverlay = async (mode: "photo" | "video") => {
    setError(null);
    setFeedback(null);
    setLaunchingMode(mode);
    try {
      await invoke("open_live_overlay", {
        initialMode: mode,
      });
    } catch (err) {
      setError(
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : "Erro ao abrir o Overlay WR Live."
      );
    } finally {
      setLaunchingMode(null);
    }
  };

  const handleOpenFolder = async (kind: "photo" | "video") => {
    setError(null);
    try {
      await invoke("open_live_folder", { kind });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Não foi possível abrir a pasta."
      );
    }
  };

  const handlePickFolder = async (kind: "photo" | "video") => {
    setError(null);
    setFeedback(null);
    setPickingFolder(kind);
    try {
      const updated = await invoke<LiveFolderSettings | null>(
        "pick_live_folder",
        { kind }
      );
      if (updated) {
        setFolderSettings(updated);
        loadPersistedGallery();
        setFeedback(
          kind === "video"
            ? `Pasta de vídeos atualizada para: ${updated.videosDir}`
            : `Pasta de fotos atualizada para: ${updated.photosDir}`
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível alterar a pasta de salvamento."
      );
    } finally {
      setPickingFolder(null);
    }
  };

  const runOcrOnDataUrl = useCallback(async (dataUrl: string) => {
    setOcrResult({ text: "", imageUrl: dataUrl, loading: true });
    setOcrCopied(false);
    try {
      const extracted = await invoke<string>("extract_text_ocr", {
        base64Png: dataUrl,
      });
      setOcrResult({
        text:
          extracted.trim() ||
          "Nenhum texto legível foi detectado na imagem.",
        imageUrl: dataUrl,
        loading: false,
      });
    } catch (err) {
      setOcrResult({
        text:
          err instanceof Error
            ? `Erro ao executar OCR: ${err.message}`
            : "Não foi possível extrair o texto.",
        imageUrl: dataUrl,
        loading: false,
      });
    }
  }, []);

  const handleSaveFile = async (
    id: string,
    filename: string,
    kind: "photo" | "video",
    sourceUrl: string
  ): Promise<string> => {
    const resp = await fetch(sourceUrl);
    const buf = await resp.arrayBuffer();
    const bytes = Array.from(new Uint8Array(buf));
    const savedPath = await invoke<string>("save_live_media", {
      filename,
      kind,
      bytes,
    });
    sessionCapturesCache = sessionCapturesCache.map((c) =>
      c.id === id
        ? {
            ...c,
            url: sourceUrl,
            sizeBytes: bytes.length,
            savedPath,
          }
        : c
    );
    setCaptures(sessionCapturesCache);
    return savedPath;
  };

  const handleCopyPhotoUrl = async (dataUrl: string, silent = false) => {
    if (!silent) {
      setError(null);
      setFeedback(null);
    }
    try {
      const resp = await fetch(dataUrl);
      const blob = await resp.blob();
      await navigator.clipboard.write([
        new ClipboardItem({ [blob.type || "image/png"]: blob }),
      ]);
      if (!silent) {
        setFeedback("Imagem copiada para a Área de Transferência!");
      }
    } catch {
      if (!silent) {
        setError(
          "Não foi possível copiar a imagem para a Área de Transferência."
        );
      } else {
        throw new Error(
          "Não foi possível copiar a imagem para a Área de Transferência."
        );
      }
    }
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Header (compact strip when embedded inside WR Gaming) */}
      {embedded ? (
        <div className="wr-glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Video className="h-4 w-4 text-purple-400" />
            <span className="text-sm font-bold text-[var(--text-primary)]">
              WR Live — Captura de Fotos, Vídeo MP4 & OCR
            </span>
          </div>
        </div>
      ) : (
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <ModuleWhaleEmblem module="live" theme={theme} />
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                WR Live
              </h2>
            </div>
          </div>
        </header>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs text-[var(--status-danger)]">
          {error}
        </div>
      )}

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-xs text-[var(--status-success)]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--status-success)]" />
          <span>{feedback}</span>
        </div>
      )}

      {/* 2 Clean Separate Overlay Launchers: Photo & Video */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Launcher 1: Photo & OCR Overlay */}
        <div className="wr-glass-card flex min-w-0 flex-col justify-between gap-4 rounded-2xl p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#22c55e]/15 text-[var(--accent-green-text)]">
                <Camera className="h-5 w-5" />
              </div>
              <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                Captura de Fotos & Texto (OCR)
              </h3>
            </div>
            <span className="shrink-0 rounded-md bg-[#22c55e]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-green-text)]">
              PNG
            </span>
          </div>

          {/* Photo destination folder config */}
          <div className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <span className="block text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                Pasta de destino das fotos
              </span>
              <p
                className="mt-0.5 truncate text-xs font-medium text-[var(--text-primary)]"
                title={folderSettings?.photosDir || "Carregando..."}
              >
                {folderSettings?.photosDir || "Carregando pasta..."}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={pickingFolder !== null}
                onClick={() => handlePickFolder("photo")}
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg bg-[var(--bg-card)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-card-hover)] disabled:opacity-50 sm:flex-none"
              >
                <Pencil className="h-3 w-3 text-[var(--accent-green-text)]" />
                {pickingFolder === "photo" ? "Escolhendo..." : "Alterar"}
              </button>
              <button
                type="button"
                onClick={() => handleOpenFolder("photo")}
                title="Abrir pasta de Fotos no Windows Explorer"
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg bg-[var(--bg-card)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)] sm:flex-none"
              >
                <FolderOpen className="h-3 w-3 text-[var(--accent-green-text)]" />
                Abrir
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={launchingMode !== null}
            onClick={() => handleLaunchOverlay("photo")}
            className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#22c55e] px-4 py-3 text-xs font-semibold text-slate-950 transition-colors hover:bg-[#4ade80] disabled:opacity-60"
          >
            <Camera className="h-4 w-4" />
            {launchingMode === "photo"
              ? "Abrindo Overlay..."
              : "Iniciar Overlay de Fotos"}
          </button>
        </div>

        {/* Launcher 2: Native FFmpeg MP4 Video Overlay */}
        <div className="wr-glass-card flex min-w-0 flex-col justify-between gap-4 rounded-2xl p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-purple-500/15 text-[var(--accent-purple-text)]">
                <Video className="h-5 w-5" />
              </div>
              <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                Gravação de Vídeo (.MP4)
              </h3>
            </div>
            <span className="shrink-0 rounded-md bg-purple-500/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-purple-text)]">
              MP4 H.264
            </span>
          </div>

          {/* Auto-save video folder config */}
          <div className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <span className="block text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                Pasta de destino dos vídeos
              </span>
              <p
                className="mt-0.5 truncate text-xs font-medium text-[var(--text-primary)]"
                title={folderSettings?.videosDir || "Carregando..."}
              >
                {folderSettings?.videosDir || "Carregando pasta..."}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={pickingFolder !== null}
                onClick={() => handlePickFolder("video")}
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg bg-[var(--bg-card)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-card-hover)] disabled:opacity-50 sm:flex-none"
              >
                <Pencil className="h-3 w-3 text-[var(--accent-purple-text)]" />
                {pickingFolder === "video" ? "Escolhendo..." : "Alterar"}
              </button>
              <button
                type="button"
                onClick={() => handleOpenFolder("video")}
                title="Abrir pasta de Vídeos no Windows Explorer"
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg bg-[var(--bg-card)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)] sm:flex-none"
              >
                <FolderOpen className="h-3 w-3 text-[var(--accent-purple-text)]" />
                Abrir
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={launchingMode !== null}
            onClick={() => handleLaunchOverlay("video")}
            className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-3 text-xs font-semibold text-white transition-colors hover:bg-purple-500 disabled:opacity-60"
          >
            <Video className="h-4 w-4" />
            {launchingMode === "video"
              ? "Abrindo Overlay..."
              : "Iniciar Overlay de Vídeo"}
          </button>
        </div>
      </section>

      {/* Session Gallery */}
      <section className="wr-glass-card overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Monitor className="h-4 w-4 text-[var(--accent-green-text)]" />
            <h3 className="text-xs font-semibold tracking-wider text-[var(--text-primary)] uppercase">
              Galeria de Capturas Recentes
            </h3>
          </div>
          <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)] tabular-nums">
            {captures.length} item(ns)
          </span>
        </div>

        {captures.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <Camera className="mb-3 h-8 w-8 text-[var(--text-muted)] opacity-60" />
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              Nenhuma captura nesta sessão
            </p>
            <p className="mt-1 max-w-md text-xs text-[var(--text-muted)]">
              Inicie o <strong>Overlay de Fotos</strong> ou o{" "}
              <strong>Overlay de Vídeo</strong> acima. Todas as capturas feitas
              aparecerão aqui automaticamente para editar, copiar ou abrir no
              Explorer.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 xl:grid-cols-3">
            {captures.map((item) => (
              <div
                key={item.id}
                className="flex flex-col justify-between overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]"
              >
                <button
                  type="button"
                  onClick={() => handleOpenGalleryItem(item)}
                  className="group relative aspect-video w-full cursor-pointer overflow-hidden bg-black/40 text-left"
                >
                  {item.kind === "photo" ? (
                    <img
                      src={item.url}
                      alt={item.name}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : item.url ? (
                    <video
                      src={
                        item.url.startsWith("http://")
                          ? `${item.url}#t=0.1`
                          : item.url
                      }
                      preload="metadata"
                      playsInline
                      className="h-full w-full object-cover"
                      muted
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                      <Film className="h-8 w-8 text-[var(--accent-purple-text)]" />
                      <span>Vídeo MP4 salvo no disco</span>
                    </div>
                  )}
                  <span
                    className={`absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold backdrop-blur-md ${
                      item.kind === "photo"
                        ? "bg-[#22c55e]/85 text-slate-950"
                        : "bg-purple-600/90 text-white"
                    }`}
                  >
                    {item.kind === "photo" ? (
                      <>
                        <ImageIcon className="h-3 w-3" />
                        FOTO
                      </>
                    ) : (
                      <>
                        <Film className="h-3 w-3" />
                        MP4{" "}
                        {item.durationSec
                          ? `• ${formatDuration(item.durationSec)}`
                          : ""}
                      </>
                    )}
                  </span>
                </button>

                <div className="space-y-3 p-3.5">
                  <div className="min-w-0">
                    <p
                      className="truncate text-xs font-semibold text-[var(--text-primary)]"
                      title={item.name}
                    >
                      {item.name}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                      {item.width > 0 && item.height > 0
                        ? `${item.width}x${item.height} • `
                        : ""}
                      {formatBytes(item.sizeBytes)}
                      {item.createdAt ? ` • ${item.createdAt}` : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {(item.url || item.savedPath) && (
                      <button
                        type="button"
                        onClick={() => handleOpenGalleryItem(item)}
                        className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg bg-[var(--bg-card)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
                      >
                        <Pencil className="h-3 w-3 text-[var(--accent-purple-text)]" />
                        {item.kind === "photo" ? "Editar / Ver" : "Assistir"}
                      </button>
                    )}

                    {item.savedPath && (
                      <button
                        type="button"
                        onClick={() =>
                          invoke("reveal_in_explorer", {
                            path: item.savedPath,
                          }).catch(() => {})
                        }
                        title="Abrir pasta no Explorer"
                        className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg bg-[var(--bg-card)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)]"
                      >
                        <FolderOpen className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
                        Abrir Pasta
                      </button>
                    )}

                    {item.kind === "photo" && item.url && (
                      <>
                        <button
                          type="button"
                          onClick={() => runOcrOnDataUrl(item.url)}
                          title="Extrair texto (OCR)"
                          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-[var(--bg-card)] text-[var(--accent-purple-text)] hover:bg-[var(--bg-card-hover)]"
                        >
                          <ScanText className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyPhotoUrl(item.url)}
                          title="Copiar imagem"
                          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => removeCapture(item.id)}
                      title="Remover da galeria"
                      className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-rose-500/15 text-[var(--status-danger)] hover:bg-rose-500/25"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Extracted Text (OCR) Modal */}
      {ocrResult && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-md"
          onClick={() => setOcrResult(null)}
        >
          <div
            className="wr-glass-card flex max-h-[86vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-purple-500/40"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-purple-500/15 text-[var(--accent-purple-text)]">
                  <FileText className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">
                    Texto Extraído (OCR)
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Reconhecimento óptico nativo do Windows
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOcrResult(null)}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {ocrResult.loading ? (
                <WhaleLoader
                  label="Extraindo texto..."
                  sublabel="Processando reconhecimento de caracteres com o motor nativo do Windows."
                />
              ) : (
                <textarea
                  rows={7}
                  value={ocrResult.text}
                  onChange={(e) =>
                    setOcrResult((prev) =>
                      prev ? { ...prev, text: e.target.value } : null
                    )
                  }
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 text-xs leading-relaxed text-[var(--text-primary)] focus:border-purple-500/50 focus:outline-none"
                />
              )}
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5 sm:flex-row sm:justify-between">
              <button
                type="button"
                onClick={() => setOcrResult(null)}
                className="w-full cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] sm:w-auto"
              >
                Fechar
              </button>
              {!ocrResult.loading && (
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(ocrResult.text);
                    setOcrCopied(true);
                    setTimeout(() => setOcrCopied(false), 1800);
                  }}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#22c55e] px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] sm:w-auto"
                >
                  {ocrCopied ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Texto Copiado!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copiar Texto
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Post-Capture Modal (Photo Editor or Video Player) */}
      {activeItem && (
        <LiveEditorModal
          item={activeItem}
          defaultWatermark={defaultWatermark}
          onClose={() => setActiveItem(null)}
          onSave={handleSaveFile}
          onCopyPhoto={handleCopyPhotoUrl}
          onExtractText={runOcrOnDataUrl}
        />
      )}
    </div>
  );
}

/* ============================================================================
 * Transparent Glass Post-Capture Studio Modal (Photo Annotation + Whale Stamp)
 * ========================================================================== */
function LiveEditorModal({
  item,
  defaultWatermark,
  onClose,
  onSave,
  onCopyPhoto,
  onExtractText,
}: {
  item: LiveCaptureItem;
  defaultWatermark: boolean;
  onClose: () => void;
  onSave: (
    id: string,
    filename: string,
    kind: "photo" | "video",
    url: string
  ) => Promise<string>;
  onCopyPhoto: (dataUrl: string, silent?: boolean) => Promise<void>;
  onExtractText: (dataUrl: string) => Promise<void>;
}) {
  const [tool, setTool] = useState<AnnotationTool>("arrow");
  const [color, setColor] = useState<string>("#22c55e");
  const [shapes, setShapes] = useState<AnnotationShape[]>([]);
  const [draftShape, setDraftShape] = useState<AnnotationShape | null>(null);
  const [showWhaleStamp, setShowWhaleStamp] = useState<boolean>(
    defaultWatermark
  );
  const [copiedNow, setCopiedNow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalNotice, setModalNotice] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseImgRef = useRef<HTMLImageElement | null>(null);
  const whaleImgRef = useRef<HTMLImageElement | null>(null);

  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const baseImg = baseImgRef.current;
    if (!canvas || !baseImg) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = baseImg.naturalWidth || item.width || 1920;
    canvas.height = baseImg.naturalHeight || item.height || 1080;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);

    const allShapes = draftShape ? [...shapes, draftShape] : shapes;
    const scale = Math.max(1, canvas.width / 1280);

    for (const s of allShapes) {
      if (s.points.length === 0) continue;
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = Math.round(4 * scale);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      if (s.tool === "pen") {
        ctx.beginPath();
        s.points.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.stroke();
      } else if (s.tool === "rect" && s.points.length >= 2) {
        const p0 = s.points[0];
        const p1 = s.points[s.points.length - 1];
        ctx.strokeRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
      } else if (s.tool === "arrow" && s.points.length >= 2) {
        const p0 = s.points[0];
        const p1 = s.points[s.points.length - 1];
        const headLen = 18 * scale;
        const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);

        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(
          p1.x - headLen * Math.cos(angle - Math.PI / 6),
          p1.y - headLen * Math.sin(angle - Math.PI / 6)
        );
        ctx.lineTo(
          p1.x - headLen * Math.cos(angle + Math.PI / 6),
          p1.y - headLen * Math.sin(angle + Math.PI / 6)
        );
        ctx.closePath();
        ctx.fill();
      } else if (s.tool === "pixelate" && s.points.length >= 2) {
        const p0 = s.points[0];
        const p1 = s.points[s.points.length - 1];
        const x = Math.max(0, Math.min(p0.x, p1.x));
        const y = Math.max(0, Math.min(p0.y, p1.y));
        const w = Math.min(canvas.width - x, Math.abs(p1.x - p0.x));
        const h = Math.min(canvas.height - y, Math.abs(p1.y - p0.y));
        if (w > 6 && h > 6) {
          const block = Math.max(10, Math.round(16 * scale));
          for (let py = y; py < y + h; py += block) {
            for (let px = x; px < x + w; px += block) {
              const sample = ctx.getImageData(
                Math.min(canvas.width - 1, Math.round(px)),
                Math.min(canvas.height - 1, Math.round(py)),
                1,
                1
              ).data;
              ctx.fillStyle = `rgb(${sample[0]}, ${sample[1]}, ${sample[2]})`;
              ctx.fillRect(
                px,
                py,
                Math.min(block, x + w - px),
                Math.min(block, y + h - py)
              );
            }
          }
        }
      }
      ctx.restore();
    }

    if (showWhaleStamp && whaleImgRef.current) {
      ctx.save();
      const pad = Math.round(20 * scale);
      const badgeH = Math.round(44 * scale);
      const badgeW = Math.round(215 * scale);
      const bx = canvas.width - badgeW - pad;
      const by = canvas.height - badgeH - pad;

      ctx.fillStyle = "rgba(18, 12, 32, 0.82)";
      ctx.strokeStyle = "rgba(168, 85, 247, 0.65)";
      ctx.lineWidth = Math.max(1.5, 1.8 * scale);

      ctx.beginPath();
      ctx.roundRect(bx, by, badgeW, badgeH, 12 * scale);
      ctx.fill();
      ctx.stroke();

      const iconSize = Math.round(28 * scale);
      ctx.drawImage(
        whaleImgRef.current,
        bx + Math.round(10 * scale),
        by + Math.round((badgeH - iconSize) / 2),
        iconSize,
        iconSize
      );

      ctx.fillStyle = "#f8fafc";
      ctx.font = `600 ${Math.round(13 * scale)}px "Plus Jakarta Sans", "Segoe UI", sans-serif`;
      ctx.fillText(
        "Whale Rocket Live",
        bx + Math.round(46 * scale),
        by + Math.round(badgeH * 0.56)
      );

      ctx.fillStyle = "#4ade80";
      ctx.beginPath();
      ctx.arc(
        bx + badgeW - Math.round(16 * scale),
        by + Math.round(badgeH / 2),
        Math.round(4 * scale),
        0,
        Math.PI * 2
      );
      ctx.fill();
      ctx.restore();
    }
  }, [item, shapes, draftShape, showWhaleStamp]);

  useEffect(() => {
    if (item.kind !== "photo") return;
    const base = new Image();
    const whale = new Image();
    whale.src = whaleRocketLogo;
    whale.onload = () => {
      whaleImgRef.current = whale;
      redrawCanvas();
    };
    base.onload = () => {
      baseImgRef.current = base;
      redrawCanvas();
    };
    base.src = item.url;
  }, [item, redrawCanvas]);

  useEffect(() => {
    if (item.kind === "photo") {
      redrawCanvas();
    }
  }, [item.kind, redrawCanvas]);

  const toCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = toCanvasCoords(e);
    setDraftShape({ tool, color, points: [pt, pt] });
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!draftShape) return;
    const pt = toCanvasCoords(e);
    setDraftShape((prev) => {
      if (!prev) return null;
      if (prev.tool === "pen") {
        return { ...prev, points: [...prev.points, pt] };
      }
      return { ...prev, points: [prev.points[0], pt] };
    });
  };

  const handleMouseUp = () => {
    if (!draftShape) return;
    setShapes((prev) => [...prev, draftShape]);
    setDraftShape(null);
  };

  const getExportDataUrl = () => {
    if (item.kind === "photo" && canvasRef.current) {
      return canvasRef.current.toDataURL("image/png");
    }
    return item.url;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="wr-glass-card flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-purple-500/40"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {item.name}
            </h3>
            <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {item.width}x{item.height} • {formatBytes(item.sizeBytes)}
            </p>
          </div>

          {item.kind === "photo" && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded-xl bg-[var(--bg-subtle)] p-1">
                {(
                  [
                    { id: "arrow", label: "Seta", icon: ArrowUpRight },
                    { id: "rect", label: "Destaque", icon: Square },
                    { id: "pen", label: "Pincel", icon: Pencil },
                    { id: "pixelate", label: "Censura", icon: EyeOff },
                  ] as const
                ).map((t) => {
                  const ToolIcon = t.icon;
                  const active = tool === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTool(t.id)}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <ToolIcon className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">{t.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-2.5 py-1.5">
                {ANNOTATION_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setColor(c.hex)}
                    title={c.label}
                    className={`h-4 w-4 cursor-pointer rounded-full transition-transform ${
                      color === c.hex
                        ? "scale-125 ring-2 ring-white"
                        : "opacity-75 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowWhaleStamp((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  showWhaleStamp
                    ? "border-purple-500/45 bg-purple-500/20 text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
                Selo
              </button>

              <button
                type="button"
                disabled={shapes.length === 0}
                onClick={() => setShapes((prev) => prev.slice(0, -1))}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                disabled={shapes.length === 0}
                onClick={() => setShapes([])}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 items-center justify-center overflow-auto bg-black/50 p-4">
          {item.kind === "photo" ? (
            <canvas
              ref={canvasRef}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
              className="max-h-[64vh] max-w-full cursor-crosshair rounded-xl border border-[var(--border-subtle)] shadow-2xl"
            />
          ) : (
            <video
              src={item.url}
              controls
              autoPlay
              className="max-h-[64vh] max-w-full rounded-xl border border-[var(--border-subtle)] shadow-2xl"
            />
          )}
        </div>

        {modalNotice && (
          <div
            className={`mx-5 mt-3 flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium ${
              modalNotice.kind === "success"
                ? "border-emerald-500/30 bg-emerald-500/15 text-[var(--status-success)]"
                : "border-rose-500/30 bg-rose-500/15 text-[var(--status-danger)]"
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span className="truncate">{modalNotice.text}</span>
          </div>
        )}

        <div className="flex flex-col-reverse gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="w-full cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] disabled:opacity-50 sm:w-auto"
          >
            Fechar
          </button>

          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            {item.kind === "photo" && (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    onClose();
                    onExtractText(item.url);
                  }}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] disabled:opacity-50 sm:w-auto"
                >
                  <ScanText className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
                  Extrair Texto (OCR)
                </button>

                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    try {
                      await onCopyPhoto(getExportDataUrl(), true);
                      setCopiedNow(true);
                      setModalNotice({
                        kind: "success",
                        text: "Imagem copiada para a Área de Transferência!",
                      });
                      setTimeout(() => setCopiedNow(false), 1800);
                    } catch (err) {
                      setModalNotice({
                        kind: "error",
                        text:
                          err instanceof Error
                            ? err.message
                            : "Não foi possível copiar a imagem.",
                      });
                    }
                  }}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-purple-500/40 bg-purple-500/15 px-4 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-purple-500/25 disabled:opacity-50 sm:w-auto"
                >
                  {copiedNow ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[var(--accent-green-text)]" />
                      Copiado!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
                      Copiar Imagem
                    </>
                  )}
                </button>
              </>
            )}

            {item.kind === "video" && item.savedPath && (
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  setModalNotice({
                    kind: "success",
                    text: "Convertendo vídeo para GIF animado...",
                  });
                  try {
                    const gifPath = await invoke<string>("export_video_to_gif", {
                      videoPath: item.savedPath,
                    });
                    setModalNotice({
                      kind: "success",
                      text: `GIF exportado com sucesso em: ${gifPath}`,
                    });
                  } catch (err) {
                    setModalNotice({
                      kind: "error",
                      text:
                        typeof err === "string"
                          ? err
                          : err instanceof Error
                            ? err.message
                            : "Não foi possível exportar GIF.",
                    });
                  } finally {
                    setSaving(false);
                  }
                }}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-purple-500/40 bg-purple-500/15 px-4 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-purple-500/25 disabled:opacity-50 sm:w-auto"
              >
                <Film className="h-3.5 w-3.5 text-[var(--accent-purple-text)]" />
                Exportar GIF
              </button>
            )}

            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                setModalNotice(null);
                try {
                  const savedPath = await onSave(
                    item.id,
                    item.name,
                    item.kind,
                    getExportDataUrl()
                  );
                  setModalNotice({
                    kind: "success",
                    text: `Salvo com sucesso em: ${savedPath}`,
                  });
                  setTimeout(() => {
                    onClose();
                  }, 750);
                } catch (err) {
                  setModalNotice({
                    kind: "error",
                    text:
                      err instanceof Error
                        ? err.message
                        : "Não foi possível salvar o arquivo.",
                  });
                  setSaving(false);
                }
              }}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#22c55e] px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-60 sm:w-auto"
            >
              <Download className="h-3.5 w-3.5" />
              {saving
                ? "Salvando..."
                : item.kind === "photo"
                  ? "Salvar PNG"
                  : "Salvar MP4"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
