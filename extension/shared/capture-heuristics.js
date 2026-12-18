// Heurísticas puras de classificação de formulários, campos de login/cadastro/troca de senha
// e casamento de domínios (compatível com SPAs, logins em 2 etapas e PT/EN/ES).

const TWO_PART_TLDS = new Set([
  "com.br",
  "net.br",
  "org.br",
  "gov.br",
  "edu.br",
  "mil.br",
  "art.br",
  "dev.br",
  "app.br",
  "ind.br",
  "inf.br",
  "med.br",
  "adv.br",
  "eng.br",
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.jp",
  "co.nz",
  "com.ar",
  "com.mx",
  "com.co",
  "com.pt",
  "co.za",
]);

export function cleanHostname(rawHost) {
  const s = String(rawHost || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split(/[/?#]/)[0]
    .replace(/^.*@/, "");
  const noPort = s.startsWith("[") ? s : s.split(":")[0];
  return noPort.replace(/^www\./, "").replace(/\.$/, "");
}

/**
 * Extrai o domínio registrável (ex.: `login.mercadolivre.com.br` -> `mercadolivre.com.br`).
 * Usado para correlacionar login em 2 etapas e redirecionamentos pós-login no mesmo site.
 */
export function registrableDomain(rawHost) {
  const host = cleanHostname(rawHost);
  if (!host) return "";
  if (host === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[")) {
    return host;
  }
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return host;
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (TWO_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
}

export function sameRegistrableSite(hostA, hostB) {
  const a = registrableDomain(hostA);
  const b = registrableDomain(hostB);
  return Boolean(a && b && a === b);
}

function joinHints(meta) {
  return [meta.name, meta.id, meta.placeholder, meta.ariaLabel, meta.labelText]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

const CONFIRM_PW_RE =
  /\b(confirm|confirme|confirmar|confirma[cç][aã]o|repeat|repetir|repita|retype|again|novamente|verific|verify|check)\b/i;
const CURRENT_PW_RE =
  /\b(current[-_ ]?password|old[-_ ]?password|senha\s+atual|senha\s+antiga|senha\s+anterior|atual|antiga|old|current|existing)\b/i;
const NEW_PW_RE = /\b(new[-_ ]?password|nova\s+senha|criar\s+senha|definir\s+senha|new|nova|create)\b/i;

/**
 * Classifica o papel de um campo de senha: "current" | "new" | "confirm" | "generic".
 */
export function classifyPasswordRole(meta = {}) {
  const ac = String(meta.autocomplete || "").toLowerCase();
  const hints = joinHints(meta);

  if (CONFIRM_PW_RE.test(hints)) return "confirm";
  if (ac.includes("new-password")) return "new";
  if (ac.includes("current-password")) return "current";
  if (CURRENT_PW_RE.test(hints)) return "current";
  if (NEW_PW_RE.test(hints)) return "new";
  return "generic";
}

/**
 * Escolhe qual senha deve ser capturada quando o formulário é enviado.
 * Em formulários de troca de senha (atual + nova + confirmar), captura SEMPRE a nova senha.
 */
export function selectCapturedPassword(pwEntries = []) {
  const filled = pwEntries.filter((e) => e && typeof e.value === "string" && e.value.length > 0);
  if (filled.length === 0) return null;

  if (filled.length === 1) {
    const only = filled[0];
    return {
      password: only.value,
      captureKind: only.role === "new" ? "signup" : "login",
    };
  }

  const hasCurrent = filled.some((e) => e.role === "current");
  const newOnes = filled.filter((e) => e.role === "new");
  const confirmOnes = filled.filter((e) => e.role === "confirm");
  const nonCurrent = filled.filter((e) => e.role !== "current");

  // Fluxo explícito de troca de senha (senha atual + nova senha)
  if (hasCurrent && (newOnes.length > 0 || confirmOnes.length > 0 || filled.length >= 2)) {
    const chosen = newOnes[0] || nonCurrent.find((e) => e.role !== "confirm") || nonCurrent[0] || filled[1];
    return {
      password: chosen.value,
      captureKind: "update",
    };
  }

  // Fluxo de cadastro (nova senha + confirmar senha)
  if (newOnes.length > 0 || confirmOnes.length > 0) {
    const chosen = newOnes[0] || filled[0];
    return {
      password: chosen.value,
      captureKind: "signup",
    };
  }

  // 3 campos genéricos preenchidos (ex.: atual, nova, confirmar sem atributos semânticos)
  if (filled.length >= 3 && filled[1].value === filled[2].value) {
    return {
      password: filled[1].value,
      captureKind: "update",
    };
  }

  // 2 campos genéricos com o mesmo valor -> cadastro com confirmação
  if (filled.length === 2 && filled[0].value === filled[1].value) {
    return {
      password: filled[0].value,
      captureKind: "signup",
    };
  }

  // 2 campos genéricos com valores distintos (atual + nova) -> pega a segunda (nova)
  if (filled.length === 2 && filled[0].value !== filled[1].value) {
    return {
      password: filled[1].value,
      captureKind: "update",
    };
  }

  return {
    password: filled[0].value,
    captureKind: "login",
  };
}

const DISQUALIFY_USER_HINTS_RE =
  /\b(search|busca|buscar|pesquisa|pesquisar|filtrar|filter|query|cupom|coupon|voucher|promo|desconto|cep|zip|postal|endereco|endere[cç]o|captcha|otp|totp|2fa|mfa|pin|token|sms|one[-_ ]?time|verificacao|verifica[cç][aã]o|verification\s*code|c[oó]digo\s*de\s*seguran[cç]a)\b/i;

const POSITIVE_USER_HINTS_RE =
  /(user|username|usu[aá]rio|email|e-mail|mail|login|logon|conta|account|cpf|cnpj|documento|identifica|apelido|nick|handle|matr[ií]cula|registro|cliente|acesso)/i;

const PHONE_HINTS_RE = /\b(phone|tel|telefone|celular|whatsapp|mobile)\b/i;

/**
 * Pontua um campo candidato a identificador (usuário / e-mail / CPF / telefone).
 * Valores <= 0 são descartados (impede capturar barras de busca, códigos 2FA/OTP ou cupons).
 */
export function scoreUsernameCandidate(meta = {}) {
  const type = String(meta.type || "text").toLowerCase();
  const role = String(meta.role || "").toLowerCase();
  const ac = String(meta.autocomplete || "").toLowerCase();
  const hints = joinHints(meta);
  const maxLen = Number(meta.maxLength) || 0;

  if (!["text", "email", "tel", "url", "number"].includes(type)) return -999;
  if (type === "search" || role === "searchbox") return -999;
  if (
    ac.includes("one-time-code") ||
    ac.includes("cc-") ||
    ac.includes("postal-code") ||
    ac.includes("street-address") ||
    ac.includes("transaction-")
  ) {
    return -999;
  }
  if (maxLen > 0 && maxLen <= 6) return -999;

  const explicitIdentityAc = ac.includes("username") || ac.includes("email");
  if (!explicitIdentityAc && DISQUALIFY_USER_HINTS_RE.test(hints)) {
    return -999;
  }

  let score = 0;
  if (ac.includes("username")) score += 85;
  else if (ac.includes("email")) score += 75;

  if (type === "email") score += 55;
  else if (type === "tel" && (PHONE_HINTS_RE.test(hints) || ac.includes("tel"))) score += 35;

  if (POSITIVE_USER_HINTS_RE.test(hints)) score += 45;
  if (meta.sameForm) score += 30;
  else if (meta.sameScope) score += 20;

  if (meta.precedesPassword) score += 18;
  if (score === 0 && (meta.sameForm || meta.sameScope) && meta.precedesPassword && type === "text") {
    score += 15;
  }

  if (meta.readOnly || meta.disabled) {
    score -= 20;
  }

  return score;
}

const IGNORE_BUTTON_RE =
  /\b(mostrar|ocultar|exibir|esconder|ver\s+senha|show|hide|reveal|toggle|eye|esqueci|esqueceu|forgot|recuperar|reset|voltar|back|cancel|cancelar|fechar|close|limpar|clear|ajuda|help|termos|terms|privacidade|privacy)\b/i;

const AUTH_BUTTON_RE =
  /\b(entrar|login|log\s*in|sign\s*in|signin|acessar|conectar|continuar|continue|pr[oó]ximo|avan[cç]ar|next|criar|cadastrar|registrar|sign\s*up|signup|register|salvar|save|alterar|atualizar|update|confirmar|confirm|definir|redefinir|enviar|submit|autenticar|validar)\b/i;

/**
 * Identifica cliques em botões de envio/autenticação (inclusive `<button type="button">` em React/Next/Vue),
 * ignorando botões de mostrar/ocultar senha, "esqueci a senha" e fechar modal.
 */
export function isLikelyAuthActionButton(meta = {}) {
  const type = String(meta.type || "").toLowerCase();
  const label = [meta.text, meta.ariaLabel, meta.value, meta.name, meta.id]
    .filter(Boolean)
    .join(" ")
    .trim();

  if (IGNORE_BUTTON_RE.test(label)) return false;
  if (type === "reset") return false;
  if (type === "submit") return true;
  if (meta.insideAuthScope && AUTH_BUTTON_RE.test(label)) return true;
  if (meta.insideAuthScope && !type && String(meta.tag || "").toUpperCase() === "BUTTON" && label.length <= 32) {
    return true;
  }
  return false;
}

const EMAIL_CHIP_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}/;

/**
 * Extrai e-mail exibido como crachá/texto na etapa 2 de logins em duas etapas (ex.: Google/Microsoft).
 */
export function extractVisibleIdentifierFromText(rawText) {
  const text = String(rawText || "").trim();
  if (!text || text.length > 220) return "";
  const m = text.match(EMAIL_CHIP_RE);
  return m ? m[0] : "";
}
