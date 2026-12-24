import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowDown,
  ArrowUp,
  Camera,
  Clock,
  Coffee,
  Command,
  Cpu,
  ExternalLink,
  Gamepad2,
  HardDrive,
  Leaf,
  MemoryStick,
  Monitor,
  Power,
  Rocket,
  Scale,
  Video,
  Wifi,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import whaleRocketLogo from "../assets/whale-rocket-logo.png";
import { formatRate, formatUptime } from "../types/system";

export interface TrayTelemetrySnapshot {
  cpuUsage: number | null;
  gpuUsage: number | null;
  cpuTemp: number | null;
  gpuTemp: number | null;
  ramUsage: number | null;
  ramUsedGb: number | null;
  ramTotalGb: number | null;
  diskUsage: number | null;
  diskTemp: number | null;
  diskReadBps: number | null;
  diskWriteBps: number | null;
  netRxBps: number | null;
  netTxBps: number | null;
  uptimeSeconds: number | null;
}

function tempColorClass(temp: number | null): string {
  if (temp === null || temp <= 0) return "text-slate-400";
  if (temp >= 82) return "text-rose-400";
  if (temp >= 65) return "text-amber-300";
  return "text-slate-300";
}

export function TrayMenuWindow() {
  const [awakeActive, setAwakeActive] = useState(false);
  const [envMode, setEnvMode] = useState("work");
  const [snap, setSnap] = useState<TrayTelemetrySnapshot>({
    cpuUsage: null,
    gpuUsage: null,
    cpuTemp: null,
    gpuTemp: null,
    ramUsage: null,
    ramUsedGb: null,
    ramTotalGb: null,
    diskUsage: null,
    diskTemp: null,
    diskReadBps: null,
    diskWriteBps: null,
    netRxBps: null,
    netTxBps: null,
    uptimeSeconds: null,
  });

  useEffect(() => {
    invoke<TrayTelemetrySnapshot>("get_tray_telemetry_snapshot")
      .then((data) => {
        if (data) setSnap(data);
      })
      .catch(() => {});

    invoke<{ active: boolean }>("get_awake_status")
      .then((s) => s && setAwakeActive(Boolean(s.active)))
      .catch(() => {});
    invoke<{ activeMode: string }>("get_environment_config")
      .then((c) => c && setEnvMode(c.activeMode || "work"))
      .catch(() => {});

    const unlistenAwake = listen<{ active: boolean }>("wr-awake-updated", (ev) => {
      if (ev.payload) setAwakeActive(Boolean(ev.payload.active));
    });
    const unlistenEnv = listen<{ activeMode: string }>("wr-environment-updated", (ev) => {
      if (ev.payload?.activeMode) setEnvMode(ev.payload.activeMode);
    });

    const unlistenPromise = listen<TrayTelemetrySnapshot>(
      "tray-telemetry-snapshot",
      (ev) => {
        if (ev.payload) setSnap(ev.payload);
      }
    );

    // Mark tray menu as prewarmed and ready in Rust (never auto-shows during background prewarm)
    invoke("mark_tray_menu_ready").catch(() => {});

    const hideNow = () => {
      invoke("hide_tray_menu_window").catch(() => {});
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        hideNow();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      unlistenPromise.then((fn) => fn()).catch(() => {});
      unlistenAwake.then((fn) => fn()).catch(() => {});
      unlistenEnv.then((fn) => fn()).catch(() => {});
    };
  }, []);

  const triggerAction = (action: string) => {
    invoke("run_tray_action", { action }).catch(() => {});
  };

  const closeMenu = () => {
    invoke("hide_tray_menu_window").catch(() => {});
  };

  return (
    <div className="flex h-screen w-screen flex-col justify-between overflow-hidden border border-white/12 bg-[#0c0b14]/38 p-2.5 text-white select-none">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-1.5 pb-2">
        <div className="flex items-center gap-2">
          <img
            src={whaleRocketLogo}
            alt="Whale Rocket"
            draggable={false}
            className="h-5 w-5 object-contain"
          />
          <span className="text-xs font-semibold tracking-tight text-white">
            Whale Rocket
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-300/80 tabular-nums">
            <Clock className="h-2.5 w-2.5" />
            {snap.uptimeSeconds === null ? "--" : formatUptime(snap.uptimeSeconds)}
          </span>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={closeMenu}
            title="Fechar menu"
            className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-md text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Live Telemetry 2x2 Grid (Visual V3 com mini-barras coloridas) */}
      <div className="pointer-events-none my-1.5 space-y-1.5 tabular-nums">
        <div className="grid grid-cols-2 gap-1.5">
          {/* CPU */}
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.05] px-2.5 py-1.5">
            <div className="flex items-center justify-between text-[10px]">
              <span className="inline-flex items-center gap-1 text-slate-300">
                <Cpu className="h-3 w-3 text-purple-400" />
                CPU
              </span>
              <span className={`font-semibold ${tempColorClass(snap.cpuTemp)}`}>
                {snap.cpuTemp !== null ? `${snap.cpuTemp.toFixed(0)}°C` : "--°C"}
              </span>
            </div>
            <p className="mt-0.5 text-sm font-bold text-white">
              {snap.cpuUsage !== null ? `${snap.cpuUsage.toFixed(0)}%` : "--%"}
            </p>
            <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-purple-500 transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, snap.cpuUsage ?? 0))}%` }}
              />
            </div>
          </div>

          {/* GPU */}
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.05] px-2.5 py-1.5">
            <div className="flex items-center justify-between text-[10px]">
              <span className="inline-flex items-center gap-1 text-slate-300">
                <Monitor className="h-3 w-3 text-[#4ade80]" />
                GPU
              </span>
              <span className={`font-semibold ${tempColorClass(snap.gpuTemp)}`}>
                {snap.gpuTemp !== null ? `${snap.gpuTemp.toFixed(0)}°C` : "--°C"}
              </span>
            </div>
            <p className="mt-0.5 text-sm font-bold text-white">
              {snap.gpuUsage !== null ? `${snap.gpuUsage.toFixed(0)}%` : "--%"}
            </p>
            <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-[#22c55e] transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, snap.gpuUsage ?? 0))}%` }}
              />
            </div>
          </div>

          {/* RAM */}
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.05] px-2.5 py-1.5">
            <div className="flex items-center justify-between text-[10px]">
              <span className="inline-flex items-center gap-1 text-slate-300">
                <MemoryStick className="h-3 w-3 text-sky-400" />
                RAM
              </span>
              <span className="text-[9.5px] text-slate-400">
                {snap.ramUsedGb !== null && snap.ramTotalGb !== null
                  ? `${snap.ramUsedGb.toFixed(1)}/${snap.ramTotalGb.toFixed(0)}G`
                  : "--"}
              </span>
            </div>
            <p className="mt-0.5 text-sm font-bold text-white">
              {snap.ramUsage !== null ? `${snap.ramUsage.toFixed(0)}%` : "--%"}
            </p>
            <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-sky-400 transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, snap.ramUsage ?? 0))}%` }}
              />
            </div>
          </div>

          {/* Disk */}
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.05] px-2.5 py-1.5">
            <div className="flex items-center justify-between text-[10px]">
              <span className="inline-flex items-center gap-1 text-slate-300">
                <HardDrive className="h-3 w-3 text-amber-400" />
                Disco
              </span>
              <span className={`font-semibold ${tempColorClass(snap.diskTemp)}`}>
                {snap.diskTemp !== null && snap.diskTemp > 0
                  ? `${snap.diskTemp.toFixed(0)}°C`
                  : `L ${formatRate(snap.diskReadBps)}`}
              </span>
            </div>
            <p className="mt-0.5 text-sm font-bold text-white">
              {snap.diskUsage !== null ? `${snap.diskUsage.toFixed(0)}%` : "--%"}
            </p>
            <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-amber-400 transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, snap.diskUsage ?? 0))}%` }}
              />
            </div>
          </div>
        </div>

        {/* Network Compact Strip */}
        <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.04] px-2.5 py-1.5 text-[10.5px]">
          <span className="flex items-center gap-1.5 font-medium text-slate-300">
            <Wifi className="h-3 w-3 text-teal-400" />
            Rede
          </span>
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-0.5 font-medium text-slate-200">
              <ArrowDown className="h-2.5 w-2.5 text-[#4ade80]" />
              {formatRate(snap.netRxBps)}
            </span>
            <span className="inline-flex items-center gap-0.5 font-medium text-slate-300">
              <ArrowUp className="h-2.5 w-2.5 text-sky-400" />
              {formatRate(snap.netTxBps)}
            </span>
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="space-y-1 border-t border-white/10 pt-1.5">
        {/* Modos de Ambiente */}
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              ["balanced", "Equilibrado", Scale],
              ["gamer", "Gamer", Gamepad2],
              ["eco", "Eco", Leaf],
            ] as const
          ).map(([id, label, Icon]) => {
            const active =
              envMode === id || (id === "balanced" && envMode === "work");
            return (
              <button
                key={id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setEnvMode(id);
                  invoke("apply_environment_mode", { mode: id }).catch(() => {});
                  closeMenu();
                }}
                className={`flex cursor-pointer items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[10.5px] font-semibold transition-colors ${
                  active
                    ? "bg-[#22c55e]/25 text-[#4ade80] ring-1 ring-[#22c55e]/40"
                    : "bg-white/[0.04] text-slate-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* WR Palette & WR Awake */}
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              closeMenu();
              invoke("toggle_wr_palette").catch(() => {});
            }}
            className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-left text-[11px] font-semibold text-white transition-colors hover:bg-white/14"
          >
            <Command className="h-3.5 w-3.5 text-[#4ade80]" />
            <span>WR Palette</span>
          </button>

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const next = !awakeActive;
              setAwakeActive(next);
              invoke("set_awake_mode", {
                enabled: next,
                durationMinutes: next ? 60 : null,
                keepScreenOn: true,
              }).catch(() => {});
            }}
            className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-semibold transition-colors ${
              awakeActive
                ? "bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/40"
                : "bg-white/[0.06] text-slate-200 hover:bg-white/14"
            }`}
          >
            <Coffee className="h-3.5 w-3.5" />
            <span>{awakeActive ? "Awake ON" : "Awake 1h"}</span>
          </button>
        </div>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => triggerAction("rocket_cleanup")}
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg bg-white/[0.07] px-2.5 py-1.5 text-left text-xs font-medium text-white transition-colors hover:bg-white/15"
        >
          <Rocket className="h-3.5 w-3.5 text-slate-200" />
          <span>Limpeza Rocket</span>
        </button>

        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => triggerAction("capture_photo")}
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/12 hover:text-white"
          >
            <Camera className="h-3.5 w-3.5 text-slate-300" />
            <span>Foto</span>
          </button>

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => triggerAction("capture_video")}
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/12 hover:text-white"
          >
            <Video className="h-3.5 w-3.5 text-slate-300" />
            <span>Vídeo</span>
          </button>
        </div>
      </div>

      {/* Footer Actions */}
      <div className="mt-1 flex items-center gap-1 border-t border-white/10 pt-1.5">
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => triggerAction("show_main")}
          className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:bg-white/14"
        >
          <ExternalLink className="h-3.5 w-3.5 text-slate-300" />
          <span>Abrir App</span>
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => triggerAction("quit")}
          className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-rose-500/20 hover:text-rose-200"
        >
          <Power className="h-3.5 w-3.5" />
          <span>Sair</span>
        </button>
      </div>
    </div>
  );
}
