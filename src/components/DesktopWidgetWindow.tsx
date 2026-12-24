import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Layers, Pin, PinOff, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_WIDGET_TELEMETRY,
  resolveWidgetPalette,
  WIDGET_CATALOG,
  type WeatherSnapshot,
  type WidgetId,
  type WidgetsStoreConfig,
  type WidgetTelemetryPayload,
} from "../types/widgets";
import { WidgetCardRenderer } from "./widgets/WidgetCards";

const THEME_STORAGE_KEY = "whalerocket_theme";

function readAppTheme(): string {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) || "dark";
  } catch {
    return "dark";
  }
}

export function DesktopWidgetWindow({ widgetId }: { widgetId: WidgetId }) {
  const [appTheme, setAppTheme] = useState<string>(readAppTheme);
  const [config, setConfig] = useState<WidgetsStoreConfig | null>(null);
  const [telemetry, setTelemetry] = useState<WidgetTelemetryPayload>(
    DEFAULT_WIDGET_TELEMETRY
  );
  const [weather, setWeather] = useState<WeatherSnapshot | null>(null);
  const [weatherError, setWeatherError] = useState(false);
  const [weatherTry, setWeatherTry] = useState(0);
  const [netHistory, setNetHistory] = useState<number[]>([
    15, 22, 18, 28, 24, 32, 26, 34, 30, 38, 33, 40,
  ]);
  const [hovered, setHovered] = useState(false);
  const saveTimerRef = useRef<number | null>(null);
  const moveTimerRef = useRef<number | null>(null);
  const resizingRef = useRef<{
    startX: number;
    startY: number;
    startW: number;
    startH: number;
    lastSent: number;
    curW: number;
    curH: number;
  } | null>(null);

  useEffect(() => {
    invoke<WidgetsStoreConfig>("get_widgets_config")
      .then((c) => setConfig(c))
      .catch(() => {});

    invoke<WidgetTelemetryPayload>("get_latest_widget_telemetry")
      .then((t) => {
        if (t && (t.ramTotalGb > 0 || t.cpuCores > 0)) {
          setTelemetry(t);
        }
      })
      .catch(() => {});

    const unlistenTel = listen<WidgetTelemetryPayload>(
      "wr-widget-telemetry",
      (ev) => {
        if (!ev.payload) return;
        setTelemetry(ev.payload);
        if (widgetId === "network-graph") {
          const kb = Math.max(1, Math.round(ev.payload.netRxBps / 1024));
          setNetHistory((prev) => [...prev.slice(-15), kb]);
        }
      }
    );

    const unlistenCfg = listen<WidgetsStoreConfig>(
      "wr-widgets-config-updated",
      (ev) => {
        if (ev.payload) setConfig(ev.payload);
      }
    );

    const unlistenTheme = listen<{ theme?: string }>(
      "wr-theme-changed",
      (ev) => {
        if (ev.payload?.theme) setAppTheme(ev.payload.theme);
      }
    );

    // Save position ONLY after the user stops dragging (debounced native onMoved)
    const win = getCurrentWindow();
    const unlistenMoved = win.onMoved(({ payload }) => {
      if (moveTimerRef.current) window.clearTimeout(moveTimerRef.current);
      moveTimerRef.current = window.setTimeout(() => {
        invoke("set_widget_position", {
          widgetId,
          x: payload.x,
          y: payload.y,
        }).catch(() => {});
      }, 350);
    });

    return () => {
      unlistenTel.then((f) => f()).catch(() => {});
      unlistenCfg.then((f) => f()).catch(() => {});
      unlistenTheme.then((f) => f()).catch(() => {});
      unlistenMoved.then((f) => f()).catch(() => {});
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (moveTimerRef.current) window.clearTimeout(moveTimerRef.current);
    };
  }, [widgetId]);

  useEffect(() => {
    if (widgetId !== "weather-card" || !config) return;
    const city = config.weatherCity || "São Paulo";
    // A última leitura fica guardada para não perder tudo se o PC abrir sem internet.
    let saved: WeatherSnapshot | null = null;
    try {
      const raw = JSON.parse(localStorage.getItem("wr-weather-last") ?? "null");
      if (raw?.query === city) saved = raw.data;
    } catch {
      // ignora leitura estragada
    }
    setWeather(saved);
    setWeatherError(false);
    const load = () => {
      invoke<WeatherSnapshot>("fetch_widget_weather", { city, force: false })
        .then((w) => {
          setWeather(w);
          setWeatherError(false);
          localStorage.setItem("wr-weather-last", JSON.stringify({ query: city, data: w }));
        })
        .catch(() => setWeatherError(true));
    };
    load();
    const id = window.setInterval(load, 20 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [widgetId, config?.weatherCity, weatherTry]);

  const currentInst = config?.widgets.find((w) => w.id === widgetId);
  const catalogEntry = WIDGET_CATALOG.find((c) => c.id === widgetId);
  const isLocked = config?.locked ?? false;
  const alwaysOnTop = currentInst?.alwaysOnTop ?? false;
  const variant = currentInst?.variant ?? catalogEntry?.variants?.[0]?.id ?? null;

  const palette = resolveWidgetPalette(
    appTheme,
    config?.stylePreset ?? "app",
    config?.opacityPct ?? 88,
    config?.noBackground ?? false
  );

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isLocked || resizingRef.current) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, textarea, select, a, [data-no-drag]")) {
      return;
    }

    const win = getCurrentWindow();
    win.startDragging().catch(() => {});
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isLocked) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizingRef.current = {
      startX: e.screenX,
      startY: e.screenY,
      startW: window.innerWidth,
      startH: window.innerHeight,
      lastSent: 0,
      curW: window.innerWidth,
      curH: window.innerHeight,
    };
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = resizingRef.current;
    if (!st) return;
    const nextW = Math.max(220, Math.min(560, Math.round(st.startW + (e.screenX - st.startX))));
    const nextH = Math.max(100, Math.min(440, Math.round(st.startH + (e.screenY - st.startY))));
    st.curW = nextW;
    st.curH = nextH;
    const now = performance.now();
    if (now - st.lastSent >= 36) {
      st.lastSent = now;
      invoke("set_widget_size", {
        widgetId,
        width: nextW,
        height: nextH,
        persist: false,
      }).catch(() => {});
    }
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = resizingRef.current;
    if (!st) return;
    resizingRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (err) {
      console.warn("[DesktopWidget] releasePointerCapture falhou:", err);
    }
    invoke("set_widget_size", {
      widgetId,
      width: st.curW,
      height: st.curH,
      persist: true,
    }).catch(() => {});
  };

  const handleUpdateConfig = (next: WidgetsStoreConfig) => {
    setConfig(next);
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      invoke("save_widgets_config", { config: next }).catch(() => {});
    }, 280);
  };

  const handleCycleVariant = () => {
    const variants = catalogEntry?.variants;
    if (!variants || variants.length < 2) return;
    const idx = variants.findIndex((v) => v.id === variant);
    const next = variants[(idx + 1) % variants.length];
    invoke<WidgetsStoreConfig>("set_widget_variant", {
      widgetId,
      variant: next.id,
    })
      .then((c) => setConfig(c))
      .catch(() => {});
  };

  const handleTogglePin = () => {
    invoke<WidgetsStoreConfig>("set_widget_pin_top", {
      widgetId,
      alwaysOnTop: !alwaysOnTop,
    })
      .then((c) => setConfig(c))
      .catch(() => {});
  };

  const handleResetSize = () => {
    invoke<WidgetsStoreConfig>("reset_widget_size", { widgetId })
      .then((c) => setConfig(c))
      .catch(() => {});
  };

  const handleClose = () => {
    invoke<WidgetsStoreConfig>("toggle_desktop_widget", {
      widgetId,
      enabled: false,
    }).catch(() => {});
  };

  if (!config) return null;

  return (
    <div
      onMouseDown={handleMouseDown}
      onMouseEnter={() => setHovered(true)}
      onMouseMove={() => {
        if (!hovered) setHovered(true);
      }}
      onMouseLeave={() => {
        if (!resizingRef.current) setHovered(false);
      }}
      className={`relative h-screen w-screen overflow-hidden ${
        isLocked ? "cursor-default" : "cursor-move"
      }`}
    >
      <WidgetCardRenderer
        widgetId={widgetId}
        variant={variant}
        telemetry={telemetry}
        palette={palette}
        config={config}
        weather={weather}
        weatherError={weatherError}
        onRetryWeather={() => setWeatherTry((n) => n + 1)}
        netHistory={netHistory}
        interactive={true}
        onUpdateConfig={handleUpdateConfig}
      />

      {/* Reliable JS-driven hover toolbar */}
      {!isLocked && hovered && (
        <div
          data-no-drag="true"
          onMouseDown={(e) => e.stopPropagation()}
          style={{
            backgroundColor: "rgba(15, 17, 24, 0.92)",
            color: "#f8fafc",
            border: "1px solid rgba(255, 255, 255, 0.16)",
          }}
          className="absolute right-2.5 top-2.5 z-50 flex items-center gap-1 rounded-full px-1.5 py-1 shadow-xl"
        >
          {catalogEntry?.variants && catalogEntry.variants.length > 1 && (
            <button
              type="button"
              onClick={handleCycleVariant}
              title="Trocar formato do widget"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-white/20"
            >
              <Layers className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={handleTogglePin}
            title={
              alwaysOnTop
                ? "Fixado no topo (clique para voltar à área de trabalho)"
                : "Na área de trabalho (clique para fixar no topo)"
            }
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-white/20"
          >
            {alwaysOnTop ? (
              <Pin className="h-3.5 w-3.5 text-[#4ade80]" />
            ) : (
              <PinOff className="h-3.5 w-3.5 opacity-80" />
            )}
          </button>

          {(currentInst?.width != null || currentInst?.height != null) && (
            <button
              type="button"
              onClick={handleResetSize}
              title="Restaurar tamanho original"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-white/20"
            >
              <RotateCcw className="h-3 w-3 opacity-85" />
            </button>
          )}

          <button
            type="button"
            onClick={handleClose}
            title="Remover widget da área de trabalho"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-rose-500 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Individual corner resize handle */}
      {!isLocked && hovered && (
        <div
          data-no-drag="true"
          title="Arraste para redimensionar"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerUp}
          onPointerCancel={handleResizePointerUp}
          className="absolute bottom-1.5 right-1.5 z-50 flex h-5 w-5 cursor-nwse-resize items-end justify-end rounded-br-xl p-1 opacity-75 transition-opacity hover:opacity-100"
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            className="pointer-events-none"
          >
            <path
              d="M9 1L1 9M9 5L5 9"
              stroke="rgba(248,250,252,0.85)"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </div>
      )}
    </div>
  );
}
