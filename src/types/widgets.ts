export type WidgetId =
  | "monitor-all"
  | "cpu-card"
  | "gpu-card"
  | "ram-card"
  | "disk-card"
  | "network-graph"
  | "sonar-score"
  | "quick-actions"
  | "clock-hero"
  | "weather-card"
  | "notes-card"
  | "timers-card"
  | "calendar-card"
  | "uptime-battery"
  | "app-shortcuts"
  | "gamer-mode"
  | "quick-cleaner"
  | "net-ping"
  | "audio-mixer"
  | "power-controls"
  | "calculator-card"
  | "win-tools"
  | "clipboard-card"
  | "media-controls"
  | "currency-card"
  | "countdown-card"
  | "gamer-hud-pad"
  | "env-modes";

/** Desenho e fonte dos widgets; a cor é escolhida à parte em stylePreset. */
export type WidgetSkinId = "glass" | "gamer" | "blocks";

export type WidgetStylePreset =
  | "app"
  | "minimal"
  | "dark"
  | "purple"
  | "light"
  | "ocean"
  | "professional"
  | "futuristic"
  | "carbon"
  | "emerald"
  | "sunset"
  | "aurora"
  | "theme"
  | "material";

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface WidgetInstanceConfig {
  id: WidgetId;
  enabled: boolean;
  x: number;
  y: number;
  alwaysOnTop: boolean;
  variant?: string | null;
  width?: number | null;
  height?: number | null;
}

export interface AppShortcutItem {
  id: string;
  name: string;
  target: string;
}

export interface WidgetLayoutPreset {
  id: string;
  name: string;
  widgets: WidgetInstanceConfig[];
}

export interface WidgetsStoreConfig {
  masterEnabled: boolean;
  locked: boolean;
  stylePreset: WidgetStylePreset;
  widgetSkin?: WidgetSkinId;
  opacityPct: number; // 15..100
  noBackground: boolean;
  hiddenAll: boolean;
  weatherCity: string;
  notesText: string;
  notesMode: "checklist" | "text";
  checklistItems: ChecklistItem[];
  appShortcuts: AppShortcutItem[];
  worldClockTz?: string;
  countdownTitle?: string;
  countdownDate?: string;
  layoutPresets?: WidgetLayoutPreset[];
  widgets: WidgetInstanceConfig[];
}

export interface WidgetTelemetryPayload {
  cpuUsage: number;
  cpuTemp: number | null;
  cpuCores: number;
  cpuName?: string | null;
  cpuClockMhz?: number | null;
  gpuUsage: number | null;
  gpuTemp: number | null;
  gpuName: string | null;
  gpuMemoryUsedMb?: number | null;
  gpuMemoryTotalMb?: number | null;
  gpuClockMhz?: number | null;
  ramUsedGb: number;
  ramTotalGb: number;
  ramUsagePct: number;
  diskUsedGb: number;
  diskTotalGb: number;
  diskUsagePct: number;
  diskTemp: number | null;
  diskActivityPct: number | null;
  diskReadMbps: number | null;
  diskWriteMbps: number | null;
  netRxBps: number;
  netTxBps: number;
  uptimeSeconds: number;
  sonarScore: number;
  sonarStatus: string;
  batteryPct: number | null;
  batteryCharging: boolean | null;
  hasBattery: boolean;
}

export interface HourlyWeather {
  hourLabel: string;
  tempC: number;
  code: number;
}

export interface DailyWeather {
  dayLabel: string;
  minC: number;
  maxC: number;
  code: number;
}

export interface WeatherSnapshot {
  city: string;
  temperatureC: number;
  apparentC: number;
  conditionLabel: string;
  conditionCode: number;
  minC: number;
  maxC: number;
  hourly: HourlyWeather[];
  daily?: DailyWeather[];
  fetchedAtEpochMs: number;
}

export interface CurrencyQuote {
  code: string;
  label: string;
  bidBrl: number;
  pctChange: number;
}

