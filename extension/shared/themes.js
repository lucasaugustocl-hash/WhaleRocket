// Paletas oficiais do Whale Rocket Suite sincronizadas com src/App.css.
// Usadas tanto no popup da extensão quanto nos cartões flutuantes (Shadow DOM) nas páginas.

export const WR_THEMES = [
  { id: "dark", label: "Escuro Padrão", scheme: "dark" },
  { id: "purple", label: "Roxo Nebulosa", scheme: "dark" },
  { id: "ocean", label: "Oceano Profundo", scheme: "dark" },
  { id: "emerald", label: "Esmeralda", scheme: "dark" },
  { id: "aurora", label: "Aurora Boreal", scheme: "dark" },
  { id: "sunset", label: "Pôr do Sol", scheme: "dark" },
  { id: "carbon", label: "Carbono & Âmbar", scheme: "dark" },
  { id: "professional", label: "Profissional", scheme: "dark" },
  { id: "futuristic", label: "Cristal HUD", scheme: "dark" },
  { id: "light", label: "Claro", scheme: "light" },
];

export const WR_THEME_PALETTES = {
  dark: {
    scheme: "dark",
    bgBase: "#0b0b10",
    bgMesh:
      "radial-gradient(125% 95% at 0% 0%, rgba(147, 51, 234, 0.22) 0%, transparent 55%), radial-gradient(110% 90% at 100% 0%, rgba(34, 197, 94, 0.17) 0%, transparent 52%), linear-gradient(165deg, #0d0d13 0%, #09090d 100%)",
    overlayBg: "rgba(14, 14, 20, 0.72)",
    cardRgb: "24, 24, 32",
    cardHoverRgb: "34, 34, 44",
    bgSubtle: "rgba(255, 255, 255, 0.06)",
    bgInput: "rgba(18, 18, 25, 0.68)",
    borderSubtle: "rgba(255, 255, 255, 0.10)",
    borderStrong: "rgba(255, 255, 255, 0.18)",
    textPrimary: "#f8fafc",
    textSecondary: "#cbd5e1",
    textMuted: "#94a3b8",
    accentGreen: "#22c55e",
    accentGreenText: "#4ade80",
    accentPurple: "#9333ea",
    accentPurpleText: "#c084fc",
    danger: "#fda4af",
    warning: "#fcd34d",
    success: "#4ade80",
    insetTop: "rgba(255, 255, 255, 0.11)",
  },
  purple: {
    scheme: "dark",
    bgBase: "#160926",
    bgMesh:
      "radial-gradient(125% 95% at 0% 0%, rgba(168, 85, 247, 0.32) 0%, transparent 58%), radial-gradient(105% 85% at 100% 10%, rgba(34, 197, 94, 0.18) 0%, transparent 52%), linear-gradient(165deg, #1d0c31 0%, #120720 100%)",
    overlayBg: "rgba(28, 12, 48, 0.72)",
    cardRgb: "40, 20, 64",
    cardHoverRgb: "54, 28, 84",
    bgSubtle: "rgba(255, 255, 255, 0.068)",
    bgInput: "rgba(28, 14, 46, 0.70)",
    borderSubtle: "rgba(216, 180, 254, 0.16)",
    borderStrong: "rgba(216, 180, 254, 0.28)",
    textPrimary: "#faf5ff",
    textSecondary: "#e2d4f0",
    textMuted: "#b59fd0",
    accentGreen: "#22c55e",
    accentGreenText: "#4ade80",
    accentPurple: "#9333ea",
    accentPurpleText: "#d8b4fe",
    danger: "#fda4af",
    warning: "#fcd34d",
    success: "#4ade80",
    insetTop: "rgba(233, 213, 255, 0.16)",
  },
  ocean: {
    scheme: "dark",
    bgBase: "#021024",
    bgMesh:
      "radial-gradient(125% 95% at 0% 0%, rgba(14, 165, 233, 0.26) 0%, transparent 56%), radial-gradient(110% 90% at 100% 0%, rgba(56, 189, 248, 0.16) 0%, transparent 52%), linear-gradient(165deg, #041633 0%, #020c1e 100%)",
    overlayBg: "rgba(4, 20, 46, 0.74)",
    cardRgb: "8, 28, 62",
    cardHoverRgb: "12, 38, 82",
    bgSubtle: "rgba(147, 197, 253, 0.07)",
    bgInput: "rgba(4, 18, 42, 0.76)",
    borderSubtle: "rgba(96, 165, 250, 0.16)",
    borderStrong: "rgba(96, 165, 250, 0.30)",
    textPrimary: "#eff6ff",
    textSecondary: "#bfdbfe",
    textMuted: "#7aa2d4",
    accentGreen: "#22c55e",
    accentGreenText: "#38bdf8",
    accentPurple: "#0284c7",
    accentPurpleText: "#60a5fa",
    danger: "#fda4af",
    warning: "#fcd34d",
    success: "#34d399",
    insetTop: "rgba(186, 230, 253, 0.15)",
  },
  emerald: {
    scheme: "dark",
    bgBase: "#031613",
    bgMesh:
      "radial-gradient(125% 95% at 0% 0%, rgba(16, 185, 129, 0.27) 0%, transparent 56%), radial-gradient(110% 90% at 100% 0%, rgba(45, 212, 191, 0.16) 0%, transparent 52%), linear-gradient(165deg, #05201b 0%, #02120f 100%)",
    overlayBg: "rgba(5, 30, 25, 0.74)",
    cardRgb: "8, 42, 35",
    cardHoverRgb: "12, 56, 46",
    bgSubtle: "rgba(110, 231, 183, 0.07)",
    bgInput: "rgba(5, 28, 24, 0.78)",
    borderSubtle: "rgba(52, 211, 153, 0.16)",
    borderStrong: "rgba(52, 211, 153, 0.30)",
    textPrimary: "#ecfdf5",
    textSecondary: "#bbf7d0",
    textMuted: "#78b7a3",
    accentGreen: "#22c55e",
    accentGreenText: "#34d399",
    accentPurple: "#0d9488",
    accentPurpleText: "#2dd4bf",
    danger: "#fda4af",
    warning: "#fcd34d",
    success: "#4ade80",
    insetTop: "rgba(167, 243, 208, 0.15)",
  },
  aurora: {
    scheme: "dark",
    bgBase: "#06131f",
    bgMesh:
      "radial-gradient(125% 95% at 0% 0%, rgba(20, 184, 166, 0.26) 0%, transparent 56%), radial-gradient(110% 90% at 100% 0%, rgba(167, 139, 250, 0.24) 0%, transparent 54%), linear-gradient(165deg, #081a2a 0%, #05101a 100%)",
    overlayBg: "rgba(8, 26, 40, 0.72)",
    cardRgb: "12, 36, 54",
    cardHoverRgb: "18, 48, 70",
    bgSubtle: "rgba(45, 212, 191, 0.07)",
    bgInput: "rgba(8, 25, 38, 0.76)",
    borderSubtle: "rgba(45, 212, 191, 0.17)",
    borderStrong: "rgba(167, 139, 250, 0.32)",
    textPrimary: "#f0fdfa",
    textSecondary: "#ccfbf1",
    textMuted: "#7cb4c2",
    accentGreen: "#22c55e",
    accentGreenText: "#2dd4bf",
    accentPurple: "#7c3aed",
    accentPurpleText: "#a78bfa",
    danger: "#fda4af",
    warning: "#fcd34d",
    success: "#34d399",
    insetTop: "rgba(153, 246, 228, 0.16)",
  },
  sunset: {
    scheme: "dark",
    bgBase: "#160a1e",
    bgMesh:
      "radial-gradient(125% 95% at 0% 0%, rgba(244, 63, 94, 0.25) 0%, transparent 56%), radial-gradient(110% 90% at 100% 0%, rgba(56, 189, 248, 0.18) 0%, transparent 52%), linear-gradient(165deg, #1d0c28 0%, #12071a 100%)",
    overlayBg: "rgba(30, 13, 40, 0.74)",
    cardRgb: "42, 19, 52",
    cardHoverRgb: "56, 26, 68",
    bgSubtle: "rgba(251, 113, 133, 0.075)",
    bgInput: "rgba(30, 13, 38, 0.76)",
    borderSubtle: "rgba(244, 114, 182, 0.17)",
    borderStrong: "rgba(244, 114, 182, 0.32)",
    textPrimary: "#fff1f5",
    textSecondary: "#fbcfe8",
    textMuted: "#c08ca8",
    accentGreen: "#22c55e",
    accentGreenText: "#f472b6",
    accentPurple: "#db2777",
    accentPurpleText: "#38bdf8",
    danger: "#fb7185",
    warning: "#fcd34d",
    success: "#4ade80",
    insetTop: "rgba(251, 207, 232, 0.15)",
  },
  carbon: {
    scheme: "dark",
    bgBase: "#100f0d",
    bgMesh:
      "radial-gradient(125% 95% at 0% 0%, rgba(245, 158, 11, 0.20) 0%, transparent 56%), radial-gradient(110% 90% at 100% 0%, rgba(34, 197, 94, 0.13) 0%, transparent 52%), linear-gradient(165deg, #161411 0%, #0d0c0a 100%)",
    overlayBg: "rgba(20, 18, 15, 0.76)",
    cardRgb: "30, 27, 22",
    cardHoverRgb: "40, 36, 30",
    bgSubtle: "rgba(253, 230, 138, 0.06)",
    bgInput: "rgba(22, 20, 17, 0.80)",
    borderSubtle: "rgba(245, 158, 11, 0.15)",
    borderStrong: "rgba(245, 158, 11, 0.30)",
    textPrimary: "#faf7f2",
    textSecondary: "#e2d9cb",
    textMuted: "#a69b8a",
    accentGreen: "#22c55e",
    accentGreenText: "#fbbf24",
    accentPurple: "#d97706",
    accentPurpleText: "#f59e0b",
    danger: "#fda4af",
    warning: "#fcd34d",
    success: "#4ade80",
    insetTop: "rgba(254, 243, 199, 0.13)",
  },
  professional: {
    scheme: "dark",
    bgBase: "#111419",
    bgMesh:
      "radial-gradient(125% 95% at 0% 0%, rgba(148, 163, 184, 0.16) 0%, transparent 56%), radial-gradient(110% 90% at 100% 0%, rgba(34, 197, 94, 0.12) 0%, transparent 52%), linear-gradient(165deg, #161a21 0%, #0f1217 100%)",
    overlayBg: "rgba(20, 24, 30, 0.78)",
    cardRgb: "27, 32, 40",
    cardHoverRgb: "35, 41, 51",
    bgSubtle: "rgba(255, 255, 255, 0.05)",
    bgInput: "rgba(20, 23, 29, 0.82)",
    borderSubtle: "rgba(255, 255, 255, 0.09)",
    borderStrong: "rgba(255, 255, 255, 0.18)",
    textPrimary: "#f1f5f9",
    textSecondary: "#cbd5e1",
    textMuted: "#8b95a5",
    accentGreen: "#22c55e",
    accentGreenText: "#86efac",
    accentPurple: "#475569",
    accentPurpleText: "#94a3b8",
    danger: "#e28b97",
    warning: "#d8b775",
    success: "#86b89a",
    insetTop: "rgba(255, 255, 255, 0.10)",
  },
  futuristic: {
    scheme: "dark",
    bgBase: "#0c1017",
    bgMesh:
      "radial-gradient(130% 95% at 0% 0%, rgba(255, 255, 255, 0.20) 0%, transparent 52%), radial-gradient(115% 90% at 100% 0%, rgba(56, 189, 248, 0.22) 0%, transparent 54%), radial-gradient(90% 80% at 50% 100%, rgba(168, 85, 247, 0.18) 0%, transparent 60%), linear-gradient(165deg, #111622 0%, #0a0d14 100%)",
    overlayBg: "rgba(16, 20, 28, 0.48)",
    cardRgb: "255, 255, 255",
    cardHoverRgb: "255, 255, 255",
    cardFixedAlpha: 0.10,
    cardHoverFixedAlpha: 0.16,
    bgSubtle: "rgba(255, 255, 255, 0.09)",
    bgInput: "rgba(14, 18, 26, 0.46)",
    borderSubtle: "rgba(255, 255, 255, 0.26)",
    borderStrong: "rgba(255, 255, 255, 0.46)",
    textPrimary: "#ffffff",
    textSecondary: "#e2e8f0",
    textMuted: "#cbd5e1",
    accentGreen: "#22c55e",
    accentGreenText: "#86efac",
    accentPurple: "#6366f1",
    accentPurpleText: "#e2e8f0",
    danger: "#fda4af",
    warning: "#fde68a",
    success: "#a7f3d0",
    insetTop: "rgba(255, 255, 255, 0.40)",
  },
  light: {
    scheme: "light",
    bgBase: "#dce4f0",
    bgMesh:
      "radial-gradient(125% 95% at 0% 0%, rgba(147, 51, 234, 0.12) 0%, transparent 56%), radial-gradient(110% 90% at 100% 0%, rgba(34, 197, 94, 0.14) 0%, transparent 52%), linear-gradient(165deg, #e7eef8 0%, #d5dfed 100%)",
    overlayBg: "rgba(236, 241, 249, 0.78)",
    cardRgb: "255, 255, 255",
    cardHoverRgb: "255, 255, 255",
    cardFixedAlpha: 0.68,
    cardHoverFixedAlpha: 0.86,
    bgSubtle: "rgba(15, 23, 42, 0.06)",
    bgInput: "rgba(255, 255, 255, 0.80)",
    borderSubtle: "rgba(15, 23, 42, 0.11)",
    borderStrong: "rgba(15, 23, 42, 0.22)",
    textPrimary: "#0f172a",
    textSecondary: "#334155",
    textMuted: "#52627a",
    accentGreen: "#16a34a",
    accentGreenText: "#15803d",
    accentPurple: "#7e22ce",
    accentPurpleText: "#6b21a8",
    danger: "#be123c",
    warning: "#b45309",
    success: "#15803d",
    insetTop: "rgba(255, 255, 255, 0.78)",
  },
};

