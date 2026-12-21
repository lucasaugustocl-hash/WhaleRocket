import { GamingBoostInsights } from "../components/gaming/GamingBoostInsights";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  AppWindow,
  BellOff,
  CheckCircle2,
  ClipboardList,
  Clock,
  Cloud,
  Eye,
  EyeOff,
  Flame,
  FolderSync,
  Gamepad2,
  Gauge,
  Globe,
  Headphones,
  Layers,
  MessageSquare,
  Monitor,
  Music,
  Palette,
  Plus,
  Power,
  RefreshCw,
  Rocket,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Video,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { GamingOverlayHud } from "../components/GamingOverlayHud";
import {
  WrClipboardTab,
  WrSyncTab,
} from "../components/gaming/WrGamingExtrasTabs";
import { ModuleWhaleEmblem } from "../components/ModuleWhaleEmblem";
import type { AppTheme } from "../components/Sidebar";
import { useTelemetry } from "../context/TelemetryContext";
import { WrLive } from "./WrLive";
import {
  OVERLAY_FONT_OPTIONS,
  OVERLAY_SIZE_OPTIONS,
  OVERLAY_THEME_OPTIONS,
  type FpsMetricsSnapshot,
  type GameScanResult,
  type GamingBoostProfile,
  type GamingOverlayFontSize,
  type GamingOverlayLayout,
  type GamingOverlayPosition,
  type GamingSessionStatus,
  type GamingStoreConfig,
  type MonitoredGame,
} from "../types/gaming";
import {
  DEFAULT_WIDGET_TELEMETRY,
  type WidgetTelemetryPayload,
} from "../types/widgets";

interface WrGamingProps {
  theme: AppTheme;
}

const PROFILES: {
  id: GamingBoostProfile;
  title: string;
  desc: string;
  badge: string;
}[] = [
  {
    id: "light",
    title: "Leve",
    badge: "Básico",
    desc: "Energia em melhor desempenho, pausar wallpaper e silenciar notificações",
  },
  {
    id: "turbo",
    title: "Turbo",
    badge: "Recomendado",
    desc: "Tudo do Leve + prioridade alta no jogo, MMCSS/GPU e pausar Search/SysMain",
  },
  {
    id: "extreme",
    title: "Extremo",
    badge: "Máximo FPS",
    desc: "Tudo do Turbo + apps escolhidos em modo de eficiência, sem fechar",
  },
];

const POSITIONS: { id: GamingOverlayPosition; label: string }[] = [
  { id: "top-left", label: "Topo Esq." },
  { id: "top-center", label: "Topo Centro" },
  { id: "top-right", label: "Topo Dir." },
  { id: "bottom-left", label: "Inferior Esq." },
  { id: "bottom-right", label: "Inferior Dir." },
];

type ProcessBadgeMeta = {
  name: string;
  category: string;
  icon: typeof Gamepad2;
  accentBg: string;
  accentText: string;
};

const KNOWN_APPS: Record<string, ProcessBadgeMeta> = {
  "chrome.exe": {
    name: "Google Chrome",
    category: "Navegador",
    icon: Globe,
    accentBg: "bg-sky-500/15",
    accentText: "text-sky-400",
  },
  "msedge.exe": {
    name: "Microsoft Edge",
    category: "Navegador",
    icon: Globe,
    accentBg: "bg-cyan-500/15",
    accentText: "text-cyan-400",
  },
  "opera.exe": {
    name: "Opera",
    category: "Navegador",
    icon: Globe,
    accentBg: "bg-rose-500/15",
    accentText: "text-rose-400",
  },
  "opera_gx.exe": {
    name: "Opera GX",
    category: "Navegador",
    icon: Globe,
    accentBg: "bg-pink-500/15",
    accentText: "text-pink-400",
  },
  "firefox.exe": {
    name: "Mozilla Firefox",
    category: "Navegador",
    icon: Flame,
    accentBg: "bg-orange-500/15",
    accentText: "text-orange-400",
  },
  "brave.exe": {
    name: "Brave Browser",
    category: "Navegador",
    icon: Shield,
    accentBg: "bg-amber-500/15",
    accentText: "text-amber-400",
  },
  "spotify.exe": {
    name: "Spotify",
    category: "Música",
    icon: Music,
    accentBg: "bg-emerald-500/15",
    accentText: "text-emerald-400",
  },
  "discord.exe": {
    name: "Discord",
    category: "Comunicação",
    icon: Headphones,
    accentBg: "bg-indigo-500/15",
    accentText: "text-indigo-400",
  },
  "teams.exe": {
    name: "Microsoft Teams",
    category: "Comunicação",
    icon: MessageSquare,
    accentBg: "bg-violet-500/15",
    accentText: "text-violet-400",
  },
  "ms-teams.exe": {
    name: "Microsoft Teams",
    category: "Comunicação",
    icon: MessageSquare,
    accentBg: "bg-violet-500/15",
    accentText: "text-violet-400",
  },
  "slack.exe": {
    name: "Slack",
    category: "Comunicação",
    icon: MessageSquare,
    accentBg: "bg-fuchsia-500/15",
    accentText: "text-fuchsia-400",
  },
  "telegram.exe": {
    name: "Telegram",
    category: "Mensagens",
    icon: MessageSquare,
    accentBg: "bg-sky-500/15",
    accentText: "text-sky-400",
  },
  "whatsapp.exe": {
    name: "WhatsApp",
    category: "Mensagens",
    icon: MessageSquare,
    accentBg: "bg-green-500/15",
    accentText: "text-green-400",
  },
  "onedrive.exe": {
    name: "Microsoft OneDrive",
    category: "Nuvem",
    icon: Cloud,
    accentBg: "bg-blue-500/15",
    accentText: "text-blue-400",
  },
  "obs64.exe": {
    name: "OBS Studio",
    category: "Captura",
    icon: Video,
    accentBg: "bg-purple-500/15",
    accentText: "text-purple-400",
  },
  "steam.exe": {
    name: "Steam",
    category: "Launcher",
    icon: Gamepad2,
    accentBg: "bg-slate-500/20",
    accentText: "text-slate-300",
  },
  "epicgameslauncher.exe": {
    name: "Epic Games",
    category: "Launcher",
    icon: Gamepad2,
    accentBg: "bg-slate-500/20",
    accentText: "text-slate-300",
  },
  "code.exe": {
    name: "Visual Studio Code",
    category: "Editor",
    icon: Terminal,
    accentBg: "bg-blue-500/15",
    accentText: "text-blue-400",
  },
};

