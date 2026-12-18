import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowDown,
  BatteryCharging,
  BatteryFull,
  Camera,
  Check,
  ClipboardList,
  Clock,
  Cloud,
  CloudDrizzle,
  CloudLightning,
  CloudRain,
  CloudSun,
  Cpu,
  Gamepad2,
  HardDrive,
  ListChecks,
  Lock,
  MemoryStick,
  Pause,
  Play,
  Plus,
  Power,
  Radar,
  Sparkles,
  StickyNote,
  Sun,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  Wifi,
  Zap,
} from "lucide-react";
import { memo, useEffect, useMemo, useState } from "react";
import { ExtraWidgetRenderer } from "./ExtraWidgetCards";
import { applyWidgetSkin } from "./widgetSkins";
import {
  addTodo as addTodoItem,
  clearDone,
  clockText,
  removeTodo,
  restoreTimers,
  setMinutes,
  timerLeft,
  TODO_LIMIT,
  toggleTimer,
  totalFreedText,
  type Timer,
} from "./widgetLogic";
import { formatRate, formatUptime } from "../../types/system";
import type {
  ChecklistItem,
  WeatherSnapshot,
  WidgetId,
  WidgetsStoreConfig,
  WidgetSurfacePalette,
  WidgetTelemetryPayload,
} from "../../types/widgets";

interface WidgetCardRendererProps {
  widgetId: WidgetId;
  variant?: string | null;
  telemetry: WidgetTelemetryPayload;
  palette: WidgetSurfacePalette;
  config: WidgetsStoreConfig;
  weather?: WeatherSnapshot | null;
  weatherError?: boolean;
  onRetryWeather?: () => void;
  netHistory?: number[];
  interactive?: boolean;
  onUpdateConfig?: (next: WidgetsStoreConfig) => void;
}

function tempColor(temp: number | null, fallback: string): string {
  if (temp === null) return fallback;
  if (temp >= 80) return "#f43f5e";
  if (temp >= 68) return "#f59e0b";
  return "#4ade80";
}

function WeatherGlyph({ code, className }: { code: number; className?: string }) {
  if (code === 0 || code === 1) return <Sun className={className} />;
  if (code === 2) return <CloudSun className={className} />;
  if (code >= 95) return <CloudLightning className={className} />;
  if (code >= 61) return <CloudRain className={className} />;
  if (code >= 51) return <CloudDrizzle className={className} />;
  return <Cloud className={className} />;
}

/** Whale Rocket signature linear segmented bar (matches WR Sonar visual DNA) */
function SegmentedBar({
  pct,
  activeColor,
  inactiveColor,
  segments = 10,
}: {
  pct: number;
  activeColor: string;
  inactiveColor: string;
  segments?: number;
}) {
  const filled = Math.round((Math.max(0, Math.min(100, pct)) / 100) * segments);
  return (
    <div className="flex w-full items-center gap-1">
      {Array.from({ length: segments }).map((_, idx) => (
        <span
          key={idx}
          style={{
            backgroundColor: idx < filled ? activeColor : inactiveColor,
          }}
          className="h-2 flex-1 rounded-full transition-colors duration-300"
        />
      ))}
    </div>
  );
}

/** Aplica o estilo escolhido (Vidro, Gamer ou Blocos) em volta de qualquer widget. */
export const WidgetCardRenderer = memo(function WidgetCardRenderer(props: WidgetCardRendererProps) {
  const { palette, vars } = applyWidgetSkin(props.palette, props.widgetId, props.config);
  const skin = props.config.widgetSkin ?? "glass";
  return (
    <div
      className={`wr-skin wr-skin-${skin}`}
      data-widget={props.widgetId}
      data-solid={vars["--sk-grad"] ? "" : undefined}
      data-nobg={palette.noBackground ? "" : undefined}
      style={vars as React.CSSProperties}
    >
      <WidgetCardBody {...props} palette={palette} />
    </div>
  );
});

