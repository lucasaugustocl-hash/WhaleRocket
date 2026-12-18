import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowUpRight,
  Camera,
  Check,
  ChevronRight,
  Copy,
  Crop,
  EyeOff,
  Maximize2,
  Mic,
  MicOff,
  Monitor,
  MousePointerClick,
  Move,
  Pencil,
  RotateCcw,
  Save,
  ScanText,
  Sparkles,
  Square,
  Timer,
  Trash2,
  Undo2,
  Video,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import whaleRocketLogo from "../assets/whale-rocket-logo.png";
import { loadPreferences, type GlassMode } from "../types/settings";

const THEME_STORAGE_KEY = "whalerocket_theme";
const LIVE_WATERMARK_KEY = "whalerocket_live_watermark";

function readSavedWatermark(): boolean {
  try {
    const raw = localStorage.getItem(LIVE_WATERMARK_KEY);
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}

async function applyWhaleWatermarkToPhoto(dataUrl: string): Promise<string> {
  const [img, logo] = await Promise.all([
    new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = dataUrl;
    }),
    new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = whaleRocketLogo;
    }),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.drawImage(img, 0, 0);

  const scale = Math.max(0.75, Math.min(1.5, canvas.width / 1400));
  const pad = Math.round(16 * scale);
  const pillH = Math.round(32 * scale);
  const logoSize = Math.round(20 * scale);
  const fontSize = Math.round(13 * scale);
  ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", "Segoe UI", sans-serif`;
  const text = "Whale Rocket";
  const textW = ctx.measureText(text).width;
  const pillW = Math.round(logoSize + textW + 26 * scale);
  const x = canvas.width - pillW - pad;
  const y = canvas.height - pillH - pad;

  ctx.save();
  ctx.fillStyle = "rgba(8, 10, 18, 0.72)";
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.lineWidth = Math.max(1, scale);
  const r = pillH / 2;
  ctx.beginPath();
  ctx.roundRect(x, y, pillW, pillH, r);
  ctx.fill();
  ctx.stroke();
  if (logo) {
    ctx.drawImage(
      logo,
      x + 9 * scale,
      y + (pillH - logoSize) / 2,
      logoSize,
      logoSize
    );
  }
  ctx.fillStyle = "rgba(248, 250, 252, 0.94)";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 15 * scale + logoSize, y + pillH / 2 + 0.5);
  ctx.restore();
  return canvas.toDataURL("image/png");
}
const VALID_THEMES = new Set([
  "dark",
  "purple",
  "light",
  "ocean",
  "professional",
  "futuristic",
  "carbon",
  "emerald",
  "sunset",
  "aurora",
]);

const SOLID_THEME_BG: Record<string, string> = {
  dark: "#0c0c10",
  purple: "#180a28",
  light: "#d8e0ec",
  ocean: "#020c1e",
  professional: "#101318",
  futuristic: "#101319",
  carbon: "#0f0e0c",
  emerald: "#031411",
  sunset: "#14091c",
  aurora: "#071622",
};

function readSavedTheme(): string {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && VALID_THEMES.has(saved)) return saved;
  } catch {
    // ignore
  }
  return "dark";
}

export interface LiveMonitorGeometry {
  index: number;
  name: string;
  deviceName: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isPrimary: boolean;
}

export interface LiveStudioCapabilities {
  encoderId: string;
  encoderLabel: string;
  gpuName: string;
  recommendedBitrateBps: number;
  monitors: LiveMonitorGeometry[];
  microphones?: string[];
}

export interface OverlayCapturePayload {
  kind: "photo" | "video" | "ocr";
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  durationSec?: number;
  ocrText?: string;
  savedPath?: string;
}

interface NativeScreenshotResponse {
  dataUrl: string;
  width: number;
  height: number;
}

type OverlayMode = "photo" | "video" | "ocr";
type CaptureScope = "full" | "area";
type OverlayTool = "move" | "arrow" | "rect" | "pen" | "pixelate";
type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface AnnotationShape {
  tool: Exclude<OverlayTool, "move">;
  color: string;
  points: { x: number; y: number }[];
}

const COLORS = [
  { id: "green", hex: "#22c55e" },
  { id: "purple", hex: "#a855f7" },
  { id: "rose", hex: "#f43f5e" },
  { id: "amber", hex: "#facc15" },
  { id: "white", hex: "#ffffff" },
];

const CLICK_SIGNAL_COLORS = [
  { hex: "#facc15", label: "Amarelo" },
  { hex: "#22c55e", label: "Verde" },
  { hex: "#a855f7", label: "Roxo" },
  { hex: "#f43f5e", label: "Vermelho" },
  { hex: "#22d3ee", label: "Ciano" },
  { hex: "#ffffff", label: "Branco" },
] as const;

const CLICK_SIGNAL_SIZES = [
  { id: "sm", label: "P", px: 34 },
  { id: "md", label: "M", px: 50 },
  { id: "lg", label: "G", px: 72 },
] as const;