export interface CurrencySnapshot {
  quotes: CurrencyQuote[];
  fetchedAtEpochMs: number;
}

export interface WidgetCatalogEntry {
  id: WidgetId;
  title: string;
  subtitle: string;
  category: "telemetry" | "daily";
  variants?: { id: string; label: string }[];
}

export const WIDGET_CATALOG: WidgetCatalogEntry[] = [
  // Telemetria & Sistema (8)
  {
    id: "monitor-all",
    title: "Monitor Geral 4 em 1",
    subtitle: "CPU, GPU, RAM e Disco — escolha entre Cards, Anéis Circulares ou Faixa Compacta",
    category: "telemetry",
    variants: [
      { id: "cards", label: "Cards" },
      { id: "rings", label: "Anéis" },
      { id: "minimal", label: "Faixa" },
    ],
  },
  {
    id: "cpu-card",
    title: "CPU & Temperatura",
    subtitle: "Uso atual, núcleos e temperatura do processador",
    category: "telemetry",
  },
  {
    id: "gpu-card",
    title: "GPU & Temperatura",
    subtitle: "Uso e temperatura da placa de vídeo dedicada",
    category: "telemetry",
  },
  {
    id: "ram-card",
    title: "Memória RAM + Limpar",
    subtitle: "Cápsulas segmentadas e limpeza rápida em 1 clique",
    category: "telemetry",
  },
  {
    id: "disk-card",
    title: "Discos & Armazenamento",
    subtitle: "Espaço livre do disco principal, atividade e temperatura",
    category: "telemetry",
  },
  {
    id: "network-graph",
    title: "Rede Ao Vivo (Gráfico)",
    subtitle: "Gráfico em tempo real com Download e Upload",
    category: "telemetry",
  },
  {
    id: "sonar-score",
    title: "WR Sonar (Pontuação)",
    subtitle: "Nota de saúde do PC com atalho para otimização",
    category: "telemetry",
  },
  {
    id: "quick-actions",
    title: "Central de Ações Rápidas",
    subtitle: "Limpeza, RAM, Foto, Vídeo, WR Clipe e Bloquear",
    category: "telemetry",
  },
  // Dia a Dia & Produtividade
  {
    id: "clock-hero",
    title: "Relógio",
    subtitle: "Clássico, Digital Bold, Analógico, Flip, Panorâmico ou Mundial",
    category: "daily",
    variants: [
      { id: "oval", label: "Clássico" },
      { id: "stacked", label: "Digital Bold" },
      { id: "analog", label: "Analógico" },
      { id: "flip", label: "Flip Clock" },
      { id: "wide", label: "Panorâmico" },
      { id: "world", label: "Mundial (2 Fusos)" },
    ],
  },
  {
    id: "weather-card",
    title: "Clima & Previsão",
    subtitle: "Escolha entre Próximas 4h, Pílula Compacta ou Previsão 5 Dias",
    category: "daily",
    variants: [
      { id: "hourly", label: "4 Horas" },
      { id: "compact", label: "Compacto" },
      { id: "daily5", label: "5 Dias" },
    ],
  },
  {
    id: "notes-card",
    title: "Anotações & Checklist",
    subtitle: "Notas rápidas ou tarefas editáveis na área de trabalho",
    category: "daily",
  },
  {
    id: "timers-card",
    title: "Timers & Pomodoro",
    subtitle: "Contagens rápidas em pílulas verticais (5m, 15m, 25m)",
    category: "daily",
  },
  {
    id: "calendar-card",
    title: "Calendário",
    subtitle: "Mensal, Dia em Destaque, Faixa Semanal, Progresso do Ano ou Data Clean",
    category: "daily",
    variants: [
      { id: "monthly", label: "Mensal" },
      { id: "day-hero", label: "Dia Destaque" },
      { id: "week-strip", label: "Faixa Semanal" },
      { id: "year-progress", label: "Ano %" },
      { id: "minimal-date", label: "Data Clean" },
    ],
  },
  {
    id: "uptime-battery",
    title: "Tempo Ligado & Bateria",
    subtitle: "Uptime do PC e status de energia/bateria",
    category: "daily",
  },
  {
    id: "app-shortcuts",
    title: "Atalhos de Aplicativos",
    subtitle: "Escolha 3 ou 6 aplicativos favoritos para abrir em 1 clique",
    category: "daily",
    variants: [
      { id: "6", label: "6 Apps" },
      { id: "3", label: "3 Apps" },
    ],
  },
  {
    id: "gamer-mode",
    title: "Modo Gamer & Perfis",
    subtitle: "Ative o Modo Gamer e alterne entre Leve, Turbo e Extremo direto da área de trabalho",
    category: "daily",
    variants: [
      { id: "full", label: "Completo" },
      { id: "compact", label: "Compacto" },
      { id: "pill", label: "Pílula" },
    ],
  },
  {
    id: "env-modes",
    title: "Modos de Ambiente & Awake",
    subtitle: "Troque entre Equilibrado, Gamer e Economia ou ative o WR Awake em 1 clique",
    category: "daily",
    variants: [
      { id: "pills", label: "Pílulas" },
      { id: "cards", label: "Cards" },
      { id: "minimal", label: "Compacto" },
    ],
  },
  {
    id: "quick-cleaner",
    title: "Limpeza Rápida",
    subtitle: "Limpe arquivos temporários e libere memória RAM com 1 clique",
    category: "daily",
  },
  {
    id: "net-ping",
    title: "Conexão & Ping",
    subtitle: "Meça a latência da internet e acompanhe a velocidade da conexão",
    category: "telemetry",
  },
  {
    id: "audio-mixer",
    title: "Controle de Áudio & Saídas",
    subtitle: "Ajuste o volume, silencie o PC e troque a saída (fone/caixa) em 1 clique",
    category: "daily",
  },
  {
    id: "gamer-hud-pad",
    title: "Central WR Overlay",
    subtitle: "Ligue o WR Overlay e troque a posição do HUD",
    category: "daily",
  },
  {
    id: "power-controls",
    title: "Energia do Windows",
    subtitle: "Desligar, reiniciar, suspender, hibernar, bloquear e timer de desligamento",
    category: "daily",
  },
  {
    id: "calculator-card",
    title: "Calculadora",
    subtitle: "Calculadora completa direto na área de trabalho com cópia rápida",
    category: "daily",
  },
  {
    id: "win-tools",
    title: "Utilitários do Windows",
    subtitle: "Gerenciador de Tarefas, Explorer, Configurações, Notas, Terminal e Lixeira",
    category: "daily",
  },
  {
    id: "clipboard-card",
    title: "WR Clipe (Área de Transferência)",
    subtitle: "Veja e copie de volta seus últimos textos copiados e snippets fixos",
    category: "daily",
  },
  {
    id: "media-controls",
    title: "Controle de Mídia",
    subtitle: "Pause, avance ou volte músicas e vídeos (Spotify, YouTube, navegador)",
    category: "daily",
    variants: [
      { id: "classic", label: "Clássico" },
      { id: "card-center", label: "Centralizado" },
      { id: "pill", label: "Pílula" },
    ],
  },
  {
    id: "currency-card",
    title: "Cotações (USD / EUR / BTC)",
    subtitle: "Dólar, Euro e Bitcoin em Reais com variação do dia",
    category: "daily",
  },
  {
    id: "countdown-card",
    title: "Contagem Regressiva",
    subtitle: "Acompanhe quantos dias e horas faltam para sua próxima meta ou evento",
    category: "daily",
  },
];

