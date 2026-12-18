import { Pause, Play, Thermometer } from "lucide-react";
import { useMemo, useRef, useState } from "react";

export interface ThermalPoint {
  cpu: number | null;
  gpu: number | null;
  gpuHotspot?: number | null;
  timestamp: number;
}

interface LiveThermalChartProps {
  history: ThermalPoint[];
  pollIntervalMs?: number;
}

type ThermalSeries = "cpu" | "gpu";
type WindowOption = 30 | 60 | 120;

interface PointCoord {
  x: number;
  y: number;
  value: number;
  index: number;
}

const MIN_TEMP = 20;
const MAX_TEMP = 105;
const TEMP_SPAN = MAX_TEMP - MIN_TEMP;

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
  if (values.length === 0) {
    return null;
  }
  let min = values[0];
  let max = values[0];
  let sum = 0;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return {
    min,
    avg: sum / values.length,
    max,
  };
}

function formatClock(ts: number): string {
  return new Date(ts).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function LiveThermalChart({
  history,
  pollIntervalMs = 2000,
}: LiveThermalChartProps) {
  const [windowSec, setWindowSec] = useState<WindowOption>(60);
  const [paused, setPaused] = useState(false);
  const [frozenHistory, setFrozenHistory] = useState<ThermalPoint[] | null>(
    null
  );
  const [visible, setVisible] = useState<Record<ThermalSeries, boolean>>({
    cpu: true,
    gpu: true,
  });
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

  const hasCpu = visibleHistory.some((p) => p.cpu !== null);
  const hasGpu = visibleHistory.some((p) => p.gpu !== null);

  if (!hasCpu && !hasGpu) return null;

  const width = 640;
  const height = 152;
  const padTop = 8;
  const padBottom = 8;
  const usableHeight = height - padTop - padBottom;

  const latest = visibleHistory[visibleHistory.length - 1] ?? {
    cpu: null,
    gpu: null,
    gpuHotspot: null,
    timestamp: Date.now(),
  };

  const stepX = width / Math.max(1, maxPoints - 1);
  const startOffset = maxPoints - visibleHistory.length;

  const toCoords = (
    getter: (p: ThermalPoint) => number | null
  ): PointCoord[] => {
    const out: PointCoord[] = [];
    visibleHistory.forEach((p, i) => {
      const raw = getter(p);
      if (raw === null) return;
      const clamped = Math.max(MIN_TEMP, Math.min(MAX_TEMP, raw));
      const norm = (clamped - MIN_TEMP) / TEMP_SPAN;
      out.push({
        x: (startOffset + i) * stepX,
        y: padTop + usableHeight - norm * usableHeight,
        value: raw,
        index: i,
      });
    });
    return out;
  };

  const cpuCoords = useMemo(
    () => toCoords((p) => p.cpu),
    [visibleHistory, maxPoints]
  );
  const gpuCoords = useMemo(
    () => toCoords((p) => p.gpu),
    [visibleHistory, maxPoints]
  );

  const cpuLine = useMemo(() => buildSmoothLine(cpuCoords), [cpuCoords]);
  const cpuArea = useMemo(() => buildArea(cpuCoords, height), [cpuCoords]);
  const gpuLine = useMemo(() => buildSmoothLine(gpuCoords), [gpuCoords]);
  const gpuArea = useMemo(() => buildArea(gpuCoords, height), [gpuCoords]);

  const cpuStats = useMemo(
    () =>
      computeStats(
        visibleHistory
          .map((p) => p.cpu)
          .filter((v): v is number => v !== null)
      ),
    [visibleHistory]
  );
  const gpuStats = useMemo(
    () =>
      computeStats(
        visibleHistory
          .map((p) => p.gpu)
          .filter((v): v is number => v !== null)
      ),
    [visibleHistory]
  );

  const toggleSeries = (key: ThermalSeries) => {
    setVisible((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      if (!next.cpu && !next.gpu) return prev;
      return next;
    });
  };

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
    const relX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const ratio = relX / Math.max(1, rect.width);
    const slot = Math.round(ratio * (maxPoints - 1));
    const idx = slot - startOffset;
    if (idx >= 0 && idx < visibleHistory.length) {
      setHoverIdx(idx);
    } else if (visibleHistory.length > 0) {
      setHoverIdx(idx < 0 ? 0 : visibleHistory.length - 1);
    }
  };

  const hoveredPoint =
    hoverIdx !== null && visibleHistory[hoverIdx]
      ? visibleHistory[hoverIdx]
      : null;

  const hoverXPercent =
    hoverIdx !== null
      ? ((startOffset + hoverIdx) / Math.max(1, maxPoints - 1)) * 100
      : null;

  const hoverCpuCoord =
    hoverIdx !== null ? cpuCoords.find((c) => c.index === hoverIdx) : null;
  const hoverGpuCoord =
    hoverIdx !== null ? gpuCoords.find((c) => c.index === hoverIdx) : null;

  const displayPoint = hoveredPoint ?? latest;

  return (
    <section className="wr-glass-card rounded-2xl p-4 sm:p-5">
      {/* Header Row */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Thermometer className="h-4 w-4 text-[var(--accent-green-text)]" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Histórico Térmico em Tempo Real
          </h3>

          <button
            type="button"
            onClick={togglePause}
            title={
              paused
                ? "Retomar atualização ao vivo"
                : "Pausar gráfico para inspecionar"
            }
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition-colors ${
              paused
                ? "bg-amber-500/15 text-[var(--status-warning)] ring-1 ring-amber-400/30"
                : "bg-[#22c55e]/15 text-[var(--accent-green-text)] ring-1 ring-[#22c55e]/30"
            }`}
          >
            {paused ? (
              <>
                <Play className="h-2.5 w-2.5 fill-current" />
                Pausado
              </>
            ) : (
              <>
                <Pause className="h-2.5 w-2.5" />
                Ao vivo
              </>
            )}
          </button>
        </div>

        {/* Controls: Window Range + Series Toggles */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[11px]">
            {([30, 60, 120] as WindowOption[]).map((sec) => {
              const active = windowSec === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setWindowSec(sec)}
                  className={`cursor-pointer rounded-md px-2 py-0.5 font-medium transition-colors ${
                    active
                      ? "bg-[var(--bg-card-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {sec === 120 ? "2m" : `${sec}s`}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {hasCpu && (
              <button
                type="button"
                onClick={() => toggleSeries("cpu")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 transition-all ${
                  visible.cpu
                    ? "border-purple-500/40 bg-purple-500/15 text-[var(--text-primary)]"
                    : "border-transparent bg-[var(--bg-subtle)] text-[var(--text-muted)] opacity-55 hover:opacity-80"
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-purple-500" />
                <span className="text-[11px] font-medium">CPU</span>
                <strong className="text-[11px] tabular-nums">
                  {displayPoint.cpu !== null
                    ? `${displayPoint.cpu.toFixed(1)} °C`
                    : "—"}
                </strong>
              </button>
            )}

            {hasGpu && (
              <button
                type="button"
                onClick={() => toggleSeries("gpu")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 transition-all ${
                  visible.gpu
                    ? "border-[#22c55e]/40 bg-[#22c55e]/15 text-[var(--text-primary)]"
                    : "border-transparent bg-[var(--bg-subtle)] text-[var(--text-muted)] opacity-55 hover:opacity-80"
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-[#22c55e]" />
                <span className="text-[11px] font-medium">GPU</span>
                <strong className="text-[11px] tabular-nums">
                  {displayPoint.gpu !== null
                    ? `${displayPoint.gpu.toFixed(1)} °C`
                    : "—"}
                </strong>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Chart Canvas */}
      <div
        ref={chartRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
        className="relative h-40 w-full cursor-crosshair select-none"
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="h-full w-full overflow-visible"
        >
          <defs>
            <linearGradient id="wrTempCpuGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#a855f7" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#a855f7" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="wrTempGpuGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#22c55e" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#22c55e" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {[40, 65, 90].map((t) => {
            const norm = (t - MIN_TEMP) / TEMP_SPAN;
            const y = padTop + usableHeight - norm * usableHeight;
            return (
              <line
                key={t}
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

          {visible.gpu && gpuArea && <path d={gpuArea} fill="url(#wrTempGpuGrad)" />}
          {visible.cpu && cpuArea && <path d={cpuArea} fill="url(#wrTempCpuGrad)" />}

          {visible.gpu && gpuLine && (
            <path
              d={gpuLine}
              fill="none"
              stroke="#22c55e"
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}
          {visible.cpu && cpuLine && (
            <path
              d={cpuLine}
              fill="none"
              stroke="#a855f7"
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}
        </svg>

        {/* Y-Axis Labels */}
        <div className="pointer-events-none absolute inset-y-0 left-0 flex flex-col justify-between py-1 text-[10px] text-[var(--text-muted)] opacity-75">
          <span>105°C</span>
          <span>60°C</span>
          <span>20°C</span>
        </div>

        {/* Crosshair Line + Active Dots + Floating Tooltip */}
        {hoveredPoint && hoverXPercent !== null && (
          <>
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-px border-l border-dashed border-[var(--border-strong)]"
              style={{ left: `${hoverXPercent}%` }}
            />

            {visible.cpu && hoverCpuCoord && (
              <span
                className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--bg-card)] bg-purple-500"
                style={{
                  left: `${hoverXPercent}%`,
                  top: `${(hoverCpuCoord.y / height) * 100}%`,
                }}
              />
            )}
            {visible.gpu && hoverGpuCoord && (
              <span
                className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--bg-card)] bg-[#22c55e]"
                style={{
                  left: `${hoverXPercent}%`,
                  top: `${(hoverGpuCoord.y / height) * 100}%`,
                }}
              />
            )}

            <div
              className="pointer-events-none absolute top-2 z-20 min-w-[152px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card-hover)] px-3 py-2 text-[11px] backdrop-blur-md"
              style={{
                left:
                  hoverXPercent > 68
                    ? `calc(${hoverXPercent}% - 164px)`
                    : `calc(${hoverXPercent}% + 12px)`,
              }}
            >
              <p className="mb-1.5 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] tabular-nums">
                {formatClock(hoveredPoint.timestamp)}
              </p>
              <div className="space-y-1">
                {visible.cpu && hoveredPoint.cpu !== null && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                      <span className="h-2 w-2 rounded-full bg-purple-500" />
                      CPU
                    </span>
                    <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                      {hoveredPoint.cpu.toFixed(1)} °C
                    </span>
                  </div>
                )}
                {visible.gpu && hoveredPoint.gpu !== null && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                      <span className="h-2 w-2 rounded-full bg-[#22c55e]" />
                      GPU
                    </span>
                    <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                      {hoveredPoint.gpu.toFixed(1)} °C
                    </span>
                  </div>
                )}
                {visible.gpu &&
                  hoveredPoint.gpuHotspot !== null &&
                  hoveredPoint.gpuHotspot !== undefined && (
                    <div className="flex items-center justify-between gap-3 text-[10px] text-[var(--text-muted)]">
                      <span>Hotspot</span>
                      <span className="font-medium tabular-nums">
                        {hoveredPoint.gpuHotspot.toFixed(1)} °C
                      </span>
                    </div>
                  )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Time Axis */}
      <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--text-muted)] opacity-75 tabular-nums">
        <span>-{windowSec === 120 ? "2m" : `${windowSec}s`}</span>
        <span>-{windowSec / 2}s</span>
        <span>Agora</span>
      </div>

      {/* Live Statistics Strip (Min / Avg / Peak) */}
      <div
        className={`mt-4 grid grid-cols-1 gap-2.5 border-t border-[var(--border-subtle)] pt-3.5 ${
          cpuStats && gpuStats ? "sm:grid-cols-2" : "sm:grid-cols-1"
        }`}
      >
        {cpuStats && (
          <div
            className={`rounded-xl bg-[var(--bg-subtle)] px-3 py-2 transition-opacity ${
              visible.cpu ? "opacity-100" : "opacity-45"
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                <span className="h-2 w-2 rounded-full bg-purple-500" />
                CPU
              </span>
              <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                Pico {cpuStats.max.toFixed(1)} °C
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
              <span>Mín {cpuStats.min.toFixed(1)} °C</span>
              <span className="font-medium text-[var(--text-secondary)]">
                Média {cpuStats.avg.toFixed(1)} °C
              </span>
            </div>
          </div>
        )}

        {gpuStats && (
          <div
            className={`rounded-xl bg-[var(--bg-subtle)] px-3 py-2 transition-opacity ${
              visible.gpu ? "opacity-100" : "opacity-45"
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                <span className="h-2 w-2 rounded-full bg-[#22c55e]" />
                GPU
              </span>
              <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                Pico {gpuStats.max.toFixed(1)} °C
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
              <span>Mín {gpuStats.min.toFixed(1)} °C</span>
              <span className="font-medium text-[var(--text-secondary)]">
                Média {gpuStats.avg.toFixed(1)} °C
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
