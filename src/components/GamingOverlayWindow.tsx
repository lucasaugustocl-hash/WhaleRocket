import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import {
  resolveOverlaySize,
  type FpsMetricsSnapshot,
  type GamingStoreConfig,
} from "../types/gaming";
import {
  DEFAULT_WIDGET_TELEMETRY,
  type WidgetTelemetryPayload,
} from "../types/widgets";
import { GamingOverlayHud } from "./GamingOverlayHud";

function readAppTheme(): string {
  try {
    return localStorage.getItem("whalerocket_theme") || "dark";
  } catch {
    return "dark";
  }
}

export function GamingOverlayWindow() {
  const [config, setConfig] = useState<GamingStoreConfig | null>(null);
  const [appTheme, setAppTheme] = useState<string>(readAppTheme);
  const [telemetry, setTelemetry] = useState<WidgetTelemetryPayload>(
    DEFAULT_WIDGET_TELEMETRY
  );
  const [fps, setFps] = useState<FpsMetricsSnapshot>({
    fps: 0,
    avgFps: 0,
    onePctLow: 0,
    zeroOnePctLow: 0,
    frametimeMs: 0,
    frametimeHistory: [],
    foregroundExe: null,
    etwActive: false,
  });

  useEffect(() => {
    invoke<GamingStoreConfig>("get_gaming_config")
      .then((c) => setConfig(c))
      .catch(() => {});

    invoke<WidgetTelemetryPayload>("get_latest_widget_telemetry")
      .then((t) => {
        if (t && (t.ramTotalGb > 0 || t.cpuCores > 0)) setTelemetry(t);
      })
      .catch(() => {});

    invoke<FpsMetricsSnapshot>("get_gaming_fps_snapshot")
      .then((f) => setFps(f))
      .catch(() => {});

    const uCfg = listen<GamingStoreConfig>(
      "wr-gaming-config-updated",
      (ev) => {
        if (ev.payload) setConfig(ev.payload);
      }
    );
    const uTel = listen<WidgetTelemetryPayload>("wr-widget-telemetry", (ev) => {
      if (ev.payload) setTelemetry(ev.payload);
    });
    const uFps = listen<FpsMetricsSnapshot>("wr-gaming-fps", (ev) => {
      if (ev.payload) setFps(ev.payload);
    });
    const uTheme = listen<{ theme?: string }>("wr-theme-changed", (ev) => {
      if (ev.payload?.theme) setAppTheme(ev.payload.theme);
    });

    return () => {
      uCfg.then((f) => f()).catch(() => {});
      uTel.then((f) => f()).catch(() => {});
      uFps.then((f) => f()).catch(() => {});
      uTheme.then((f) => f()).catch(() => {});
    };
  }, []);

  const boxRef = useRef<HTMLDivElement | null>(null);
  const lastSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  // Qualquer mudança nas opções do overlay (itens exibidos, layout, fonte...) muda o conteúdo:
  // a medição recomeça do zero para a janela sempre refletir o tamanho real do HUD.
  const overlaySig = config ? JSON.stringify(config.overlay) : "";
  const hasConfig = config !== null;

  useEffect(() => {
    const el = boxRef.current;
    if (!el || !hasConfig) return;

    // Troca de layout/fonte: zera o histórico para a janela poder encolher.
    lastSizeRef.current = { w: 0, h: 0 };
    let shrinkTimer: number | null = null;
    let frame: number | null = null;

    const send = (w: number, h: number) => {
      lastSizeRef.current = { w, h };
      invoke("resize_gaming_overlay", { width: w, height: h }).catch(() => {});
    };

    const measureAndResize = () => {
      frame = null;
      const rect = el.getBoundingClientRect();
      const w = Math.ceil(rect.width) + 2;
      const h = Math.ceil(rect.height) + 2;
      if (w < 80 || h < 28) return;
      const last = lastSizeRef.current;

      // Cresceu: aplica na hora (nunca corta o conteúdo).
      if (w > last.w + 1 || h > last.h + 1) {
        if (shrinkTimer !== null) {
          window.clearTimeout(shrinkTimer);
          shrinkTimer = null;
        }
        send(Math.max(w, last.w), Math.max(h, last.h));
        return;
      }

      // Encolheu: só aplica se a diferença for grande e estável (evita
      // o "pisca" causado por números oscilando, ex.: 99 → 100 FPS).
      if (w < last.w - 10 || h < last.h - 6) {
        if (shrinkTimer === null) {
          shrinkTimer = window.setTimeout(() => {
            shrinkTimer = null;
            const r = el.getBoundingClientRect();
            const nw = Math.ceil(r.width) + 2;
            const nh = Math.ceil(r.height) + 2;
            const cur = lastSizeRef.current;
            if (nw >= 80 && nh >= 28 && (nw < cur.w - 10 || nh < cur.h - 6)) {
              send(nw, nh);
            }
          }, 1500);
        }
      } else if (shrinkTimer !== null) {
        window.clearTimeout(shrinkTimer);
        shrinkTimer = null;
      }
    };

    const schedule = () => {
      if (frame === null) frame = window.requestAnimationFrame(measureAndResize);
    };

    measureAndResize();
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (frame !== null) window.cancelAnimationFrame(frame);
      if (shrinkTimer !== null) window.clearTimeout(shrinkTimer);
    };
  }, [hasConfig, overlaySig]);

  if (!config) return null;

  return (
    <div className="inline-block overflow-hidden">
      <div
        ref={boxRef}
        className={
          config.overlay.layout === "horizontal"
            ? "inline-block w-max"
            : config.overlay.layout === "minimal"
              ? "inline-block w-fit"
              : "inline-block"
        }
        // Layout vertical: a largura acompanha o tamanho da fonte (maiores precisam de mais espaço).
        style={
          config.overlay.layout === "vertical"
            ? { width: resolveOverlaySize(config.overlay.fontSize).boxPx }
            : undefined
        }
      >
        <GamingOverlayHud
          overlayConfig={config.overlay}
          appTheme={appTheme}
          fps={fps}
          telemetry={telemetry}
        />
      </div>
    </div>
  );
}
