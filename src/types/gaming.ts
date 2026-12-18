export type GamingBoostProfile = "light" | "turbo" | "extreme";
export type GamingOverlayLayout = "vertical" | "horizontal" | "minimal";
export type GamingOverlayPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "bottom-left"
  | "bottom-right";
export type GamingOverlayTheme =
  | "app"
  | "afterburner"
  | "esports"
  | "stealth"
  | "cyber";
export type GamingOverlayFontSize =
  | "xxs"
  | "xs"
  | "sm"
  | "md"
  | "lg"
  | "xl"
  | "xxl"
  | "xxxl";

/**
 * Tamanhos do overlay (do menor ao maior). `text`/`hero` são classes completas para o Tailwind
 * reconhecer; `boxPx` é a largura do layout vertical, que cresce junto com a fonte.
 */
export const OVERLAY_SIZE_OPTIONS: {
  id: GamingOverlayFontSize;
  label: string;
  text: string;
  hero: string;
  boxPx: number;
}[] = [
  { id: "xxs", label: "XXP", text: "text-[8.5px]", hero: "text-xs", boxPx: 250 },
  { id: "xs", label: "XP", text: "text-[9.5px]", hero: "text-sm", boxPx: 280 },
  { id: "sm", label: "P", text: "text-[10.5px]", hero: "text-base", boxPx: 280 },
  { id: "md", label: "M", text: "text-[11.5px]", hero: "text-lg", boxPx: 280 },
  { id: "lg", label: "G", text: "text-[13px]", hero: "text-xl", boxPx: 280 },
  { id: "xl", label: "XG", text: "text-[14.5px]", hero: "text-2xl", boxPx: 280 },
  { id: "xxl", label: "XXG", text: "text-[16.5px]", hero: "text-3xl", boxPx: 330 },
  { id: "xxxl", label: "XXXG", text: "text-[19px]", hero: "text-4xl", boxPx: 380 },
];

export function resolveOverlaySize(id: string | undefined) {
  return (
    OVERLAY_SIZE_OPTIONS.find((s) => s.id === id) ??
    OVERLAY_SIZE_OPTIONS.find((s) => s.id === "md")!
  );
}
export type GamingOverlayFontFamily =
  | "mono"
  | "sans"
  | "tech"
  | "condensed"
  | "classic";

export const OVERLAY_FONT_OPTIONS: {
  id: GamingOverlayFontFamily;
  label: string;
  cssFamily: string;
}[] = [
  {
    id: "mono",
    label: "Mono Gamer",
    cssFamily:
      '"JetBrains Mono Variable", "JetBrains Mono", "Cascadia Mono", Consolas, monospace',
  },
  {
    id: "sans",
    label: "Moderna",
    cssFamily: '"Plus Jakarta Sans Variable", "Plus Jakarta Sans", "Segoe UI", sans-serif',
  },
  {
    id: "tech",
    label: "HUD Tech",
    cssFamily: '"Saira Variable", "Saira", "Bahnschrift", "Segoe UI", sans-serif',
  },
  {
    id: "condensed",
    label: "Compacta",
    cssFamily:
      '"Roboto Condensed Variable", "Roboto Condensed", "Arial Narrow", "Segoe UI", sans-serif',
  },
  {
    id: "classic",
    label: "Clássica",
    cssFamily: '"Inconsolata Variable", "Inconsolata", Consolas, "Lucida Console", monospace',
  },
];

export interface GamingOverlayConfig {
  enabled: boolean;
  layout: GamingOverlayLayout;
  position: GamingOverlayPosition;
  theme: GamingOverlayTheme;
  fontSize: GamingOverlayFontSize;
  fontFamily: GamingOverlayFontFamily;
  opacityPct: number; // 20..100
  hideInCapture: boolean;
  showFps: boolean;
  showLows: boolean;
  showFrametimeGraph: boolean;
  showGpu: boolean;
  showGpuGraph: boolean;
  showGpuClock: boolean;
  showVram: boolean;
  showCpu: boolean;
  showCpuGraph: boolean;
  showCpuClock: boolean;
  showRam: boolean;
  showRamGraph: boolean;
  showHardwareNames: boolean;
  showClock: boolean;
}

export interface MonitoredGame {
  name: string;
  exeName: string;
  exePath: string;
  source: string;
  iconDataUrl: string | null;
}

export interface GameScanResult {
  config: GamingStoreConfig;
  addedCount: number;
  totalFound: number;
}

export interface GamingStoreConfig {
  profile: GamingBoostProfile;
  autoDetectGames: boolean;
  autoShowOverlayInGame: boolean;
  silenceNotifications: boolean;
  pauseWallpaper: boolean;
  pauseHeavyServices: boolean;
  boostGamePriority: boolean;
  disableGameBarCapture: boolean;
  highPerformanceGpu: boolean;
  gameProcesses: string[];
  monitoredGames: MonitoredGame[];
  hasScannedGames: boolean;
  killAppsInExtreme: string[];
  overlay: GamingOverlayConfig;
}

