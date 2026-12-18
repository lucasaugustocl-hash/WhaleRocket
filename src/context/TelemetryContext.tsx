import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ThermalPoint } from "../components/LiveThermalChart";
import type { UsagePoint } from "../components/LiveUsageChart";
import { prefetchHardwareSpecs } from "../pages/Hardware";
import { prefetchNetworkOverview } from "../pages/Network";
import { prefetchInstalledPrograms } from "../pages/Programs";
import { prefetchStartupItems } from "../pages/Startup";
import { prefetchWrLiveData } from "../pages/WrLive";
import type { AppPreferences } from "../types/settings";
import type { SystemOverview } from "../types/system";
import type { ThermalSnapshot } from "../types/temperatures";

function resolvePrimaryCpuTemp(snap: ThermalSnapshot | null): number | null {
  if (!snap) return null;
  if (snap.cpuPackageC !== null) return snap.cpuPackageC;
  if (snap.cpuCores.length > 0) {
    return Math.max(...snap.cpuCores.map((c) => c.valueC));
  }
  return null;
}

function resolvePrimaryGpuTemp(snap: ThermalSnapshot | null): number | null {
  if (!snap || snap.gpus.length === 0) return null;
  const activeGpu =
    snap.gpus.find((g) => g.coreTempC !== null) ?? snap.gpus[0];
  return activeGpu?.coreTempC ?? null;
}

// Keep up to 2 hours of continuous session telemetry (at 2s interval = 3600 points)
const MAX_SESSION_POINTS = 3600;

interface TelemetryContextValue {
  overview: SystemOverview | null;
  usageHistory: UsagePoint[];
  overviewError: string | null;
  thermal: ThermalSnapshot | null;
  thermalHistory: ThermalPoint[];
  thermalError: string | null;
  bootComplete: boolean;
  bootProgress: number;
  bootMessage: string;
}

const TelemetryContext = createContext<TelemetryContextValue | null>(null);

interface TelemetryProviderProps {
  pollIntervalMs: number;
  prefs: AppPreferences;
  onUpdatePrefs: (patch: Partial<AppPreferences>) => void;
  children: ReactNode;
}

