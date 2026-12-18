// Gerador de senhas fortes (CSPRNG sem viés) e medidor de força alinhado ao WR Cofre do PC.

export const DEFAULT_GEN_OPTIONS = {
  length: 20,
  lower: true,
  upper: true,
  digits: true,
  symbols: true,
  avoidAmbiguous: true,
};

const LOWER_ALL = "abcdefghijklmnopqrstuvwxyz";
const LOWER_SAFE = "abcdefghjkmnpqrstuvwxyz";
const UPPER_ALL = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const UPPER_SAFE = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS_ALL = "0123456789";
const DIGITS_SAFE = "23456789";
const SYMBOLS = "!@#$%&*?+-=_";

const STRENGTH_LABELS = ["Muito fraca", "Fraca", "Razoável", "Forte", "Muito forte"];
const STRENGTH_COLORS = ["#f43f5e", "#f97316", "#f59e0b", "#84cc16", "#22c55e"];

function pickRandomChar(chars) {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / chars.length) * chars.length;
  do {
    crypto.getRandomValues(buf);
  } while (buf[0] >= limit);
  return chars[buf[0] % chars.length];
}

function randomIndex(maxExclusive) {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  do {
    crypto.getRandomValues(buf);
  } while (buf[0] >= limit);
  return buf[0] % maxExclusive;
}

export function sanitizeGenOptions(raw = {}) {
  const length = Math.min(64, Math.max(8, Number(raw.length) || 20));
  const next = {
    length,
    lower: raw.lower !== false,
    upper: raw.upper !== false,
    digits: raw.digits !== false,
    symbols: raw.symbols !== false,
    avoidAmbiguous: raw.avoidAmbiguous !== false,
  };
  if (!next.lower && !next.upper && !next.digits && !next.symbols) {
    next.lower = true;
    next.upper = true;
    next.digits = true;
  }
  return next;
}

export function generateStrongPassword(rawOpts = DEFAULT_GEN_OPTIONS) {
  const opts = sanitizeGenOptions(rawOpts);
  const sets = [];
  if (opts.lower) sets.push(opts.avoidAmbiguous ? LOWER_SAFE : LOWER_ALL);
  if (opts.upper) sets.push(opts.avoidAmbiguous ? UPPER_SAFE : UPPER_ALL);
  if (opts.digits) sets.push(opts.avoidAmbiguous ? DIGITS_SAFE : DIGITS_ALL);
  if (opts.symbols) sets.push(SYMBOLS);

  const pool = sets.join("");
  const out = sets.map((s) => pickRandomChar(s));
  while (out.length < opts.length) {
    out.push(pickRandomChar(pool));
  }
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.join("");
}

export function estimatePasswordStrength(password) {
  const pw = String(password || "");
  if (!pw) {
    return { level: 0, bits: 0, label: STRENGTH_LABELS[0], color: STRENGTH_COLORS[0] };
  }
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/[0-9]/.test(pw)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 32;
  if (pool === 0) pool = 26;

  const uniqueRatio = Math.max(0.35, new Set(pw).size / pw.length);
  const effectiveLen = pw.length * (0.65 + 0.35 * uniqueRatio);
  const bits = Math.round(effectiveLen * Math.log2(pool));

  let level = 0;
  if (bits >= 95 && pw.length >= 16) level = 4;
  else if (bits >= 72 && pw.length >= 12) level = 3;
  else if (bits >= 50 && pw.length >= 9) level = 2;
  else if (bits >= 34) level = 1;

  return {
    level,
    bits,
    label: STRENGTH_LABELS[level],
    color: STRENGTH_COLORS[level],
  };
}