const WidgetCardBody = memo(function WidgetCardBody({
  widgetId,
  variant,
  telemetry,
  palette,
  config,
  weather,
  weatherError,
  onRetryWeather,
  netHistory,
  interactive = true,
  onUpdateConfig,
}: WidgetCardRendererProps) {
  const [now, setNow] = useState<Date>(() => new Date());
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [newTodo, setNewTodo] = useState("");
  const [gamerActive, setGamerActive] = useState(false);
  const [gamerProfile, setGamerProfile] = useState<"light" | "turbo" | "extreme">("turbo");
  const [, setGamerCfgRaw] = useState<Record<string, unknown> | null>(null);
  const [cleanResult, setCleanResult] = useState<string | null>(null);
  const [pingResult, setPingResult] = useState<{
    ms: number;
    label: string;
    online: boolean;
  } | null>(interactive ? null : { ms: 14, label: "Cloudflare", online: true });
  const [audioVol, setAudioVol] = useState<number | null>(interactive ? null : 68);
  const [audioMuted, setAudioMuted] = useState<boolean>(false);
  const [audioDevice, setAudioDevice] = useState<string>("Saída Padrão");

  const [timers, setTimers] = useState<Timer[]>(() =>
    restoreTimers(interactive ? localStorage.getItem("wr-timers") : null)
  );
  const [timerNow, setTimerNow] = useState(() => Date.now());
  const [editingTimers, setEditingTimers] = useState(false);
  const [monthOffset, setMonthOffset] = useState(0);

  useEffect(() => {
    if (!interactive || widgetId !== "gamer-mode") return;
    // Lê o estado real no backend. Além dos eventos, repete ao focar/passar o mouse e a cada
    // poucos segundos, para o widget nunca ficar com um perfil ou estado desatualizado.
    const refresh = () => {
      invoke<{ profile?: string } & Record<string, unknown>>("get_gaming_config")
        .then((c) => {
          setGamerCfgRaw(c);
          if (c.profile === "light" || c.profile === "turbo" || c.profile === "extreme") {
            setGamerProfile(c.profile);
          }
        })
        .catch(() => {});
      invoke<{ active: boolean }>("get_gaming_session_status")
        .then((s) => setGamerActive(Boolean(s?.active)))
        .catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 4000);
    window.addEventListener("focus", refresh);
    window.addEventListener("mouseenter", refresh);
    document.addEventListener("visibilitychange", refresh);
    const uCfg = listen<{ profile?: string } & Record<string, unknown>>(
      "wr-gaming-config-updated",
      (ev) => {
        if (ev.payload) {
          setGamerCfgRaw(ev.payload);
          const p = ev.payload.profile;
          if (p === "light" || p === "turbo" || p === "extreme") {
            setGamerProfile(p);
          }
        }
      }
    );
    const uSess = listen<{ active: boolean }>("wr-gaming-session-updated", (ev) => {
      if (ev.payload) setGamerActive(Boolean(ev.payload.active));
    });
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("mouseenter", refresh);
      document.removeEventListener("visibilitychange", refresh);
      uCfg.then((f) => f()).catch(() => {});
      uSess.then((f) => f()).catch(() => {});
    };
  }, [widgetId, interactive]);

  const [audioDevices, setAudioDevices] = useState<
    { id: string; name: string; isDefault: boolean }[]
  >([]);

  useEffect(() => {
    if (!interactive || widgetId !== "audio-mixer") return;
    // Relê o volume para acompanhar mudanças feitas no teclado, no Windows ou em outro app.
    const refresh = () => {
      invoke<{
        masterVolumePct?: number;
        masterMuted?: boolean;
        devices?: { id: string; name: string; isDefault: boolean }[];
      }>("list_audio_mixer_state")
        .then((s) => {
          if (typeof s.masterVolumePct === "number") setAudioVol(Math.round(s.masterVolumePct));
          if (typeof s.masterMuted === "boolean") setAudioMuted(s.masterMuted);
          if (Array.isArray(s.devices)) {
            setAudioDevices(s.devices);
            const def = s.devices.find((d) => d.isDefault);
            if (def?.name) setAudioDevice(def.name);
          }
        })
        .catch(() => {});
    };
    refresh();
    const id = window.setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    window.addEventListener("mouseenter", refresh);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("mouseenter", refresh);
    };
  }, [widgetId, interactive]);

  useEffect(() => {
    if (!interactive) return;
    if (widgetId !== "clock-hero" && widgetId !== "calendar-card") return;
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [widgetId, interactive]);

  useEffect(() => {
    if (widgetId !== "timers-card" || !interactive) return;
    localStorage.setItem("wr-timers", JSON.stringify(timers));
    if (!timers.some((t) => t.endsAt !== null)) return;
    const tick = () => {
      const agora = Date.now();
      setTimerNow(agora);
      const done = timers.filter((t) => t.endsAt !== null && timerLeft(t, agora) === 0);
      if (done.length === 0) return;
      done.forEach((t) => {
        invoke("show_custom_tray_toast", {
          message: `Temporizador de ${t.total / 60} min finalizado!`,
        }).catch(() => {});
      });
      setTimers((prev) =>
        prev.map((t) => (done.some((d) => d.id === t.id) ? { ...t, rem: 0, endsAt: null } : t))
      );
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => clearInterval(id);
  }, [widgetId, interactive, timers]);

  const runQuickAction = async (key: string, fn: () => Promise<void>) => {
    if (!interactive || actionBusy) return;
    setActionBusy(key);
    try {
      await fn();
    } catch {
      // ignore
    } finally {
      window.setTimeout(() => setActionBusy(null), 700);
    }
  };

  const sparklinePoints = useMemo(() => {
    const pts =
      netHistory && netHistory.length >= 2
        ? netHistory
        : [14, 24, 19, 34, 28, 44, 38, 52, 46, 58, 49, 56];
    const maxVal = Math.max(10, ...pts);
    return pts
      .map((v, i) => {
        const x = (i / Math.max(1, pts.length - 1)) * 260;
        const y = 42 - (v / maxVal) * 34;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }, [netHistory]);

  const baseCardStyle: React.CSSProperties = {
    backgroundColor: palette.bg,
    color: palette.text,
    border: palette.noBackground ? "none" : `1px solid ${palette.border}`,
    textShadow: palette.noBackground
      ? "0 1px 8px rgba(0, 0, 0, 0.78)"
      : undefined,
  };

  const innerSurfaceStyle: React.CSSProperties = {
    backgroundColor: palette.noBackground
      ? "rgba(0, 0, 0, 0.22)"
      : palette.surface,
  };

  /* 1. MONITOR GERAL 4 EM 1 */
  if (widgetId === "monitor-all") {
    const rows = [
      {
        label: "CPU",
        pct: Math.round(telemetry.cpuUsage),
        extra:
          telemetry.cpuTemp !== null ? `${Math.round(telemetry.cpuTemp)}°C` : "--",
        color: palette.accent,
      },
      {
        label: "GPU",
        pct: Math.round(telemetry.gpuUsage ?? 0),
        extra:
          telemetry.gpuTemp !== null ? `${Math.round(telemetry.gpuTemp)}°C` : "--",
        color: palette.accentSecondary,
      },
      {
        label: "RAM",
        pct: Math.round(telemetry.ramUsagePct),
        extra: `${telemetry.ramUsedGb.toFixed(1)}G`,
        color: "#38bdf8",
      },
      {
        label: "DISCO",
        pct: Math.round(telemetry.diskUsagePct),
        extra:
          telemetry.diskTemp !== null
            ? `${Math.round(telemetry.diskTemp)}°C`
            : `${Math.round(telemetry.diskTotalGb - telemetry.diskUsedGb)}G`,
        color: "#f59e0b",
      },
    ];

    if (variant === "rings") {
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full flex-col justify-between rounded-[24px] p-3.5 select-none"
        >
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[11px] font-bold">Monitor Geral</span>
            <span style={{ color: palette.muted }} className="text-[10px]">
              Anéis Ao Vivo
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {rows.map((r) => {
              const radius = 20;
              const circ = 2 * Math.PI * radius;
              const dash = circ * (1 - Math.min(100, Math.max(0, r.pct)) / 100);
              return (
                <div
                  key={r.label}
                  className="flex flex-col items-center justify-center gap-1"
                >
                  <div className="relative flex h-12 w-12 items-center justify-center">
                    <svg className="h-12 w-12 -rotate-90" viewBox="0 0 48 48">
                      <circle
                        cx="24"
                        cy="24"
                        r={radius}
                        fill="none"
                        stroke="rgba(255,255,255,0.12)"
                        strokeWidth="4"
                      />
                      <circle
                        cx="24"
                        cy="24"
                        r={radius}
                        fill="none"
                        stroke={r.color}
                        strokeWidth="4"
                        strokeLinecap="round"
                        strokeDasharray={circ}
                        strokeDashoffset={dash}
                      />
                    </svg>
                    <span className="absolute text-[10.5px] font-black tabular-nums">
                      {r.pct}%
                    </span>
                  </div>
                  <span className="text-[9.5px] font-bold">{r.label}</span>
                  <span
                    style={{ color: palette.muted }}
                    className="text-[9px] tabular-nums"
                  >
                    {r.extra}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    if (variant === "minimal") {
      return (
        <div
          style={baseCardStyle}
          className="grid h-full w-full grid-cols-4 items-center gap-2 rounded-[22px] px-3.5 py-2.5 select-none"
        >
          {rows.map((r) => (
            <div key={r.label} className="flex flex-col items-center text-center">
              <span
                style={{ color: r.color }}
                className="text-[9.5px] font-extrabold tracking-wider"
              >
                {r.label}
              </span>
              <span className="mt-0.5 text-base font-black leading-none tabular-nums">
                {r.pct}%
              </span>
              <span
                style={{ color: palette.muted }}
                className="mt-0.5 text-[9px] font-semibold tabular-nums"
              >
                {r.extra}
              </span>
            </div>
          ))}
        </div>
      );
    }

    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-3.5 select-none"
      >
        <div className="flex items-center justify-between px-0.5">
          <div className="flex items-center gap-1.5">
            <span
              style={{ backgroundColor: palette.accent }}
              className="h-2 w-2 rounded-full"
            />
            <span className="text-[11px] font-bold tracking-tight">
              Monitor Geral
            </span>
          </div>
          <span
            style={{ color: palette.muted }}
            className="text-[10px] font-semibold tabular-nums"
          >
            {formatUptime(telemetry.uptimeSeconds)}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-2">
          {rows.map((r) => (
            <div
              key={r.label}
              style={innerSurfaceStyle}
              className="flex flex-col justify-between rounded-2xl p-2.5"
            >
              <span
                style={{ color: palette.muted }}
                className="text-[9px] font-bold uppercase tracking-wider"
              >
                {r.label}
              </span>
              <span className="mt-1 text-[17px] font-extrabold leading-none tabular-nums">
                {r.pct}%
              </span>
              <div
                style={{ backgroundColor: palette.surfaceStrong }}
                className="mt-2 h-1.5 w-full overflow-hidden rounded-full"
              >
                <div
                  style={{
                    width: `${Math.min(100, Math.max(6, r.pct))}%`,
                    backgroundColor: r.color,
                  }}
                  className="h-full rounded-full"
                />
              </div>
              <span
                style={{ color: palette.muted }}
                className="mt-1.5 truncate text-[10px] font-semibold tabular-nums"
              >
                {r.extra}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  /* 2. CPU & TEMPERATURA (Proporção equilibrada Whale Rocket) */
  if (widgetId === "cpu-card") {
    const usage = Math.round(telemetry.cpuUsage);
    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span
              style={innerSurfaceStyle}
              className="flex h-7 w-7 items-center justify-center rounded-xl"
            >
              <Cpu className="h-3.5 w-3.5" style={{ color: palette.accent }} />
            </span>
            <span className="text-xs font-bold tracking-tight">CPU</span>
          </div>
          <span
            style={{ color: tempColor(telemetry.cpuTemp, palette.muted) }}
            className="text-sm font-extrabold tabular-nums"
          >
            {telemetry.cpuTemp !== null
              ? `${Math.round(telemetry.cpuTemp)}°C`
              : "--°C"}
          </span>
        </div>

        <div className="flex items-baseline justify-between">
          <span className="text-[36px] font-black leading-none tracking-tight tabular-nums">
            {usage}
            <span className="ml-0.5 text-sm font-bold opacity-65">%</span>
          </span>
          <span
            style={{ color: palette.muted }}
            className="text-[11px] font-semibold"
          >
            {telemetry.cpuCores} núcleos
          </span>
        </div>

        <SegmentedBar
          pct={usage}
          activeColor={palette.accent}
          inactiveColor={palette.surfaceStrong}
          segments={10}
        />
      </div>
    );
  }

  /* 3. GPU & TEMPERATURA (Mesmo DNA visual do CPU) */
  if (widgetId === "gpu-card") {
    const usage = Math.round(telemetry.gpuUsage ?? 0);
    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-center justify-between gap-2">
          <span
            style={{
              backgroundColor: palette.noBackground
                ? "rgba(168,85,247,0.28)"
                : "rgba(168,85,247,0.18)",
              color: palette.accentSecondary,
            }}
            className="rounded-lg px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider"
          >
            GPU
          </span>
          <span
            style={{ color: tempColor(telemetry.gpuTemp, palette.muted) }}
            className="text-sm font-extrabold tabular-nums"
          >
            {telemetry.gpuTemp !== null
              ? `${Math.round(telemetry.gpuTemp)}°C`
              : "--°C"}
          </span>
        </div>

        <div>
          <span className="text-[36px] font-black leading-none tracking-tight tabular-nums">
            {usage}
            <span className="ml-0.5 text-sm font-bold opacity-65">%</span>
          </span>
          <p
            style={{ color: palette.muted }}
            className="mt-1 truncate text-[10.5px] font-semibold"
          >
            {telemetry.gpuName || "Placa de Vídeo"}
          </p>
        </div>

        <SegmentedBar
          pct={usage}
          activeColor={palette.accentSecondary}
          inactiveColor={palette.surfaceStrong}
          segments={10}
        />
      </div>
    );
  }

  /* 4. MEMÓRIA RAM + LIMPAR */
  if (widgetId === "ram-card") {
    const pct = Math.round(telemetry.ramUsagePct);
    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <MemoryStick className="h-4 w-4 text-sky-400" />
            <span className="text-xs font-bold">Memória RAM</span>
          </div>
          <button
            type="button"
            disabled={!interactive || actionBusy === "ram"}
            onClick={() =>
              runQuickAction("ram", async () => {
                await invoke("clean_ram");
                await invoke("show_custom_tray_toast", {
                  message: "Memória RAM otimizada pelo Rocket Widget!",
                });
              })
            }
            style={{ backgroundColor: palette.accent, color: "#052e16" }}
            className="cursor-pointer rounded-full px-2.5 py-0.5 text-[10px] font-extrabold transition-transform active:scale-95 disabled:opacity-60"
          >
            {actionBusy === "ram" ? "..." : "Limpar"}
          </button>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[34px] font-black leading-none tracking-tight tabular-nums">
            {pct}
            <span className="ml-0.5 text-sm font-bold opacity-65">%</span>
          </span>
          <span
            style={{ color: palette.muted }}
            className="text-[11px] font-semibold tabular-nums"
          >
            {telemetry.ramUsedGb.toFixed(1)} / {telemetry.ramTotalGb.toFixed(0)} GB
          </span>
        </div>

        <SegmentedBar
          pct={pct}
          activeColor="#38bdf8"
          inactiveColor={palette.surfaceStrong}
          segments={12}
        />
      </div>
    );
  }

  /* 5. DISCOS & ARMAZENAMENTO */
  if (widgetId === "disk-card") {
    const pct = Math.round(telemetry.diskUsagePct);
    const freeGb = Math.max(0, telemetry.diskTotalGb - telemetry.diskUsedGb);
    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <HardDrive className="h-4 w-4 text-amber-400" />
            <span className="text-xs font-bold">Disco Principal</span>
          </div>
          <span
            style={{ color: tempColor(telemetry.diskTemp, palette.muted) }}
            className="text-xs font-extrabold tabular-nums"
          >
            {telemetry.diskTemp !== null
              ? `${Math.round(telemetry.diskTemp)}°C`
              : `${Math.round(telemetry.diskActivityPct ?? 0)}% atv`}
          </span>
        </div>

        <div>
          <div className="flex items-baseline justify-between gap-1">
            <span className="text-2xl font-black leading-none tabular-nums">
              {freeGb.toFixed(0)} GB
            </span>
            <span
              style={{ color: palette.muted }}
              className="text-[10.5px] font-semibold"
            >
              livres ({pct}% usado)
            </span>
          </div>
          <div
            style={{ backgroundColor: palette.surfaceStrong }}
            className="mt-2.5 h-2 w-full overflow-hidden rounded-full"
          >
            <div
              style={{
                width: `${Math.min(100, Math.max(5, pct))}%`,
                backgroundColor: pct >= 85 ? "#f43f5e" : "#f59e0b",
              }}
              className="h-full rounded-full"
            />
          </div>
        </div>

        <div
          style={{ color: palette.muted }}
          className="flex items-center justify-between text-[10px] font-semibold tabular-nums"
        >
          <span>↓ {(telemetry.diskReadMbps ?? 0).toFixed(1)} MB/s</span>
          <span>↑ {(telemetry.diskWriteMbps ?? 0).toFixed(1)} MB/s</span>
        </div>
      </div>
    );
  }

  /* 6. REDE AO VIVO (SPARKLINE) */
  if (widgetId === "network-graph") {
    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-start justify-between">
          <div>
            <p className="text-2xl font-black leading-none tracking-tight tabular-nums">
              {formatRate(telemetry.netRxBps)}
            </p>
            <p
              style={{ color: palette.accentText }}
              className="mt-1 text-[10px] font-bold uppercase tracking-wider"
            >
              Rede em tempo real
            </p>
          </div>
          <div
            style={{ backgroundColor: palette.accent, color: "#052e16" }}
            className="flex h-7 w-7 items-center justify-center rounded-full"
          >
            <ArrowDown className="h-3.5 w-3.5 stroke-[2.5]" />
          </div>
        </div>

        <svg
          viewBox="0 0 260 44"
          className="h-10 w-full overflow-visible"
          preserveAspectRatio="none"
        >
          <polyline
            fill="none"
            stroke={palette.accent}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={sparklinePoints}
          />
        </svg>

        <div className="grid grid-cols-2 gap-2">
          <div
            style={innerSurfaceStyle}
            className="flex items-center justify-between rounded-xl px-2.5 py-1.5"
          >
            <span
              style={{ color: palette.muted }}
              className="text-[10px] font-bold"
            >
              ↓ Down
            </span>
            <span className="text-[11px] font-bold tabular-nums">
              {formatRate(telemetry.netRxBps)}
            </span>
          </div>
          <div
            style={innerSurfaceStyle}
            className="flex items-center justify-between rounded-xl px-2.5 py-1.5"
          >
            <span
              style={{ color: palette.muted }}
              className="text-[10px] font-bold"
            >
              ↑ Up
            </span>
            <span className="text-[11px] font-bold tabular-nums">
              {formatRate(telemetry.netTxBps)}
            </span>
          </div>
        </div>
      </div>
    );
  }

  /* 7. WR SONAR (PONTUAÇÃO LINEAR) */
  if (widgetId === "sonar-score") {
    const score = Math.max(0, Math.min(100, telemetry.sonarScore || 0));
    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Radar className="h-4 w-4 text-purple-400" />
            <span className="text-xs font-bold">WR Sonar</span>
          </div>
          <span
            style={{
              ...innerSurfaceStyle,
              color: palette.accentText,
            }}
            className="rounded-full px-2.5 py-0.5 text-[10px] font-bold"
          >
            {score ? telemetry.sonarStatus : "Sem leitura"}
          </span>
        </div>

        <div className="flex items-baseline justify-between">
          <p className="text-3xl font-black leading-none tabular-nums">
            {score || "--"}
            <span className="ml-0.5 text-xs font-semibold opacity-60">/100</span>
          </p>
          <button
            type="button"
            disabled={!interactive}
            onClick={() =>
              runQuickAction("open", async () => {
                await invoke("run_tray_action", { action: "show_main" });
              })
            }
            style={innerSurfaceStyle}
            className="cursor-pointer rounded-full px-2.5 py-1 text-[10px] font-bold transition-opacity hover:opacity-80"
          >
            Abrir App
          </button>
        </div>

        <SegmentedBar
          pct={score}
          activeColor={palette.accent}
          inactiveColor={palette.surfaceStrong}
          segments={14}
        />
      </div>
    );
  }

  /* 8. CENTRAL DE AÇÕES RÁPIDAS (GRADE 3x2) */
  if (widgetId === "quick-actions") {
    const tiles = [
      {
        id: "clean",
        label: "Limpeza",
        icon: Sparkles,
        fg: palette.accentText,
        run: async () => {
          await invoke("run_tray_action", { action: "rocket_cleanup" });
        },
      },
      {
        id: "ram",
        label: "RAM",
        icon: Zap,
        fg: "#c084fc",
        run: async () => {
          await invoke("clean_ram");
          await invoke("show_custom_tray_toast", {
            message: "Memória RAM liberada!",
          });
        },
      },
      {
        id: "photo",
        label: "Foto",
        icon: Camera,
        fg: palette.accentText,
        run: async () => {
          await invoke("run_tray_action", { action: "capture_photo" });
        },
      },
      {
        id: "video",
        label: "Vídeo",
        icon: Video,
        fg: "#c084fc",
        run: async () => {
          await invoke("run_tray_action", { action: "capture_video" });
        },
      },
      {
        id: "clip",
        label: "WR Clipe",
        icon: ClipboardList,
        fg: palette.accentText,
        run: async () => {
          const hist = await invoke<{ text: string }[]>("get_clipboard_history");
          if (hist && hist.length > 0) {
            await invoke("copy_clipboard_entry", { text: hist[0].text });
            const preview =
              hist[0].text.length > 42
                ? `${hist[0].text.slice(0, 42)}...`
                : hist[0].text;
            await invoke("show_custom_tray_toast", {
              message: `WR Clipe copiado: "${preview}"`,
            });
          } else {
            await invoke("run_tray_action", { action: "show_main" });
          }
        },
      },
      {
        id: "lock",
        label: "Bloquear",
        icon: Lock,
        fg: "#c084fc",
        run: async () => {
          await invoke("run_windows_power_action", { action: "lock" });
        },
      },
    ];

    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col gap-2 overflow-hidden rounded-[24px] p-3.5 select-none"
      >
        <div className="flex shrink-0 items-center justify-between px-0.5">
          <span className="text-[11px] font-bold">Ações Rápidas</span>
          <span style={{ color: palette.muted }} className="text-[10px]">
            1 clique
          </span>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-3 grid-rows-2 gap-1.5">
          {tiles.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                disabled={actionBusy === t.id}
                onClick={() => runQuickAction(t.id, t.run)}
                style={{
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  color: palette.text,
                }}
                className="flex min-h-0 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1.5 text-center transition-all hover:brightness-115 active:scale-95 disabled:opacity-60"
              >
                <Icon className="h-4 w-4 shrink-0" style={{ color: t.fg }} />
                <span className="w-full truncate text-[10px] font-bold leading-none">
                  {actionBusy === t.id ? "OK!" : t.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  /* 9. RELÓGIO (3 FORMATOS) */
  if (widgetId === "clock-hero") {
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const dateLabel = now.toLocaleDateString("pt-BR", {
      weekday: "short",
      day: "2-digit",
      month: "short",
    });

    if (variant === "analog") {
      const secDeg = now.getSeconds() * 6;
      const minDeg = now.getMinutes() * 6 + now.getSeconds() * 0.1;
      const hourDeg = (now.getHours() % 12) * 30 + now.getMinutes() * 0.5;
      return (
        <div
          style={baseCardStyle}
          className="relative flex h-full w-full items-center justify-center rounded-[24px] p-3 select-none"
        >
          <svg viewBox="0 0 120 120" className="h-full w-full">
            {Array.from({ length: 12 }).map((_, i) => (
              <line
                key={i}
                x1="60"
                y1="10"
                x2="60"
                y2={i % 3 === 0 ? "18" : "14"}
                stroke={i % 3 === 0 ? palette.text : palette.muted}
                strokeWidth={i % 3 === 0 ? "2.4" : "1.4"}
                strokeLinecap="round"
                transform={`rotate(${i * 30} 60 60)`}
              />
            ))}
            <line
              x1="60"
              y1="60"
              x2="60"
              y2="30"
              stroke={palette.text}
              strokeWidth="4"
              strokeLinecap="round"
              transform={`rotate(${hourDeg} 60 60)`}
            />
            <line
              x1="60"
              y1="60"
              x2="60"
              y2="20"
              stroke={palette.text}
              strokeWidth="2.8"
              strokeLinecap="round"
              transform={`rotate(${minDeg} 60 60)`}
            />
            <line
              x1="60"
              y1="66"
              x2="60"
              y2="18"
              stroke={palette.accent}
              strokeWidth="1.6"
              strokeLinecap="round"
              transform={`rotate(${secDeg} 60 60)`}
            />
            <circle cx="60" cy="60" r="3.8" fill={palette.accent} />
          </svg>
        </div>
      );
    }

    if (variant === "flip") {
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-[24px] p-4 select-none"
        >
          <div className="flex items-center gap-2">
            {[hh, mm].map((part, idx) => (
              <div
                key={idx}
                style={{ ...innerSurfaceStyle, borderColor: palette.border }}
                className="relative flex h-20 w-24 items-center justify-center overflow-hidden rounded-2xl border"
              >
                <div className="pointer-events-none absolute inset-x-0 top-1/2 h-[1px] bg-black/35" />
                <span className="text-[42px] font-black leading-none tracking-tight tabular-nums">
                  {part}
                </span>
              </div>
            ))}
          </div>
          <span
            style={{ color: palette.muted }}
            className="text-[10.5px] font-semibold capitalize"
          >
            {dateLabel}
          </span>
        </div>
      );
    }

    if (variant === "wide") {
      const ss = String(now.getSeconds()).padStart(2, "0");
      const fullDate = now.toLocaleDateString("pt-BR", {
        weekday: "long",
        day: "2-digit",
        month: "long",
      });
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full items-center justify-between gap-4 rounded-[24px] px-5 py-3 select-none"
        >
          <div className="flex items-baseline gap-1 tabular-nums">
            <span className="text-4xl font-black leading-none tracking-tight">
              {hh}:{mm}
            </span>
            <span
              style={{ color: palette.accentText }}
              className="text-sm font-bold"
            >
              :{ss}
            </span>
          </div>
          <div className="min-w-0 text-right">
            <p className="truncate text-xs font-bold capitalize">{fullDate}</p>
            <p style={{ color: palette.muted }} className="text-[10.5px] tabular-nums">
              {now.getFullYear()}
            </p>
          </div>
        </div>
      );
    }

    if (variant === "world") {
      const tzChoices = [
        "Europe/Lisbon",
        "America/New_York",
        "Europe/London",
        "Asia/Tokyo",
        "America/Los_Angeles",
        "America/Argentina/Buenos_Aires",
      ];
      const tz = config.worldClockTz || "Europe/Lisbon";
      const tzLabel = tz.split("/").pop()?.replace(/_/g, " ") || tz;
      let worldTime = "--:--";
      try {
        worldTime = new Intl.DateTimeFormat("pt-BR", {
          timeZone: tz,
          hour: "2-digit",
          minute: "2-digit",
        }).format(now);
      } catch {
        worldTime = `${hh}:${mm}`;
      }
      const cycleTz = () => {
        if (!interactive) return;
        const idx = tzChoices.indexOf(tz);
        const nextTz = tzChoices[(idx + 1) % tzChoices.length];
        const nextCfg = { ...config, worldClockTz: nextTz };
        if (onUpdateConfig) onUpdateConfig(nextCfg);
        else invoke("save_widgets_config", { config: nextCfg }).catch(() => {});
      };
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full flex-col justify-between gap-2 rounded-[24px] p-4 select-none"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold">Relógio Mundial</span>
            <span style={{ color: palette.muted }} className="text-[10px] capitalize">
              {dateLabel}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div style={innerSurfaceStyle} className="rounded-xl p-2.5">
              <p style={{ color: palette.muted }} className="text-[10px] font-semibold">
                Local
              </p>
              <p className="mt-1 text-2xl font-black leading-none tabular-nums">
                {hh}:{mm}
              </p>
            </div>
            <button
              type="button"
              onClick={cycleTz}
              title="Clique para alternar o fuso horário"
              style={innerSurfaceStyle}
              className="cursor-pointer rounded-xl p-2.5 text-left transition-all hover:brightness-115 active:scale-95"
            >
              <p style={{ color: palette.accentText }} className="truncate text-[10px] font-semibold">
                {tzLabel} ↻
              </p>
              <p className="mt-1 text-2xl font-black leading-none tabular-nums">
                {worldTime}
              </p>
            </button>
          </div>
        </div>
      );
    }

    if (variant === "stacked") {
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full flex-col items-center justify-center rounded-[24px] p-4 select-none"
        >
          <span
            style={{ color: palette.accent }}
            className="text-[44px] font-black leading-none tracking-tighter tabular-nums"
          >
            {hh}
          </span>
          <span className="text-[44px] font-black leading-none tracking-tighter tabular-nums">
            {mm}
          </span>
          <span
            style={{ color: palette.muted }}
            className="mt-1.5 text-[10px] font-bold uppercase tracking-widest"
          >
            {dateLabel}
          </span>
        </div>
      );
    }

    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-center justify-between">
          <span
            style={{ color: palette.accentText }}
            className="text-xs font-bold capitalize"
          >
            {dateLabel}
          </span>
          <Clock className="h-3.5 w-3.5 opacity-70" />
        </div>

        <span className="text-[46px] font-black leading-none tracking-tight tabular-nums">
          {hh}
          <span style={{ color: palette.accent }}>:</span>
          {mm}
        </span>

        <span
          style={{ color: palette.muted }}
          className="text-[10.5px] font-semibold"
        >
          Ligado há {formatUptime(telemetry.uptimeSeconds)}
        </span>
      </div>
    );
  }

  /* 10. CLIMA & PREVISÃO HORÁRIA */
  if (widgetId === "weather-card") {
    if (!weather && interactive) {
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-[24px] px-4 py-2 text-center select-none"
        >
          <p className="max-w-full truncate text-xs font-bold">{config.weatherCity || "São Paulo"}</p>
          <p style={{ color: palette.muted }} className="text-[10.5px]">
            {weatherError ? "Sem resposta do serviço de clima." : "Buscando o clima..."}
          </p>
          {weatherError && onRetryWeather && (
            <button
              type="button"
              onClick={onRetryWeather}
              style={innerSurfaceStyle}
              className="cursor-pointer rounded-full px-3 py-1 text-[10.5px] font-bold"
            >
              Tentar de novo
            </button>
          )}
        </div>
      );
    }
    // Daqui para baixo, sem "weather" é só a prévia da galeria, com valores de exemplo.
    const sample: WeatherSnapshot = {
      city: config.weatherCity || "São Paulo",
      temperatureC: 24,
      apparentC: 25,
      conditionLabel: "Parcial. nublado",
      conditionCode: 2,
      minC: 19,
      maxC: 27,
      hourly: [
        { hourLabel: "15:00", tempC: 25, code: 1 },
        { hourLabel: "16:00", tempC: 24, code: 2 },
        { hourLabel: "17:00", tempC: 22, code: 2 },
        { hourLabel: "18:00", tempC: 21, code: 3 },
      ],
      fetchedAtEpochMs: 0,
    };
    const w: WeatherSnapshot = !weather
      ? sample
      : weatherError
        ? { ...weather, conditionLabel: `Sem internet · lida às ${clockText(weather.fetchedAtEpochMs)}` }
        : weather;

    if (variant === "compact") {
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full items-center justify-between gap-3 rounded-[24px] px-4 py-3 select-none"
        >
          <div className="flex min-w-0 items-center gap-3">
            <WeatherGlyph code={w.conditionCode} className="h-8 w-8 shrink-0 text-amber-300" />
            <div className="min-w-0">
              <p className="truncate text-xs font-bold">{w.city}</p>
              <p style={{ color: palette.muted }} className="truncate text-[10.5px]">
                {w.conditionLabel}
              </p>
            </div>
          </div>
          <div className="shrink-0 text-right tabular-nums">
            <p className="text-3xl font-black leading-none">{w.temperatureC}°</p>
            <p style={{ color: palette.muted }} className="mt-1 text-[10px] font-semibold">
              {w.minC}° / {w.maxC}°
            </p>
          </div>
        </div>
      );
    }

    if (variant === "daily5") {
      const days =
        (w.daily && w.daily.length > 0) || weather
          ? (w.daily ?? []).slice(0, 5)
          : [
              { dayLabel: "Hoje", minC: w.minC, maxC: w.maxC, code: w.conditionCode },
              { dayLabel: "D+1", minC: w.minC, maxC: w.maxC + 1, code: 1 },
              { dayLabel: "D+2", minC: w.minC - 1, maxC: w.maxC, code: 2 },
              { dayLabel: "D+3", minC: w.minC, maxC: w.maxC - 1, code: 61 },
              { dayLabel: "D+4", minC: w.minC + 1, maxC: w.maxC + 1, code: 0 },
            ];
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full flex-col justify-between gap-2 rounded-[24px] p-4 select-none"
        >
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-bold">{w.city}</p>
              <p style={{ color: palette.muted }} className="text-[10px]">
                {w.conditionLabel} • Agora {w.temperatureC}°
              </p>
            </div>
            <WeatherGlyph code={w.conditionCode} className="h-6 w-6 text-amber-300" />
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {days.map((d) => (
              <div
                key={d.dayLabel}
                style={innerSurfaceStyle}
                className="flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-center"
              >
                <span style={{ color: palette.muted }} className="text-[9.5px] font-bold">
                  {d.dayLabel}
                </span>
                <WeatherGlyph code={d.code} className="h-4 w-4 text-amber-300" />
                <span className="text-[11px] font-black tabular-nums">{d.maxC}°</span>
                <span style={{ color: palette.muted }} className="text-[9.5px] tabular-nums">
                  {d.minC}°
                </span>
              </div>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-center justify-between">
          <p className="truncate text-xs font-bold">{w.city}</p>
          <WeatherGlyph
            code={w.conditionCode}
            className="h-5 w-5 text-amber-300"
          />
        </div>

        <div className="flex items-end justify-between gap-2">
          <div>
            <p
              style={{ color: palette.muted }}
              className="text-[10.5px] font-medium"
            >
              {w.conditionLabel}
            </p>
            <p className="text-4xl font-light leading-none tabular-nums">
              {w.temperatureC}°
            </p>
            <p
              style={{ color: palette.muted }}
              className="mt-1 text-[10px] font-semibold tabular-nums"
            >
              Máx {w.maxC}° • Mín {w.minC}°
            </p>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {w.hourly.slice(0, 4).map((h) => (
              <div
                key={h.hourLabel}
                className="flex flex-col items-center gap-1 text-center"
              >
                <span className="text-[11px] font-bold tabular-nums">
                  {h.tempC}°
                </span>
                <WeatherGlyph
                  code={h.code}
                  className="h-3.5 w-3.5 text-amber-300"
                />
                <span
                  style={{ color: palette.muted }}
                  className="text-[9px] tabular-nums"
                >
                  {h.hourLabel.slice(0, 5)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  /* 11. ANOTAÇÕES & CHECKLIST */
  if (widgetId === "notes-card") {
    const isChecklist = config.notesMode !== "text";

    const toggleTodo = (id: string) => {
      if (!interactive || !onUpdateConfig) return;
      const nextItems: ChecklistItem[] = config.checklistItems.map((it) =>
        it.id === id ? { ...it, done: !it.done } : it
      );
      onUpdateConfig({ ...config, checklistItems: nextItems });
    };

    const setItems = (checklistItems: ChecklistItem[]) => {
      if (!interactive || !onUpdateConfig) return;
      onUpdateConfig({ ...config, checklistItems });
    };
    const full = config.checklistItems.length >= TODO_LIMIT;
    const doneCount = config.checklistItems.filter((i) => i.done).length;

    const addTodo = () => {
      if (!interactive || !onUpdateConfig || !newTodo.trim() || full) return;
      setItems(addTodoItem(config.checklistItems, newTodo, String(Date.now())));
      setNewTodo("");
    };

    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            {isChecklist ? (
              <ListChecks className="h-4 w-4" style={{ color: palette.accent }} />
            ) : (
              <StickyNote className="h-4 w-4" style={{ color: palette.accent }} />
            )}
            <span className="text-xs font-bold">
              {isChecklist ? "Checklist" : "Anotações"}
            </span>
            {isChecklist && (
              <span style={{ color: palette.muted }} className="text-[10px] tabular-nums">
                {doneCount}/{config.checklistItems.length}
              </span>
            )}
          </div>
          {interactive && onUpdateConfig && (
            <div className="flex items-center gap-1">
            {isChecklist && doneCount > 0 && (
              <button
                type="button"
                onClick={() => setItems(clearDone(config.checklistItems))}
                style={{ ...innerSurfaceStyle, color: palette.muted }}
                className="cursor-pointer rounded-full px-2 py-0.5 text-[10px] font-semibold hover:opacity-90"
              >
                Limpar feitos
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onUpdateConfig({
                  ...config,
                  notesMode: isChecklist ? "text" : "checklist",
                })
              }
              style={{ ...innerSurfaceStyle, color: palette.muted }}
              className="cursor-pointer rounded-full px-2 py-0.5 text-[10px] font-semibold hover:opacity-90"
            >
              {isChecklist ? "Texto" : "Lista"}
            </button>
            </div>
          )}
        </div>

        {isChecklist ? (
          <div className="mt-2 flex min-h-0 flex-1 flex-col justify-between gap-2">
            <div className="min-h-0 space-y-1.5 overflow-y-auto pr-0.5">
              {config.checklistItems.map((item) => (
                <div key={item.id} className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => toggleTodo(item.id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-[11px]"
                  >
                    <span
                      style={{
                        backgroundColor: item.done ? palette.accent : palette.surfaceStrong,
                      }}
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-md"
                    >
                      {item.done && <Check className="h-3 w-3 text-slate-950" />}
                    </span>
                    <span className={`truncate ${item.done ? "line-through opacity-50" : ""}`}>
                      {item.text}
                    </span>
                  </button>
                  {interactive && onUpdateConfig && (
                    <button
                      type="button"
                      title="Apagar item"
                      aria-label={`Apagar ${item.text}`}
                      onClick={() => setItems(removeTodo(config.checklistItems, item.id))}
                      style={{ color: palette.muted }}
                      className="shrink-0 cursor-pointer px-1 text-[13px] leading-none opacity-60 hover:opacity-100"
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>

            {interactive && (
              <div className="flex items-center gap-1.5">
                <input
                  value={newTodo}
                  onChange={(e) => setNewTodo(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") addTodo();
                  }}
                  placeholder={full ? "Lista cheia: apague itens" : "Nova tarefa..."}
                  style={{
                    ...innerSurfaceStyle,
                    color: palette.text,
                  }}
                  className="min-w-0 flex-1 rounded-xl px-2.5 py-1 text-[11px] outline-none placeholder:opacity-55"
                />
                <button
                  type="button"
                  onClick={addTodo}
                  style={{ backgroundColor: palette.accent, color: "#052e16" }}
                  className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        ) : (
          <textarea
            value={config.notesText}
            readOnly={!interactive}
            onChange={(e) =>
              onUpdateConfig?.({ ...config, notesText: e.target.value })
            }
            placeholder="Escreva suas anotações..."
            style={{ ...innerSurfaceStyle, color: palette.text }}
            className="mt-2 min-h-0 flex-1 resize-none rounded-2xl p-2.5 text-[11px] leading-relaxed outline-none"
          />
        )}
      </div>
    );
  }

  /* 12. TIMERS & POMODORO */
  if (widgetId === "timers-card") {
    const fmtTimer = (sec: number) => {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      if (m === 0) return `${s}s`;
      if (s === 0) return `${m}m`;
      return `${m}:${String(s).padStart(2, "0")}`;
    };
    const update = (id: string, change: (t: Timer) => Timer) => {
      if (!interactive) return;
      setTimerNow(Date.now());
      setTimers((prev) => prev.map((x) => (x.id === id ? change(x) : x)));
    };

    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" style={{ color: palette.accent }} />
            <span className="text-xs font-bold">Timers</span>
          </div>
          <button
            type="button"
            disabled={!interactive}
            onClick={() => setEditingTimers((v) => !v)}
            style={{ color: palette.muted }}
            className="cursor-pointer text-[10px] font-semibold"
          >
            {editingTimers ? "Pronto" : "Editar tempos"}
          </button>
        </div>

        <div className="mt-2 grid flex-1 grid-cols-3 gap-2">
          {timers.map((t) =>
            editingTimers ? (
              <label
                key={t.id}
                style={innerSurfaceStyle}
                className="flex flex-col items-center justify-center rounded-[24px]"
              >
                <input
                  type="number"
                  min={1}
                  max={180}
                  defaultValue={t.total / 60}
                  onBlur={(e) => {
                    const min = Number(e.target.value);
                    if (min !== t.total / 60) update(t.id, (x) => setMinutes(x, min));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  style={{ color: palette.text }}
                  className="w-full bg-transparent text-center text-lg font-extrabold tabular-nums outline-none"
                />
                <span style={{ color: palette.muted }} className="text-[10px]">min</span>
              </label>
            ) : (
              <button
                key={t.id}
                type="button"
                title="Clique para iniciar ou pausar; dois cliques para zerar"
                onClick={() => update(t.id, (x) => toggleTimer(x, Date.now()))}
                onDoubleClick={() => update(t.id, (x) => ({ ...x, rem: x.total, endsAt: null }))}
                style={{
                  backgroundColor: t.endsAt !== null ? palette.accent : innerSurfaceStyle.backgroundColor,
                  color: t.endsAt !== null ? "#052e16" : palette.text,
                }}
                className="flex cursor-pointer flex-col items-center justify-center rounded-[24px] transition-all hover:opacity-90 active:scale-95"
              >
                <span className="text-lg font-extrabold tabular-nums">
                  {fmtTimer(timerLeft(t, timerNow))}
                </span>
                <span className="mt-1 opacity-75">
                  {t.endsAt !== null ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                </span>
              </button>
            )
          )}
        </div>
      </div>
    );
  }

  /* 13. MINI CALENDÁRIO MENSAL */
  if (widgetId === "calendar-card") {
    const year = now.getFullYear();
    const month = now.getMonth();
    const today = now.getDate();
    const monthName = now.toLocaleDateString("pt-BR", { month: "long" });

    if (variant === "year-progress") {
      const startOfYear = new Date(year, 0, 1).getTime();
      const endOfYear = new Date(year + 1, 0, 1).getTime();
      const pctYear = Math.min(
        100,
        Math.max(0, ((now.getTime() - startOfYear) / (endOfYear - startOfYear)) * 100)
      );
      const dayOfYear = Math.floor((now.getTime() - startOfYear) / 86400000) + 1;
      const totalDays = Math.round((endOfYear - startOfYear) / 86400000);
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
        >
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-bold capitalize">
              {String(today).padStart(2, "0")} de {monthName}
            </span>
            <span
              style={{ color: palette.accentText }}
              className="text-sm font-black tabular-nums"
            >
              {pctYear.toFixed(1)}%
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/12">
            <div
              className="h-full rounded-full"
              style={{
                width: `${pctYear}%`,
                background: `linear-gradient(90deg, ${palette.accent}, ${palette.accentSecondary})`,
              }}
            />
          </div>
          <div
            style={{ color: palette.muted }}
            className="flex items-center justify-between text-[10px] font-semibold tabular-nums"
          >
            <span>Dia {dayOfYear} de {totalDays}</span>
            <span>{totalDays - dayOfYear} dias restantes em {year}</span>
          </div>
        </div>
      );
    }

    if (variant === "minimal-date") {
      const weekday = now.toLocaleDateString("pt-BR", { weekday: "short" });
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full items-center justify-between gap-3 rounded-[22px] px-4 py-3 select-none"
        >
          <div>
            <p
              style={{ color: palette.accentText }}
              className="text-[10px] font-extrabold uppercase tracking-wider"
            >
              {weekday}
            </p>
            <p className="text-sm font-bold capitalize">{monthName}</p>
            <p style={{ color: palette.muted }} className="text-[10px] tabular-nums">
              {year}
            </p>
          </div>
          <span className="text-5xl font-black leading-none tracking-tight tabular-nums">
            {String(today).padStart(2, "0")}
          </span>
        </div>
      );
    }

    if (variant === "day-hero") {
      const weekday = now.toLocaleDateString("pt-BR", { weekday: "long" });
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full flex-col items-center justify-center gap-1 rounded-[24px] p-4 text-center select-none"
        >
          <span
            style={{ color: palette.accentText }}
            className="text-[11px] font-bold uppercase tracking-wider"
          >
            {weekday}
          </span>
          <span className="text-6xl font-black leading-none tracking-tight tabular-nums">
            {String(today).padStart(2, "0")}
          </span>
          <span
            style={{ color: palette.muted }}
            className="mt-1 text-xs font-semibold capitalize"
          >
            {monthName} • {year}
          </span>
        </div>
      );
    }

    if (variant === "week-strip") {
      const startOfWeek = new Date(year, month, today - now.getDay());
      const letters = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full flex-col justify-between rounded-[24px] p-3.5 select-none"
        >
          <div className="flex items-center justify-between px-0.5">
            <span className="text-xs font-bold capitalize">{monthName}</span>
            <span style={{ color: palette.muted }} className="text-[10.5px] font-semibold tabular-nums">
              {year}
            </span>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: 7 }).map((_, i) => {
              const d = new Date(startOfWeek);
              d.setDate(startOfWeek.getDate() + i);
              const isToday = d.getDate() === today && d.getMonth() === month;
              return (
                <div
                  key={i}
                  style={
                    isToday
                      ? { backgroundColor: palette.accent, color: "#052e16" }
                      : innerSurfaceStyle
                  }
                  className="flex flex-col items-center justify-center rounded-xl py-1.5"
                >
                  <span className="text-[9px] font-bold opacity-80">{letters[i]}</span>
                  <span className="mt-0.5 text-xs font-black tabular-nums">{d.getDate()}</span>
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    const shown = new Date(year, month + (interactive ? monthOffset : 0), 1);
    const shownName = shown.toLocaleDateString("pt-BR", { month: "long" });
    const shownFirstWeekday = shown.getDay();
    const shownDays = new Date(shown.getFullYear(), shown.getMonth() + 1, 0).getDate();
    const isThisMonth = shown.getMonth() === month && shown.getFullYear() === year;

    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-3.5 select-none"
      >
        <div className="flex items-center justify-between gap-2 px-0.5">
          <button
            type="button"
            title="Voltar para o mês atual"
            onClick={() => setMonthOffset(0)}
            className="cursor-pointer truncate text-xs font-bold capitalize"
          >
            {shownName}
          </button>
          <div className="flex items-center gap-1">
            <span style={{ color: palette.muted }} className="text-[11px] font-semibold tabular-nums">
              {shown.getFullYear()}
            </span>
            {interactive &&
              [-1, 1].map((step) => (
                <button
                  key={step}
                  type="button"
                  title={step < 0 ? "Mês anterior" : "Próximo mês"}
                  onClick={() => setMonthOffset((v) => v + step)}
                  style={innerSurfaceStyle}
                  className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-md text-xs font-bold"
                >
                  {step < 0 ? "‹" : "›"}
                </button>
              ))}
          </div>
        </div>

        <div className="mt-1.5 grid flex-1 grid-cols-7 place-items-center gap-y-0.5 text-center">
          {["D", "S", "T", "Q", "Q", "S", "S"].map((d, i) => (
            <span
              key={i}
              style={{ color: palette.muted }}
              className="text-[9px] font-bold"
            >
              {d}
            </span>
          ))}
          {Array.from({ length: shownFirstWeekday }).map((_, i) => (
            <span key={`e-${i}`} className="h-4 w-4" />
          ))}
          {Array.from({ length: shownDays }).map((_, i) => {
            const day = i + 1;
            const isToday = isThisMonth && day === today;
            return (
              <span
                key={day}
                style={
                  isToday
                    ? { backgroundColor: palette.accent, color: "#052e16" }
                    : undefined
                }
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] tabular-nums ${
                  isToday ? "font-black" : "font-medium opacity-85"
                }`}
              >
                {day}
              </span>
            );
          })}
        </div>
      </div>
    );
  }

  /* 14. ATALHOS DE APLICATIVOS (3 ou 6 APPS PERSONALIZÁVEIS) */
  if (widgetId === "app-shortcuts") {
    const maxSlots = variant === "3" ? 3 : 6;
    const shortcuts = (config.appShortcuts ?? []).slice(0, maxSlots);
    const accents = [
      "#4ade80",
      "#38bdf8",
      "#c084fc",
      "#fbbf24",
      "#fb7185",
      "#2dd4bf",
    ];

    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-3.5 select-none"
      >
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[11px] font-bold">Meus Aplicativos</span>
          <span style={{ color: palette.muted }} className="text-[10px]">
            {shortcuts.length} atalho(s)
          </span>
        </div>

        <div className="mt-1.5 grid flex-1 grid-cols-3 gap-2">
          {Array.from({ length: maxSlots }).map((_, idx) => {
            const sc = shortcuts[idx];
            if (!sc) {
              return (
                <div
                  key={`empty-${idx}`}
                  style={innerSurfaceStyle}
                  className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 p-2 opacity-45"
                >
                  <Plus className="h-3.5 w-3.5" />
                </div>
              );
            }
            const letter = (sc.name.trim()[0] || "A").toUpperCase();
            const color = accents[idx % accents.length];
            return (
              <button
                key={sc.id}
                type="button"
                disabled={!interactive}
                onClick={() =>
                  runQuickAction(sc.id, async () => {
                    await invoke("launch_shortcut_app", { target: sc.target });
                  })
                }
                style={innerSurfaceStyle}
                className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl p-2 transition-transform hover:scale-[1.03] active:scale-95"
              >
                <span
                  style={{
                    backgroundColor: `${color}28`,
                    color,
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-xl text-xs font-black"
                >
                  {letter}
                </span>
                <span className="w-full truncate text-center text-[10px] font-bold leading-tight">
                  {sc.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  /* 16. MODO GAMER & PERFIS */
  if (widgetId === "gamer-mode") {
    const toggleGamer = async () => {
      if (!interactive || actionBusy) return;
      setActionBusy("gamer");
      try {
        if (gamerActive) {
          const res = await invoke<{ active: boolean }>("deactivate_gaming_mode");
          setGamerActive(Boolean(res?.active));
        } else {
          const res = await invoke<{ active: boolean }>("activate_gaming_mode", {
            gameName: null,
          });
          setGamerActive(Boolean(res?.active));
        }
      } catch {
        // ignore
      } finally {
        setActionBusy(null);
      }
    };

    const switchProfile = async (next: "light" | "turbo" | "extreme") => {
      if (!interactive) return;
      setGamerProfile(next);
      try {
        // Sempre parte da configuração atual do backend (não de uma cópia antiga do widget),
        // senão o perfil escolhido aqui sobrescreveria mudanças feitas no WR Gaming.
        const fresh = await invoke<Record<string, unknown>>("get_gaming_config");
        const saved = await invoke<{ profile?: string } & Record<string, unknown>>(
          "save_gaming_config",
          { config: { ...fresh, profile: next } }
        );
        setGamerCfgRaw(saved);
      } catch {
        // ignore
      }
    };

    if (variant === "pill") {
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full items-center justify-between gap-2 rounded-full px-4 py-2 select-none"
        >
          <div className="flex items-center gap-2">
            <Gamepad2
              className="h-4 w-4"
              style={{ color: gamerActive ? palette.accentText : palette.muted }}
            />
            <span className="text-xs font-bold">
              {gamerActive ? "Modo Gamer ON" : "Modo Gamer"}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void toggleGamer()}
            style={
              gamerActive
                ? { backgroundColor: palette.accent, color: "#052e16" }
                : { ...innerSurfaceStyle, color: palette.text }
            }
            className="cursor-pointer rounded-full px-3.5 py-1.5 text-[11px] font-extrabold transition-colors"
          >
            {actionBusy === "gamer" ? "..." : gamerActive ? "Desativar" : "Ativar"}
          </button>
        </div>
      );
    }

    if (variant === "compact") {
      return (
        <div
          style={baseCardStyle}
          className="flex h-full w-full flex-col justify-between gap-2 rounded-[24px] p-3.5 select-none"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold">
              <Gamepad2 className="h-3.5 w-3.5" style={{ color: palette.accentText }} />
              Modo Gamer
            </span>
            <button
              type="button"
              onClick={() => void toggleGamer()}
              style={
                gamerActive
                  ? { backgroundColor: palette.accent, color: "#052e16" }
                  : { ...innerSurfaceStyle, color: palette.text }
              }
              className="cursor-pointer rounded-lg px-2.5 py-1 text-[10.5px] font-extrabold"
            >
              {gamerActive ? "ON" : "OFF"}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ["light", "Leve"],
                ["turbo", "Turbo"],
                ["extreme", "Extremo"],
              ] as const
            ).map(([pid, label]) => (
              <button
                key={pid}
                type="button"
                onClick={() => void switchProfile(pid)}
                style={
                  gamerProfile === pid
                    ? { backgroundColor: palette.accentSecondary, color: "#ffffff" }
                    : { ...innerSurfaceStyle, color: palette.muted }
                }
                className="cursor-pointer rounded-xl py-1.5 text-[10.5px] font-bold"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Gamepad2
              className="h-4 w-4"
              style={{ color: gamerActive ? "#4ade80" : palette.accent }}
            />
            <span className="text-xs font-bold">Modo Gamer</span>
          </div>
          <span
            style={{
              backgroundColor: gamerActive
                ? "rgba(34,197,94,0.22)"
                : palette.surfaceStrong,
              color: gamerActive ? "#4ade80" : palette.muted,
            }}
            className="rounded-full px-2 py-0.5 text-[10px] font-bold"
          >
            {gamerActive ? "Ativo" : "Inativo"}
          </span>
        </div>

        <button
          type="button"
          onClick={toggleGamer}
          style={{
            backgroundColor: gamerActive ? "#f43f5e" : "#22c55e",
            color: gamerActive ? "#ffffff" : "#020617",
          }}
          className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-2xl py-2.5 text-xs font-extrabold transition-transform active:scale-95"
        >
          <Power className="h-3.5 w-3.5" />
          {actionBusy === "gamer"
            ? "Aplicando..."
            : gamerActive
              ? "Desativar Modo Gamer"
              : "Ativar Modo Gamer"}
        </button>

        <div className="mt-2 grid grid-cols-3 gap-1.5">
          {(
            [
              { id: "light", label: "Leve" },
              { id: "turbo", label: "Turbo" },
              { id: "extreme", label: "Extremo" },
            ] as const
          ).map((p) => {
            const sel = gamerProfile === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => void switchProfile(p.id)}
                style={{
                  backgroundColor: sel ? palette.accent : palette.surface,
                  color: sel ? "#020617" : palette.text,
                }}
                className="cursor-pointer rounded-xl py-1.5 text-[11px] font-bold transition-colors"
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  /* 17. LIMPEZA RÁPIDA */
  if (widgetId === "quick-cleaner") {
    const runQuickClean = async () => {
      if (!interactive || actionBusy) return;
      setActionBusy("clean");
      setCleanResult(null);
      try {
        const res = await invoke<{ bytesFreed: number }>("run_safe_cleanup");
        await invoke("clean_ram").catch(() => {});
        setCleanResult(totalFreedText(res.bytesFreed));
      } catch (e) {
        setCleanResult(`A limpeza falhou: ${e}`);
      } finally {
        setActionBusy(null);
      }
    };

    const runRamOnly = async () => {
      if (!interactive || actionBusy) return;
      setActionBusy("ram");
      setCleanResult(null);
      try {
        await invoke("clean_ram");
        setCleanResult("Memória RAM otimizada!");
      } catch (e) {
        setCleanResult(`Não foi possível limpar a RAM: ${e}`);
      } finally {
        setActionBusy(null);
      }
    };

    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-4 w-4" style={{ color: palette.accent }} />
            <span className="text-xs font-bold">Limpeza Rápida</span>
          </div>
          <span
            style={{ color: palette.muted }}
            className="text-[10px] font-semibold tabular-nums"
          >
            RAM {Math.round(telemetry.ramUsagePct)}%
          </span>
        </div>

        <p
          style={{ color: cleanResult ? palette.accentText : palette.muted }}
          title={cleanResult ?? undefined}
          className="line-clamp-2 text-[11px] font-semibold"
        >
          {cleanResult || "Libere arquivos temporários e memória em 1 clique"}
        </p>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={runQuickClean}
            style={{ backgroundColor: palette.accent, color: "#020617" }}
            className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2 text-[11px] font-extrabold transition-transform active:scale-95"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {actionBusy === "clean" ? "Limpando..." : "Limpar PC"}
          </button>
          <button
            type="button"
            onClick={runRamOnly}
            style={{ ...innerSurfaceStyle, color: palette.text }}
            className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2 text-[11px] font-bold transition-transform active:scale-95"
          >
            <MemoryStick className="h-3.5 w-3.5" style={{ color: palette.accentSecondary }} />
            {actionBusy === "ram" ? "..." : "Limpar RAM"}
          </button>
        </div>
      </div>
    );
  }

  /* 18. CONEXÃO & PING */
  if (widgetId === "net-ping") {
    const runPing = async () => {
      if (!interactive || actionBusy) return;
      setActionBusy("ping");
      try {
        const list = await invoke<
          { label: string; avgMs: number; online: boolean }[]
        >("run_ping_check");
        const best = list.find((t) => t.online) ?? list[0];
        if (best) {
          setPingResult({
            ms: Math.round(best.avgMs),
            label: best.label,
            online: best.online,
          });
        }
      } catch {
        setPingResult({ ms: 0, label: "Sem resposta", online: false });
      } finally {
        setActionBusy(null);
      }
    };

    const quality =
      !pingResult
        ? "Pronto"
        : !pingResult.online
          ? "Offline"
          : pingResult.ms <= 35
            ? "Excelente"
            : pingResult.ms <= 80
              ? "Boa"
              : "Alta";

    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between rounded-[24px] p-4 select-none"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Wifi className="h-4 w-4" style={{ color: palette.accent }} />
            <span className="text-xs font-bold">Conexão & Ping</span>
          </div>
          <span
            style={{
              backgroundColor: palette.surfaceStrong,
              color: palette.accentText,
            }}
            className="rounded-full px-2 py-0.5 text-[10px] font-bold"
          >
            {quality}
          </span>
        </div>

        <div className="flex items-end justify-between gap-2">
          <div>
            <p className="text-2xl font-black leading-none tabular-nums">
              {pingResult ? `${pingResult.ms} ms` : "-- ms"}
            </p>
            <p
              style={{ color: palette.muted }}
              className="mt-1 text-[10px] font-medium tabular-nums"
            >
              ↓ {formatRate(telemetry.netRxBps)} • ↑ {formatRate(telemetry.netTxBps)}
            </p>
          </div>
          <button
            type="button"
            onClick={runPing}
            style={{ backgroundColor: palette.accent, color: "#020617" }}
            className="shrink-0 cursor-pointer rounded-xl px-3 py-2 text-[11px] font-extrabold transition-transform active:scale-95"
          >
            {actionBusy === "ping" ? "Testando..." : "Testar Ping"}
          </button>
        </div>
      </div>
    );
  }

  /* 19. CONTROLE DE ÁUDIO & TROCA RÁPIDA DE SAÍDA */
  if (widgetId === "audio-mixer") {
    const applyVolume = async (nextVol: number, nextMute: boolean) => {
      if (!interactive) return;
      const clamped = Math.max(0, Math.min(100, nextVol));
      setAudioVol(clamped);
      setAudioMuted(nextMute);
      try {
        await invoke("set_master_audio", {
          volumePct: clamped,
          muted: nextMute,
        });
      } catch {
        // ignore
      }
    };

    const switchOutputDevice = async (devId: string, devName: string) => {
      if (!interactive) return;
      setAudioDevice(devName);
      setAudioDevices((prev) =>
        prev.map((d) => ({ ...d, isDefault: d.id === devId }))
      );
      try {
        await invoke("set_default_audio_device", { deviceId: devId });
      } catch {
        // ignore
      }
    };

    const cycleOutput = () => {
      if (!interactive || audioDevices.length < 2) return;
      const curIdx = audioDevices.findIndex((d) => d.isDefault);
      const next = audioDevices[(curIdx + 1) % audioDevices.length];
      if (next) void switchOutputDevice(next.id, next.name);
    };

    return (
      <div
        style={baseCardStyle}
        className="flex h-full w-full flex-col justify-between gap-2 rounded-[24px] p-3.5 select-none"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {audioMuted ? (
              <VolumeX className="h-4 w-4 shrink-0 text-rose-400" />
            ) : (
              <Volume2 className="h-4 w-4 shrink-0" style={{ color: palette.accent }} />
            )}
            <span className="truncate text-xs font-bold">Áudio</span>
          </div>
          <button
            type="button"
            onClick={cycleOutput}
            title={
              audioDevices.length > 1
                ? "Clique para alternar a saída de áudio"
                : audioDevice
            }
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.border,
              color: palette.accentText,
            }}
            className="max-w-[175px] cursor-pointer truncate rounded-lg border px-2 py-0.5 text-[10px] font-semibold transition-all hover:brightness-115 active:scale-95"
          >
            {audioDevice}
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-bold tabular-nums">
            <span style={{ color: palette.muted }}>Volume Geral</span>
            <span>{audioMuted ? "Mudo" : audioVol === null ? "--" : `${audioVol}%`}</span>
          </div>
          <SegmentedBar
            pct={audioMuted ? 0 : (audioVol ?? 0)}
            activeColor={palette.accent}
            inactiveColor={palette.surfaceStrong}
            segments={12}
          />
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            disabled={audioVol === null}
            onClick={() => void applyVolume((audioVol ?? 0) - 10, false)}
            style={{ ...innerSurfaceStyle, color: palette.text }}
            className="cursor-pointer rounded-xl py-1.5 text-xs font-extrabold active:scale-95"
          >
            -10%
          </button>
          <button
            type="button"
            disabled={audioVol === null}
            onClick={() => void applyVolume(audioVol ?? 0, !audioMuted)}
            style={{
              backgroundColor: audioMuted ? "#f43f5e" : palette.surface,
              color: audioMuted ? "#ffffff" : palette.text,
            }}
            className="cursor-pointer rounded-xl py-1.5 text-[11px] font-bold active:scale-95"
          >
            {audioMuted ? "Ativar" : "Mudo"}
          </button>
          <button
            type="button"
            disabled={audioVol === null}
            onClick={() => void applyVolume((audioVol ?? 0) + 10, false)}
            style={{ ...innerSurfaceStyle, color: palette.text }}
            className="cursor-pointer rounded-xl py-1.5 text-xs font-extrabold active:scale-95"
          >
            +10%
          </button>
        </div>

        {audioDevices.length > 1 && (
          <div className="grid grid-cols-2 gap-1.5">
            {audioDevices.slice(0, 2).map((dev) => (
              <button
                key={dev.id}
                type="button"
                onClick={() => void switchOutputDevice(dev.id, dev.name)}
                title={dev.name}
                style={
                  dev.isDefault
                    ? { backgroundColor: palette.accent, color: "#052e16" }
                    : { ...innerSurfaceStyle, color: palette.text }
                }
                className="cursor-pointer truncate rounded-lg px-2 py-1 text-[10px] font-bold transition-colors active:scale-95"
              >
                {dev.name.split("(")[0].trim() || dev.name}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  /* 15. NOVOS WIDGETS EXTRAS (Energia, Calculadora, Utilitários, WR Clipe, Mídia, Cotações, Contagem, Central Overlay, Ambientes) */
  if (
    widgetId === "power-controls" ||
    widgetId === "calculator-card" ||
    widgetId === "win-tools" ||
    widgetId === "clipboard-card" ||
    widgetId === "media-controls" ||
    widgetId === "currency-card" ||
    widgetId === "countdown-card" ||
    widgetId === "gamer-hud-pad" ||
    widgetId === "env-modes"
  ) {
    return (
      <ExtraWidgetRenderer
        widgetId={widgetId}
        palette={palette}
        config={config}
        baseCardStyle={baseCardStyle}
        innerSurfaceStyle={innerSurfaceStyle}
        interactive={interactive}
        variant={variant ?? undefined}
        onUpdateConfig={onUpdateConfig}
      />
    );
  }

  /* 16. TEMPO LIGADO & BATERIA */
  return (
    <div
      style={baseCardStyle}
      className="flex h-full w-full items-center justify-between gap-3 rounded-[24px] px-4 py-3 select-none"
    >
      <div className="min-w-0">
        <p
          style={{ color: palette.muted }}
          className="text-[10px] font-bold uppercase tracking-wider"
        >
          Tempo Ligado
        </p>
        <p className="mt-1 text-xl font-black leading-none tabular-nums">
          {formatUptime(telemetry.uptimeSeconds)}
        </p>
      </div>

      <div
        style={innerSurfaceStyle}
        className="flex shrink-0 items-center gap-2 rounded-2xl px-3 py-2"
      >
        {telemetry.hasBattery ? (
          <>
            {telemetry.batteryCharging ? (
              <BatteryCharging
                className="h-5 w-5"
                style={{ color: palette.accent }}
              />
            ) : (
              <BatteryFull
                className="h-5 w-5"
                style={{ color: palette.accent }}
              />
            )}
            <span className="text-sm font-black tabular-nums">
              {telemetry.batteryPct ?? 100}%
            </span>
          </>
        ) : (
          <>
            <Zap className="h-4 w-4" style={{ color: palette.accent }} />
            <span className="text-xs font-bold">Desktop</span>
          </>
        )}
      </div>
    </div>
  );
});
