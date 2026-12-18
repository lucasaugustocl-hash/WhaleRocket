import { Thermometer, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

interface RadialGaugeCardProps {
  title: string;
  valueLabel: string;
  subtitle: string;
  detail: string;
  percent: number;
  icon: LucideIcon;
  accent?: "green" | "purple";
  sparkline?: number[];
  temperatureC?: number | null;
}

const SEGMENTS = 24;
const SPARK_POINTS = 18;
const SPARK_SLIDE_MS = 900;
/** Constante de tempo (ms) da suavização exponencial dos valores. */
const VALUE_TAU_MS = 280;

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

/** Acompanha o alvo com suavização exponencial a 60 fps (sem "degraus"). */
function useSmoothedValue(target: number): number {
  const [value, setValue] = useState(target);
  const valueRef = useRef(target);
  const targetRef = useRef(target);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    targetRef.current = target;
    if (prefersReducedMotion()) {
      valueRef.current = target;
      setValue(target);
      return;
    }
    if (rafRef.current !== null) return;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      const diff = targetRef.current - valueRef.current;
      if (Math.abs(diff) < 0.005) {
        valueRef.current = targetRef.current;
        setValue(valueRef.current);
        rafRef.current = null;
        return;
      }
      valueRef.current += diff * (1 - Math.exp(-dt / VALUE_TAU_MS));
      setValue(valueRef.current);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [target]);

  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    },
    [],
  );

  return value;
}

/**
 * Progresso 1 → 0 a cada nova amostra do gráfico, para o traçado deslizar
 * continuamente para a esquerda em vez de "pular" a cada leitura.
 */
function useSlideProgress(trigger: string): number {
  const [slide, setSlide] = useState(0);
  const firstRef = useRef(true);

  useEffect(() => {
    if (firstRef.current) {
      firstRef.current = false;
      return;
    }
    if (prefersReducedMotion()) return;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / SPARK_SLIDE_MS);
      const eased = 1 - Math.pow(1 - t, 3);
      setSlide(1 - eased);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    setSlide(1);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [trigger]);

  return slide;
}

