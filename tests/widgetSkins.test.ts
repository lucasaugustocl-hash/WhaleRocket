import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// O módulo importa a folha de estilos; no teste ela não interessa.
registerHooks({
  load: (url, context, next) =>
    url.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : next(url, context),
});
const { applyWidgetSkin } = await import("../src/components/widgets/widgetSkins.ts");

const palette = {
  bg: "rgba(42, 48, 66, 0.88)", surface: "s", surfaceStrong: "S", border: "b", text: "t", muted: "m",
  accent: "#123456", accentSecondary: "#654321", accentText: "#abcdef", isLight: false, noBackground: false,
} as any;

const skin = (widgetSkin: string, extra: object = {}, stylePreset = "app") =>
  applyWidgetSkin({ ...palette, ...extra }, "cpu-card", { widgetSkin, stylePreset, opacityPct: 90 } as any);

test("vidro fumê: fundo escuro neutro, mantendo a cor de destaque", () => {
  const { palette: p } = skin("glass");
  assert.equal(p.bg, "rgba(11, 14, 22, 0.9)");
  assert.equal(p.border, "rgba(255, 255, 255, 0.07)");
  assert.equal(p.accent, "#123456");
});

test("vidro claro escolhido pelo usuário continua claro", () => {
  assert.equal(skin("glass", { isLight: true }).palette.bg, palette.bg);
});

test("sem fundo continua sem fundo", () => {
  assert.equal(skin("glass", { noBackground: true, bg: "transparent" }).palette.bg, "transparent");
  assert.equal(skin("gamer", { noBackground: true }).palette.bg, "transparent");
});

test("gamer no tema do app usa uma cor só, o verde do HUD", () => {
  const { palette: p, vars } = skin("gamer");
  assert.equal(p.accent, "#a3ff47");
  assert.equal(p.accentText, "#a3ff47");
  assert.equal(p.accentSecondary, "#a3ff47");
  assert.equal(p.bg, "rgba(10, 13, 12, 0.9)");
  assert.equal(vars["--sk-a"], "#a3ff47");
});

test("gamer com cor escolhida usa a cor escolhida", () => {
  assert.equal(skin("gamer", {}, "ocean").palette.accent, "#123456");
});
