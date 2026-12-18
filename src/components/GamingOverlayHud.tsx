import { useEffect, useMemo, useRef, useState } from "react";
import whaleRocketLogo from "../assets/whale-rocket-logo.png";
import {
  OVERLAY_FONT_OPTIONS,
  resolveGamingOverlayPalette,
  resolveOverlaySize,
  type FpsMetricsSnapshot,
  type GamingOverlayConfig,
} from "../types/gaming";
import type { WidgetTelemetryPayload } from "../types/widgets";

interface GamingOverlayHudProps {
  overlayConfig: GamingOverlayConfig;
  appTheme: string;
  fps: FpsMetricsSnapshot;
  telemetry: WidgetTelemetryPayload;
  previewMode?: boolean;
}

function resolveTempStyle(temp: number | null): {
  color: string;
  bg: string;
  border: string;
} {
  if (temp === null) {
    return {
      color: "rgba(226, 232, 240, 0.75)",
      bg: "rgba(255, 255, 255, 0.08)",
      border: "rgba(255, 255, 255, 0.12)",
    };
  }
  if (temp >= 82) {
    return {
      color: "#fda4af",
      bg: "rgba(244, 63, 94, 0.24)",
      border: "rgba(244, 63, 94, 0.48)",
    };
  }
  if (temp >= 70) {
    return {
      color: "#fde68a",
      bg: "rgba(245, 158, 11, 0.22)",
      border: "rgba(245, 158, 11, 0.45)",
    };
  }
  return {
    color: "#7dd3fc",
    bg: "rgba(56, 189, 248, 0.18)",
    border: "rgba(56, 189, 248, 0.36)",
  };
}

function applyBgOpacity(color: string, opacityPct: number): string {
  const alpha = Math.max(0.15, Math.min(1, (opacityPct ?? 88) / 100));
  const rgbaMatch = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbaMatch) {
    return `rgba(${rgbaMatch[1]}, ${rgbaMatch[2]}, ${rgbaMatch[3]}, ${alpha.toFixed(2)})`;
  }
  const clean = color.replace("#", "");
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
  }
  return color;
}

