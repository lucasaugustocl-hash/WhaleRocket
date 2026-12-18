import { Activity, ArrowDown, ArrowUp, Pause, Play } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { formatRate } from "../types/system";
import type { UsagePoint } from "./LiveUsageChart";

interface LiveNetworkChartProps {
  history: UsagePoint[];
  pollIntervalMs?: number;
}

type WindowOption = 30 | 60 | 120;

interface PointCoord {
  x: number;
  y: number;
  value: number;
  index: number;
}

function buildSmoothLine(coords: PointCoord[]): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) {
    return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  }

  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function buildArea(coords: PointCoord[], height: number): string {
  if (coords.length < 2) return "";
  const line = buildSmoothLine(coords);
  const first = coords[0];
  const last = coords[coords.length - 1];
  return `${line} L ${last.x.toFixed(1)} ${height} L ${first.x.toFixed(1)} ${height} Z`;
}

function computeStats(values: number[]) {
  if (values.length === 0) return { min: 0, avg: 0, max: 0 };
  let min = values[0];
  let max = values[0];
  let sum = 0;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return { min, avg: sum / values.length, max };
}

function formatClock(ts: number): string {
  return new Date(ts).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function LiveNetworkChart({
  history,
  pollIntervalMs = 2000,
}: LiveNetworkChartProps) {
  const [windowSec, setWindowSec] = useState<WindowOption>(60);
  const [paused, setPaused] = useState(false);
  const [frozenHistory, setFrozenHistory] = useState<UsagePoint[] | null>(null);
  const [showRx, setShowRx] = useState(true);
  const [showTx, setShowTx] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const chartRef = useRef<HTMLDivElement | null>(null);

  const sourceHistory = paused && frozenHistory ? frozenHistory : history;
  const maxPoints = Math.max(
    10,
    Math.round((windowSec * 1000) / Math.max(500, pollIntervalMs))
  );
  const visibleHistory = useMemo(
    () => sourceHistory.slice(-maxPoints),
    [sourceHistory, maxPoints]
  );

  const width = 640;
  const height = 148;
  const padTop = 10;
  const padBottom = 8;
  const usableHeight = height - padTop - padBottom;

  const rxVals = useMemo(
    () => visibleHistory.map((p) => p.netRxBps ?? 0),
    [visibleHistory]
  );
  const txVals = useMemo(
    () => visibleHistory.map((p) => p.netTxBps ?? 0),
    [visibleHistory]
  );

  const rxStats = useMemo(() => computeStats(rxVals), [rxVals]);
  const txStats = useMemo(() => computeStats(txVals), [txVals]);

  const scaleMax = useMemo(() => {
    const peak = Math.max(
      showRx ? rxStats.max : 0,
      showTx ? txStats.max : 0,
      128 * 1024 // min 128 KB/s scale
    );
    return peak * 1.18;
  }, [rxStats.max, txStats.max, showRx, showTx]);

  const stepX = width / Math.max(1, maxPoints - 1);
  const startOffset = maxPoints - visibleHistory.length;

  const toCoords = (vals: number[]): PointCoord[] =>
    vals.map((v, i) => ({
      x: (startOffset + i) * stepX,
      y: padTop + usableHeight - (Math.min(v, scaleMax) / scaleMax) * usableHeight,
      value: v,
      index: i,
    }));

  const rxCoords = useMemo(() => toCoords(rxVals), [rxVals, scaleMax, maxPoints]);
  const txCoords = useMemo(() => toCoords(txVals), [txVals, scaleMax, maxPoints]);

  const rxLine = useMemo(() => buildSmoothLine(rxCoords), [rxCoords]);
  const rxArea = useMemo(() => buildArea(rxCoords, height), [rxCoords]);
  const txLine = useMemo(() => buildSmoothLine(txCoords), [txCoords]);
  const txArea = useMemo(() => buildArea(txCoords, height), [txCoords]);

  const latest = visibleHistory[visibleHistory.length - 1];
  const rxNow = latest?.netRxBps ?? 0;
  const txNow = latest?.netTxBps ?? 0;

  const hoveredPoint =
    hoverIdx !== null && visibleHistory[hoverIdx]
      ? visibleHistory[hoverIdx]
      : null;

  const togglePause = () => {
    if (!paused) {
      setFrozenHistory(history);
      setPaused(true);
    } else {
      setFrozenHistory(null);
      setPaused(false);
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!chartRef.current || visibleHistory.length === 0) return;
    const rect = chartRef.current.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const slot = relX * (maxPoints - 1) - startOffset;
    const idx = Math.max(0, Math.min(visibleHistory.length - 1, Math.round(slot)));
    setHoverIdx(idx);
  };

  return (
    <section className="wr-glass-card rounded-2xl p-5">
      {/* Header matching LiveUsageChart */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#22c55e]/15 text-[var(--accent-green-text)]">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Tráfego de Rede em Tempo Real
              </h3>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#22c55e]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-green-text)] ring-1 ring-[#22c55e]/30">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    paused ? "bg-amber-400" : "animate-pulse bg-[#22c55e]"
                  }`}
                />
                {paused ? "Pausado" : "Ao vivo"}
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Passe o mouse no gráfico para inspecionar Download e Upload ponto a ponto.
            </p>
          </div>
        </div>

        {/* Window & Pause controls (identical to LiveUsageChart) */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-0.5 rounded-xl bg-[var(--bg-subtle)] p-0.5">
            {([30, 60, 120] as const).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setWindowSec(w)}
                className={`cursor-pointer rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors ${
                  windowSec === w
                    ? "bg-[#22c55e] text-slate-950"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {w}s
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={togglePause}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
          >
            {paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
            {paused ? "Retomar" : "Pausar"}
          </button>
        </div>
      </div>

      {/* Interactive Series Pills */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2 text-xs tabular-nums">
        <button
          type="button"
          onClick={() => setShowRx((v) => (v && !showTx ? v : !v))}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition-all ${
            showRx
              ? "border-[#22c55e]/35 bg-[#22c55e]/12 text-[var(--accent-green-text)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-muted)] opacity-55"
          }`}
        >
          <ArrowDown className="h-3 w-3" />
          Download
          <strong className="text-[var(--text-primary)]">
            {formatRate(rxNow)}
          </strong>
        </button>

        <button
          type="button"
          onClick={() => setShowTx((v) => (v && !showRx ? v : !v))}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition-all ${
            showTx
              ? "border-purple-500/35 bg-purple-500/12 text-[var(--accent-purple-text)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-muted)] opacity-55"
          }`}
        >
          <ArrowUp className="h-3 w-3" />
          Upload
          <strong className="text-[var(--text-primary)]">
            {formatRate(txNow)}
          </strong>
        </button>
      </div>

      {/* Smooth SVG Chart Area */}
      <div
        ref={chartRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
        className="relative mt-3.5 h-[164px] w-full cursor-crosshair overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/35 p-2 select-none"
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="h-full w-full overflow-visible"
        >
          <defs>
            <linearGradient id="wrNetLiveRxGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#22c55e" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#22c55e" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="wrNetLiveTxGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#a855f7" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#a855f7" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {[0.25, 0.5, 0.75].map((ratio) => {
            const y = padTop + usableHeight * ratio;
            return (
              <line
                key={ratio}
                x1="0"
                y1={y}
                x2={width}
                y2={y}
                stroke="var(--border-subtle)"
                strokeDasharray="4 4"
                strokeWidth="1"
              />
            );
          })}

          {showRx && rxArea && <path d={rxArea} fill="url(#wrNetLiveRxGrad)" />}
          {showTx && txArea && <path d={txArea} fill="url(#wrNetLiveTxGrad)" />}

          {showRx && rxLine && (
            <path
              d={rxLine}
              fill="none"
              stroke="#22c55e"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {showTx && txLine && (
            <path
              d={txLine}
              fill="none"
              stroke="#a855f7"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Hover vertical guide & markers */}
          {hoverIdx !== null && rxCoords[hoverIdx] && (
            <>
              <line
                x1={rxCoords[hoverIdx].x}
                y1={0}
                x2={rxCoords[hoverIdx].x}
                y2={height}
                stroke="rgba(255,255,255,0.28)"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              {showRx && (
                <circle
                  cx={rxCoords[hoverIdx].x}
                  cy={rxCoords[hoverIdx].y}
                  r="4"
                  fill="#22c55e"
                  stroke="#052e16"
                  strokeWidth="1.5"
                />
              )}
              {showTx && txCoords[hoverIdx] && (
                <circle
                  cx={txCoords[hoverIdx].x}
                  cy={txCoords[hoverIdx].y}
                  r="4"
                  fill="#a855f7"
                  stroke="#1e1b4b"
                  strokeWidth="1.5"
                />
              )}
            </>
          )}
        </svg>

        {/* Y-Axis Scale Labels */}
        <div className="pointer-events-none absolute top-1.5 right-2 text-[10px] font-semibold text-[var(--text-muted)] tabular-nums">
          {formatRate(scaleMax)}
        </div>
        <div className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[10px] text-[var(--text-muted)]/70 tabular-nums">
          {formatRate(scaleMax / 2)}
        </div>
        <div className="pointer-events-none absolute right-2 bottom-1 text-[10px] text-[var(--text-muted)]/70 tabular-nums">
          0 KB/s
        </div>

        {/* Interactive Hover Tooltip */}
        {hoveredPoint && (
          <div className="pointer-events-none absolute top-2 left-2.5 rounded-xl border border-[var(--border-strong)] bg-[#0b0e16]/90 px-3 py-1.5 text-[11px] text-white shadow-lg tabular-nums">
            <p className="text-[10px] font-semibold text-white/55">
              {formatClock(hoveredPoint.timestamp)}
            </p>
            <div className="mt-0.5 flex items-center gap-3">
              {showRx && (
                <span className="font-semibold text-[#4ade80]">
                  ↓ {formatRate(hoveredPoint.netRxBps ?? 0)}
                </span>
              )}
              {showTx && (
                <span className="font-semibold text-purple-300">
                  ↑ {formatRate(hoveredPoint.netTxBps ?? 0)}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Stats Summary (identical to LiveUsageChart) */}
      <div className="mt-3 grid grid-cols-2 gap-2.5 text-[11px] tabular-nums">
        <div className="flex items-center justify-between rounded-xl bg-[var(--bg-subtle)]/55 px-3 py-2">
          <span className="font-semibold text-[var(--accent-green-text)]">
            Download
          </span>
          <span className="text-[var(--text-muted)]">
            Méd <strong className="text-[var(--text-primary)]">{formatRate(rxStats.avg)}</strong> • Pico{" "}
            <strong className="text-[var(--text-primary)]">{formatRate(rxStats.max)}</strong>
          </span>
        </div>
        <div className="flex items-center justify-between rounded-xl bg-[var(--bg-subtle)]/55 px-3 py-2">
          <span className="font-semibold text-[var(--accent-purple-text)]">
            Upload
          </span>
          <span className="text-[var(--text-muted)]">
            Méd <strong className="text-[var(--text-primary)]">{formatRate(txStats.avg)}</strong> • Pico{" "}
            <strong className="text-[var(--text-primary)]">{formatRate(txStats.max)}</strong>
          </span>
        </div>
      </div>
    </section>
  );
}