function formatDuration(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

interface WrLiveOverlayWindowProps {
  standaloneWindow?: boolean;
  onInlineClose?: () => void;
  onInlineCapture?: (payload: OverlayCapturePayload) => void;
}

function getInitialOverlayMode(): OverlayMode {
  if (typeof window === "undefined") return "photo";
  const params = new URLSearchParams(window.location.search);
  const m = params.get("mode");
  if (m === "video" || m === "ocr" || m === "photo") return m;
  return "photo";
}

export function WrLiveOverlayWindow({
  standaloneWindow = true,
  onInlineClose,
  onInlineCapture,
}: WrLiveOverlayWindowProps) {
  const [caps, setCaps] = useState<LiveStudioCapabilities | null>(null);
  const [selectedMonitorIdx, setSelectedMonitorIdx] = useState<number>(0);
  const [includeWatermark, setIncludeWatermark] = useState<boolean>(readSavedWatermark);

  const toggleWatermark = () => {
    setIncludeWatermark((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LIVE_WATERMARK_KEY, next ? "1" : "0");
      } catch {}
      return next;
    });
  };

  // Sync overlay theme & transparency with app settings
  const [overlayTheme, setOverlayTheme] = useState<string>(readSavedTheme);
  const [glassMode, setGlassMode] = useState<GlassMode>(
    () => loadPreferences().glassMode
  );

  // Adaptive Overlay Mode initialized from URL (?mode=photo | ?mode=video | ?mode=ocr)
  const [mode, setMode] = useState<OverlayMode>(getInitialOverlayMode);
  const [scope, setScope] = useState<CaptureScope>("full");
  const [hasCustomArea, setHasCustomArea] = useState(false);

  // Photo-specific options
  const [timerSec, setTimerSec] = useState<0 | 3 | 5>(0);
  const [countdown, setCountdown] = useState<number | null>(null);

  // Video-specific options
  const [fps, setFps] = useState<30 | 60>(60);
  const [micAudio, setMicAudio] = useState(false);
  const [clickEffect, setClickEffect] = useState<boolean>(
    () => localStorage.getItem("wr_live_click_effect") === "1"
  );
  const [clickColorIdx, setClickColorIdx] = useState<number>(() => {
    const saved = Number(localStorage.getItem("wr_live_click_color_idx") || 0);
    return Number.isFinite(saved) && saved >= 0 && saved < CLICK_SIGNAL_COLORS.length
      ? saved
      : 0;
  });
  const [clickSizeIdx, setClickSizeIdx] = useState<number>(() => {
    const saved = Number(localStorage.getItem("wr_live_click_size_idx") || 1);
    return Number.isFinite(saved) && saved >= 0 && saved < CLICK_SIGNAL_SIZES.length
      ? saved
      : 1;
  });
  const [isRecording, setIsRecording] = useState(false);
  const [recordingExpanded, setRecordingExpanded] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [activeEncoder, setActiveEncoder] = useState<string>("H.264");

  // Fullscreen Area Selector state (only expanded while drawing/adjusting the area)
  const [isSelectingArea, setIsSelectingArea] = useState(false);
  const [areaPurpose, setAreaPurpose] = useState<
    "photo_now" | "video_now" | "ocr_now"
  >("photo_now");
  const [backdrop, setBackdrop] = useState<NativeScreenshotResponse | null>(
    null
  );
  const [tool, setTool] = useState<OverlayTool>("move");
  const [color, setColor] = useState<string>("#22c55e");
  const [box, setBox] = useState<BoxRect>({ x: 160, y: 120, w: 960, h: 540 });
  const [shapes, setShapes] = useState<AnnotationShape[]>([]);
  const [draftShape, setDraftShape] = useState<AnnotationShape | null>(null);

  // Drag / resize interaction
  const [interaction, setInteraction] = useState<
    | { kind: "new"; startX: number; startY: number }
    | { kind: "move"; startX: number; startY: number; origBox: BoxRect }
    | {
        kind: "resize";
        handle: ResizeHandle;
        startX: number;
        startY: number;
        origBox: BoxRect;
      }
    | null
  >(null);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [photoFlash, setPhotoFlash] = useState(false);
  const [postCapture, setPostCapture] = useState<OverlayCapturePayload | null>(
    null
  );
  const [savingCapture, setSavingCapture] = useState(false);
  const [deletingCapture, setDeletingCapture] = useState(false);
  const [busy, setBusy] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const baseImgRef = useRef<HTMLImageElement | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const pillDragRef = useRef<{ x: number; y: number; dragged: boolean } | null>(
    null
  );

  const sourceW =
    backdrop?.width ||
    caps?.monitors.find((m) => m.index === selectedMonitorIdx)?.width ||
    1920;
  const sourceH =
    backdrop?.height ||
    caps?.monitors.find((m) => m.index === selectedMonitorIdx)?.height ||
    1080;

  const showToast = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => {
      setStatusMsg((curr) => (curr === msg ? null : curr));
    }, 2800);
  };

  const triggerPhotoFlash = () => {
    setPhotoFlash(true);
    window.setTimeout(() => setPhotoFlash(false), 700);
  };

  const openPostCapturePreview = async (payload: OverlayCapturePayload) => {
    setPostCapture(payload);
    if (standaloneWindow) {
      await invoke("set_overlay_preview_mode", { preview: true }).catch(
        () => {}
      );
    }
  };

  const dismissPostCapture = async (toastText?: string) => {
    const curr = postCapture;
    setPostCapture(null);
    if (curr?.kind === "video" && curr.savedPath) {
      // Remove temporary unsaved video file
      await invoke("delete_live_file", { path: curr.savedPath }).catch(
        () => {}
      );
    }
    if (standaloneWindow) {
      await invoke("set_overlay_preview_mode", { preview: false }).catch(
        () => {}
      );
    }
    if (toastText) showToast(toastText);
  };

  const handleDeletePostCapture = async () => {
    if (!postCapture || deletingCapture || savingCapture) return;
    setDeletingCapture(true);
    try {
      await dismissPostCapture("Captura excluída.");
    } finally {
      setDeletingCapture(false);
    }
  };

  const handleRecapturePostCapture = async () => {
    if (deletingCapture || savingCapture) return;
    await dismissPostCapture();
  };

  const handleSavePostCapture = async () => {
    if (!postCapture || savingCapture || deletingCapture) return;
    setSavingCapture(true);
    try {
      let finalSavedPath: string | undefined;
      if (postCapture.kind === "video") {
        if (!postCapture.savedPath) {
          throw new Error("Arquivo temporário de vídeo não encontrado.");
        }
        finalSavedPath = await invoke<string>("commit_temp_video", {
          tempPath: postCapture.savedPath,
          filename: postCapture.name,
        });
      } else {
        const finalDataUrl = includeWatermark
          ? await applyWhaleWatermarkToPhoto(postCapture.dataUrl)
          : postCapture.dataUrl;
        const resp = await fetch(finalDataUrl);
        const blob = await resp.blob();
        const buf = await blob.arrayBuffer();
        const bytes = Array.from(new Uint8Array(buf));
        finalSavedPath = await invoke<string>("save_live_media", {
          filename: postCapture.name,
          kind: "photo",
          bytes,
        });
        await navigator.clipboard
          .write([new ClipboardItem({ "image/png": blob })])
          .catch(() => {});
        postCapture.dataUrl = finalDataUrl;
      }

      const savedPayload: OverlayCapturePayload = {
        ...postCapture,
        savedPath: finalSavedPath,
      };
      await invoke("push_overlay_capture", { capture: savedPayload }).catch(
        () => {}
      );
      onInlineCapture?.(savedPayload);
      setPostCapture(null);
      if (standaloneWindow) {
        await invoke("set_overlay_preview_mode", { preview: false }).catch(
          () => {}
        );
      }
      showToast(
        postCapture.kind === "video"
          ? "Vídeo salvo na pasta escolhida!"
          : "Foto salva na pasta escolhida!"
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Erro ao salvar captura."
      );
    } finally {
      setSavingCapture(false);
    }
  };

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", overlayTheme);
    if (standaloneWindow) {
      invoke("set_window_theme", {
        theme: overlayTheme,
        glassMode,
      }).catch(() => {});
    }
  }, [overlayTheme, glassMode, standaloneWindow]);

  useEffect(() => {
    const syncThemeFromStorage = () => {
      setOverlayTheme(readSavedTheme());
      setGlassMode(loadPreferences().glassMode);
    };
    window.addEventListener("storage", syncThemeFromStorage);

    let unlistenTheme: (() => void) | undefined;
    listen<{ theme?: string; glassMode?: GlassMode }>(
      "wr-theme-changed",
      (ev) => {
        if (ev.payload?.theme && VALID_THEMES.has(ev.payload.theme)) {
          setOverlayTheme(ev.payload.theme);
        }
        if (
          ev.payload?.glassMode === "high" ||
          ev.payload?.glassMode === "balanced" ||
          ev.payload?.glassMode === "solid"
        ) {
          setGlassMode(ev.payload.glassMode);
        }
      }
    )
      .then((fn) => {
        unlistenTheme = fn;
      })
      .catch(() => {});

    invoke<string>("get_overlay_mode")
      .then((m) => {
        if (m === "video" || m === "ocr" || m === "photo") {
          setMode(m);
        }
      })
      .catch(() => {});

    let unlistenMode: (() => void) | undefined;
    listen<string>("live-overlay-mode", (ev) => {
      const m = ev.payload;
      if (m === "video" || m === "ocr" || m === "photo") {
        setMode(m);
      }
      syncThemeFromStorage();
    })
      .then((fn) => {
        unlistenMode = fn;
      })
      .catch(() => {});

    invoke<LiveStudioCapabilities>("get_live_studio_capabilities")
      .then((c) => {
        setCaps(c);
        const prim = c.monitors.find((m) => m.isPrimary) ?? c.monitors[0];
        if (prim) {
          setSelectedMonitorIdx(prim.index);
          setBox({
            x: Math.round(prim.width * 0.15),
            y: Math.round(prim.height * 0.15),
            w: Math.round(prim.width * 0.7),
            h: Math.round(prim.height * 0.7),
          });
        }
      })
      .catch(() => {});

    return () => {
      window.removeEventListener("storage", syncThemeFromStorage);
      unlistenTheme?.();
      unlistenMode?.();
      if (recTimerRef.current) clearInterval(recTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!backdrop) return;
    const img = new Image();
    img.onload = () => {
      baseImgRef.current = img;
    };
    img.src = backdrop.dataUrl;
  }, [backdrop]);

  const handleCloseOverlay = useCallback(async () => {
    if (isRecording) {
      try {
        await invoke("stop_native_recording");
      } catch {
        // ignore
      }
    }
    if (standaloneWindow) {
      try {
        await invoke("close_live_overlay", { restoreMain: true });
        return;
      } catch {
        window.close();
      }
    }
    onInlineClose?.();
  }, [isRecording, standaloneWindow, onInlineClose]);

  /** Expands the overlay to fullscreen so the user can drag/adjust the area rectangle */
  const openInteractiveAreaSelector = async (
    purpose: "photo_now" | "video_now" | "ocr_now"
  ) => {
    setBusy(true);
    try {
      const shot = await invoke<NativeScreenshotResponse>(
        "refresh_overlay_backdrop",
        { monitorIndex: selectedMonitorIdx }
      );
      setBackdrop(shot);
      setShapes([]);
      setTool("move");
      setAreaPurpose(purpose);
      if (!hasCustomArea) {
        setBox({
          x: Math.round(shot.width * 0.18),
          y: Math.round(shot.height * 0.18),
          w: Math.round(shot.width * 0.64),
          h: Math.round(shot.height * 0.64),
        });
      }
      if (standaloneWindow) {
        await invoke("set_overlay_mini_mode", { mini: false });
      }
      setIsSelectingArea(true);
    } catch {
      showToast("Não foi possível abrir o seletor de área.");
    } finally {
      setBusy(false);
    }
  };

  const returnToCompactBar = async () => {
    setIsSelectingArea(false);
    if (standaloneWindow) {
      await invoke("set_overlay_mini_mode", { mini: true }).catch(() => {});
    }
  };

  /** Captures a photo immediately (Full Monitor or Custom Selected Area) using 100% Native Rust GDI+ */
  const handleNativePhotoCapture = async () => {
    if (busy || countdown !== null) return;

    if (scope === "area" && !hasCustomArea) {
      await openInteractiveAreaSelector("photo_now");
      return;
    }

    if (timerSec > 0) {
      for (let s = timerSec; s >= 1; s--) {
        setCountdown(s);
        await new Promise((r) => setTimeout(r, 1000));
      }
      setCountdown(null);
    }

    setBusy(true);
    try {
      const payload = await invoke<OverlayCapturePayload>(
        "capture_overlay_photo",
        {
          monitorIndex: selectedMonitorIdx,
          cropX: scope === "area" ? Math.round(box.x) : null,
          cropY: scope === "area" ? Math.round(box.y) : null,
          cropW: scope === "area" ? Math.round(box.w) : null,
          cropH: scope === "area" ? Math.round(box.h) : null,
          saveFile: false,
        }
      );

      triggerPhotoFlash();
      await openPostCapturePreview(payload);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Erro ao capturar foto.");
    } finally {
      setBusy(false);
    }
  };

  const toggleRecordingControls = async (expand: boolean) => {
    setRecordingExpanded(expand);
    if (standaloneWindow) {
      await invoke("set_overlay_recording_pill", { collapsed: !expand }).catch(
        () => {}
      );
    }
  };

  /** Starts native FFmpeg MP4 Video Recording for either full monitor or a specific crop box */
  const startNativeRecordingNow = async (customBox?: BoxRect | null) => {
    setBusy(true);
    try {
      const activeClickColor = CLICK_SIGNAL_COLORS[clickColorIdx] ?? CLICK_SIGNAL_COLORS[0];
      const activeClickSize = CLICK_SIGNAL_SIZES[clickSizeIdx] ?? CLICK_SIGNAL_SIZES[1];
      const encoderUsed = await invoke<string>("start_native_recording", {
        monitorIndex: selectedMonitorIdx,
        cropX: customBox ? Math.round(customBox.x) : null,
        cropY: customBox ? Math.round(customBox.y) : null,
        cropW: customBox ? Math.round(customBox.w) : null,
        cropH: customBox ? Math.round(customBox.h) : null,
        fps,
        recordMic: micAudio,
        clickEffect,
        clickColor: activeClickColor.hex,
        clickSize: activeClickSize.px,
      });
      setActiveEncoder(encoderUsed.toUpperCase());
      setRecordSeconds(0);
      setRecordingExpanded(false);
      setIsRecording(true);
      if (standaloneWindow) {
        await invoke("set_overlay_recording_pill", { collapsed: true }).catch(
          () => {}
        );
      }
      recTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Erro ao iniciar gravação MP4."
      );
    } finally {
      setBusy(false);
    }
  };

  /** Starts or stops 100% Native FFmpeg MP4 Video Recording (Zero browser popups!) */
  const handleToggleNativeVideoRecording = async () => {
    if (busy) return;

    if (!isRecording) {
      if (scope === "area") {
        await openInteractiveAreaSelector("video_now");
        return;
      }
      await startNativeRecordingNow(null);
    } else {
      // Stop active FFmpeg recording
      if (recTimerRef.current) {
        clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      setBusy(true);
      setStatusMsg("Finalizando MP4...");
      try {
        const payload = await invoke<OverlayCapturePayload>(
          "stop_native_recording"
        );
        setIsRecording(false);
        setRecordingExpanded(false);
        setRecordSeconds(0);
        setStatusMsg(null);
        await openPostCapturePreview(payload);
      } catch (err) {
        setIsRecording(false);
        setRecordingExpanded(false);
        if (standaloneWindow) {
          await invoke("set_overlay_mini_mode", { mini: true }).catch(() => {});
        }
        showToast(
          err instanceof Error ? err.message : "Erro ao finalizar gravação."
        );
      } finally {
        setBusy(false);
      }
    }
  };

  /* ==========================================================================
   * Fullscreen Area Selection Canvas Helper Functions
   * ======================================================================== */
  const toStageSourceCoords = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const relX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const relY = Math.max(0, Math.min(rect.height, clientY - rect.top));
    return {
      x: (relX / Math.max(1, rect.width)) * sourceW,
      y: (relY / Math.max(1, rect.height)) * sourceH,
    };
  };

  const handleStageMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const pt = toStageSourceCoords(e.clientX, e.clientY);
    const insideBox =
      pt.x >= box.x &&
      pt.x <= box.x + box.w &&
      pt.y >= box.y &&
      pt.y <= box.y + box.h;

    if (tool !== "move" && insideBox) {
      setDraftShape({ tool, color, points: [pt, pt] });
      return;
    }

    if (insideBox && tool === "move") {
      setInteraction({
        kind: "move",
        startX: pt.x,
        startY: pt.y,
        origBox: { ...box },
      });
    } else {
      setInteraction({ kind: "new", startX: pt.x, startY: pt.y });
      setBox({ x: pt.x, y: pt.y, w: 0, h: 0 });
    }
  };

  const handleHandleMouseDown = (
    e: React.MouseEvent,
    handle: ResizeHandle
  ) => {
    e.stopPropagation();
    const pt = toStageSourceCoords(e.clientX, e.clientY);
    setInteraction({
      kind: "resize",
      handle,
      startX: pt.x,
      startY: pt.y,
      origBox: { ...box },
    });
  };

  const handleStageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const pt = toStageSourceCoords(e.clientX, e.clientY);
    if (draftShape) {
      setDraftShape((prev) => {
        if (!prev) return null;
        if (prev.tool === "pen") {
          return { ...prev, points: [...prev.points, pt] };
        }
        return { ...prev, points: [prev.points[0], pt] };
      });
      return;
    }
    if (!interaction) return;

    if (interaction.kind === "new") {
      setBox({
        x: Math.min(interaction.startX, pt.x),
        y: Math.min(interaction.startY, pt.y),
        w: Math.abs(pt.x - interaction.startX),
        h: Math.abs(pt.y - interaction.startY),
      });
    } else if (interaction.kind === "move") {
      const dx = pt.x - interaction.startX;
      const dy = pt.y - interaction.startY;
      setBox({
        x: Math.max(
          0,
          Math.min(sourceW - interaction.origBox.w, interaction.origBox.x + dx)
        ),
        y: Math.max(
          0,
          Math.min(sourceH - interaction.origBox.h, interaction.origBox.y + dy)
        ),
        w: interaction.origBox.w,
        h: interaction.origBox.h,
      });
    } else if (interaction.kind === "resize") {
      const { origBox, handle } = interaction;
      let left = origBox.x;
      let top = origBox.y;
      let right = origBox.x + origBox.w;
      let bottom = origBox.y + origBox.h;

      if (handle.includes("w")) left = Math.min(pt.x, right - 32);
      if (handle.includes("e")) right = Math.max(pt.x, left + 32);
      if (handle.includes("n")) top = Math.min(pt.y, bottom - 32);
      if (handle.includes("s")) bottom = Math.max(pt.y, top + 32);

      setBox({
        x: Math.max(0, left),
        y: Math.max(0, top),
        w: Math.min(sourceW - left, right - left),
        h: Math.min(sourceH - top, bottom - top),
      });
    }
  };

  const handleStageMouseUp = () => {
    if (draftShape) {
      setShapes((prev) => [...prev, draftShape]);
      setDraftShape(null);
      return;
    }
    if (interaction) {
      if (interaction.kind === "new" && (box.w < 24 || box.h < 24)) {
        setBox({
          x: Math.round(sourceW * 0.18),
          y: Math.round(sourceH * 0.18),
          w: Math.round(sourceW * 0.64),
          h: Math.round(sourceH * 0.64),
        });
      }
      setInteraction(null);
    }
  };

  const renderCroppedAreaDataUrl = (): {
    dataUrl: string;
    width: number;
    height: number;
  } => {
    const img = baseImgRef.current;
    const w = Math.max(16, Math.round(box.w));
    const h = Math.max(16, Math.round(box.h));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;

    if (img) {
      ctx.drawImage(
        img,
        Math.round(box.x),
        Math.round(box.y),
        w,
        h,
        0,
        0,
        w,
        h
      );
    }

    const scale = Math.max(1, sourceW / 1280);
    for (const s of shapes) {
      if (s.points.length === 0) continue;
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = Math.round(4 * scale);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      const localPts = s.points.map((p) => ({
        x: p.x - box.x,
        y: p.y - box.y,
      }));

      if (s.tool === "pen") {
        ctx.beginPath();
        localPts.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.stroke();
      } else if (s.tool === "rect" && localPts.length >= 2) {
        const p0 = localPts[0];
        const p1 = localPts[localPts.length - 1];
        ctx.strokeRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
      } else if (s.tool === "arrow" && localPts.length >= 2) {
        const p0 = localPts[0];
        const p1 = localPts[localPts.length - 1];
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
      } else if (s.tool === "pixelate" && localPts.length >= 2) {
        const p0 = localPts[0];
        const p1 = localPts[localPts.length - 1];
        const rx = Math.max(0, Math.min(p0.x, p1.x));
        const ry = Math.max(0, Math.min(p0.y, p1.y));
        const rw = Math.min(w - rx, Math.abs(p1.x - p0.x));
        const rh = Math.min(h - ry, Math.abs(p1.y - p0.y));
        const block = Math.max(10, Math.round(14 * scale));
        for (let py = ry; py < ry + rh; py += block) {
          for (let px = rx; px < rx + rw; px += block) {
            const sample = ctx.getImageData(
              Math.min(w - 1, Math.round(px)),
              Math.min(h - 1, Math.round(py)),
              1,
              1
            ).data;
            ctx.fillStyle = `rgb(${sample[0]}, ${sample[1]}, ${sample[2]})`;
            ctx.fillRect(
              px,
              py,
              Math.min(block, rx + rw - px),
              Math.min(block, ry + rh - py)
            );
          }
        }
      }
      ctx.restore();
    }

    return {
      dataUrl: canvas.toDataURL("image/png"),
      width: w,
      height: h,
    };
  };

  const handleConfirmAreaAction = async () => {
    setHasCustomArea(true);
    setScope("area");

    if (areaPurpose === "video_now") {
      const selectedBox = { ...box };
      await returnToCompactBar();
      // Immediately start native FFmpeg MP4 recording of the selected area!
      await startNativeRecordingNow(selectedBox);
      return;
    }

    if (areaPurpose === "photo_now") {
      const rendered = renderCroppedAreaDataUrl();
      setIsSelectingArea(false);
      try {
        const resp = await fetch(rendered.dataUrl);
        const blob = await resp.blob();
        const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, "-");
        const filename = `WR-Area-${stamp}.png`;

        const payload: OverlayCapturePayload = {
          kind: "photo",
          name: filename,
          dataUrl: rendered.dataUrl,
          width: rendered.width,
          height: rendered.height,
          sizeBytes: blob.size,
        };
        triggerPhotoFlash();
        await openPostCapturePreview(payload);
      } catch {
        await returnToCompactBar();
        showToast("Erro ao capturar área.");
      }
      return;
    }

    if (areaPurpose === "ocr_now") {
      const rendered = renderCroppedAreaDataUrl();
      await returnToCompactBar();
      setBusy(true);
      setStatusMsg("Extraindo texto (OCR)...");
      try {
        const text = await invoke<string>("extract_text_ocr", {
          base64Png: rendered.dataUrl,
        });
        const clean = text.trim();
        if (clean) {
          await navigator.clipboard.writeText(clean).catch(() => {});
          showToast(
            `Texto copiado (${clean.length} caracteres)! Pronto para Ctrl+V`
          );
        } else {
          showToast("Nenhum texto detectado na área.");
        }
      } catch {
        showToast("Falha ao reconhecer texto.");
      } finally {
        setBusy(false);
      }
    }
  };

  /* ==========================================================================
   * VIEW 1: Full-Screen Area Selector (Only when drawing/adjusting the area)
   * ======================================================================== */
  if (isSelectingArea) {
    const leftPct = (box.x / sourceW) * 100;
    const topPct = (box.y / sourceH) * 100;
    const widthPct = (box.w / sourceW) * 100;
    const heightPct = (box.h / sourceH) * 100;
    const toolbarNearBottom = topPct + heightPct > 84;
    const allShapes = draftShape ? [...shapes, draftShape] : shapes;

    return (
      <div className="fixed inset-0 z-50 overflow-hidden bg-black/80 text-slate-100 select-none">
        <div
          ref={stageRef}
          onMouseDown={handleStageMouseDown}
          onMouseMove={handleStageMouseMove}
          onMouseUp={handleStageMouseUp}
          className={`relative h-full w-full ${
            tool === "move" ? "cursor-crosshair" : "cursor-cell"
          }`}
        >
          {backdrop && (
            <img
              src={backdrop.dataUrl}
              alt=""
              draggable={false}
              className="h-full w-full object-fill"
            />
          )}

          <svg
            viewBox={`0 0 ${sourceW} ${sourceH}`}
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            {allShapes.map((s, idx) => {
              if (s.points.length < 2) return null;
              const p0 = s.points[0];
              const p1 = s.points[s.points.length - 1];
              if (s.tool === "rect") {
                return (
                  <rect
                    key={idx}
                    x={Math.min(p0.x, p1.x)}
                    y={Math.min(p0.y, p1.y)}
                    width={Math.abs(p1.x - p0.x)}
                    height={Math.abs(p1.y - p0.y)}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={4}
                  />
                );
              }
              if (s.tool === "pixelate") {
                return (
                  <rect
                    key={idx}
                    x={Math.min(p0.x, p1.x)}
                    y={Math.min(p0.y, p1.y)}
                    width={Math.abs(p1.x - p0.x)}
                    height={Math.abs(p1.y - p0.y)}
                    fill="rgba(15, 23, 42, 0.72)"
                    stroke="#94a3b8"
                    strokeDasharray="6 4"
                    strokeWidth={2}
                  />
                );
              }
              if (s.tool === "pen") {
                const d = s.points
                  .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`)
                  .join(" ");
                return (
                  <path
                    key={idx}
                    d={d}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              }
              if (s.tool === "arrow") {
                return (
                  <line
                    key={idx}
                    x1={p0.x}
                    y1={p0.y}
                    x2={p1.x}
                    y2={p1.y}
                    stroke={s.color}
                    strokeWidth={4}
                    strokeLinecap="round"
                  />
                );
              }
              return null;
            })}
          </svg>

          {box.w > 8 && box.h > 8 && (
            <div
              className="absolute border-2 border-[#22c55e] shadow-[0_0_0_9999px_rgba(6,6,12,0.58)]"
              style={{
                left: `${leftPct}%`,
                top: `${topPct}%`,
                width: `${widthPct}%`,
                height: `${heightPct}%`,
              }}
            >
              <div className="pointer-events-none absolute -top-7 left-0 flex items-center gap-2 rounded-lg bg-[#0d0a16]/90 px-2.5 py-0.5 text-[11px] font-semibold text-[#4ade80] ring-1 ring-white/15 backdrop-blur-md tabular-nums">
                <span>
                  {Math.round(box.w)} × {Math.round(box.h)} px
                </span>
              </div>

              {(
                [
                  { id: "nw", pos: "-left-1.5 -top-1.5 cursor-nwse-resize" },
                  {
                    id: "n",
                    pos: "left-1/2 -top-1.5 -translate-x-1/2 cursor-ns-resize",
                  },
                  { id: "ne", pos: "-right-1.5 -top-1.5 cursor-nesw-resize" },
                  {
                    id: "e",
                    pos: "-right-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize",
                  },
                  {
                    id: "se",
                    pos: "-bottom-1.5 -right-1.5 cursor-nwse-resize",
                  },
                  {
                    id: "s",
                    pos: "-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize",
                  },
                  {
                    id: "sw",
                    pos: "-bottom-1.5 -left-1.5 cursor-nesw-resize",
                  },
                  {
                    id: "w",
                    pos: "-left-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize",
                  },
                ] as const
              ).map((h) => (
                <span
                  key={h.id}
                  onMouseDown={(e) => handleHandleMouseDown(e, h.id)}
                  className={`absolute h-3 w-3 rounded-full border border-slate-950 bg-[#22c55e] ${h.pos}`}
                />
              ))}

              {/* Floating Bar Below Area */}
              <div
                onMouseDown={(e) => e.stopPropagation()}
                className={`absolute left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-1.5 rounded-2xl border border-purple-500/45 bg-[#0e0b18]/95 px-3 py-2 shadow-2xl backdrop-blur-xl ${
                  toolbarNearBottom ? "bottom-3" : "-bottom-14"
                }`}
                style={{ minWidth: "max-content" }}
              >
                {areaPurpose === "photo_now" && (
                  <>
                    <div className="flex items-center gap-0.5 rounded-xl bg-white/[0.06] p-1">
                      {(
                        [
                          { id: "move", label: "Ajustar", icon: Move },
                          { id: "arrow", label: "Seta", icon: ArrowUpRight },
                          { id: "rect", label: "Caixa", icon: Square },
                          { id: "pen", label: "Caneta", icon: Pencil },
                          { id: "pixelate", label: "Censura", icon: EyeOff },
                        ] as const
                      ).map((t) => {
                        const Icon = t.icon;
                        const active = tool === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setTool(t.id)}
                            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium ${
                              active
                                ? "bg-purple-600 text-white"
                                : "text-slate-300 hover:bg-white/10"
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            <span>{t.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1 rounded-xl bg-white/[0.06] px-2 py-1.5">
                      {COLORS.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setColor(c.hex)}
                          className={`h-3.5 w-3.5 cursor-pointer rounded-full ${
                            color === c.hex ? "scale-125 ring-2 ring-white" : ""
                          }`}
                          style={{ backgroundColor: c.hex }}
                        />
                      ))}
                    </div>

                    {shapes.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => setShapes((prev) => prev.slice(0, -1))}
                          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-white/10 text-slate-200"
                        >
                          <Undo2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setShapes([])}
                          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-white/10 text-slate-200"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onClick={returnToCompactBar}
                  className="cursor-pointer rounded-xl bg-white/10 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/20"
                >
                  Cancelar
                </button>

                <button
                  type="button"
                  onClick={handleConfirmAreaAction}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#22c55e] px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-[#4ade80]"
                >
                  <Check className="h-3.5 w-3.5" />
                  {areaPurpose === "photo_now"
                    ? "Capturar & Salvar Área"
                    : areaPurpose === "ocr_now"
                      ? "Extrair e Copiar Texto"
                      : "Iniciar Gravação da Área"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const handleBarMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!standaloneWindow || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest("button, select, option, input, textarea, a, video")
    ) {
      return;
    }
    getCurrentWindow()
      .startDragging()
      .catch(() => {});
  };

  /* ==========================================================================
   * VIEW 1.5: Post-Capture Preview Pop-up (Prévia + Capturar Novamente / Excluir / Salvar)
   * ======================================================================== */
  const solidBg = SOLID_THEME_BG[overlayTheme] ?? SOLID_THEME_BG.dark;

  if (postCapture) {
    return (
      <div
        style={{ backgroundColor: solidBg }}
        className="flex h-screen w-screen flex-col overflow-hidden rounded-[22px] text-[var(--text-primary)] select-none"
      >
        {/* Header */}
        <div
          data-tauri-drag-region
          onMouseDown={handleBarMouseDown}
          className="flex shrink-0 cursor-move items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <img
              src={whaleRocketLogo}
              alt="Whale Rocket"
              draggable={false}
              className="pointer-events-none h-6 w-6 shrink-0 object-contain"
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                {postCapture.kind === "video"
                  ? "Prévia da Gravação (.MP4)"
                  : "Prévia da Captura (Foto)"}
              </p>
              <p className="truncate text-[10px] text-[var(--text-muted)] tabular-nums">
                {postCapture.name} • {postCapture.width}×{postCapture.height}
                {postCapture.durationSec
                  ? ` • ${formatDuration(postCapture.durationSec)}`
                  : ""}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {postCapture.kind === "photo" && (
              <button
                type="button"
                onClick={toggleWatermark}
                title="Incluir selo Whale Rocket na foto"
                className={`inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  includeWatermark
                    ? "bg-purple-500/20 text-[var(--accent-purple-text)] ring-1 ring-purple-500/40"
                    : "bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Sparkles className="h-3 w-3" />
                Selo: {includeWatermark ? "Sim" : "Não"}
              </button>
            )}
            <button
              type="button"
              disabled={savingCapture || deletingCapture}
              onClick={handleDeletePostCapture}
              title="Descartar prévia"
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)] disabled:opacity-45"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Preview Stage */}
        <div className="flex min-h-0 flex-1 items-center justify-center bg-[var(--bg-subtle)] p-3">
          {postCapture.kind === "photo" ? (
            <img
              src={postCapture.dataUrl}
              alt={postCapture.name}
              draggable={false}
              className="max-h-full max-w-full rounded-xl border border-[var(--border-subtle)] object-contain shadow-md"
            />
          ) : postCapture.dataUrl ? (
            <video
              src={postCapture.dataUrl}
              controls
              autoPlay
              loop
              muted
              className="max-h-full max-w-full rounded-xl border border-[var(--border-subtle)] object-contain shadow-md"
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 text-center text-xs text-[var(--text-secondary)]">
              <Video className="h-10 w-10 text-[var(--accent-purple-text)]" />
              <p className="font-semibold text-[var(--text-primary)]">
                Vídeo MP4 pronto para salvar
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Arquivo grande para prévia instantânea • Clique em Salvar para
                gravar na pasta escolhida.
              </p>
            </div>
          )}
        </div>

        {/* Bottom Actions: Excluir | Capturar novamente | Salvar */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3">
          <button
            type="button"
            disabled={deletingCapture || savingCapture}
            onClick={handleDeletePostCapture}
            className="inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-[var(--status-danger)] transition-colors hover:bg-rose-500 hover:text-white disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5 shrink-0" />
            {deletingCapture ? "Excluindo..." : "Excluir"}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={deletingCapture || savingCapture}
              onClick={handleRecapturePostCapture}
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-card-hover)] disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              Capturar novamente
            </button>

            <button
              type="button"
              disabled={savingCapture || deletingCapture}
              onClick={handleSavePostCapture}
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#22c55e] px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-[#4ade80] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5 shrink-0" />
              {savingCapture ? "Salvando..." : "Salvar"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  /* ==========================================================================
   * VIEW 1.8: Active Recording — Compact Whale-Only Button (Invisible in Capture)
   * Clicking the whale button expands recording controls; neither appears in video.
   * ======================================================================== */
  if (isRecording) {
    if (!recordingExpanded) {
      return (
        <div
          style={{ backgroundColor: solidBg }}
          className="flex h-screen w-screen items-center justify-center overflow-hidden rounded-2xl border border-rose-500/70 text-[var(--text-primary)] select-none"
        >
          <button
            type="button"
            title={`Gravando (${formatDuration(recordSeconds)}) • Invisível no vídeo • Clique para abrir opções ou arraste para mover`}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              pillDragRef.current = {
                x: e.screenX,
                y: e.screenY,
                dragged: false,
              };
            }}
            onPointerMove={(e) => {
              const st = pillDragRef.current;
              if (!st || st.dragged) return;
              const dx = Math.abs(e.screenX - st.x);
              const dy = Math.abs(e.screenY - st.y);
              if (dx > 5 || dy > 5) {
                st.dragged = true;
                if (standaloneWindow) {
                  getCurrentWindow()
                    .startDragging()
                    .catch(() => {});
                }
              }
            }}
            onPointerUp={() => {
              const st = pillDragRef.current;
              pillDragRef.current = null;
              if (st && !st.dragged) {
                toggleRecordingControls(true);
              }
            }}
            className="group relative flex h-full w-full cursor-pointer items-center justify-center rounded-2xl transition-colors hover:bg-[var(--bg-subtle)]"
          >
            <span className="pointer-events-none absolute h-9 w-9 animate-ping rounded-full bg-rose-500/30" />
            <img
              src={whaleRocketLogo}
              alt="Gravando vídeo"
              draggable={false}
              className="pointer-events-none relative h-8 w-8 object-contain drop-shadow-[0_0_10px_rgba(244,63,94,0.95)] transition-transform duration-150 group-hover:scale-110"
            />
            <span className="pointer-events-none absolute right-1.5 top-1.5 h-2.5 w-2.5 animate-pulse rounded-full border border-[var(--bg-app-unfocused)] bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.95)]" />
          </button>
        </div>
      );
    }

    return (
      <div
        style={{ backgroundColor: solidBg }}
        data-tauri-drag-region
        onMouseDown={handleBarMouseDown}
        className="flex h-screen w-screen cursor-move items-center justify-between gap-2 overflow-hidden rounded-2xl border border-rose-500/70 px-2.5 text-[var(--text-primary)] select-none"
      >
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => toggleRecordingControls(false)}
            title="Recolher para apenas o ícone da baleia"
            className="relative flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-rose-500/15 hover:bg-rose-500/25"
          >
            <span className="pointer-events-none absolute inset-0 animate-ping rounded-xl bg-rose-500/25" />
            <img
              src={whaleRocketLogo}
              alt="Whale Rocket Gravando"
              draggable={false}
              className="pointer-events-none relative h-6 w-6 object-contain drop-shadow-[0_0_8px_rgba(244,63,94,0.95)]"
            />
          </button>

          <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-rose-500/15 px-2.5 py-1 ring-1 ring-rose-500/35">
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-rose-500" />
            <span className="text-xs font-bold text-[var(--text-primary)] tabular-nums">
              {formatDuration(recordSeconds)}
            </span>
            <span className="rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-purple-text)]">
              {activeEncoder}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleToggleNativeVideoRecording}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-600 disabled:opacity-50"
          >
            <Square className="h-3 w-3 shrink-0 fill-current" />
            {busy ? "Salvando..." : "Parar"}
          </button>

          <button
            type="button"
            onClick={() => toggleRecordingControls(false)}
            title="Recolher opções (deixar só a baleia)"
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  /* ==========================================================================
   * VIEW 2: Persistent Adaptive Floating HUD Bar (Solid Theme Color + Rounded)
   * ======================================================================== */
  return (
    <div
      style={{ backgroundColor: solidBg }}
      data-tauri-drag-region
      onMouseDown={handleBarMouseDown}
      className="flex h-screen w-screen cursor-move items-center justify-between gap-2.5 overflow-hidden rounded-2xl px-3 text-[var(--text-primary)] select-none"
    >
        {/* Left: Background-free Whale Logo (drag handle) + Mode Tabs */}
        <div className="flex shrink-0 items-center gap-2.5">
          <div
            data-tauri-drag-region
            title={
              isRecording
                ? "Gravando vídeo... (Arraste para mover)"
                : "Arrastar barra WR Live"
            }
            className="relative flex h-8 w-8 shrink-0 cursor-move items-center justify-center"
          >
            {isRecording && (
              <span className="pointer-events-none absolute inset-0 animate-ping rounded-full bg-rose-500/35" />
            )}
            {photoFlash && (
              <span className="pointer-events-none absolute -inset-1 animate-ping rounded-full bg-white/80" />
            )}
            <img
              src={whaleRocketLogo}
              alt="Whale Rocket"
              draggable={false}
              className={`pointer-events-none relative h-7 w-7 object-contain transition-all duration-150 ${
                photoFlash
                  ? "scale-125 brightness-200 drop-shadow-[0_0_16px_rgba(255,255,255,1)]"
                  : isRecording
                    ? "animate-pulse drop-shadow-[0_0_8px_rgba(244,63,94,0.95)]"
                    : ""
              }`}
            />
            {isRecording && (
              <span className="pointer-events-none absolute -right-0.5 -top-0.5 h-2.5 w-2.5 animate-pulse rounded-full border border-[var(--bg-app-unfocused)] bg-rose-500 shadow-[0_0_6px_rgba(244,63,94,0.9)]" />
            )}
          </div>

          <div className="h-5 w-px shrink-0 bg-[var(--border-subtle)]" />

          <div className="flex shrink-0 items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
            {(
              [
                { id: "photo", label: "Foto", icon: Camera },
                { id: "video", label: "Vídeo", icon: Video },
                { id: "ocr", label: "Texto", icon: ScanText },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              const active = mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={isRecording}
                  onClick={() => setMode(m.id)}
                  className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-45 ${
                    active
                      ? m.id === "video"
                        ? "bg-purple-600 text-white"
                        : "bg-[#22c55e] text-slate-950"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Center: Adaptive Options for the Active Mode */}
        {statusMsg ? (
          <div className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-[#22c55e]/15 px-3 py-1.5 text-xs font-semibold text-[var(--accent-green-text)]">
            <Check className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{statusMsg}</span>
          </div>
        ) : mode === "photo" ? (
          <div className="flex min-w-0 flex-1 items-center justify-center gap-2 overflow-hidden">
            {caps && caps.monitors.length > 1 && (
              <div className="flex shrink-0 items-center gap-1 rounded-xl bg-[var(--bg-subtle)] px-2 py-1.5">
                <Monitor className="h-3.5 w-3.5 shrink-0 text-[var(--accent-purple-text)]" />
                <select
                  value={selectedMonitorIdx}
                  onChange={(e) => {
                    setSelectedMonitorIdx(Number(e.target.value));
                    setHasCustomArea(false);
                  }}
                  className="max-w-[96px] cursor-pointer truncate bg-transparent text-[11px] font-medium text-[var(--text-primary)] focus:outline-none"
                >
                  {caps.monitors.map((m) => (
                    <option
                      key={m.index}
                      value={m.index}
                      className="bg-[var(--bg-app-unfocused)] text-[var(--text-primary)]"
                    >
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex shrink-0 items-center rounded-xl bg-[var(--bg-subtle)] p-1 text-[11px]">
              <button
                type="button"
                onClick={() => setScope("full")}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 font-medium ${
                  scope === "full"
                    ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Maximize2 className="h-3 w-3 shrink-0" />
                Tela
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope("area");
                  openInteractiveAreaSelector("photo_now");
                }}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 font-medium ${
                  scope === "area"
                    ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Crop className="h-3 w-3 shrink-0" />
                Área
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                setTimerSec((t) => (t === 0 ? 3 : t === 3 ? 5 : 0))
              }
              title="Temporizador"
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] tabular-nums"
            >
              <Timer className="h-3.5 w-3.5 shrink-0 text-[var(--accent-green-text)]" />
              {timerSec === 0 ? "0s" : `${timerSec}s`}
            </button>

            <button
              type="button"
              onClick={toggleWatermark}
              title="Incluir selo Whale Rocket nas capturas"
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                includeWatermark
                  ? "bg-purple-500/25 text-[var(--accent-purple-text)]"
                  : "bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              Selo
            </button>

            <button
              type="button"
              disabled={busy || countdown !== null}
              onClick={handleNativePhotoCapture}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#22c55e] px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-50"
            >
              <Camera className="h-3.5 w-3.5 shrink-0" />
              {countdown !== null ? `${countdown}s...` : "Capturar"}
            </button>
          </div>
        ) : mode === "video" ? (
          <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5">
            {!isRecording ? (
              <>
                {caps && caps.monitors.length > 1 && (
                  <div className="flex shrink-0 items-center gap-1 rounded-xl bg-[var(--bg-subtle)] px-2 py-1.5">
                    <Monitor className="h-3.5 w-3.5 shrink-0 text-[var(--accent-purple-text)]" />
                    <select
                      value={selectedMonitorIdx}
                      onChange={(e) => {
                        setSelectedMonitorIdx(Number(e.target.value));
                        setHasCustomArea(false);
                      }}
                      className="max-w-[82px] cursor-pointer truncate bg-transparent text-[11px] font-medium text-[var(--text-primary)] focus:outline-none"
                    >
                      {caps.monitors.map((m) => (
                        <option
                          key={m.index}
                          value={m.index}
                          className="bg-[var(--bg-app-unfocused)] text-[var(--text-primary)]"
                        >
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex shrink-0 items-center rounded-xl bg-[var(--bg-subtle)] p-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setScope("full")}
                    className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 font-medium ${
                      scope === "full"
                        ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Maximize2 className="h-3 w-3 shrink-0" />
                    Tela
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScope("area");
                      openInteractiveAreaSelector("video_now");
                    }}
                    className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 font-medium ${
                      scope === "area"
                        ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Crop className="h-3 w-3 shrink-0" />
                    Área
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setFps((f) => (f === 60 ? 30 : 60))}
                  className="shrink-0 cursor-pointer whitespace-nowrap rounded-xl bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] tabular-nums"
                >
                  {fps} FPS
                </button>

                <button
                  type="button"
                  onClick={() => setMicAudio((v) => !v)}
                  title="Gravar Microfone"
                  className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[11px] font-semibold ${
                    micAudio
                      ? "bg-[#22c55e]/25 text-[var(--accent-green-text)]"
                      : "bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {micAudio ? (
                    <Mic className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <MicOff className="h-3.5 w-3.5 shrink-0" />
                  )}
                  Mic
                </button>

                {/* Mouse Click Signal controls (Toggle + Color + Size) */}
                <div className="flex shrink-0 items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
                  <button
                    type="button"
                    onClick={() =>
                      setClickEffect((v) => {
                        const next = !v;
                        localStorage.setItem(
                          "wr_live_click_effect",
                          next ? "1" : "0"
                        );
                        return next;
                      })
                    }
                    title="Mostrar sinal visual ao clicar com o mouse durante o vídeo"
                    className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors ${
                      clickEffect
                        ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <MousePointerClick className="h-3.5 w-3.5 shrink-0" />
                    Clique
                  </button>

                  {clickEffect && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setClickColorIdx((idx) => {
                            const next = (idx + 1) % CLICK_SIGNAL_COLORS.length;
                            localStorage.setItem(
                              "wr_live_click_color_idx",
                              String(next)
                            );
                            return next;
                          })
                        }
                        title={`Cor do sinal: ${CLICK_SIGNAL_COLORS[clickColorIdx].label} (clique para trocar)`}
                        className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-[var(--bg-card-hover)]"
                      >
                        <span
                          className="h-3.5 w-3.5 rounded-full border border-[var(--border-strong)]"
                          style={{
                            backgroundColor:
                              CLICK_SIGNAL_COLORS[clickColorIdx].hex,
                          }}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setClickSizeIdx((idx) => {
                            const next = (idx + 1) % CLICK_SIGNAL_SIZES.length;
                            localStorage.setItem(
                              "wr_live_click_size_idx",
                              String(next)
                            );
                            return next;
                          })
                        }
                        title={`Tamanho do sinal: ${CLICK_SIGNAL_SIZES[clickSizeIdx].label} (clique para alterar)`}
                        className="shrink-0 cursor-pointer rounded-lg bg-[var(--bg-card-hover)] px-2 py-1 text-[11px] font-bold text-[var(--text-primary)] hover:opacity-90"
                      >
                        {CLICK_SIGNAL_SIZES[clickSizeIdx].label}
                      </button>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleToggleNativeVideoRecording}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full bg-rose-400" />
                  Gravar
                </button>
              </>
            ) : (
              <div className="flex shrink-0 items-center gap-2.5">
                <div className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-rose-500/15 px-3 py-1.5 ring-1 ring-rose-500/40">
                  <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-rose-500" />
                  <span className="text-xs font-bold text-[var(--text-primary)] tabular-nums">
                    REC {formatDuration(recordSeconds)}
                  </span>
                  <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-purple-text)]">
                    MP4 • {activeEncoder}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleToggleNativeVideoRecording}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-rose-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-600 disabled:opacity-50"
                >
                  <Square className="h-3 w-3 shrink-0 fill-current" />
                  Parar & Salvar
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center justify-center gap-2.5 overflow-hidden">
            <span className="truncate text-xs text-[var(--text-secondary)]">
              Selecione qualquer região da tela para copiar o texto (OCR)
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => openInteractiveAreaSelector("ocr_now")}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#22c55e] px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-[#4ade80] disabled:opacity-50"
            >
              <Copy className="h-3.5 w-3.5 shrink-0" />
              Selecionar Área de Texto
            </button>
          </div>
        )}

        {/* Right: Close Overlay Button */}
        <button
          type="button"
          onClick={handleCloseOverlay}
          title="Fechar Overlay WR Live"
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-rose-500/20 text-[var(--status-danger)] hover:bg-rose-500 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
    </div>
  );
}