function cleanHardwareLabel(
  name: string | null | undefined,
  fallback: string
): string {
  if (!name || !name.trim()) return fallback;
  return name
    .replace(/\(R\)|\(TM\)|CPU|Processor|with Radeon Graphics/gi, "")
    .replace(/\s+@\s+[\d.]+\s*GHz/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function formatVram(
  usedMb: number | null | undefined,
  totalMb: number | null | undefined
): string {
  if (usedMb === null || usedMb === undefined || !Number.isFinite(usedMb)) {
    return "--";
  }
  const usedGb = usedMb / 1024;
  if (totalMb && Number.isFinite(totalMb) && totalMb > 0) {
    const totalGb = totalMb / 1024;
    return `${usedGb.toFixed(1)} / ${totalGb.toFixed(0)} GB`;
  }
  return `${usedGb.toFixed(1)} GB`;
}

function formatClockMhz(mhz: number | null | undefined): string {
  if (!mhz || !Number.isFinite(mhz) || mhz <= 0) return "-- MHz";
  return `${Math.round(mhz)} MHz`;
}

/** Iconic Whale Rocket segmented dotted/capsule precision meter (same as Dashboard) */
function OverlayDotBar({
  percent,
  accentColor,
  segments = 20,
}: {
  percent: number;
  accentColor: string;
  segments?: number;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const activeSegments = Math.round((clamped / 100) * segments);

  return (
    <div className="flex h-3 items-center gap-[2.5px]">
      {Array.from({ length: segments }).map((_, idx) => {
        const isFilled = idx < activeSegments;
        const isTip = idx === activeSegments - 1 && activeSegments > 0;
        const ratio = (idx + 1) / segments;
        let bg = "rgba(255, 255, 255, 0.14)";
        if (isFilled) {
          if (ratio > 0.88) bg = "#f43f5e";
          else if (ratio > 0.72) bg = "#f59e0b";
          else bg = accentColor;
        }
        return (
          <span
            key={idx}
            style={{ backgroundColor: bg }}
            className={`flex-1 rounded-full transition-all duration-300 ${
              isTip ? "h-3" : isFilled ? "h-2" : "h-1.5 opacity-60"
            }`}
          />
        );
      })}
    </div>
  );
}

/** Janela de tempo visível no gráfico e atraso usado para sempre haver um ponto à frente. */
const CHART_SPAN_MS = 4000;
const CHART_DELAY_MS = 140;
const CHART_FRAME_MS = 1000 / 60;

interface ChartSample {
  t: number;
  v: number;
}

/**
 * Transforma o lote de frametimes recebido (a cada ~100 ms) em poucos pontos espalhados no tempo,
 * preservando picos de travada.
 */
function condenseFrames(values: number[], now: number): ChartSample[] {
  if (values.length === 0) return [];
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  const fresh = Math.max(
    1,
    Math.min(values.length, Math.round(100 / Math.max(1, avg)))
  );
  const recent = values.slice(values.length - fresh);
  const parts = Math.min(3, recent.length);
  const out: ChartSample[] = [];
  for (let i = 0; i < parts; i++) {
    const chunk = recent.slice(
      Math.floor((i * recent.length) / parts),
      Math.floor(((i + 1) * recent.length) / parts)
    );
    const mean = chunk.reduce((a, b) => a + b, 0) / chunk.length;
    const peak = Math.max(...chunk);
    out.push({
      t: now - ((parts - 1 - i) * 100) / parts,
      v: peak > mean * 1.4 ? peak : mean,
    });
  }
  return out;
}

/** Gráfico de frametime contínuo: desliza suavemente a 60 quadros, em vez de saltar a cada leitura. */
function OverlayAreaChart({
  values,
  color,
  demo = false,
}: {
  values: number[];
  color: string;
  demo?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const samplesRef = useRef<ChartSample[]>([]);
  const scaleRef = useRef(20);
  const lastDataRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const colorRef = useRef(color);
  const startRef = useRef<() => void>(() => {});
  colorRef.current = color;

  useEffect(() => {
    let lastDraw = 0;

    const draw = (now: number) => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) return;
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w === 0 || h === 0) return;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.lineWidth = 0.8;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
      ctx.setLineDash([]);

      const right = now - CHART_DELAY_MS;
      const left = right - CHART_SPAN_MS;
      const samples = samplesRef.current;
      while (samples.length > 2 && samples[1].t < left) samples.shift();
      if (samples.length === 0) return;

      // A escala se ajusta aos poucos para o gráfico não "pular".
      const target = Math.max(20, ...samples.map((s) => s.v));
      scaleRef.current += (target - scaleRef.current) * 0.08;
      const max = scaleRef.current;

      const pad = 3;
      const px = (t: number) => ((t - left) / CHART_SPAN_MS) * w;
      const py = (v: number) =>
        pad + (h - pad * 2) * (1 - Math.min(v, max) / max);

      const pts = samples.map((s) => ({ x: px(s.t), y: py(s.v) }));
      const last = pts[pts.length - 1];
      if (last.x < w) pts.push({ x: w, y: last.y });

      const trace = () => {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const mx = (pts[i].x + pts[i + 1].x) / 2;
          const my = (pts[i].y + pts[i + 1].y) / 2;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
        }
        const end = pts[pts.length - 1];
        ctx.lineTo(end.x, end.y);
      };

      trace();
      ctx.lineTo(pts[pts.length - 1].x, h);
      ctx.lineTo(pts[0].x, h);
      ctx.closePath();
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = colorRef.current;
      ctx.fill();
      ctx.globalAlpha = 1;

      trace();
      ctx.strokeStyle = colorRef.current;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke();
    };

    const loop = (stamp: number) => {
      const now = performance.now();
      if (stamp - lastDraw >= CHART_FRAME_MS - 2) {
        lastDraw = stamp;
        draw(now);
      }
      // Sem leituras novas (overlay desligado): para de animar e não gasta GPU.
      if (now - lastDataRef.current > CHART_SPAN_MS) {
        rafRef.current = null;
        return;
      }
      rafRef.current = window.requestAnimationFrame(loop);
    };

    startRef.current = () => {
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(loop);
      }
    };
    startRef.current();

    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (demo) return;
    const now = performance.now();
    const samples = samplesRef.current;
    // Depois de uma pausa longa, recomeça em vez de ligar pontos distantes.
    if (now - lastDataRef.current > CHART_SPAN_MS) samples.length = 0;
    for (const s of condenseFrames(values, now)) {
      if (samples.length === 0 || s.t > samples[samples.length - 1].t) {
        samples.push(s);
      }
    }
    lastDataRef.current = now;
    startRef.current();
  }, [values, demo]);

  // Prévia nas configurações: simula leituras para mostrar o movimento.
  useEffect(() => {
    if (!demo || values.length === 0) return;
    let i = 0;
    const id = window.setInterval(() => {
      const now = performance.now();
      samplesRef.current.push({ t: now, v: values[i++ % values.length] });
      lastDataRef.current = now;
      startRef.current();
    }, 100);
    return () => window.clearInterval(id);
  }, [values, demo]);

  return (
    <div className="overflow-hidden rounded-lg bg-black/25 px-1.5 py-0.5">
      <canvas ref={canvasRef} className="block h-6 w-full" />
    </div>
  );
}