export function TelemetryProvider({
  pollIntervalMs,
  prefs,
  onUpdatePrefs,
  children,
}: TelemetryProviderProps) {
  const [overview, setOverview] = useState<SystemOverview | null>(null);
  const [usageHistory, setUsageHistory] = useState<UsagePoint[]>([]);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [thermal, setThermal] = useState<ThermalSnapshot | null>(null);
  const [thermalHistory, setThermalHistory] = useState<ThermalPoint[]>([]);
  const [thermalError, setThermalError] = useState<string | null>(null);

  const [bootComplete, setBootComplete] = useState(false);
  const [bootProgress, setBootProgress] = useState(10);
  const [bootMessage, setBootMessage] = useState(
    "Inicializando Whale Rocket Suite..."
  );
  const [overlayFastPoll, setOverlayFastPoll] = useState(false);
  const bootStartedRef = useRef(false);
  const latestThermalRef = useRef<ThermalSnapshot | null>(null);
  const highCpuTempStreakRef = useRef(0);
  const highGpuTempStreakRef = useRef(0);
  const lastCpuAlertRef = useRef(0);
  const lastGpuAlertRef = useRef(0);
  const diskAlertSentRef = useRef(false);
  const autoCleanRanRef = useRef(false);
  const activeRocketAppRef = useRef<string | null>(null);

  // Evita acumular chamadas quando o WMI demora mais que o intervalo de atualização.
  const overviewBusyRef = useRef(false);
  const thermalBusyRef = useRef(false);

  const [battery, setBattery] = useState<{
    hasBattery: boolean;
    percent: number | null;
    charging: boolean | null;
  }>({ hasBattery: false, percent: null, charging: null });

  useEffect(() => {
    let alive = true;
    const readBattery = () => {
      invoke<{
        hasBattery: boolean;
        percent: number | null;
        charging: boolean | null;
      }>("get_battery_status")
        .then((b) => {
          if (!alive) return;
          setBattery((prev) =>
            prev.hasBattery === b.hasBattery &&
            prev.percent === b.percent &&
            prev.charging === b.charging
              ? prev
              : b
          );
        })
        .catch(() => {});
    };
    readBattery();
    const timer = window.setInterval(readBattery, 15000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const fetchOverview = useCallback(async () => {
    if (overviewBusyRef.current) return;
    overviewBusyRef.current = true;
    try {
      const data = await invoke<SystemOverview>("get_system_overview");
      setOverview(data);
      const snap = latestThermalRef.current;
      const cpuTempC = resolvePrimaryCpuTemp(snap);
      const gpuTempC = resolvePrimaryGpuTemp(snap);
      setUsageHistory((prev) => {
        const next = [
          ...prev,
          {
            cpu: data.cpuUsagePercent,
            ram: data.memoryUsagePercent,
            gpu: data.gpuUsagePercent,
            disk: data.diskActivePercent,
            diskReadBps: data.diskReadBytesPerSec,
            diskWriteBps: data.diskWriteBytesPerSec,
            netRxBps: data.netRxBytesPerSec,
            netTxBps: data.netTxBytesPerSec,
            cpuTempC,
            gpuTempC,
            timestamp: Date.now(),
            ramUsedGb: data.usedMemoryBytes / (1024 * 1024 * 1024),
            vramUsedGb:
              data.gpuMemoryUsedMb !== null
                ? data.gpuMemoryUsedMb / 1024
                : null,
          },
        ];
        return next.length > MAX_SESSION_POINTS
          ? next.slice(next.length - MAX_SESSION_POINTS)
          : next;
      });
      setOverviewError(null);
    } catch (err) {
      setOverviewError(
        err instanceof Error ? err.message : "Não foi possível ler os dados."
      );
    } finally {
      overviewBusyRef.current = false;
    }
  }, []);

  const fetchTemperatures = useCallback(async () => {
    if (thermalBusyRef.current) return;
    thermalBusyRef.current = true;
    try {
      const snap = await invoke<ThermalSnapshot>("get_temperatures");
      latestThermalRef.current = snap;
      setThermal(snap);
      const cpuTempC = resolvePrimaryCpuTemp(snap);
      const activeGpu =
        snap.gpus.find((g) => g.coreTempC !== null) ?? snap.gpus[0];
      const gpuTempC = activeGpu?.coreTempC ?? null;

      // Backfill temperature into latest usage point if it arrived without thermal data yet
      setUsageHistory((prev) => {
        if (prev.length === 0) return prev;
        const last = prev[prev.length - 1];
        if (last.cpuTempC === cpuTempC && last.gpuTempC === gpuTempC) {
          return prev;
        }
        const copy = prev.slice();
        copy[copy.length - 1] = {
          ...last,
          cpuTempC: cpuTempC ?? last.cpuTempC ?? null,
          gpuTempC: gpuTempC ?? last.gpuTempC ?? null,
        };
        return copy;
      });

      setThermalHistory((prev) => {
        const next = [
          ...prev,
          {
            cpu: cpuTempC,
            gpu: gpuTempC,
            gpuHotspot: activeGpu?.hotspotTempC ?? null,
            timestamp: Date.now(),
          },
        ];
        return next.length > MAX_SESSION_POINTS
          ? next.slice(next.length - MAX_SESSION_POINTS)
          : next;
      });
      setThermalError(null);
    } catch (err) {
      setThermalError(
        err instanceof Error
          ? err.message
          : "Não foi possível ler os sensores de temperatura."
      );
    } finally {
      thermalBusyRef.current = false;
    }
  }, []);

  // Preload ALL modules during the Splash Screen before revealing the main window
  useEffect(() => {
    if (bootStartedRef.current) return;
    bootStartedRef.current = true;

    let finished = false;
    const updateSplash = (progress: number, message: string) => {
      setBootProgress(progress);
      setBootMessage(message);
    };

    const revealMain = async () => {
      if (finished) return;
      finished = true;
      updateSplash(100, "Whale Rocket Suite pronto!");
      setTimeout(async () => {
        // 1) Rust esconde, redimensiona e centraliza; 2) a interface principal renderiza já no
        // tamanho final; 3) só então a janela é exibida (sem splash esticada nem pulo de posição).
        await invoke("finish_splash_and_show_main").catch(() => {});
        setBootComplete(true);
        window.requestAnimationFrame(() =>
          window.requestAnimationFrame(() => {
            window.setTimeout(() => {
              invoke("reveal_main_window").catch(() => {});
            }, 80);
          })
        );
      }, 220);
    };

    // Safety cap so even very slow PCs / busy WMI never get stuck forever on Splash
    const safetyTimer = window.setTimeout(() => {
      void revealMain();
    }, 20000);

    (async () => {
      updateSplash(12, "Carregando módulos do sistema...");

      const TOTAL_MODULES = 7;
      let doneCount = 0;
      const markStep = (label: string) => {
        doneCount += 1;
        const pct = Math.min(96, 12 + Math.round((doneCount / TOTAL_MODULES) * 84));
        updateSplash(pct, label);
      };

      // Wave 1: Real-time telemetry, sensors, hardware & WR Live studio
      await Promise.allSettled([
        fetchOverview().then(() => markStep("Painel Geral carregado")),
        fetchTemperatures().then(() =>
          markStep("Sensores de temperatura ativos")
        ),
        prefetchHardwareSpecs().then(() =>
          markStep("Hardware & Componentes carregados")
        ),
        prefetchWrLiveData().then(() => markStep("WR Live & Galeria prontos")),
      ]);

      // Wave 2: Network, Startup & Installed Programs (kept in second wave to prevent WMI contention)
      await Promise.allSettled([
        prefetchNetworkOverview().then(() =>
          markStep("Módulo de Rede carregado")
        ),
        prefetchStartupItems().then(() =>
          markStep("Inicialização do Windows carregada")
        ),
        prefetchInstalledPrograms().then(() =>
          markStep("Programas instalados carregados")
        ),
      ]);

      clearTimeout(safetyTimer);
      await revealMain();
    })();

    return () => {
      clearTimeout(safetyTimer);
    };
  }, [fetchOverview, fetchTemperatures]);

  // Track whether WR Gaming Overlay is active so overlay metrics refresh every 1s (RTSS-like cadence)
  useEffect(() => {
    invoke<{ overlay?: { enabled?: boolean } }>("get_gaming_config")
      .then((cfg) => setOverlayFastPoll(Boolean(cfg?.overlay?.enabled)))
      .catch(() => {});

    const unlisten = listen<{ overlay?: { enabled?: boolean } }>(
      "wr-gaming-config-updated",
      (ev) => {
        setOverlayFastPoll(Boolean(ev.payload?.overlay?.enabled));
      }
    );
    return () => {
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, []);

  // Continuous background polling from app launch until app exit (never stops when switching tabs!)
  useEffect(() => {
    const effectiveOverviewMs = overlayFastPoll
      ? Math.min(pollIntervalMs, 1000)
      : pollIntervalMs;
    const effectiveThermalMs = overlayFastPoll
      ? 1000
      : Math.max(1500, pollIntervalMs);

    const overviewTimer = window.setInterval(fetchOverview, effectiveOverviewMs);
    const thermalTimer = window.setInterval(
      fetchTemperatures,
      effectiveThermalMs
    );

    return () => {
      clearInterval(overviewTimer);
      clearInterval(thermalTimer);
    };
  }, [fetchOverview, fetchTemperatures, pollIntervalMs, overlayFastPoll]);

  // Sync live CPU, GPU, RAM, Disk & Network telemetry to the Windows system tray menu & tooltip
  useEffect(() => {
    if (!overview && !thermal) return;
    const ramUsedGb = overview
      ? overview.usedMemoryBytes / (1024 * 1024 * 1024)
      : null;
    const ramTotalGb = overview
      ? overview.totalMemoryBytes / (1024 * 1024 * 1024)
      : null;
    const primaryMount = overview?.disks[0]?.mountPoint ?? "";
    const cleanLetter = primaryMount.replace(/[^A-Za-z]/g, "").toUpperCase();
    const primaryDiskTemp =
      thermal && thermal.disks.length > 0
        ? (cleanLetter
            ? thermal.disks.find((d) =>
                d.name.toUpperCase().includes(`${cleanLetter}:`)
              )?.valueC
            : undefined) ?? thermal.disks[0].valueC
        : null;

    invoke("update_tray_telemetry", {
      cpuUsage: overview ? overview.cpuUsagePercent : null,
      gpuUsage: overview ? overview.gpuUsagePercent : null,
      cpuTemp: resolvePrimaryCpuTemp(thermal),
      gpuTemp: resolvePrimaryGpuTemp(thermal),
      ramUsage: overview ? overview.memoryUsagePercent : null,
      ramUsedGb,
      ramTotalGb,
      diskUsage: overview ? overview.diskActivePercent : null,
      diskTemp: primaryDiskTemp,
      diskReadBps: overview ? overview.diskReadBytesPerSec : null,
      diskWriteBps: overview ? overview.diskWriteBytesPerSec : null,
      netRxBps: overview ? overview.netRxBytesPerSec : null,
      netTxBps: overview ? overview.netTxBytesPerSec : null,
      uptimeSeconds: overview ? overview.uptimeSeconds : null,
    }).catch(() => {});

    // Mirror already-collected telemetry to active Rocket Desktop Widgets (zero extra CPU/WMI cost!)
    if (overview) {
      const primaryDisk = overview.disks[0];
      const diskTotalGb = primaryDisk ? primaryDisk.totalBytes / 1024 ** 3 : 512;
      const diskUsedGb = primaryDisk ? primaryDisk.usedBytes / 1024 ** 3 : 0;
      const diskUsagePct = primaryDisk ? primaryDisk.usagePercent : 0;
      // Mesma nota da tela do WR Sonar; 0 = ainda não houve leitura.
      const sonarScore = Number(localStorage.getItem("wr-sonar-score")) || 0;
      const sonarStatus =
        sonarScore >= 85 ? "Saudável" : sonarScore >= 65 ? "Bom" : "Atenção";

      const activeThermalGpu =
        thermal?.gpus.find((g) => g.coreTempC !== null || g.clockMhz !== null) ??
        thermal?.gpus[0];
      const bestCpuClockMhz =
        thermal?.cpuClockMhz ?? overview.cpuClockMhz ?? null;
      const bestGpuClockMhz =
        overview.gpuClockMhz ?? activeThermalGpu?.clockMhz ?? null;
      const bestGpuUsage =
        overview.gpuUsagePercent ?? activeThermalGpu?.loadPercent ?? null;

      invoke("broadcast_widget_telemetry", {
        payload: {
          cpuUsage: overview.cpuUsagePercent,
          cpuTemp: resolvePrimaryCpuTemp(thermal),
          cpuCores: overview.cpuCores,
          cpuName: overview.cpuBrand,
          cpuClockMhz: bestCpuClockMhz,
          gpuUsage: bestGpuUsage,
          gpuTemp: resolvePrimaryGpuTemp(thermal),
          gpuName: overview.gpuName,
          gpuMemoryUsedMb: overview.gpuMemoryUsedMb,
          gpuMemoryTotalMb: overview.gpuMemoryTotalMb,
          gpuClockMhz: bestGpuClockMhz,
          ramUsedGb: ramUsedGb ?? 0,
          ramTotalGb: ramTotalGb ?? 16,
          ramUsagePct: overview.memoryUsagePercent,
          diskUsedGb,
          diskTotalGb,
          diskUsagePct,
          diskTemp: primaryDiskTemp,
          diskActivityPct: overview.diskActivePercent,
          diskReadMbps:
            overview.diskReadBytesPerSec !== null
              ? overview.diskReadBytesPerSec / (1024 * 1024)
              : null,
          diskWriteMbps:
            overview.diskWriteBytesPerSec !== null
              ? overview.diskWriteBytesPerSec / (1024 * 1024)
              : null,
          netRxBps: overview.netRxBytesPerSec,
          netTxBps: overview.netTxBytesPerSec,
          uptimeSeconds: overview.uptimeSeconds,
          sonarScore,
          sonarStatus,
          batteryPct: battery.percent,
          batteryCharging: battery.charging,
          hasBattery: battery.hasBattery,
        },
      }).catch(() => {});

      invoke("update_gaming_thermal_peaks", {
        cpuTemp: resolvePrimaryCpuTemp(thermal),
        gpuTemp: resolvePrimaryGpuTemp(thermal),
      }).catch(() => {});
    }
  }, [overview, thermal, battery]);

  // Smart Alerts: Independent CPU/GPU Temperature & Low Primary Disk Space (Glass Toast)
  useEffect(() => {
    if (!bootComplete) return;
    const now = Date.now();
    const cooldownMs = 5 * 60 * 1000;

    if (prefs.cpuTempAlertEnabled && thermal) {
      const cpuT = resolvePrimaryCpuTemp(thermal);
      if (cpuT !== null && cpuT >= prefs.cpuTempAlertThresholdC) {
        highCpuTempStreakRef.current += 1;
        if (
          highCpuTempStreakRef.current >= 3 &&
          now - lastCpuAlertRef.current > cooldownMs
        ) {
          lastCpuAlertRef.current = now;
          invoke("show_custom_tray_toast", {
            message: `Alerta térmico: CPU atingiu ${cpuT.toFixed(0)}°C!`,
          }).catch(() => {});
        }
      } else {
        highCpuTempStreakRef.current = 0;
      }
    }

    if (prefs.gpuTempAlertEnabled && thermal) {
      const gpuT = resolvePrimaryGpuTemp(thermal);
      if (gpuT !== null && gpuT >= prefs.gpuTempAlertThresholdC) {
        highGpuTempStreakRef.current += 1;
        if (
          highGpuTempStreakRef.current >= 3 &&
          now - lastGpuAlertRef.current > cooldownMs
        ) {
          lastGpuAlertRef.current = now;
          invoke("show_custom_tray_toast", {
            message: `Alerta térmico: GPU atingiu ${gpuT.toFixed(0)}°C!`,
          }).catch(() => {});
        }
      } else {
        highGpuTempStreakRef.current = 0;
      }
    }

    if (prefs.diskAlertEnabled && !diskAlertSentRef.current && overview?.disks[0]) {
      const freePct = 100 - overview.disks[0].usagePercent;
      if (freePct <= prefs.diskAlertMinFreePct) {
        diskAlertSentRef.current = true;
        invoke("show_custom_tray_toast", {
          message: `Pouco espaço no disco ${overview.disks[0].mountPoint}: apenas ${freePct.toFixed(0)}% livre.`,
        }).catch(() => {});
      }
    }
  }, [
    bootComplete,
    thermal,
    overview,
    prefs.cpuTempAlertEnabled,
    prefs.cpuTempAlertThresholdC,
    prefs.gpuTempAlertEnabled,
    prefs.gpuTempAlertThresholdC,
    prefs.diskAlertEnabled,
    prefs.diskAlertMinFreePct,
  ]);

  // Scheduled Auto Rocket Cleanup (on startup or weekly)
  useEffect(() => {
    if (!bootComplete || autoCleanRanRef.current) return;
    if (prefs.autoCleanSchedule === "off") return;

    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const due =
      prefs.autoCleanSchedule === "startup" ||
      Date.now() - prefs.lastAutoCleanEpochMs >= sevenDaysMs;

    if (!due) return;
    autoCleanRanRef.current = true;

    const timer = window.setTimeout(async () => {
      try {
        const res = await invoke<{ bytesFreed: number }>("run_safe_cleanup");
        await invoke("clean_ram").catch(() => {});
        onUpdatePrefs({ lastAutoCleanEpochMs: Date.now() });
        const freedMb = ((res?.bytesFreed ?? 0) / (1024 * 1024)).toFixed(1);
        invoke("show_custom_tray_toast", {
          message: `Limpeza automática concluída (${freedMb} MB liberados).`,
        }).catch(() => {});
      } catch {
        // ignore silent background errors
      }
    }, 5000);

    return () => clearTimeout(timer);
  }, [
    bootComplete,
    prefs.autoCleanSchedule,
    prefs.lastAutoCleanEpochMs,
    onUpdatePrefs,
  ]);

  // Auto Profiles (Game / Heavy Work Mode): detect configured apps and toggle High Performance + RAM clean
  useEffect(() => {
    if (!bootComplete || !prefs.autoRocketEnabled || prefs.autoRocketApps.length === 0) {
      // Desligado com um app aberto: devolve a energia agora.
      if (activeRocketAppRef.current) {
        activeRocketAppRef.current = null;
        invoke("end_power_boost").catch(() => {});
      }
      return;
    }

    const checkApps = async () => {
      try {
        const matched = await invoke<string | null>("check_matching_running_app", {
          appNames: prefs.autoRocketApps,
        });
        if (matched && !activeRocketAppRef.current) {
          activeRocketAppRef.current = matched;
          await invoke("begin_power_boost").catch(() => {});
          invoke("show_custom_tray_toast", {
            message: `Modo Rocket ativado automaticamente para ${matched}.`,
          }).catch(() => {});
        } else if (!matched && activeRocketAppRef.current) {
          activeRocketAppRef.current = null;
          await invoke("end_power_boost").catch(() => {});
          invoke("show_custom_tray_toast", {
            message: "Energia restaurada após fechar o aplicativo.",
          }).catch(() => {});
        }
      } catch {
        // ignore
      }
    };

    const timer = window.setInterval(checkApps, 6000);
    return () => clearInterval(timer);
  }, [bootComplete, prefs.autoRocketEnabled, prefs.autoRocketApps]);

  return (
    <TelemetryContext.Provider
      value={{
        overview,
        usageHistory,
        overviewError,
        thermal,
        thermalHistory,
        thermalError,
        bootComplete,
        bootProgress,
        bootMessage,
      }}
    >
      {children}
    </TelemetryContext.Provider>
  );
}

export function useTelemetry(): TelemetryContextValue {
  const ctx = useContext(TelemetryContext);
  if (!ctx) {
    throw new Error("useTelemetry deve ser usado dentro de TelemetryProvider");
  }
  return ctx;
}
