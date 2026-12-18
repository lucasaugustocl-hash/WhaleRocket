import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
// @ts-expect-error módulo .mjs sem tipos
import { VERSION_FILES, checkVersions, setVersion } from "../scripts/versao-lib.mjs";

function projeto(version: string, overrides: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "wr-versao-"));
  for (const file of VERSION_FILES as string[]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    const body =
      file === "package-lock.json"
        ? `{\n  "version": "${version}",\n  "packages": {\n    "": {\n      "version": "${version}"\n    },\n    "node_modules/x": {\n      "version": "${version}"\n    }\n  }\n}\n`
        : file === "package.json"
          ? `{ "name": "wr", "version": "${version}" }\n`
          : `v${version} Beta e outra v${version}\n`;
    writeFileSync(join(root, file), overrides[file] ?? body);
  }
  return root;
}
const ler = (root: string, file: string) => readFileSync(join(root, file), "utf8");

test("troca a versão em todos os arquivos", () => {
  const root = projeto("0.11.15");
  setVersion(root, "0.11.16");
  assert.deepEqual(checkVersions(root), { version: "0.11.16", missing: [] });
  assert.equal(ler(root, "src/components/UninstallerWindow.tsx"), "v0.11.16 Beta e outra v0.11.16\n");
});

test("no package-lock só muda a versão do próprio projeto", () => {
  const root = projeto("0.11.15");
  setVersion(root, "0.11.16");
  const lock = ler(root, "package-lock.json");
  assert.equal(lock.match(/0\.11\.16/g)?.length, 2);
  assert.equal(lock.match(/0\.11\.15/g)?.length, 1);
});

test("recusa versão que não sobe ou mal escrita", () => {
  const root = projeto("0.11.15");
  for (const ruim of ["0.11.15", "0.11.9", "0.11", "v0.11.16", "0.11.16-beta"]) {
    assert.throws(() => setVersion(root, ruim), undefined, ruim);
  }
  assert.equal(checkVersions(root).version, "0.11.15");
});

test("não grava nada se algum arquivo estiver fora de sincronia", () => {
  const root = projeto("0.11.15", { "setup-wizard/src-tauri/Cargo.toml": 'version = "0.11.14"\n' });
  assert.deepEqual(checkVersions(root).missing, ["setup-wizard/src-tauri/Cargo.toml"]);
  assert.throws(() => setVersion(root, "0.11.16"), /setup-wizard\/src-tauri\/Cargo\.toml/);
  assert.equal(ler(root, "package.json").includes("0.11.15"), true);
});

test("0.11.10 vale mais que 0.11.9", () => {
  const root = projeto("0.11.9");
  setVersion(root, "0.11.10");
  assert.equal(checkVersions(root).version, "0.11.10");
});