export function GamingOverlayHud({
  overlayConfig,
  appTheme,
  fps,
  telemetry,
  previewMode = false,
}: GamingOverlayHudProps) {
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    })
  );

  useEffect(() => {
    if (!overlayConfig.showClock) return;
    const id = window.setInterval(() => {
      setClockText(
        new Date().toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
        })
      );
    }, 10000);
    return () => clearInterval(id);
  }, [overlayConfig.showClock]);

  const pal = useMemo(
    () => resolveGamingOverlayPalette(overlayConfig.theme, appTheme),
    [overlayConfig.theme, appTheme]
  );

  const bgColor = useMemo(
    () => applyBgOpacity(pal.bg, overlayConfig.opacityPct ?? 88),
    [pal.bg, overlayConfig.opacityPct]
  );

  const fontFamilyCss = useMemo(() => {
    const found = OVERLAY_FONT_OPTIONS.find(
      (f) => f.id === overlayConfig.fontFamily
    );
    return found ? found.cssFamily : OVERLAY_FONT_OPTIONS[0].cssFamily;
  }, [overlayConfig.fontFamily]);

  const effectiveFps = previewMode && fps.fps <= 0 ? 144 : Math.round(fps.fps);
  const effectiveOneLow =
    previewMode && fps.onePctLow <= 0 ? 118 : Math.round(fps.onePctLow);
  const effectiveZeroOneLow =
    previewMode && fps.zeroOnePctLow <= 0 ? 96 : Math.round(fps.zeroOnePctLow);
  const effectiveFt =
    previewMode && fps.frametimeMs <= 0 ? 6.9 : fps.frametimeMs;

  const frametimeValues = useMemo(() => {
    if (fps.frametimeHistory.length >= 2) return fps.frametimeHistory;
    if (previewMode) {
      return [
        6.8, 7.0, 6.9, 7.2, 6.7, 6.9, 8.1, 7.0, 6.8, 6.9, 7.1, 6.8, 6.9, 7.0,
        6.8, 7.3, 6.9, 6.8,
      ];
    }
    return [16.6, 16.6];
  }, [fps.frametimeHistory, previewMode]);

  const sizeInfo = resolveOverlaySize(overlayConfig.fontSize);
  const scaleClass = sizeInfo.text;
  const fpsHeroClass = sizeInfo.hero;

  const cpuLabel = cleanHardwareLabel(telemetry.cpuName, "CPU");
  const gpuLabel = cleanHardwareLabel(telemetry.gpuName, "GPU");
  const vramText = formatVram(
    telemetry.gpuMemoryUsedMb,
    telemetry.gpuMemoryTotalMb
  );
  const cpuClockText = formatClockMhz(
    telemetry.cpuClockMhz ?? (previewMode ? 4200 : null)
  );
  const gpuClockText = formatClockMhz(
    telemetry.gpuClockMhz ?? (previewMode ? 2150 : null)
  );
  const gpuTempStyle = resolveTempStyle(telemetry.gpuTemp);
  const cpuTempStyle = resolveTempStyle(telemetry.cpuTemp);

  /* LAYOUT 1: HORIZONTAL COMPACT BAR */
  if (overlayConfig.layout === "horizontal") {
    return (
      <div
        style={{
          backgroundColor: bgColor,
          borderColor: pal.border,
          color: pal.text,
          fontFamily: fontFamilyCss,
        }}
        className={`inline-flex h-fit flex-nowrap items-center justify-between gap-x-3 rounded-2xl border px-3.5 py-2 whitespace-nowrap select-none ${
          previewMode ? "w-fit max-w-full flex-wrap gap-y-1.5" : "w-max"
        } ${scaleClass}`}
      >
        <div className="flex items-center gap-2 whitespace-nowrap">
          <img
            src={whaleRocketLogo}
            alt="WR"
            draggable={false}
            className="h-4 w-4 shrink-0 object-contain"
          />
          {overlayConfig.showFps && (
            <span
              className="font-black tabular-nums"
              style={{ color: pal.fpsAccent }}
            >
              {effectiveFps > 0 ? `${effectiveFps} FPS` : "-- FPS"}
            </span>
          )}
          {overlayConfig.showLows && (
            <span style={{ color: pal.muted }} className="tabular-nums">
              1% {effectiveOneLow > 0 ? effectiveOneLow : "--"}
            </span>
          )}
          {overlayConfig.showFrametimeGraph && (
            <span style={{ color: pal.muted }} className="tabular-nums">
              {effectiveFt > 0 ? `${effectiveFt.toFixed(1)}ms` : "--ms"}
            </span>
          )}
        </div>

        <div
          className={`flex items-center gap-x-2.5 gap-y-1 whitespace-nowrap tabular-nums ${
            previewMode ? "flex-wrap" : "flex-nowrap"
          }`}
        >
          {overlayConfig.showCpu && (
            <span className="inline-flex items-center gap-1.5">
              <strong style={{ color: pal.cpuAccent }}>CPU</strong>
              <span>{Math.round(telemetry.cpuUsage)}%</span>
              <span
                style={{
                  color: cpuTempStyle.color,
                  backgroundColor: cpuTempStyle.bg,
                }}
                className="rounded-md px-1.5 py-0.5 font-extrabold"
              >
                {telemetry.cpuTemp !== null
                  ? `${Math.round(telemetry.cpuTemp)}°C`
                  : "--°"}
              </span>
              {overlayConfig.showCpuClock && (
                <span className="rounded bg-white/10 px-1.5 py-0.5 font-bold">
                  {cpuClockText}
                </span>
              )}
            </span>
          )}
          {(overlayConfig.showGpu || overlayConfig.showVram) && (
            <span className="inline-flex items-center gap-1.5">
              <strong style={{ color: pal.gpuAccent }}>GPU</strong>
              {overlayConfig.showGpu && (
                <>
                  <span>{Math.round(telemetry.gpuUsage ?? 0)}%</span>
                  <span
                    style={{
                      color: gpuTempStyle.color,
                      backgroundColor: gpuTempStyle.bg,
                    }}
                    className="rounded-md px-1.5 py-0.5 font-extrabold"
                  >
                    {telemetry.gpuTemp !== null
                      ? `${Math.round(telemetry.gpuTemp)}°C`
                      : "--°"}
                  </span>
                </>
              )}
              {overlayConfig.showGpuClock && (
                <span className="rounded bg-white/10 px-1.5 py-0.5 font-bold">
                  {gpuClockText}
                </span>
              )}
              {overlayConfig.showVram && (
                <span style={{ color: pal.muted }}>VRAM {vramText}</span>
              )}
            </span>
          )}
          {overlayConfig.showRam && (
            <span>
              <strong style={{ color: pal.ramAccent }}>RAM</strong>{" "}
              {telemetry.ramUsedGb.toFixed(1)}G
            </span>
          )}
          {overlayConfig.showClock && (
            <span style={{ color: pal.muted }}>{clockText}</span>
          )}
        </div>
      </div>
    );
  }

  /* LAYOUT 2: MINIMAL (FPS + CPU/GPU TEMP) */
  if (overlayConfig.layout === "minimal") {
    return (
      <div
        style={{
          backgroundColor: bgColor,
          borderColor: pal.border,
          color: pal.text,
          fontFamily: fontFamilyCss,
        }}
        className={`inline-flex h-fit w-fit items-center justify-between gap-3 rounded-2xl border px-3.5 py-2 select-none ${scaleClass}`}
      >
        {overlayConfig.showFps && (
          <div className="flex items-baseline gap-1.5">
            <span
              style={{ color: pal.fpsAccent }}
              className={`${fpsHeroClass} font-black leading-none tabular-nums`}
            >
              {effectiveFps > 0 ? effectiveFps : "--"}
            </span>
            <span style={{ color: pal.muted }} className="text-[10px] font-bold">
              FPS
            </span>
          </div>
        )}

        <div className="flex items-center gap-1.5 font-extrabold tabular-nums">
          {overlayConfig.showCpu && (
            <span
              style={{
                color: cpuTempStyle.color,
                backgroundColor: cpuTempStyle.bg,
              }}
              className="rounded-lg px-2 py-0.5"
            >
              C{" "}
              {telemetry.cpuTemp !== null
                ? `${Math.round(telemetry.cpuTemp)}°`
                : "--"}
            </span>
          )}
          {overlayConfig.showGpu && (
            <span
              style={{
                color: gpuTempStyle.color,
                backgroundColor: gpuTempStyle.bg,
              }}
              className="rounded-lg px-2 py-0.5"
            >
              G{" "}
              {telemetry.gpuTemp !== null
                ? `${Math.round(telemetry.gpuTemp)}°`
                : "--"}
            </span>
          )}
        </div>
      </div>
    );
  }

  /* LAYOUT 3: VERTICAL ORGANIZED HUD (WHALE ROCKET SIGNATURE) */
  return (
    <div
      style={{
        backgroundColor: bgColor,
        borderColor: pal.border,
        color: pal.text,
        fontFamily: fontFamilyCss,
      }}
      className={`flex h-fit w-full flex-col justify-between gap-2 rounded-2xl border p-3 select-none ${scaleClass}`}
    >
      {/* 1. Top Header: Whale + FPS Hero */}
      <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
        <div className="flex items-center gap-1.5">
          <img
            src={whaleRocketLogo}
            alt="WR"
            draggable={false}
            className="h-4 w-4 shrink-0 object-contain"
          />
          <span className="text-[10px] font-extrabold uppercase tracking-wider opacity-85">
            WR Overlay
          </span>
        </div>
        {overlayConfig.showFps && (
          <div className="flex items-baseline gap-1">
            <span
              style={{ color: pal.fpsAccent }}
              className={`${fpsHeroClass} font-black leading-none tabular-nums`}
            >
              {effectiveFps > 0 ? effectiveFps : "--"}
            </span>
            <span style={{ color: pal.muted }} className="text-[9px] font-bold">
              FPS
            </span>
          </div>
        )}
      </div>

      {/* 1% Low / 0.1% Low + Frametime */}
      {overlayConfig.showLows && (
        <div
          style={{ color: pal.muted }}
          className="flex items-center justify-between text-[10px] font-semibold tabular-nums"
        >
          <span>
            1%{" "}
            <strong style={{ color: pal.text }}>
              {effectiveOneLow > 0 ? effectiveOneLow : "--"}
            </strong>
          </span>
          <span>
            0.1%{" "}
            <strong style={{ color: pal.text }}>
              {effectiveZeroOneLow > 0 ? effectiveZeroOneLow : "--"}
            </strong>
          </span>
          <span>
            {effectiveFt > 0 ? `${effectiveFt.toFixed(1)} ms` : "-- ms"}
          </span>
        </div>
      )}

      {overlayConfig.showFrametimeGraph && (
        <OverlayAreaChart
          values={frametimeValues}
          color={pal.graphLine}
          demo={previewMode && fps.frametimeHistory.length < 2}
        />
      )}

      {/* 2. CPU BLOCK */}
      {(overlayConfig.showCpu || overlayConfig.showCpuGraph) && (
        <div className="space-y-1.5 rounded-xl bg-black/20 p-2 tabular-nums">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="font-extrabold" style={{ color: pal.cpuAccent }}>
                CPU
              </span>
              {overlayConfig.showCpu && (
                <span className="font-bold">
                  {Math.round(telemetry.cpuUsage)}%
                </span>
              )}
              {overlayConfig.showCpuClock && (
                <span
                  style={{
                    backgroundColor: "rgba(255,255,255,0.10)",
                    color: pal.text,
                  }}
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-bold"
                >
                  {cpuClockText}
                </span>
              )}
            </div>

            {overlayConfig.showCpu && (
              <span
                style={{
                  color: cpuTempStyle.color,
                  backgroundColor: cpuTempStyle.bg,
                  borderColor: cpuTempStyle.border,
                }}
                className="shrink-0 rounded-lg border px-2 py-0.5 text-xs font-black leading-none"
              >
                {telemetry.cpuTemp !== null
                  ? `${Math.round(telemetry.cpuTemp)}°C`
                  : "--°C"}
              </span>
            )}
          </div>

          {overlayConfig.showHardwareNames && (
            <div
              style={{ color: pal.muted }}
              className="truncate text-[9.5px] leading-tight"
              title={cpuLabel}
            >
              {cpuLabel}
            </div>
          )}

          {overlayConfig.showCpuGraph && (
            <OverlayDotBar
              percent={telemetry.cpuUsage}
              accentColor={pal.cpuAccent}
            />
          )}
        </div>
      )}

      {/* 3. GPU + VRAM UNIFIED BLOCK */}
      {(overlayConfig.showGpu ||
        overlayConfig.showVram ||
        overlayConfig.showGpuGraph) && (
        <div className="space-y-1.5 rounded-xl bg-black/20 p-2 tabular-nums">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="font-extrabold" style={{ color: pal.gpuAccent }}>
                GPU
              </span>
              {overlayConfig.showGpu && (
                <span className="font-bold">
                  {Math.round(telemetry.gpuUsage ?? 0)}%
                </span>
              )}
              {overlayConfig.showGpuClock && (
                <span
                  style={{
                    backgroundColor: "rgba(255,255,255,0.10)",
                    color: pal.text,
                  }}
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-bold"
                >
                  {gpuClockText}
                </span>
              )}
            </div>

            {overlayConfig.showGpu && (
              <span
                style={{
                  color: gpuTempStyle.color,
                  backgroundColor: gpuTempStyle.bg,
                  borderColor: gpuTempStyle.border,
                }}
                className="shrink-0 rounded-lg border px-2 py-0.5 text-xs font-black leading-none"
              >
                {telemetry.gpuTemp !== null
                  ? `${Math.round(telemetry.gpuTemp)}°C`
                  : "--°C"}
              </span>
            )}
          </div>

          {overlayConfig.showHardwareNames && (
            <div
              style={{ color: pal.muted }}
              className="truncate text-[9.5px] leading-tight"
              title={gpuLabel}
            >
              {gpuLabel}
            </div>
          )}

          {overlayConfig.showGpuGraph && (
            <OverlayDotBar
              percent={telemetry.gpuUsage ?? 0}
              accentColor={pal.gpuAccent}
            />
          )}

          {overlayConfig.showVram && (
            <div className="flex items-center justify-between border-t border-white/10 pt-1 text-[10.5px]">
              <span style={{ color: pal.muted }} className="font-bold">
                VRAM
              </span>
              <span className="font-bold">{vramText}</span>
            </div>
          )}
        </div>
      )}

      {/* 4. RAM BLOCK */}
      {(overlayConfig.showRam || overlayConfig.showRamGraph) && (
        <div className="space-y-1.5 rounded-xl bg-black/20 p-2 tabular-nums">
          <div className="flex items-center justify-between gap-2">
            <span className="font-extrabold" style={{ color: pal.ramAccent }}>
              RAM
            </span>
            <span className="font-bold">
              {telemetry.ramUsedGb.toFixed(1)} / {telemetry.ramTotalGb.toFixed(0)}{" "}
              GB{" "}
              <span style={{ color: pal.muted }} className="font-semibold">
                ({Math.round(telemetry.ramUsagePct)}%)
              </span>
            </span>
          </div>

          {overlayConfig.showRamGraph && (
            <OverlayDotBar
              percent={telemetry.ramUsagePct}
              accentColor={pal.ramAccent}
            />
          )}
        </div>
      )}

      {/* 5. Footer Clock / Active Game */}
      {overlayConfig.showClock && (
        <div
          style={{ color: pal.muted }}
          className="flex items-center justify-between border-t border-white/10 pt-1 text-[10px]"
        >
          <span className="truncate">{fps.foregroundExe || "Em jogo"}</span>
          <span className="font-bold">{clockText}</span>
        </div>
      )}
    </div>
  );
}