function buildSparklinePaths(
  points: number[],
  width: number,
  height: number,
  slide: number,
) {
  // Precisamos de SPARK_POINTS + 1 pontos: o extra entra deslizando pela direita.
  const total = SPARK_POINTS + 1;
  const src = points.length > 0 ? points : [0];
  const padded =
    src.length >= total
      ? src.slice(-total)
      : [...Array<number>(total - src.length).fill(src[0]), ...src];

  const padY = 3;
  const usableH = height - padY * 2;
  const stepX = width / (SPARK_POINTS - 1);
  const yOf = (v: number) =>
    padY + usableH - (Math.max(0, Math.min(100, v)) / 100) * usableH;

  const coords = padded.map((v, i) => ({
    x: (i - 1 + slide) * stepX,
    y: yOf(v),
  }));

  // Curva suave (Catmull-Rom → Bézier cúbica).
  let line = `M${coords[0].x.toFixed(2)},${coords[0].y.toFixed(2)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[i - 1] ?? coords[i];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    line += ` C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`;
  }

  const first = coords[0];
  const lastPt = coords[coords.length - 1];
  const area = `${line} L${lastPt.x.toFixed(2)},${height} L${first.x.toFixed(2)},${height} Z`;

  // O ponto indicador acompanha a leitura mais recente, interpolada ao sair do slide.
  const prevV = padded[padded.length - 2];
  const lastV = padded[padded.length - 1];
  const dotY = yOf(prevV + (lastV - prevV) * (1 - slide));

  return { line, area, last: { x: width, y: dotY } };
}

export function RadialGaugeCard({
  title,
  valueLabel,
  subtitle,
  detail,
  percent,
  icon: Icon,
  accent = "green",
  sparkline,
  temperatureC,
}: RadialGaugeCardProps) {
  const gradId = useId();
  const clamped = Math.max(0, Math.min(100, percent));
  const smoothPercent = useSmoothedValue(clamped);
  const fillSegments = (smoothPercent / 100) * SEGMENTS;
  const activeSegments = Math.ceil(fillSegments - 0.001);
  const clipId = `${gradId}-clip`;
  const sparkKey = sparkline
    ? `${sparkline.length}|${sparkline[0]}|${sparkline[sparkline.length - 1]}`
    : "";
  const slide = useSlideProgress(sparkKey);

  const hasTemp =
    typeof temperatureC === "number" &&
    Number.isFinite(temperatureC) &&
    temperatureC > 0;
  const tempBadgeClass = !hasTemp
    ? ""
    : temperatureC >= 82
      ? "bg-rose-500/15 text-[var(--status-danger)] ring-rose-500/30"
      : temperatureC >= 65
        ? "bg-amber-500/15 text-[var(--status-warning)] ring-amber-400/30"
        : "bg-sky-500/15 text-sky-400 ring-sky-400/25";

  const accentHex = accent === "green" ? "#22c55e" : "#a855f7";
  const accentTextClass =
    accent === "green"
      ? "text-[var(--accent-green-text)]"
      : "text-[var(--accent-purple-text)]";

  // Split numeric part and "%" for cleaner editorial typography
  const hasPercent = valueLabel.endsWith("%");
  const rawNumber = hasPercent ? valueLabel.slice(0, -1) : valueLabel;
  const numericTarget = /^-?\d+(\.\d+)?$/.test(rawNumber)
    ? Number.parseFloat(rawNumber)
    : null;
  const decimals = rawNumber.includes(".") ? rawNumber.split(".")[1].length : 0;
  const smoothNumber = useSmoothedValue(numericTarget ?? 0);
  const mainNumber =
    numericTarget === null ? rawNumber : smoothNumber.toFixed(decimals);

  const statusInfo =
    clamped >= 88
      ? { label: "Alto", dot: "bg-rose-500", text: "text-[var(--status-danger)]" }
      : clamped >= 65
        ? { label: "Moderado", dot: "bg-amber-400", text: "text-[var(--status-warning)]" }
        : {
            label: "Estável",
            dot: accent === "green" ? "bg-[#22c55e]" : "bg-purple-500",
            text: "text-[var(--text-muted)]",
          };

  const spark =
    sparkline && sparkline.length > 0
      ? buildSparklinePaths(sparkline, 96, 36, slide)
      : null;

  return (
    <div className="wr-glass-card-interactive flex min-w-0 flex-col justify-between gap-4 overflow-hidden rounded-2xl p-4 sm:p-5">
      {/* Top Row: Icon + Title + Live Status */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon
            className={`h-[18px] w-[18px] shrink-0 ${accentTextClass}`}
            strokeWidth={2.1}
          />
          <span className="truncate text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            {title}
          </span>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium ${statusInfo.text}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${statusInfo.dot}`} />
          {statusInfo.label}
        </span>
      </div>

      {/* Middle Row: Big Metric (left) + Prominent Temperature & Live Sparkline (right) */}
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-0.5 leading-none">
            <span className="text-3xl font-bold tracking-tight text-[var(--text-primary)] tabular-nums">
              {mainNumber}
            </span>
            {hasPercent && (
              <span className="text-base font-semibold text-[var(--text-muted)]">
                %
              </span>
            )}
          </div>
          <p
            className="mt-1.5 truncate text-xs font-medium text-[var(--text-secondary)]"
            title={detail}
          >
            {detail}
          </p>
        </div>

        <div className="flex shrink-0 flex-col items-end gap-1.5">
          {hasTemp && (
            <span
              title="Temperatura atual do componente"
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-sm font-bold leading-tight tabular-nums ring-1 ${tempBadgeClass}`}
            >
              <Thermometer className="h-3.5 w-3.5 shrink-0" />
              {temperatureC.toFixed(0)}°C
            </span>
          )}

          {spark ? (
            <div className={`${hasTemp ? "h-7" : "h-9"} w-24 shrink-0`} aria-hidden="true">
              <svg viewBox="0 0 96 36" className="h-full w-full overflow-visible">
                <defs>
                  <clipPath id={clipId}>
                    <rect x="0" y="-4" width="96" height="46" />
                  </clipPath>
                  <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={accentHex} stopOpacity="0.32" />
                    <stop offset="100%" stopColor={accentHex} stopOpacity="0" />
                  </linearGradient>
                </defs>
                <g clipPath={`url(#${clipId})`}>
                  <path d={spark.area} fill={`url(#${gradId})`} />
                  <path
                    d={spark.line}
                    fill="none"
                    stroke={accentHex}
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
                <circle
                  cx={spark.last.x}
                  cy={spark.last.y}
                  r="2.8"
                  fill={accentHex}
                />
              </svg>
            </div>
          ) : !hasTemp ? (
            <div className="shrink-0 text-right">
              <span className="text-[10px] font-medium tracking-wide text-[var(--text-muted)] uppercase">
                Livre
              </span>
              <p className={`text-xs font-semibold tabular-nums ${accentTextClass}`}>
                {(100 - clamped).toFixed(0)}%
              </p>
            </div>
          ) : null}
        </div>
      </div>

      {/* Segmented Precision Meter */}
      <div className="space-y-2">
        <div
          className="flex h-3.5 items-center gap-[3px]"
          role="progressbar"
          aria-valuenow={Math.round(clamped)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${title}: ${valueLabel}`}
        >
          {Array.from({ length: SEGMENTS }).map((_, idx) => {
            const isFilled = idx < activeSegments;
            const isTip = idx === activeSegments - 1 && activeSegments > 0;
            // O último segmento "enche" aos poucos, em vez de acender de uma vez.
            const tipFraction = Math.max(0, Math.min(1, fillSegments - idx));
            const segRatio = (idx + 1) / SEGMENTS;

            let colorClass = "bg-[var(--border-subtle)]";
            if (isFilled) {
              if (segRatio > 0.88) {
                colorClass = "bg-rose-500";
              } else if (segRatio > 0.72) {
                colorClass = "bg-amber-400";
              } else {
                colorClass = accent === "green" ? "bg-[#22c55e]" : "bg-purple-500";
              }
            }

            return (
              <span
                key={idx}
                className={`flex-1 rounded-full transition-[height,background-color] duration-300 ease-out ${
                  isTip ? "h-3.5" : isFilled ? "h-2.5" : "h-2"
                } ${colorClass}`}
                style={{
                  opacity: isTip ? 0.45 + 0.55 * tipFraction : isFilled ? 1 : 0.6,
                }}
              />
            );
          })}
        </div>

        <p
          className="truncate text-[11px] text-[var(--text-muted)]"
          title={subtitle}
        >
          {subtitle}
        </p>
      </div>
    </div>
  );
}