export function normalizeWrThemeId(themeId) {
  return Object.prototype.hasOwnProperty.call(WR_THEME_PALETTES, themeId) ? themeId : "dark";
}

export function normalizeWrGlassMode(glassMode) {
  return glassMode === "high" || glassMode === "solid" ? glassMode : "balanced";
}

export function resolveWrThemeVars(themeId = "dark", glassMode = "balanced") {
  const id = normalizeWrThemeId(themeId);
  const mode = normalizeWrGlassMode(glassMode);
  const p = WR_THEME_PALETTES[id];

  let cardAlpha = p.cardFixedAlpha ?? 0.64;
  let hoverAlpha = p.cardHoverFixedAlpha ?? 0.78;
  let blurPx = "20px";
  let overlayBg = p.overlayBg;

  if (mode === "high") {
    cardAlpha = p.cardFixedAlpha ? Math.max(0.08, p.cardFixedAlpha * 0.78) : 0.46;
    hoverAlpha = p.cardHoverFixedAlpha ? Math.max(0.14, p.cardHoverFixedAlpha * 0.85) : 0.62;
    blurPx = "26px";
    overlayBg = p.overlayBg.replace(/0\.\d+\)$/, id === "futuristic" ? "0.38)" : "0.56)");
  } else if (mode === "solid") {
    cardAlpha = p.cardFixedAlpha ? Math.min(0.96, p.cardFixedAlpha + 0.24) : 0.92;
    hoverAlpha = p.cardHoverFixedAlpha ? Math.min(0.98, p.cardHoverFixedAlpha + 0.12) : 0.97;
    blurPx = "10px";
    overlayBg = p.overlayBg.replace(/0\.\d+\)$/, "0.94)");
  }

  return {
    "--wr-scheme": p.scheme,
    "--wr-bg-base": p.bgBase,
    "--wr-bg-mesh": p.bgMesh,
    "--wr-overlay-bg": overlayBg,
    "--wr-bg-card": `rgba(${p.cardRgb}, ${cardAlpha.toFixed(2)})`,
    "--wr-bg-card-hover": `rgba(${p.cardHoverRgb}, ${hoverAlpha.toFixed(2)})`,
    "--wr-bg-subtle": p.bgSubtle,
    "--wr-bg-input": p.bgInput,
    "--wr-border-subtle": p.borderSubtle,
    "--wr-border-strong": p.borderStrong,
    "--wr-text-primary": p.textPrimary,
    "--wr-text-secondary": p.textSecondary,
    "--wr-text-muted": p.textMuted,
    "--wr-accent-green": p.accentGreen,
    "--wr-accent-green-text": p.accentGreenText,
    "--wr-accent-purple": p.accentPurple,
    "--wr-accent-purple-text": p.accentPurpleText,
    "--wr-danger": p.danger,
    "--wr-warning": p.warning,
    "--wr-success": p.success,
    "--wr-inset-top": p.insetTop,
    "--wr-blur": blurPx,
  };
}

export function applyWrThemeToElement(el, themeId = "dark", glassMode = "balanced") {
  if (!el) return;
  const id = normalizeWrThemeId(themeId);
  const mode = normalizeWrGlassMode(glassMode);
  const vars = resolveWrThemeVars(id, mode);
  el.setAttribute("data-theme", id);
  el.setAttribute("data-glass", mode);
  for (const [k, v] of Object.entries(vars)) {
    el.style.setProperty(k, v);
  }
}
