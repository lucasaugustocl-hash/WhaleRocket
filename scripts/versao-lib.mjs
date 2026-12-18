// Fonte única da regra de versão: todos os arquivos abaixo mostram o mesmo número.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const VERSION_FILES = [
  "package.json",
  "package-lock.json",
  "src-tauri/tauri.conf.json",
  "src-tauri/Cargo.toml",
  "setup-wizard/src-tauri/tauri.conf.json",
  "setup-wizard/src-tauri/Cargo.toml",
  "setup-wizard/dist/index.html",
  "setup-wizard/src-tauri/src/main.rs",
  "src/components/UninstallerWindow.tsx",
];

// No package-lock, dependências podem ter o mesmo número: só as 2 primeiras linhas "version" são do projeto.
const LIMITS = { "package-lock.json": 2 };

const FORMAT = /^\d+\.\d+\.\d+$/;
const parts = (v) => v.split(".").map(Number);

function isNewer(next, current) {
  const [a, b] = [parts(next), parts(current)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

const read = (root, file) => readFileSync(join(root, file), "utf8");

export function currentVersion(root) {
  return JSON.parse(read(root, "package.json")).version;
}

/** Lista os arquivos que não mostram a versão atual do package.json. */
export function checkVersions(root) {
  const version = currentVersion(root);
  return { version, missing: VERSION_FILES.filter((f) => !read(root, f).includes(version)) };
}

function replaceFirst(text, from, to, limit) {
  let count = 0;
  return text.replace(new RegExp(from.replace(/\./g, "\\."), "g"), (m) => (++count <= limit ? to : m));
}

export function setVersion(root, next) {
  if (!FORMAT.test(next)) throw new Error(`Versão inválida "${next}": use o formato 0.11.16.`);
  const { version, missing } = checkVersions(root);
  if (missing.length) throw new Error(`Fora de sincronia com ${version}: ${missing.join(", ")}`);
  if (!isNewer(next, version)) throw new Error(`A nova versão (${next}) precisa ser maior que a atual (${version}).`);
  const files = VERSION_FILES.map((f) => [f, replaceFirst(read(root, f), version, next, LIMITS[f] ?? Infinity)]);
  for (const [file, text] of files) writeFileSync(join(root, file), text);
  return VERSION_FILES;
}
