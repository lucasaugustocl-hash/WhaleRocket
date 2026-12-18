import type {
  WidgetId,
  WidgetSkinId,
  WidgetsStoreConfig,
  WidgetSurfacePalette,
} from "../../types/widgets";
import "./widgetSkins.css";

export const WIDGET_SKINS: { id: WidgetSkinId; label: string; description: string }[] = [
  { id: "glass", label: "Vidro", description: "Fumê escuro e discreto" },
  { id: "gamer", label: "Gamer", description: "HUD tático, de jogo" },
  { id: "blocks", label: "Blocos", description: "Cor cheia e números fortes" },
];

const PURPLE = ["#6d5efc", "#3b2bb5"] as const;
const TEAL = ["#0d9488", "#0a5f66"] as const;
const BLUE = ["#2f86e8", "#1d4db8"] as const;
const PINK = ["#db2777", "#6b21a8"] as const;
const ORANGE = ["#ea580c", "#9a3412"] as const;

/** No estilo Blocos, estes widgets ganham cor cheia; os demais ficam escuros. */
const BLOCK_COLORS: Partial<Record<WidgetId, readonly [string, string]>> = {
  "clock-hero": PURPLE,
  "gpu-card": PURPLE,
  "timers-card": PURPLE,
  "cpu-card": TEAL,
  "uptime-battery": TEAL,
  "weather-card": BLUE,
  "env-modes": BLUE,
  "media-controls": PINK,
  "net-ping": PINK,
  "currency-card": PINK,
  "calendar-card": ORANGE,
  "calculator-card": ORANGE,
  "countdown-card": ORANGE,
};

function rgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export interface SkinnedWidget {
  palette: WidgetSurfacePalette;
  vars: Record<string, string>;
}

/** Ajusta as cores do widget ao estilo escolhido, respeitando cor, opacidade e "sem fundo". */
export function applyWidgetSkin(
  palette: WidgetSurfacePalette,
  widgetId: WidgetId,
  config: Pick<WidgetsStoreConfig, "widgetSkin" | "stylePreset" | "opacityPct">
): SkinnedWidget {
  const skin = config.widgetSkin ?? "glass";
  const alpha = Math.max(0.15, Math.min(1, (config.opacityPct ?? 88) / 100));
  const bare = palette.noBackground;

  if (skin === "gamer") {
    // Sem cor escolhida (Tema do App), o HUD usa o verde dele. Sempre uma cor só.
    const own = ["app", "theme", "material"].includes(config.stylePreset ?? "app");
    const accent = own ? "#a3ff47" : palette.accent;
    const next: WidgetSurfacePalette = {
      ...palette,
      bg: bare ? "transparent" : rgba("#0a0d0c", alpha),
      surface: bare ? palette.surface : "rgba(255, 255, 255, 0.06)",
      surfaceStrong: bare ? palette.surfaceStrong : "rgba(255, 255, 255, 0.12)",
      text: "#f4f7f5",
      muted: "#9aa5a0",
      accent,
      accentSecondary: accent,
      accentText: own ? accent : palette.isLight ? palette.accent : palette.accentText,
      border: bare ? "transparent" : rgba("#ffffff", 0.08),
      isLight: false,
    };
    return { palette: next, vars: { "--sk-a": accent } };
  }

  if (skin === "blocks") {
    const colors = BLOCK_COLORS[widgetId];
    if (colors && !bare) {
      const next: WidgetSurfacePalette = {
        ...palette,
        bg: rgba(colors[1], alpha),
        surface: "rgba(255, 255, 255, 0.14)",
        surfaceStrong: "rgba(255, 255, 255, 0.24)",
        text: "#ffffff",
        muted: "rgba(255, 255, 255, 0.82)",
        accent: "#ffffff",
        accentSecondary: "rgba(255, 255, 255, 0.72)",
        accentText: "#ffffff",
        border: "transparent",
        isLight: false,
      };
      const grad = `linear-gradient(145deg, ${rgba(colors[0], alpha)}, ${rgba(colors[1], alpha)})`;
      return { palette: next, vars: { "--sk-grad": grad } };
    }
    return { palette: { ...palette, border: "transparent" }, vars: {} };
  }

  // Vidro fumê: escuro e neutro. Sem fundo ou com cor clara, o widget fica como está.
  if (bare || palette.isLight) return { palette, vars: {} };
  return {
    palette: {
      ...palette,
      bg: rgba("#0b0e16", alpha),
      surface: "rgba(255, 255, 255, 0.06)",
      surfaceStrong: "rgba(255, 255, 255, 0.12)",
      border: rgba("#ffffff", 0.07),
    },
    vars: {},
  };
}