function formatFriendlyExeName(exe: string): string {
  const base = exe
    .replace(/\.exe$/i, "")
    .replace(/[-_]?win64[-_]?shipping/gi, "")
    .replace(/[-_]?win32[-_]?shipping/gi, "")
    .replace(/client$/i, "")
    .replace(/[-_]+/g, " ")
    .trim();
  if (!base) return exe;
  return base
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function getAppMeta(exe: string): ProcessBadgeMeta {
  const key = exe.trim().toLowerCase();
  const known = KNOWN_APPS[key];
  if (known) return known;
  return {
    name: formatFriendlyExeName(exe),
    category: "Aplicativo",
    icon: AppWindow,
    accentBg: "bg-rose-500/15",
    accentText: "text-rose-400",
  };
}

const DEFAULT_GAMING_CONFIG: GamingStoreConfig = {
  profile: "turbo",
  autoDetectGames: true,
  autoShowOverlayInGame: false,
  silenceNotifications: true,
  pauseWallpaper: true,
  pauseHeavyServices: true,
  boostGamePriority: true,
  disableGameBarCapture: true,
  highPerformanceGpu: false,
  gameProcesses: [],
  monitoredGames: [],
  hasScannedGames: false,
  killAppsInExtreme: ["chrome.exe", "msedge.exe", "opera.exe", "spotify.exe"],
  overlay: {
    enabled: false,
    layout: "vertical",
    position: "top-left",
    theme: "app",
    fontSize: "md",
    fontFamily: "mono",
    opacityPct: 88,
    hideInCapture: false,
    showFps: true,
    showLows: true,
    showFrametimeGraph: true,
    showGpu: true,
    showGpuGraph: true,
    showGpuClock: false,
    showVram: true,
    showCpu: true,
    showCpuGraph: true,
    showCpuClock: false,
    showRam: true,
    showRamGraph: true,
    showHardwareNames: true,
    showClock: false,
  },
};

export function WrGaming({ theme }: WrGamingProps) {
  const { overview, thermal } = useTelemetry();
  const [tab, setTab] = useState<
    "boost" | "overlay" | "live" | "audio" | "clipe" | "sync"
  >("boost");
  const [config, setConfig] = useState<GamingStoreConfig>(DEFAULT_GAMING_CONFIG);
  // Os atalhos são configuráveis em Configurações: a tela mostra os que estão valendo.
  const [keys, setKeys] = useState({
    toggleGamingOverlay: "AltGr+F12",
    cycleOverlayLayout: "AltGr+F11",
    cycleOverlayPosition: "AltGr+F7",
  });
  useEffect(() => {
    invoke<typeof keys>("get_hotkeys_config")
      .then((k) => k && setKeys(k))
      .catch(() => {});
  }, []);
  const [session, setSession] = useState<GamingSessionStatus>({
    active: false,
    activeGameName: null,
    startedAtEpochMs: 0,
    ramFreedMb: 0,
    appliedActions: [],
    peakCpuTemp: 0,
    peakGpuTemp: 0,
  });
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
  const [busy, setBusy] = useState(false);
  // O overlay fica escondido enquanto um jogo está em tela cheia exclusiva (o Windows minimiza o jogo).
  const [overlayBlocked, setOverlayBlocked] = useState(false);
  useEffect(() => {
    const un = listen<boolean>("wr-gaming-overlay-blocked", (ev) => {
      setOverlayBlocked(Boolean(ev.payload));
    });
    return () => {
      un.then((f) => f()).catch(() => {});
    };
  }, []);
  const [scanningGames, setScanningGames] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [newExtremeApp, setNewExtremeApp] = useState("");
  const [elapsedSec, setElapsedSec] = useState(0);

  const runGameScan = async (silentIfEmpty = false) => {
    setScanningGames(true);
    setScanMessage(null);
    try {
      const res = await invoke<GameScanResult>("scan_installed_games");
      setConfig({
        ...DEFAULT_GAMING_CONFIG,
        ...res.config,
        monitoredGames: res.config.monitoredGames ?? [],
      });
      if (res.addedCount > 0) {
        setScanMessage(
          res.addedCount === 1
            ? "1 novo jogo encontrado e adicionado."
            : `${res.addedCount} novos jogos encontrados e adicionados.`
        );
      } else if (!silentIfEmpty) {
        setScanMessage(
          res.totalFound > 0
            ? "Nenhum jogo novo encontrado. Todos já estão na lista."
            : "Nenhum jogo instalado encontrado automaticamente."
        );
      }
    } catch {
      if (!silentIfEmpty) {
        setScanMessage("Não foi possível escanear os jogos no momento.");
      }
    } finally {
      setScanningGames(false);
    }
  };

  useEffect(() => {
    invoke<GamingStoreConfig>("get_gaming_config")
      .then((c) => {
        const normalized: GamingStoreConfig = {
          ...DEFAULT_GAMING_CONFIG,
          ...c,
          monitoredGames: c.monitoredGames ?? [],
          overlay: {
            ...DEFAULT_GAMING_CONFIG.overlay,
            ...(c.overlay ?? {}),
          },
        };
        setConfig(normalized);
        if (!normalized.hasScannedGames) {
          void runGameScan(true);
        }
      })
      .catch(() => {});
    invoke<GamingSessionStatus>("get_gaming_session_status")
      .then((s) => setSession(s))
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
    const uSess = listen<GamingSessionStatus>(
      "wr-gaming-session-updated",
      (ev) => {
        if (ev.payload) setSession(ev.payload);
      }
    );
    const uFps = listen<FpsMetricsSnapshot>("wr-gaming-fps", (ev) => {
      if (ev.payload) setFps(ev.payload);
    });

    return () => {
      uCfg.then((f) => f()).catch(() => {});
      uSess.then((f) => f()).catch(() => {});
      uFps.then((f) => f()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!session.active || !session.startedAtEpochMs) {
      setElapsedSec(0);
      return;
    }
    const tick = () => {
      setElapsedSec(
        Math.max(0, Math.floor((Date.now() - session.startedAtEpochMs) / 1000))
      );
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [session.active, session.startedAtEpochMs]);

  const liveTelemetry: WidgetTelemetryPayload = useMemo(() => {
    if (!overview) return DEFAULT_WIDGET_TELEMETRY;
    const primaryDisk = overview.disks[0];
    return {
      cpuUsage: overview.cpuUsagePercent,
      cpuTemp: thermal?.cpuPackageC ?? thermal?.cpuCores[0]?.valueC ?? null,
      cpuCores: overview.cpuCores,
      cpuName: overview.cpuBrand,
      cpuClockMhz: overview.cpuClockMhz ?? null,
      gpuUsage: overview.gpuUsagePercent,
      gpuTemp: thermal?.gpus[0]?.coreTempC ?? null,
      gpuName: overview.gpuName,
      gpuMemoryUsedMb: overview.gpuMemoryUsedMb,
      gpuMemoryTotalMb: overview.gpuMemoryTotalMb,
      gpuClockMhz: overview.gpuClockMhz ?? null,
      ramUsedGb: overview.usedMemoryBytes / 1024 ** 3,
      ramTotalGb: overview.totalMemoryBytes / 1024 ** 3,
      ramUsagePct: overview.memoryUsagePercent,
      diskUsedGb: primaryDisk ? primaryDisk.usedBytes / 1024 ** 3 : 200,
      diskTotalGb: primaryDisk ? primaryDisk.totalBytes / 1024 ** 3 : 512,
      diskUsagePct: primaryDisk?.usagePercent ?? 0,
      diskTemp: thermal?.disks[0]?.valueC ?? null,
      diskActivityPct: overview.diskActivePercent,
      diskReadMbps: null,
      diskWriteMbps: null,
      netRxBps: overview.netRxBytesPerSec,
      netTxBps: overview.netTxBytesPerSec,
      uptimeSeconds: overview.uptimeSeconds,
      sonarScore: 92,
      sonarStatus: "Saudável",
      batteryPct: null,
      batteryCharging: null,
      hasBattery: false,
    };
  }, [overview, thermal]);

  const saveConfig = async (next: GamingStoreConfig) => {
    setConfig(next);
    try {
      const saved = await invoke<GamingStoreConfig>("save_gaming_config", {
        config: next,
      });
      setConfig(saved);
    } catch {
      // ignore
    }
  };

  const handleToggleGamingMode = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (session.active) {
        const res = await invoke<GamingSessionStatus>("deactivate_gaming_mode");
        setSession(res);
      } else {
        const res = await invoke<GamingSessionStatus>("activate_gaming_mode", {
          gameName: null,
        });
        setSession(res);
      }
    } catch {
      // ignore
    } finally {
      setBusy(false);
    }
  };

  const handleToggleOverlay = async (enabled: boolean) => {
    try {
      const updated = await invoke<GamingStoreConfig>("toggle_gaming_overlay", {
        enabled,
      });
      setConfig(updated);
    } catch {
      // ignore
    }
  };

  const handleAddGameExe = async () => {
    if (!config) return;
    try {
      const picked = await invoke<MonitoredGame | null>("pick_game_executable");
      if (
        picked &&
        !config.monitoredGames.some(
          (g) => g.exeName.toLowerCase() === picked.exeName.toLowerCase()
        )
      ) {
        const nextGames = [picked, ...config.monitoredGames];
        await saveConfig({
          ...config,
          hasScannedGames: true,
          monitoredGames: nextGames,
          gameProcesses: nextGames.map((g) => g.exeName.toLowerCase()),
        });
      }
    } catch {
      // ignore
    }
  };

  const handleAddExtremeApp = () => {
    if (!config || !newExtremeApp.trim()) return;
    const clean = newExtremeApp.trim().toLowerCase();
    const withExe = clean.endsWith(".exe") ? clean : `${clean}.exe`;
    if (!config.killAppsInExtreme.includes(withExe)) {
      saveConfig({
        ...config,
        killAppsInExtreme: [...config.killAppsInExtreme, withExe],
      });
    }
    setNewExtremeApp("");
  };

  const fmtSession = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  if (!config) return null;

  return (
    <div className="space-y-5 pb-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3.5">
          <ModuleWhaleEmblem module="gaming" theme={theme} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                WR Gaming
              </h1>
              <nav className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] p-1">
                {(
                  [
                    { id: "boost", label: "Modo Gamer", icon: Rocket },
                    { id: "overlay", label: "Overlay FPS", icon: Gauge },
                    { id: "live", label: "WR Live", icon: Video },
                    { id: "clipe", label: "WR Palette", icon: ClipboardList },
                    { id: "sync", label: "WR Sync", icon: FolderSync },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTab(item.id)}
                      className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                        active
                          ? "bg-[#22c55e] text-slate-950 shadow-sm"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      {item.label}
                    </button>
                  );
                })}
              </nav>
              {session.active && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#22c55e]/20 px-2.5 py-0.5 text-[11px] font-bold text-[#4ade80]">
                  <Flame className="h-3 w-3" />
                  Ativo • {fmtSession(elapsedSec)}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {tab === "boost"
                ? "Ative o Modo Gamer reversível para priorizar jogos, energia e reduzir distrações."
                : tab === "overlay"
                  ? "Configure o HUD de FPS, clocks e temperaturas durante as partidas sem interferir em anti-cheat."
                  : tab === "live"
                    ? "Tire prints, grave partidas em MP4, extraia texto da tela e configure atalhos de captura."
                    : tab === "clipe"
                      ? "Gerencie o histórico da área de transferência e snippets fixados do WR Palette."
                      : "Exporte e importe perfis locais (.wrprofile) para levar suas configurações para outro PC."}
            </p>
          </div>
        </div>
      </header>

      {tab === "live" ? (
        <WrLive theme={theme} embedded={true} />
      ) : tab === "clipe" ? (
        <WrClipboardTab />
      ) : tab === "sync" ? (
        <WrSyncTab />
      ) : tab === "boost" ? (
        <div className="space-y-6">
          {/* Hero Activation Card */}
          <div
            className={`wr-glass-card flex flex-col justify-between gap-4 rounded-2xl p-5 lg:flex-row lg:items-center ${
              session.active ? "ring-1 ring-[#22c55e]/55" : ""
            }`}
          >
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Gamepad2
                  className={`h-5 w-5 ${
                    session.active ? "text-[#4ade80]" : "text-purple-400"
                  }`}
                />
                <h2 className="text-base font-bold text-[var(--text-primary)]">
                  {session.active ? "PC Otimizado para Jogar" : "Modo Gamer"}
                </h2>
              </div>
              <p className="max-w-xl text-xs text-[var(--text-muted)]">
                {session.active
                  ? "Todas as otimizações estão ativas e serão restauradas automaticamente assim que você desativar."
                  : "Prepara energia, prioridade de GPU/CPU, pausa serviços pesados e silencia notificações com 1 clique."}
              </p>

              {session.active && session.appliedActions.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {session.appliedActions.map((act) => (
                    <span
                      key={act}
                      className="inline-flex items-center gap-1 rounded-full bg-[#22c55e]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#4ade80]"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {act}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={handleToggleGamingMode}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-2xl px-6 py-3 text-sm font-bold transition-all active:scale-95 disabled:opacity-50 ${
                  session.active
                    ? "bg-rose-500 text-white hover:bg-rose-600"
                    : "bg-[#22c55e] text-slate-950 shadow-[0_0_24px_rgba(34,197,94,0.35)] hover:bg-[#4ade80]"
                }`}
              >
                <Power className="h-4 w-4" />
                {busy
                  ? "Aplicando..."
                  : session.active
                    ? "Desativar & Restaurar"
                    : "Ativar Modo Gamer"}
              </button>
            </div>
          </div>

          {/* 3 Intensity Profiles */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {PROFILES.map((p) => {
              const selected = config.profile === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => saveConfig({ ...config, profile: p.id })}
                  className={`wr-glass-card cursor-pointer rounded-2xl p-4 text-left transition-all ${
                    selected
                      ? "ring-1 ring-[#22c55e]/60"
                      : "opacity-80 hover:opacity-100"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-[var(--text-primary)]">
                      {p.title}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        selected
                          ? "bg-[#22c55e] text-slate-950"
                          : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                      }`}
                    >
                      {p.badge}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
                    {p.desc}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Granular Optimization Switches */}
          <div className="wr-glass-card rounded-2xl p-4">
            <div className="mb-3 flex items-center gap-2">
              <Zap className="h-4 w-4 text-[#4ade80]" />
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                Otimizações Incluídas
              </h3>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {[
                {
                  key: "silenceNotifications" as const,
                  label: "Silenciar Notificações do Windows",
                  icon: BellOff,
                },
                {
                  key: "pauseWallpaper" as const,
                  label: "Pausar Rocket Wallpaper Animado",
                  icon: Monitor,
                },
                {
                  key: "pauseHeavyServices" as const,
                  label: "Pausar Search & SysMain ao jogar",
                  icon: Activity,
                },
                {
                  key: "boostGamePriority" as const,
                  label: "Prioridade Alta no Processo do Jogo",
                  icon: Flame,
                },
                {
                  key: "disableGameBarCapture" as const,
                  label: "Desativar captura oculta Game Bar",
                  icon: ShieldCheck,
                },
                {
                  key: "highPerformanceGpu" as const,
                  label: "Jogos na placa de vídeo mais forte",
                  icon: Zap,
                },
                {
                  key: "autoShowOverlayInGame" as const,
                  label: "Abrir Overlay In-Game automaticamente",
                  icon: Gauge,
                },
              ].map((opt) => {
                const Icon = opt.icon;
                const on = config[opt.key];
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => saveConfig({ ...config, [opt.key]: !on })}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-xl p-3 text-left transition-colors ${
                      on
                        ? "bg-[#22c55e]/15 text-[var(--text-primary)] ring-1 ring-[#22c55e]/40"
                        : "bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        on ? "text-[#4ade80]" : ""
                      }`}
                    />
                    <span className="text-xs font-semibold">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <GamingBoostInsights />

          {/* Games List & Extreme Background Apps */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {/* Games List */}
            <div className="wr-glass-card space-y-3 rounded-2xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-[var(--text-primary)]">
                      Jogos Monitorados
                    </h3>
                    <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                      {config.monitoredGames.length}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Apenas jogos instalados no seu PC
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={scanningGames}
                    onClick={() => void runGameScan(false)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-purple-500 disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${scanningGames ? "animate-spin" : ""}`}
                    />
                    {scanningGames ? "Escaneando..." : "Escanear Jogos"}
                  </button>
                  <button
                    type="button"
                    onClick={handleAddGameExe}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-[#22c55e] px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#4ade80]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar .exe
                  </button>
                </div>
              </div>

              {scanMessage && (
                <div className="rounded-xl bg-[#22c55e]/10 px-3 py-2 text-[11px] font-medium text-[#4ade80]">
                  {scanMessage}
                </div>
              )}

              {scanningGames && config.monitoredGames.length === 0 ? (
                <div className="flex items-center justify-center gap-2 rounded-xl bg-[var(--bg-subtle)] py-8 text-xs text-[var(--text-muted)]">
                  <RefreshCw className="h-4 w-4 animate-spin text-purple-400" />
                  Escaneando jogos instalados no PC...
                </div>
              ) : config.monitoredGames.length === 0 ? (
                <div className="rounded-xl bg-[var(--bg-subtle)] px-4 py-6 text-center">
                  <Gamepad2 className="mx-auto mb-2 h-6 w-6 text-[var(--text-muted)] opacity-60" />
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    Nenhum jogo encontrado ainda
                  </p>
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                    Clique em <strong>Escanear Jogos</strong> para detectar os
                    jogos instalados no PC ou adicione um <code>.exe</code>{" "}
                    manualmente.
                  </p>
                </div>
              ) : (
                <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                  {config.monitoredGames.map((game) => (
                    <div
                      key={game.exeName}
                      className="group flex items-center justify-between gap-2.5 rounded-xl bg-[var(--bg-subtle)] px-3 py-2 transition-colors hover:bg-[var(--bg-card-hover)]"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--bg-card)]">
                          {game.iconDataUrl ? (
                            <img
                              src={game.iconDataUrl}
                              alt={game.name}
                              className="h-6 w-6 object-contain"
                            />
                          ) : (
                            <Gamepad2 className="h-4 w-4 text-[#4ade80]" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-[var(--text-primary)]">
                            {game.name}
                          </div>
                          <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                            <span className="shrink-0 rounded bg-[var(--bg-card)] px-1.5 py-0.2 font-semibold">
                              {game.source}
                            </span>
                            <span className="truncate font-mono">
                              {game.exeName}
                            </span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        title={`Remover ${game.name}`}
                        onClick={() => {
                          const nextGames = config.monitoredGames.filter(
                            (g) => g.exeName !== game.exeName
                          );
                          saveConfig({
                            ...config,
                            hasScannedGames: true,
                            monitoredGames: nextGames,
                            gameProcesses: nextGames.map((g) =>
                              g.exeName.toLowerCase()
                            ),
                          });
                        }}
                        className="shrink-0 cursor-pointer rounded-lg p-1 text-[var(--text-muted)] opacity-60 transition-all hover:bg-rose-500/15 hover:text-rose-400 hover:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Extreme Mode Background Apps */}
            <div className="wr-glass-card space-y-3 rounded-2xl p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-[var(--text-primary)]">
                      Apps em Modo de Eficiência (Extremo)
                    </h3>
                    <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                      {config.killAppsInExtreme.length}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Continuam abertos, gastando menos, enquanto o perfil Extremo está ativo
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  value={newExtremeApp}
                  onChange={(e) => setNewExtremeApp(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleAddExtremeApp();
                  }}
                  placeholder="Ex: chrome.exe, discord.exe..."
                  className="min-w-0 flex-1 rounded-xl bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                />
                <button
                  type="button"
                  onClick={handleAddExtremeApp}
                  className="cursor-pointer rounded-xl bg-purple-600 px-3 py-2 text-xs font-semibold text-white hover:bg-purple-500"
                >
                  Adicionar
                </button>
              </div>

              <div className="grid max-h-52 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                {config.killAppsInExtreme.map((app) => {
                  const meta = getAppMeta(app);
                  const ItemIcon = meta.icon;
                  return (
                    <div
                      key={app}
                      className="group flex items-center justify-between gap-2.5 rounded-xl bg-[var(--bg-subtle)] px-3 py-2 transition-colors hover:bg-[var(--bg-card-hover)]"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${meta.accentBg} ${meta.accentText}`}
                        >
                          <ItemIcon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-[var(--text-primary)]">
                            {meta.name}
                          </div>
                          <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                            {app}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        title={`Remover ${meta.name}`}
                        onClick={() =>
                          saveConfig({
                            ...config,
                            killAppsInExtreme: config.killAppsInExtreme.filter(
                              (a) => a !== app
                            ),
                          })
                        }
                        className="shrink-0 cursor-pointer rounded-lg p-1 text-[var(--text-muted)] opacity-60 transition-all hover:bg-rose-500/15 hover:text-rose-400 hover:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* TAB 2: OVERLAY IN-GAME (MSI AFTERBURNER STYLE + WHALE ROCKET CUSTOMIZATION) */
        <div className="space-y-6">
          {/* Top Bar: Toggle Overlay + Hotkey + Anti-Cheat Safe Badge */}
          <div className="wr-glass-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  WR Overlay (Desempenho na Tela)
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#22c55e]/15 px-2.5 py-0.5 text-[10px] font-bold text-[#4ade80]">
                  <ShieldCheck className="h-3 w-3" />
                  Seguro para Jogos Online
                </span>
                <span className="rounded-lg bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--text-secondary)]">
                  Atalho: {keys.toggleGamingOverlay}
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Acompanhe FPS, temperaturas, VRAM e gráficos sem atrapalhar os
                cliques do jogo.
              </p>
            </div>

            <button
              type="button"
              onClick={() => handleToggleOverlay(!config.overlay.enabled)}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition-colors ${
                config.overlay.enabled
                  ? "bg-rose-500 text-white hover:bg-rose-600"
                  : "bg-[#22c55e] text-slate-950 hover:bg-[#4ade80]"
              }`}
            >
              {config.overlay.enabled ? (
                <>
                  <EyeOff className="h-4 w-4" />
                  Desativar Overlay
                </>
              ) : (
                <>
                  <Eye className="h-4 w-4" />
                  Ativar Overlay na Tela
                </>
              )}
            </button>
          </div>

          <div className="space-y-4">
            {/* 1. Live Preview Stage */}
            <div className="wr-glass-card flex flex-col justify-between gap-3 rounded-2xl p-4">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                  <Sparkles className="h-3.5 w-3.5 text-purple-400" />
                  Prévia Ao Vivo do Overlay
                </span>
                <span className="text-[10px] text-[var(--text-muted)]">
                  Atualiza em tempo real • Atalho: {keys.toggleGamingOverlay}
                </span>
              </div>

              <div
                style={{
                  background:
                    "radial-gradient(circle at 25% 25%, #1e293b 0%, #090d16 65%, #02040a 100%)",
                }}
                className="flex min-h-[240px] w-full items-center justify-center overflow-hidden rounded-2xl border border-white/10 p-5"
              >
                <div
                  className={
                    config.overlay.layout === "horizontal"
                      ? "flex w-full max-w-[780px] justify-center"
                      : config.overlay.layout === "minimal"
                        ? "flex w-fit justify-center"
                        : "w-[280px]"
                  }
                >
                  <GamingOverlayHud
                    overlayConfig={config.overlay}
                    appTheme={theme}
                    fps={fps}
                    telemetry={liveTelemetry}
                    previewMode={true}
                  />
                </div>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center justify-center gap-3 text-[11px] text-[var(--text-muted)]">
                <span>
                  <strong className="font-mono text-[var(--text-primary)]">{keys.toggleGamingOverlay}</strong> Mostrar/Ocultar
                </span>
                <span>•</span>
                <span>
                  <strong className="font-mono text-[var(--text-primary)]">{keys.cycleOverlayLayout}</strong> Trocar Modelo no Jogo
                </span>
                <span>•</span>
                <span>
                  <strong className="font-mono text-[var(--text-primary)]">{keys.cycleOverlayPosition}</strong> Trocar Posição no Jogo
                </span>
              </div>
            </div>

            <div
              className={`rounded-2xl border px-4 py-2.5 text-[11px] leading-relaxed ${
                overlayBlocked
                  ? "border-amber-400/40 bg-amber-400/10 text-amber-200"
                  : "border-[var(--border-subtle)] text-[var(--text-muted)]"
              }`}
            >
              {overlayBlocked
                ? "Overlay pausado: o jogo em primeiro plano está em Tela Cheia exclusiva e o Windows o minimizaria se algo aparecesse por cima. Mude o jogo para \"Tela cheia em janela\" (sem bordas) e o overlay volta sozinho."
                : "Dica: para o overlay aparecer sobre o jogo, use o modo \"Tela cheia em janela\" (sem bordas) nas opções de vídeo do jogo."}
            </div>

            {/* 2. Individual Metrics Checkboxes (filtered per active overlay layout) */}
            <div className="wr-glass-card space-y-2.5 rounded-2xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--text-primary)]">
                  O que exibir no Overlay
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {config.overlay.layout === "vertical"
                    ? "Modo Vertical • Todos os indicadores disponíveis"
                    : config.overlay.layout === "horizontal"
                      ? "Modo Barra Horizontal • Indicadores compactos"
                      : "Modo Minimalista • Apenas FPS e temperaturas"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
                {[
                  {
                    key: "showFps" as const,
                    label: "Taxa de FPS",
                    layouts: ["vertical", "horizontal", "minimal"],
                  },
                  {
                    key: "showLows" as const,
                    label: "1% e 0.1% Low",
                    layouts: ["vertical", "horizontal"],
                  },
                  {
                    key: "showFrametimeGraph" as const,
                    label:
                      config.overlay.layout === "horizontal"
                        ? "Frametime (ms)"
                        : "Gráfico Frametime",
                    layouts: ["vertical", "horizontal"],
                  },
                  {
                    key: "showHardwareNames" as const,
                    label: "Nome CPU & GPU",
                    layouts: ["vertical"],
                  },
                  {
                    key: "showCpu" as const,
                    label: "CPU & Temp",
                    layouts: ["vertical", "horizontal", "minimal"],
                  },
                  {
                    key: "showCpuGraph" as const,
                    label: "Barra CPU",
                    layouts: ["vertical"],
                  },
                  {
                    key: "showCpuClock" as const,
                    label: "Clock da CPU",
                    layouts: ["vertical", "horizontal"],
                  },
                  {
                    key: "showGpu" as const,
                    label: "GPU & Temp",
                    layouts: ["vertical", "horizontal", "minimal"],
                  },
                  {
                    key: "showGpuGraph" as const,
                    label: "Barra GPU",
                    layouts: ["vertical"],
                  },
                  {
                    key: "showGpuClock" as const,
                    label: "Clock da GPU",
                    layouts: ["vertical", "horizontal"],
                  },
                  {
                    key: "showVram" as const,
                    label: "VRAM em Uso",
                    layouts: ["vertical", "horizontal"],
                  },
                  {
                    key: "showRam" as const,
                    label: "Memória RAM",
                    layouts: ["vertical", "horizontal"],
                  },
                  {
                    key: "showRamGraph" as const,
                    label: "Barra RAM",
                    layouts: ["vertical"],
                  },
                  {
                    key: "showClock" as const,
                    label: "Relógio / Jogo",
                    layouts: ["vertical", "horizontal"],
                  },
                  {
                    key: "hideInCapture" as const,
                    label: "Ocultar em Vídeos",
                    layouts: ["vertical", "horizontal", "minimal"],
                  },
                ]
                  .filter((m) => m.layouts.includes(config.overlay.layout))
                  .map((m) => {
                  const checked = config.overlay[m.key];
                  return (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() =>
                        saveConfig({
                          ...config,
                          overlay: { ...config.overlay, [m.key]: !checked },
                        })
                      }
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-2.5 py-2 text-left text-[11px] font-semibold transition-colors ${
                        checked
                          ? "bg-[#22c55e]/15 text-[var(--text-primary)] ring-1 ring-[#22c55e]/40"
                          : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                      }`}
                    >
                      <Clock className="hidden" />
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          checked ? "bg-[#22c55e]" : "bg-slate-500/40"
                        }`}
                      />
                      <span className="truncate">{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Customization Controls */}
            <div className="wr-glass-card space-y-5 rounded-2xl p-4">
              {/* Overlay Themes */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                  <Palette className="h-3.5 w-3.5 text-purple-400" />
                  Tema do Overlay
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {OVERLAY_THEME_OPTIONS.map((t) => {
                    const sel = config.overlay.theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() =>
                          saveConfig({
                            ...config,
                            overlay: { ...config.overlay, theme: t.id },
                          })
                        }
                        className={`flex cursor-pointer flex-col items-start gap-1.5 rounded-xl p-2.5 text-left transition-colors ${
                          sel
                            ? "bg-[#22c55e]/15 text-[var(--text-primary)] ring-1 ring-[#22c55e]/50"
                            : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)]"
                        }`}
                      >
                        <div className="flex items-center gap-1">
                          <span
                            style={{ backgroundColor: t.swatch[0] }}
                            className="h-3.5 w-3.5 rounded-full border border-white/25"
                          />
                          <span
                            style={{ backgroundColor: t.swatch[1] }}
                            className="h-3.5 w-3.5 rounded-full"
                          />
                        </div>
                        <span className="text-[11px] font-bold">{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Layout + Font Size */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                    <Layers className="h-3.5 w-3.5 text-sky-400" />
                    Formato do HUD
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: "vertical", label: "Vertical" },
                        { id: "horizontal", label: "Barra" },
                        { id: "minimal", label: "Minimal" },
                      ] as { id: GamingOverlayLayout; label: string }[]
                    ).map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() =>
                          saveConfig({
                            ...config,
                            overlay: { ...config.overlay, layout: l.id },
                          })
                        }
                        className={`cursor-pointer rounded-xl px-2 py-2 text-xs font-semibold ${
                          config.overlay.layout === l.id
                            ? "bg-purple-600 text-white"
                            : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {l.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-bold text-[var(--text-primary)]">
                    Tamanho da Fonte
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      OVERLAY_SIZE_OPTIONS as {
                        id: GamingOverlayFontSize;
                        label: string;
                      }[]
                    ).map((sz) => (
                      <button
                        key={sz.id}
                        type="button"
                        onClick={() =>
                          saveConfig({
                            ...config,
                            overlay: { ...config.overlay, fontSize: sz.id },
                          })
                        }
                        className={`cursor-pointer rounded-xl px-2 py-2 text-xs font-semibold ${
                          config.overlay.fontSize === sz.id
                            ? "bg-[#22c55e] text-slate-950"
                            : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {sz.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Font Family Selector */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-[var(--text-primary)]">
                  Fonte do Overlay
                </span>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                  {OVERLAY_FONT_OPTIONS.map((f) => {
                    const sel = (config.overlay.fontFamily ?? "mono") === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        style={{ fontFamily: f.cssFamily }}
                        onClick={() =>
                          saveConfig({
                            ...config,
                            overlay: { ...config.overlay, fontFamily: f.id },
                          })
                        }
                        className={`cursor-pointer rounded-xl px-2.5 py-2 text-xs font-semibold transition-colors ${
                          sel
                            ? "bg-purple-600 text-white"
                            : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)]"
                        }`}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Transparency Slider + Screen Position */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-bold text-[var(--text-primary)]">
                    <span>Transparência do Fundo</span>
                    <span className="font-mono text-[11px] text-[#4ade80]">
                      {config.overlay.opacityPct ?? 88}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={100}
                    step={2}
                    value={config.overlay.opacityPct ?? 88}
                    onChange={(e) =>
                      saveConfig({
                        ...config,
                        overlay: {
                          ...config.overlay,
                          opacityPct: Number(e.target.value),
                        },
                      })
                    }
                    className="h-2 w-full cursor-pointer accent-[#22c55e]"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-bold text-[var(--text-primary)]">
                    Posição na Tela
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {POSITIONS.map((pos) => (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() =>
                          saveConfig({
                            ...config,
                            overlay: { ...config.overlay, position: pos.id },
                          })
                        }
                        className={`cursor-pointer rounded-xl px-2.5 py-1.5 text-[11px] font-semibold ${
                          config.overlay.position === pos.id
                            ? "bg-[#22c55e] text-slate-950"
                            : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
