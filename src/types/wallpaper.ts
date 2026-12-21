export type WallpaperKind = "image" | "video" | "gif" | "scene";

export interface WallpaperItem {
  id: string;
  name: string;
  kind: WallpaperKind;
  path: string;
  addedAtEpochMs: number;
  fileSizeBytes: number;
}

export interface WallpaperPlaylistConfig {
  enabled: boolean;
  itemIds: string[];
  intervalMinutes: number; // 0 = ao ligar, 5, 15, 30, 60
  shuffle: boolean;
}

export interface DayNightSchedule {
  enabled: boolean;
  dayItemId: string | null;
  nightItemId: string | null;
  dayStartHour: number;
  nightStartHour: number;
}

export interface WallpaperVisualSettings {
  fitMode: "cover" | "contain" | "fill";
  muted: boolean;
  volume: number;
  speed: number;
  fpsLimit: number;
  brightness: number;
  blurPx: number;
  saturation: number;
  syncThemeColors: boolean;
}

export interface WallpaperPerformanceSettings {
  pauseOnFullscreen: boolean;
  pauseOnMaximized: boolean;
  pauseOnBattery: boolean;
}

export interface WallpaperStoreConfig {
  masterEnabled: boolean;
  activeItemId: string | null;
  pausedManually: boolean;
  monitorTarget: string;
  perMonitorItems?: Record<string, string>;
  items: WallpaperItem[];
  playlist: WallpaperPlaylistConfig;
  dayNight: DayNightSchedule;
  visual: WallpaperVisualSettings;
  performance: WallpaperPerformanceSettings;
  originalSystemWallpaper: string | null;
}

export interface WallpaperRuntimeStatus {
  autoPaused: boolean;
  pauseReason: string | null;
  mediaServerPort: number;
  pausedMonitors?: string[];
}

export interface WallpaperMonitorInfo {
  id: string;
  label: string;
  width: number;
  height: number;
  isPrimary: boolean;
}

export interface BuiltinSceneDef {
  id: string; // "scene:aurora" etc.
  sceneKey: string;
  name: string;
  description: string;
  previewGradient: string;
  accent: string;
}

