/** Gerador e medidor de senhas do WR Cofre. Usa só `crypto.getRandomValues` (aleatório seguro). */

export interface PasswordOptions {
  length: number;
  lower: boolean;
  upper: boolean;
  digits: boolean;
  symbols: boolean;
  avoidAmbiguous: boolean;
}

export const DEFAULT_PASSWORD_OPTIONS: PasswordOptions = {
  length: 20,
  lower: true,
  upper: true,
  digits: true,
  symbols: true,
  avoidAmbiguous: true,
};

const SETS = {
  lower: "abcdefghijklmnopqrstuvwxyz",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "!@#$%&*?+-=_.,;:",
};

const AMBIGUOUS = new Set("Il1O0o|`'\"".split(""));

/** Inteiro aleatório em [0, max) sem viés (descarta valores que enviesariam o resto). */
function randomInt(max: number): number {
  if (max <= 1) return 0;
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  do {
    crypto.getRandomValues(buf);
  } while (buf[0] >= limit);
  return buf[0] % max;
}

function pool(set: string, avoidAmbiguous: boolean): string[] {
  const chars = set.split("");
  return avoidAmbiguous ? chars.filter((c) => !AMBIGUOUS.has(c)) : chars;
}

export function generatePassword(opts: PasswordOptions): string {
  const groups: string[][] = [];
  if (opts.lower) groups.push(pool(SETS.lower, opts.avoidAmbiguous));
  if (opts.upper) groups.push(pool(SETS.upper, opts.avoidAmbiguous));
  if (opts.digits) groups.push(pool(SETS.digits, opts.avoidAmbiguous));
  if (opts.symbols) groups.push(pool(SETS.symbols, opts.avoidAmbiguous));
  if (groups.length === 0) return "";

  const length = Math.max(groups.length, Math.min(128, Math.round(opts.length)));
  const all = groups.flat();
  const out: string[] = [];

  // Garante pelo menos um caractere de cada tipo escolhido.
  for (const g of groups) out.push(g[randomInt(g.length)]);
  while (out.length < length) out.push(all[randomInt(all.length)]);

  // Embaralha (Fisher-Yates) para o caractere garantido não ficar sempre no começo.
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.join("");
}

export interface PasswordStrength {
  bits: number;
  /** 0 a 4 */
  level: number;
  label: string;
}

/** Estimativa simples: tamanho × tamanho do alfabeto usado, com desconto para repetições. */
export function estimateStrength(password: string): PasswordStrength {
  if (!password) return { bits: 0, level: 0, label: "Vazia" };
  let poolSize = 0;
  if (/[a-z]/.test(password)) poolSize += 26;
  if (/[A-Z]/.test(password)) poolSize += 26;
  if (/[0-9]/.test(password)) poolSize += 10;
  if (/[^a-zA-Z0-9]/.test(password)) poolSize += 30;
  const unique = new Set(password.split("")).size;
  const effectiveLength = Math.min(password.length, unique * 2);
  let bits = effectiveLength * Math.log2(Math.max(poolSize, 2));
  if (/^(.)\1+$/.test(password)) bits = Math.min(bits, 8);
  if (/^(0123|1234|abcd|qwer|senha|password|123456)/i.test(password)) bits = Math.min(bits, 24);

  const level = bits < 28 ? 0 : bits < 45 ? 1 : bits < 65 ? 2 : bits < 85 ? 3 : 4;
  const label = ["Muito fraca", "Fraca", "Razoável", "Boa", "Forte"][level];
  return { bits: Math.round(bits), level, label };
}