export interface GamingSessionStatus {
  active: boolean;
  activeGameName: string | null;
  startedAtEpochMs: number;
  ramFreedMb: number;
  appliedActions: string[];
  peakCpuTemp: number;
  peakGpuTemp: number;
}

export interface FpsMetricsSnapshot {
  fps: number;
  avgFps: number;
  onePctLow: number;
  zeroOnePctLow: number;
  frametimeMs: number;
  frametimeHistory: number[];
  foregroundExe: string | null;
  etwActive: boolean;
}

export interface OverlayPalette {
  bg: string;
  border: string;
  text: string;
  muted: string;
  fpsAccent: string;
  gpuAccent: string;
  cpuAccent: string;
  ramAccent: string;
  graphLine: string;
}

export const OVERLAY_THEME_OPTIONS: {
  id: GamingOverlayTheme;
  label: string;
  desc: string;
  swatch: [string, string];
}[] = [
  {
    id: "app",
    label: "Tema do App",
    desc: "Acompanha o tema atual do Whale Rocket",
    swatch: ["#111118", "#22c55e"],
  },
  {
    id: "afterburner",
    label: "Afterburner",
    desc: "Clássico âmbar/laranja de alta leitura",
    swatch: ["#0d0a08", "#f97316"],
  },
  {
    id: "esports",
    label: "Esports Neon",
    desc: "Verde e ciano de alto contraste",
    swatch: ["#060d0b", "#22c55e"],
  },
  {
    id: "stealth",
    label: "Stealth",
    desc: "Preto puro minimalista com branco nítido",
    swatch: ["#050507", "#f8fafc"],
  },
  {
    id: "cyber",
    label: "Cyber Roxo",
    desc: "Roxo vibrante com magenta e ciano",
    swatch: ["#13091f", "#c084fc"],
  },
];

const APP_THEME_BG: Record<string, { bg: string; accent: string; light?: boolean }> = {
  dark: { bg: "#0e0e14", accent: "#22c55e" },
  purple: { bg: "#170b28", accent: "#c084fc" },
  light: { bg: "#e2e8f2", accent: "#16a34a", light: true },
  ocean: { bg: "#041229", accent: "#38bdf8" },
  professional: { bg: "#12161d", accent: "#38bdf8" },
  futuristic: { bg: "#0e1218", accent: "#22d3ee" },
  carbon: { bg: "#13110e", accent: "#f59e0b" },
  emerald: { bg: "#041914", accent: "#10b981" },
  sunset: { bg: "#1a0b24", accent: "#f43f5e" },
  aurora: { bg: "#071724", accent: "#2dd4bf" },
};

export function resolveGamingOverlayPalette(
  overlayTheme: GamingOverlayTheme,
  appTheme: string
): OverlayPalette {
  if (overlayTheme === "afterburner") {
    return {
      bg: "#0b0907",
      border: "rgba(249, 115, 22, 0.35)",
      text: "#fff7ed",
      muted: "#fdba74",
      fpsAccent: "#fb923c",
      gpuAccent: "#f97316",
      cpuAccent: "#facc15",
      ramAccent: "#38bdf8",
      graphLine: "#fb923c",
    };
  }
  if (overlayTheme === "esports") {
    return {
      bg: "#070c0a",
      border: "rgba(34, 197, 94, 0.38)",
      text: "#f0fdf4",
      muted: "#86efac",
      fpsAccent: "#4ade80",
      gpuAccent: "#22d3ee",
      cpuAccent: "#a3e635",
      ramAccent: "#38bdf8",
      graphLine: "#4ade80",
    };
  }
  if (overlayTheme === "stealth") {
    return {
      bg: "#060608",
      border: "rgba(255, 255, 255, 0.14)",
      text: "#f8fafc",
      muted: "#94a3b8",
      fpsAccent: "#ffffff",
      gpuAccent: "#e2e8f0",
      cpuAccent: "#cbd5e1",
      ramAccent: "#94a3b8",
      graphLine: "#e2e8f0",
    };
  }
  if (overlayTheme === "cyber") {
    return {
      bg: "#12081f",
      border: "rgba(192, 132, 252, 0.38)",
      text: "#faf5ff",
      muted: "#d8b4fe",
      fpsAccent: "#22d3ee",
      gpuAccent: "#e879f9",
      cpuAccent: "#c084fc",
      ramAccent: "#38bdf8",
      graphLine: "#e879f9",
    };
  }

  // "app" -> follows active Whale Rocket theme
  const app = APP_THEME_BG[appTheme] ?? APP_THEME_BG.dark;
  if (app.light) {
    return {
      bg: app.bg,
      border: "rgba(15, 23, 42, 0.14)",
      text: "#0f172a",
      muted: "#475569",
      fpsAccent: "#15803d",
      gpuAccent: "#7c3aed",
      cpuAccent: "#0284c7",
      ramAccent: "#d97706",
      graphLine: "#16a34a",
    };
  }
  return {
    bg: app.bg,
    border: `${app.accent}44`,
    text: "#f8fafc",
    muted: "#94a3b8",
    fpsAccent: app.accent,
    gpuAccent: "#c084fc",
    cpuAccent: "#38bdf8",
    ramAccent: "#fbbf24",
    graphLine: app.accent,
  };
}
