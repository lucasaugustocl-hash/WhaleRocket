// Monta as pastas prontas para instalar: extension/dist/chromium e extension/dist/firefox.
// Uso: node extension/build.mjs
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, "dist");
const idFile = join(root, "keys", "extension-id.json");
if (!existsSync(idFile)) {
  console.error("Falta extension/keys/extension-id.json (chave fixa da extensão).");
  process.exit(1);
}
const { key } = JSON.parse(readFileSync(idFile, "utf8"));

const sharedModules = ["protocol.js", "themes.js", "password.js", "capture-heuristics.js"];
const contentSharedModules = ["themes.js", "password.js", "capture-heuristics.js"];

function stripModuleExports(source) {
  return source.replace(/^export\s+(const|let|var|function|async\s+function|class)\s+/gm, "$1 ");
}

function buildContentBundle() {
  const parts = contentSharedModules.map((file) =>
    stripModuleExports(readFileSync(join(root, "shared", file), "utf8"))
  );
  const contentBody = readFileSync(join(root, "src", "content.js"), "utf8");
  return `(() => {\n"use strict";\n${parts.join("\n\n")}\n\n${contentBody}\n})();\n`;
}

rmSync(dist, { recursive: true, force: true });
const bundledContent = buildContentBundle();

for (const target of ["chromium", "firefox"]) {
  const out = join(dist, target);
  mkdirSync(out, { recursive: true });
  cpSync(join(root, "src"), out, { recursive: true });
  for (const mod of sharedModules) {
    cpSync(join(root, "shared", mod), join(out, mod));
  }
  writeFileSync(join(out, "content.js"), bundledContent, "utf8");
  cpSync(join(root, "icons"), join(out, "icons"), { recursive: true });
  const manifest = readFileSync(join(root, `manifest.${target}.json`), "utf8").replace("__KEY__", key);
  JSON.parse(manifest); // garante JSON válido
  writeFileSync(join(out, "manifest.json"), manifest);
}
console.log("Extensão montada em", dist);