export interface WidgetSurfacePalette {
  bg: string;
  surface: string;
  surfaceStrong: string;
  text: string;
  muted: string;
  accent: string;
  accentSecondary: string;
  accentText: string;
  border: string;
  isLight: boolean;
  noBackground: boolean;
}

export const WIDGET_THEME_OPTIONS: {
  id: WidgetStylePreset;
  label: string;
  swatches: [string, string];
}[] = [
  { id: "app", label: "Tema do App", swatches: ["#161622", "#22c55e"] },
  { id: "minimal", label: "Minimal Black", swatches: ["#08080a", "#4ade80"] },
  { id: "dark", label: "Escuro", swatches: ["#111118", "#22c55e"] },
  { id: "purple", label: "Roxo", swatches: ["#190c2b", "#c084fc"] },
  { id: "ocean", label: "Oceano", swatches: ["#04132a", "#38bdf8"] },
  { id: "emerald", label: "Esmeralda", swatches: ["#051b16", "#10b981"] },
  { id: "carbon", label: "Carbono", swatches: ["#13110e", "#f59e0b"] },
  { id: "sunset", label: "Sunset", swatches: ["#1a0c24", "#f43f5e"] },
  { id: "aurora", label: "Aurora", swatches: ["#071825", "#2dd4bf"] },
  { id: "professional", label: "Profissional", swatches: ["#13171e", "#94a3b8"] },
  { id: "futuristic", label: "Futurista", swatches: ["#0f131a", "#22d3ee"] },
  { id: "light", label: "Claro Gelo", swatches: ["#dfe6f0", "#16a34a"] },
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(2)})`;
}

const THEME_SOLID_PALETTES: Record<string, Omit<WidgetSurfacePalette, "noBackground">> = {
  minimal: {
    bg: "#08080b",
    surface: "#14141a",
    surfaceStrong: "#22222b",
    text: "#ffffff",
    muted: "#9494a3",
    accent: "#22c55e",
    accentSecondary: "#a855f7",
    accentText: "#4ade80",
    border: "rgba(255,255,255,0.10)",
    isLight: false,
  },
  dark: {
    bg: "#111118",
    surface: "#1a1a24",
    surfaceStrong: "#262636",
    text: "#f8fafc",
    muted: "#94a3b8",
    accent: "#22c55e",
    accentSecondary: "#a855f7",
    accentText: "#4ade80",
    border: "rgba(255,255,255,0.09)",
    isLight: false,
  },
  purple: {
    bg: "#190c2b",
    surface: "#261440",
    surfaceStrong: "#361d58",
    text: "#faf5ff",
    muted: "#bfa8db",
    accent: "#22c55e",
    accentSecondary: "#c084fc",
    accentText: "#d8b4fe",
    border: "rgba(216,180,254,0.16)",
    isLight: false,
  },
  light: {
    bg: "#dfe6f0",
    surface: "#eef3fa",
    surfaceStrong: "#ccd8e8",
    text: "#0f172a",
    muted: "#475569",
    accent: "#16a34a",
    accentSecondary: "#7c3aed",
    accentText: "#15803d",
    border: "rgba(15,23,42,0.12)",
    isLight: true,
  },
  ocean: {
    bg: "#04132a",
    surface: "#092147",
    surfaceStrong: "#103163",
    text: "#eff6ff",
    muted: "#93b9e6",
    accent: "#38bdf8",
    accentSecondary: "#34d399",
    accentText: "#38bdf8",
    border: "rgba(96,165,250,0.18)",
    isLight: false,
  },
  professional: {
    bg: "#13171e",
    surface: "#1d232f",
    surfaceStrong: "#2a3342",
    text: "#f1f5f9",
    muted: "#94a3b8",
    accent: "#38bdf8",
    accentSecondary: "#22c55e",
    accentText: "#cbd5e1",
    border: "rgba(255,255,255,0.10)",
    isLight: false,
  },
  futuristic: {
    bg: "#0e131b",
    surface: "#18202d",
    surfaceStrong: "#232e40",
    text: "#ffffff",
    muted: "#9eb0c7",
    accent: "#22d3ee",
    accentSecondary: "#a855f7",
    accentText: "#67e8f9",
    border: "rgba(34,211,238,0.22)",
    isLight: false,
  },
  carbon: {
    bg: "#13110e",
    surface: "#201c16",
    surfaceStrong: "#2e2820",
    text: "#faf7f2",
    muted: "#b3a796",
    accent: "#f59e0b",
    accentSecondary: "#22c55e",
    accentText: "#fbbf24",
    border: "rgba(245,158,11,0.18)",
    isLight: false,
  },
  emerald: {
    bg: "#051b16",
    surface: "#0a2e26",
    surfaceStrong: "#114237",
    text: "#ecfdf5",
    muted: "#84cbb3",
    accent: "#10b981",
    accentSecondary: "#2dd4bf",
    accentText: "#34d399",
    border: "rgba(52,211,153,0.18)",
    isLight: false,
  },
  sunset: {
    bg: "#1a0c24",
    surface: "#291438",
    surfaceStrong: "#3c1d52",
    text: "#fff1f5",
    muted: "#d09dba",
    accent: "#f43f5e",
    accentSecondary: "#38bdf8",
    accentText: "#fb7185",
    border: "rgba(244,114,182,0.18)",
    isLight: false,
  },
  aurora: {
    bg: "#071825",
    surface: "#0e283c",
    surfaceStrong: "#163a56",
    text: "#f0fdfa",
    muted: "#85c0cf",
    accent: "#2dd4bf",
    accentSecondary: "#38bdf8",
    accentText: "#5eead4",
    border: "rgba(45,212,191,0.18)",
    isLight: false,
  },
};

export function resolveWidgetPalette(
  appTheme: string,
  stylePreset: WidgetStylePreset,
  opacityPct = 88,
  noBackground = false
): WidgetSurfacePalette {
  const key =
    stylePreset === "app" || stylePreset === "theme" || stylePreset === "material"
      ? appTheme
      : stylePreset;
  const base = THEME_SOLID_PALETTES[key] ?? THEME_SOLID_PALETTES.dark;
  const alpha = Math.max(0.15, Math.min(1, (opacityPct ?? 88) / 100));

  if (noBackground) {
    return {
      ...base,
      bg: "transparent",
      surface: base.isLight ? "rgba(15, 23, 42, 0.14)" : "rgba(0, 0, 0, 0.22)",
      surfaceStrong: base.isLight ? "rgba(15, 23, 42, 0.24)" : "rgba(255, 255, 255, 0.14)",
      border: "transparent",
      noBackground: true,
    };
  }

  return {
    ...base,
    bg: hexToRgba(base.bg, alpha),
    surface: hexToRgba(base.surface, Math.min(1, alpha + 0.06)),
    surfaceStrong: hexToRgba(base.surfaceStrong, Math.min(1, alpha + 0.1)),
    noBackground: false,
  };
}

export const DEFAULT_WIDGET_TELEMETRY: WidgetTelemetryPayload = {
  cpuUsage: 18,
  cpuTemp: 46,
  cpuCores: 8,
  cpuName: "Processador",
  cpuClockMhz: 4200,
  gpuUsage: 12,
  gpuTemp: 44,
  gpuName: "GPU Dedicada",
  gpuMemoryUsedMb: 2450,
  gpuMemoryTotalMb: 8192,
  gpuClockMhz: 2150,
  ramUsedGb: 7.4,
  ramTotalGb: 16,
  ramUsagePct: 46,
  diskUsedGb: 238,
  diskTotalGb: 512,
  diskUsagePct: 47,
  diskTemp: 38,
  diskActivityPct: 4,
  diskReadMbps: 1.2,
  diskWriteMbps: 0.4,
  netRxBps: 185000,
  netTxBps: 42000,
  uptimeSeconds: 14520,
  sonarScore: 92,
  sonarStatus: "Saudável",
  batteryPct: null,
  batteryCharging: null,
  hasBattery: false,
};