export const BUILTIN_SCENES: BuiltinSceneDef[] = [
  {
    id: "scene:reactive",
    sceneKey: "reactive",
    name: "Reativo ao PC",
    description: "Muda cor e intensidade conforme uso e temperatura da CPU/GPU",
    previewGradient:
      "radial-gradient(circle at 30% 30%, #22c55e, #6d28d9 55%, #090910 100%)",
    accent: "#22c55e",
  },
  {
    id: "scene:aurora",
    sceneKey: "aurora",
    name: "Aurora Boreal",
    description: "Ondas luminosas suaves em movimento lento",
    previewGradient:
      "linear-gradient(135deg, #061824 0%, #0d9488 45%, #7c3aed 85%, #090914 100%)",
    accent: "#2dd4bf",
  },
  {
    id: "scene:stars",
    sceneKey: "stars",
    name: "Espaço & Estrelas",
    description: "Campo estelar profundo em deslocamento suave",
    previewGradient:
      "radial-gradient(circle at 50% 45%, #1e1b4b 0%, #090912 75%, #020308 100%)",
    accent: "#818cf8",
  },
  {
    id: "scene:neon-rain",
    sceneKey: "neon-rain",
    name: "Chuva Neon",
    description: "Gotas luminosas em estilo cyberpunk minimalista",
    previewGradient:
      "linear-gradient(180deg, #0b0618 0%, #2e1065 55%, #0e7490 100%)",
    accent: "#38bdf8",
  },
  {
    id: "scene:liquid",
    sceneKey: "liquid",
    name: "Gradiente Líquido",
    description: "Orbes de cor orgânicos fluindo suavemente",
    previewGradient:
      "radial-gradient(circle at 20% 25%, #ec4899 0%, #4f46e5 50%, #09090f 100%)",
    accent: "#f472b6",
  },
  {
    id: "scene:constellation",
    sceneKey: "constellation",
    name: "Constelação",
    description: "Rede minimalista de partículas conectadas",
    previewGradient:
      "linear-gradient(135deg, #090e1a 0%, #0f2942 50%, #051622 100%)",
    accent: "#38bdf8",
  },
  {
    id: "scene:planets",
    sceneKey: "planets",
    name: "Sistema Planetário",
    description: "Planeta com anéis, lua orbitando e espaço estrelado",
    previewGradient:
      "radial-gradient(circle at 65% 35%, #7c3aed 0%, #1e1b4b 42%, #050711 100%)",
    accent: "#a78bfa",
  },
  {
    id: "scene:blue-sky",
    sceneKey: "blue-sky",
    name: "Céu Azul & Nuvens",
    description: "Céu azul vibrante com nuvens suaves deslizando",
    previewGradient:
      "linear-gradient(180deg, #0284c7 0%, #38bdf8 55%, #bae6fd 100%)",
    accent: "#38bdf8",
  },
  {
    id: "scene:abstract-mountains",
    sceneKey: "abstract-mountains",
    name: "Montanhas Abstratas",
    description: "Camadas de montanhas minimalistas com névoa ao pôr do sol",
    previewGradient:
      "linear-gradient(180deg, #f97316 0%, #9333ea 48%, #0f172a 100%)",
    accent: "#fb923c",
  },
  {
    id: "scene:synthwave",
    sceneKey: "synthwave",
    name: "Pôr do Sol Synthwave",
    description: "Sol retrô luminoso sobre grade neon em perspectiva",
    previewGradient:
      "linear-gradient(180deg, #1e0a3c 0%, #db2777 52%, #09061a 100%)",
    accent: "#f472b6",
  },
  {
    id: "scene:deep-ocean",
    sceneKey: "deep-ocean",
    name: "Oceano Profundo",
    description: "Raios de luz subaquáticos e bolhas subindo devagar",
    previewGradient:
      "linear-gradient(180deg, #0e7490 0%, #0c4a6e 50%, #02111d 100%)",
    accent: "#22d3ee",
  },
  {
    id: "scene:fireflies",
    sceneKey: "fireflies",
    name: "Floresta de Vagalumes",
    description: "Noite serena com vagalumes dourados e esmeralda",
    previewGradient:
      "linear-gradient(180deg, #051814 0%, #064e3b 60%, #020c0a 100%)",
    accent: "#4ade80",
  },
  {
    id: "scene:nebula",
    sceneKey: "nebula",
    name: "Nebulosa Cósmica",
    description: "Nuvens estelares multicoloridas respirando no universo",
    previewGradient:
      "radial-gradient(circle at 35% 40%, #ec4899 0%, #3b0764 48%, #030712 100%)",
    accent: "#e879f9",
  },
  {
    id: "scene:sakura",
    sceneKey: "sakura",
    name: "Pétalas ao Vento",
    description: "Pétalas suaves flutuando sobre céu crepuscular",
    previewGradient:
      "linear-gradient(135deg, #2e1065 0%, #be185d 55%, #1e1b4b 100%)",
    accent: "#f9a8d4",
  },
  {
    id: "scene:topo-waves",
    sceneKey: "topo-waves",
    name: "Ondas Geométricas",
    description: "Linhas digitais minimalistas em movimento contínuo",
    previewGradient:
      "linear-gradient(135deg, #090910 0%, #1e293b 50%, #0f172a 100%)",
    accent: "#34d399",
  },
  {
    id: "scene:eclipse",
    sceneKey: "eclipse",
    name: "Eclipse Solar",
    description: "Corona solar dourada pulsando no espaço profundo",
    previewGradient:
      "radial-gradient(circle at 50% 50%, #f59e0b 0%, #451a03 38%, #050508 100%)",
    accent: "#fbbf24",
  },
];

export function buildMediaUrl(port: number, itemId: string): string {
  if (!port) return "";
  return `http://127.0.0.1:${port}/media/${encodeURIComponent(itemId)}`;
}
