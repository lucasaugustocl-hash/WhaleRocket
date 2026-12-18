// Uso:  node scripts/versao.mjs           -> confere se todos os arquivos têm a mesma versão
//       node scripts/versao.mjs 0.11.16   -> sobe a versão em todos de uma vez
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkVersions, setVersion } from "./versao-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const next = process.argv[2];
try {
  if (next) {
    setVersion(root, next);
    console.log(`Versão ${next} gravada. Falta registrar no CHANGELOG.md e rodar "cargo check" (atualiza o Cargo.lock).`);
  } else {
    const { version, missing } = checkVersions(root);
    if (missing.length) throw new Error(`Fora de sincronia com ${version}: ${missing.join(", ")}`);
    console.log(`Versão ${version} em todos os arquivos.`);
  }
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
