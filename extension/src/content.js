// Script de conteúdo do WR Cofre (empacotado em IIFE isolada por extension/build.mjs junto com
// themes.js, password.js e capture-heuristics.js).
//
// Recursos:
// - Captura inteligente em SPAs (React/Next/Vue/Angular), logins em 2 etapas, cadastros e trocas de senha.
// - Memória de campos que eram `type="password"` mesmo quando a pessoa clica em "mostrar senha".
// - Autopreenchimento compatível com frameworks reativos (somente sob ação explícita da pessoa).
// - Cartão flutuante Glassmorphism (Shadow DOM fechado) sincronizado com o tema do Whale Rocket.
// - Atalho discreto dentro do campo focado para preencher logins salvos ou sugerir senha forte.

if (window.top !== window) return; // nunca executa em iframes por segurança anti-phishing

const api = globalThis.browser ?? globalThis.chrome;
const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
const secure = location.protocol === "https:" || isLocal;
if (!secure) return;

let uiConfig = {
  paired: false,
  ignored: false,
  ui: { theme: "dark", glassMode: "balanced" },
  prefs: { offerSave: true, inlineBadge: true },
};

const knownPasswordInputs = new WeakSet();
let recentDraft = null; // { username, password, captureKind, pwEl, at } — dura no máx. 12s em memória
let recentDraftTimer = null;
let lastSentSignature = "";
let lastSentAt = 0;

/* ============================================================================
 * Descoberta de campos (incluindo Shadow DOM aberto)
 * ========================================================================== */

function isVisible(el) {
  if (!(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 24 || r.height < 14) return false;
  const st = getComputedStyle(el);
  if (st.visibility === "hidden" || st.display === "none" || Number(st.opacity) === 0) return false;
  return true;
}

function collectInputs(root = document, out = []) {
  if (!root || out.length >= 350) return out;
  const list = root.querySelectorAll ? root.querySelectorAll("input") : [];
  for (const inp of list) {
    out.push(inp);
    if (out.length >= 350) return out;
  }
  const all = root.querySelectorAll ? root.querySelectorAll("*") : [];
  for (const node of all) {
    if (node.shadowRoot && node.shadowRoot.mode === "open") {
      collectInputs(node.shadowRoot, out);
      if (out.length >= 350) return out;
    }
  }
  return out;
}

function getInputLabelText(el) {
  const parts = [];
  if (el.labels && el.labels.length) {
    for (const lb of el.labels) {
      if (lb.textContent) parts.push(lb.textContent.trim());
    }
  }
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    for (const id of labelledBy.split(/\s+/)) {
      const ref = document.getElementById(id);
      if (ref?.textContent) parts.push(ref.textContent.trim());
    }
  }
  if (parts.length === 0) {
    const parentLabel = el.closest("label");
    if (parentLabel?.textContent) parts.push(parentLabel.textContent.trim());
  }
  return parts.join(" ").slice(0, 160);
}

function isPasswordInput(el) {
  if (!(el instanceof HTMLInputElement)) return false;
  if (el.type === "password") {
    knownPasswordInputs.add(el);
    return true;
  }
  const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
  if (ac.includes("current-password") || ac.includes("new-password")) {
    knownPasswordInputs.add(el);
    return true;
  }
  return knownPasswordInputs.has(el);
}

function findPasswordFields(scope = document, onlyVisible = true) {
  return collectInputs(scope).filter((el) => isPasswordInput(el) && (!onlyVisible || isVisible(el)));
}

function findAuthScope(anchorEl) {
  if (!anchorEl || !(anchorEl instanceof Element)) return document;
  if (anchorEl instanceof HTMLInputElement && anchorEl.form) return anchorEl.form;
  const semantic = anchorEl.closest("form, dialog, [role='dialog'], [data-testid*='login' i], [class*='login' i], [class*='auth' i]");
  if (semantic) return semantic;

  let cur = anchorEl.parentElement;
  for (let depth = 0; cur && depth < 6; depth++, cur = cur.parentElement) {
    if (cur === document.body || cur === document.documentElement) break;
    const inputs = cur.querySelectorAll("input");
    if (inputs.length >= 2 && inputs.length <= 10) return cur;
  }
  return document;
}

function describePasswordInput(el, index) {
  const role = classifyPasswordRole({
    autocomplete: el.getAttribute("autocomplete") || "",
    name: el.name || "",
    id: el.id || "",
    placeholder: el.placeholder || "",
    ariaLabel: el.getAttribute("aria-label") || "",
    labelText: getInputLabelText(el),
  });
  return { el, value: el.value, role, index };
}

function findBestUsernameField(anchorPw = null, allowReadOnly = false) {
  const scope = anchorPw ? findAuthScope(anchorPw) : document;
  const all = collectInputs(document);
  let best = null;
  let bestScore = 0;

  for (const inp of all) {
    if (isPasswordInput(inp)) continue;
    if (!isVisible(inp)) continue;
    if (!allowReadOnly && (inp.readOnly || inp.disabled)) continue;

    const precedesPassword = anchorPw
      ? Boolean(anchorPw.compareDocumentPosition(inp) & Node.DOCUMENT_POSITION_PRECEDING)
      : true;
    const sameForm = Boolean(anchorPw?.form && inp.form === anchorPw.form);
    const sameScope = scope !== document && scope.contains(inp);

    const score = scoreUsernameCandidate({
      type: inp.getAttribute("type") || inp.type || "text",
      role: inp.getAttribute("role") || "",
      autocomplete: inp.getAttribute("autocomplete") || "",
      name: inp.name || "",
      id: inp.id || "",
      placeholder: inp.placeholder || "",
      ariaLabel: inp.getAttribute("aria-label") || "",
      labelText: getInputLabelText(inp),
      maxLength: inp.maxLength,
      sameForm,
      sameScope,
      precedesPassword,
      readOnly: inp.readOnly,
      disabled: inp.disabled,
    });

    if (score >= bestScore && score > 0) {
      bestScore = score;
      best = inp;
    }
  }
  return best;
}

/** Fallback para a Etapa 2 de logins em duas telas (ex.: campo oculto ou chip com o e-mail da conta). */
function findFallbackStep2Username(anchorPw) {
  const readOnlyField = findBestUsernameField(anchorPw, true);
  if (readOnlyField?.value?.trim()) return readOnlyField.value.trim();

  const scope = findAuthScope(anchorPw);
  if (scope && scope.querySelectorAll) {
    const hiddenInputs = scope.querySelectorAll(
      "input[type='hidden'][name*='email' i], input[type='hidden'][name*='user' i], input[type='hidden'][name*='login' i], input[type='email']"
    );
    for (const h of hiddenInputs) {
      const val = (h.value || "").trim();
      if (val.length >= 3 && val.length <= 120 && !/\s/.test(val)) {
        if (val.includes("@") || /^[a-zA-Z0-9._-]{3,48}$/.test(val)) {
          return val;
        }
      }
    }

    const chips = scope.querySelectorAll(
      "[data-identifier], [data-email], [aria-label*='@'], .user-email, .account-email, p, span, div"
    );
    let checked = 0;
    for (const node of chips) {
      if (checked++ > 60) break;
      if (node.children && node.children.length > 2) continue;
      const found = extractVisibleIdentifierFromText(node.textContent || "");
      if (found) return found;
    }
  }
  return "";
}

function cleanPageTitle() {
  const raw = (document.title || "").trim();
  if (!raw) return cleanHostname(location.hostname);
  const firstPart = raw.split(/\s+[-|•–—]\s+/)[0].trim();
  if (firstPart.length >= 2 && firstPart.length <= 50 && !/^(entrar|login|sign\s*in|acessar)$/i.test(firstPart)) {
    return firstPart;
  }
  return cleanHostname(location.hostname);
}

/* ============================================================================
 * Captura em 1 ou 2 etapas e detecção de envio em SPAs
 * ========================================================================== */

function clearRecentDraft() {
  recentDraft = null;
  if (recentDraftTimer) {
    clearTimeout(recentDraftTimer);
    recentDraftTimer = null;
  }
}

function rememberRecentDraft(pwEl) {
  const scope = findAuthScope(pwEl);
  const pws = findPasswordFields(scope, false);
  const entries = pws.map((el, i) => describePasswordInput(el, i));
  const picked = selectCapturedPassword(entries);
  if (!picked || !picked.password) return;

  const userEl = findBestUsernameField(pwEl, false);
  const username = userEl?.value?.trim() || findFallbackStep2Username(pwEl);

  recentDraft = {
    username,
    password: picked.password,
    captureKind: picked.captureKind,
    pwEl,
    at: Date.now(),
  };
  if (recentDraftTimer) clearTimeout(recentDraftTimer);
  recentDraftTimer = setTimeout(clearRecentDraft, 12_000);
}

function sendCapturePayload({ username, password, captureKind, forcePrompt = false }) {
  if (!password) return false;
  const now = Date.now();
  const sig = `${cleanHostname(location.hostname)}|${username}|${password}|${captureKind}`;
  if (!forcePrompt && sig === lastSentSignature && now - lastSentAt < 1800) {
    return false;
  }
  lastSentSignature = sig;
  lastSentAt = now;
  clearRecentDraft();

  api.runtime
    .sendMessage({
      type: "captured",
      url: location.href,
      host: location.hostname,
      title: cleanPageTitle(),
      username: username || "",
      password,
      captureKind: captureKind || "login",
      forcePrompt,
    })
    .catch(() => {});
  return true;
}

function captureFromDom(scopeRoot = document, forcePrompt = false) {
  let pws = findPasswordFields(scopeRoot, true).filter((i) => i.value);
  if (pws.length === 0) {
    pws = findPasswordFields(document, false).filter((i) => i.value);
  }
  if (pws.length === 0) return false;

  const entries = pws.map((el, i) => describePasswordInput(el, i));
  const picked = selectCapturedPassword(entries);
  if (!picked) return false;

  const anchorPw = pws[0];
  const userField = findBestUsernameField(anchorPw, false);
  const username = userField?.value?.trim() || findFallbackStep2Username(anchorPw);

  return sendCapturePayload({
    username,
    password: picked.password,
    captureKind: picked.captureKind,
    forcePrompt,
  });
}

function maybeStageStep1Username(scopeRoot = document) {
  if (findPasswordFields(scopeRoot, true).some((i) => i.value)) return;
  const userField = findBestUsernameField(null, false);
  const val = userField?.value?.trim() || "";
  if (val.length < 3 || val.length > 180) return;

  api.runtime
    .sendMessage({
      type: "stageUsername",
      host: location.hostname,
      username: val,
    })
    .catch(() => {});
}

// Vigia curto pós-clique/Enter: em SPAs (React/Next/Vue), se o formulário desmontar após login via fetch,
// finaliza a captura mesmo que o botão não tenha disparado evento nativo `submit`.
function armSpaTransitionCheck() {
  if (!recentDraft) return;
  const snapshot = { ...recentDraft };
  setTimeout(() => {
    if (Date.now() - snapshot.at > 12_000) return;
    const removedOrCleared =
      !snapshot.pwEl.isConnected || !isVisible(snapshot.pwEl) || snapshot.pwEl.value === "";
    if (removedOrCleared) {
      sendCapturePayload({
        username: snapshot.username,
        password: snapshot.password,
        captureKind: snapshot.captureKind,
      });
    }
  }, 650);
}

document.addEventListener(
  "focusin",
  (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement) {
      if (isPasswordInput(t)) {
        knownPasswordInputs.add(t);
      }
      maybeAttachInlineBadge(t);
    }
  },
  true
);

document.addEventListener(
  "input",
  (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && isPasswordInput(t) && t.value) {
      rememberRecentDraft(t);
    }
  },
  true
);

document.addEventListener(
  "submit",
  (e) => {
    const form = e.target instanceof HTMLFormElement ? e.target : document;
    if (!captureFromDom(form)) {
      maybeStageStep1Username(form);
    }
  },
  true
);

document.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Enter") return;
    const t = e.target;
    if (!(t instanceof HTMLInputElement)) return;
    const scope = findAuthScope(t);
    if (isPasswordInput(t) || findPasswordFields(scope, true).some((i) => i.value)) {
      captureFromDom(scope);
      armSpaTransitionCheck();
    } else {
      maybeStageStep1Username(scope);
    }
  },
  true
);

document.addEventListener(
  "click",
  (e) => {
    const rawTarget = e.target;
    if (!(rawTarget instanceof Element)) return;
    if (promptHost?.contains(rawTarget) || badgeHost?.contains(rawTarget)) return;

    const btn = rawTarget.closest(
      "button, input[type='submit'], input[type='button'], [role='button'], a[role='button']"
    );
    if (!btn) return;

    const pws = findPasswordFields(document, true);
    const anchor = pws[0] || findBestUsernameField(null, false);
    const authScope = anchor ? findAuthScope(anchor) : null;
    const insideAuthScope = Boolean(authScope && (authScope === document || authScope.contains(btn)));

    const isAuthBtn = isLikelyAuthActionButton({
      tag: btn.tagName,
      type: btn.getAttribute("type") || "",
      text: (btn.textContent || "").trim().slice(0, 80),
      value: btn.getAttribute("value") || "",
      ariaLabel: btn.getAttribute("aria-label") || "",
      name: btn.getAttribute("name") || "",
      id: btn.id || "",
      insideAuthScope,
    });

    if (!isAuthBtn) return;

    if (pws.some((i) => i.value)) {
      captureFromDom(authScope || document);
      armSpaTransitionCheck();
    } else if (insideAuthScope) {
      maybeStageStep1Username(authScope || document);
    }
  },
  true
);

window.addEventListener("popstate", () => armSpaTransitionCheck());
window.addEventListener("hashchange", () => armSpaTransitionCheck());

/* ============================================================================
 * Autopreenchimento compatível com React / Next.js / Vue / Angular
 * ========================================================================== */

function setNativeInputValue(el, value) {
  if (!(el instanceof HTMLInputElement)) return;
  const previous = el.value;
  el.focus({ preventScroll: true });

  // Compatibilidade com o valueTracker interno do React 16-19
  const tracker = el._valueTracker;
  if (tracker && typeof tracker.setValue === "function") {
    tracker.setValue(previous);
  }

  const proto = Object.getPrototypeOf(el);
  const setter =
    Object.getOwnPropertyDescriptor(proto, "value")?.set ||
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;

  try {
    el.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        composed: true,
        inputType: "insertReplacementText",
        data: value,
      })
    );
  } catch {
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  }
  el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
}

function fillCredentials(username, password) {
  const pws = findPasswordFields(document, true);
  const entries = pws.map((el, i) => describePasswordInput(el, i));
  const loginPwEntry =
    entries.find((e) => e.role === "current") ||
    entries.find((e) => e.role === "generic") ||
    entries[0] ||
    null;

  const pwField = loginPwEntry ? loginPwEntry.el : null;
  const userField = findBestUsernameField(pwField, false);

  let didFill = false;
  if (userField && username) {
    setNativeInputValue(userField, username);
    didFill = true;
  }
  if (pwField && password) {
    setNativeInputValue(pwField, password);
    didFill = true;
  }
  hideInlinePopover();
  return didFill;
}

function fillGeneratedPassword(password) {
  const pws = findPasswordFields(document, true);
  if (pws.length === 0) return false;

  const entries = pws.map((el, i) => describePasswordInput(el, i));
  const targets = entries.filter((e) => e.role === "new" || e.role === "confirm");
  const listToFill = targets.length > 0 ? targets.map((t) => t.el) : [pws[0]];

  for (const field of listToFill) {
    setNativeInputValue(field, password);
  }
  rememberRecentDraft(listToFill[0]);
  hideInlinePopover();
  return true;
}

/* ============================================================================
 * UI 1: Cartão Flutuante Glass "Salvar / Atualizar no WR Cofre?" (Shadow DOM)
 * ========================================================================== */

let promptHost = null;

function removePrompt() {
  if (promptHost) {
    promptHost.remove();
    promptHost = null;
  }
}

function errorText(code) {
  switch (code) {
    case "locked":
      return "O cofre continua bloqueado. Digite a senha mestra no Whale Rocket.";
    case "approval_denied":
      return "Permissão negada na janela do Whale Rocket.";
    case "no_app":
    case "host_missing":
      return "O Whale Rocket precisa estar aberto para salvar no cofre.";
    case "not_paired":
      return "Pareie a extensão no Whale Rocket antes de salvar.";
    default:
      return "Não foi possível salvar agora.";
  }
}

function showSavePrompt(data) {
  removePrompt();
  const host = data.host || cleanHostname(location.hostname);
  const captureKind = data.captureKind || "login";
  const theme = data.ui?.theme || uiConfig.ui.theme;
  const glassMode = data.ui?.glassMode || uiConfig.ui.glassMode;

  promptHost = document.createElement("div");
  promptHost.style.cssText =
    "all:initial;position:fixed;top:16px;right:16px;z-index:2147483647;font-family:'Plus Jakarta Sans','Segoe UI',system-ui,sans-serif;";
  const root = promptHost.attachShadow({ mode: "closed" });

  const container = document.createElement("div");
  applyWrThemeToElement(container, theme, glassMode);

  const style = document.createElement("style");
  style.textContent = `
    * { box-sizing: border-box; }
    .card {
      width: 336px;
      color: var(--wr-text-primary);
      background: var(--wr-overlay-bg);
      backdrop-filter: blur(var(--wr-blur)) saturate(150%);
      -webkit-backdrop-filter: blur(var(--wr-blur)) saturate(150%);
      border: 1px solid var(--wr-border-strong);
      border-radius: 16px;
      padding: 14px;
      box-shadow: 0 18px 42px rgba(0, 0, 0, 0.42), inset 0 1px 0 var(--wr-inset-top);
      font: 12.5px/1.45 "Plus Jakarta Sans", "Segoe UI", system-ui, sans-serif;
      animation: wr-slide-in 210ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    @keyframes wr-slide-in {
      from { opacity: 0; transform: translateY(-8px) scale(0.97); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    .head {
      display: flex;
      align-items: center;
      gap: 9px;
      margin-bottom: 10px;
    }
    .badge {
      width: 30px;
      height: 30px;
      border-radius: 10px;
      background: #22c55e;
      color: #052e16;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      box-shadow: 0 4px 12px rgba(34, 197, 94, 0.32);
    }
    .badge svg { width: 16px; height: 16px; }
    .titles { flex: 1; min-width: 0; }
    .titles strong {
      display: block;
      font-size: 13px;
      font-weight: 700;
      color: var(--wr-text-primary);
    }
    .titles span {
      display: block;
      font-size: 11px;
      color: var(--wr-text-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .close-btn {
      all: unset;
      cursor: pointer;
      width: 24px;
      height: 24px;
      border-radius: 7px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--wr-text-muted);
      font-size: 16px;
      line-height: 1;
    }
    .close-btn:hover { background: var(--wr-bg-subtle); color: var(--wr-text-primary); }
    .field-lbl {
      display: block;
      font-size: 10.5px;
      font-weight: 650;
      color: var(--wr-text-muted);
      margin-bottom: 3px;
    }
    .inp {
      width: 100%;
      padding: 7px 10px;
      border-radius: 10px;
      border: 1px solid var(--wr-border-subtle);
      background: var(--wr-bg-input);
      color: var(--wr-text-primary);
      font: inherit;
      font-size: 12px;
      outline: none;
      margin-bottom: 8px;
    }
    .inp:focus {
      border-color: rgba(34, 197, 94, 0.75);
      box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.18);
    }
    .pw-pill {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 10px;
      border-radius: 9px;
      background: var(--wr-bg-subtle);
      border: 1px solid var(--wr-border-subtle);
      font-size: 11px;
      color: var(--wr-text-secondary);
      margin-bottom: 10px;
    }
    .actions {
      display: flex;
      align-items: center;
      gap: 7px;
    }
    button.btn {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      padding: 7px 12px;
      border-radius: 10px;
      font-weight: 700;
      font-size: 12px;
      text-align: center;
      transition: transform 130ms ease, background-color 150ms ease;
    }
    button.btn:active { transform: scale(0.97); }
    button.btn:focus-visible, .close-btn:focus-visible {
      outline: 2px solid #4ade80;
      outline-offset: 2px;
    }
    button.ok {
      flex: 1.2;
      background: #22c55e;
      color: #052e16;
      box-shadow: 0 4px 14px rgba(34, 197, 94, 0.25);
    }
    button.ok:hover { background: #4ade80; }
    button.no {
      flex: 0.9;
      background: var(--wr-bg-subtle);
      border: 1px solid var(--wr-border-subtle);
      color: var(--wr-text-primary);
    }
    button.no:hover { background: var(--wr-bg-card-hover); }
    .foot {
      margin-top: 8px;
      display: flex;
      justify-content: flex-end;
    }
    button.never {
      all: unset;
      cursor: pointer;
      font-size: 11px;
      color: var(--wr-text-muted);
      text-decoration: underline;
    }
    button.never:hover { color: var(--wr-text-primary); }
    .status-msg {
      margin-top: 8px;
      padding: 6px 9px;
      border-radius: 8px;
      background: var(--wr-bg-subtle);
      font-size: 11.5px;
      color: var(--wr-accent-green-text);
    }
    .status-msg.err { color: var(--wr-danger); }
    @media (prefers-reduced-motion: reduce) {
      .card { animation: none; }
    }
  `;

  const headingText =
    captureKind === "update"
      ? "Atualizar senha no WR Cofre?"
      : captureKind === "signup"
        ? "Salvar novo cadastro no WR Cofre?"
        : "Salvar login no WR Cofre?";

  const card = document.createElement("div");
  card.className = "card";

  const head = document.createElement("div");
  head.className = "head";

  const badge = document.createElement("span");
  badge.className = "badge";
  badge.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="12" cy="12" r="2"/><path d="m7.9 7.9 2.7 2.7"/><path d="m13.4 10.6 2.7-2.7"/><path d="m7.9 16.1 2.7-2.7"/><path d="m13.4 13.4 2.7 2.7"/></svg>`;

  const titles = document.createElement("div");
  titles.className = "titles";
  const hStrong = document.createElement("strong");
  hStrong.textContent = headingText;
  const hSub = document.createElement("span");
  hSub.textContent = host;
  titles.append(hStrong, hSub);

  const closeBtn = document.createElement("button");
  closeBtn.className = "close-btn";
  closeBtn.type = "button";
  closeBtn.title = "Fechar";
  closeBtn.textContent = "×";

  head.append(badge, titles, closeBtn);

  const lbl = document.createElement("label");
  lbl.className = "field-lbl";
  lbl.textContent = "Usuário ou e-mail";

  const userInp = document.createElement("input");
  userInp.className = "inp";
  userInp.type = "text";
  userInp.value = data.username || "";
  userInp.placeholder = "Adicionar usuário ou e-mail (opcional)";
  userInp.autocomplete = "off";
  userInp.spellcheck = false;

  const pwPill = document.createElement("div");
  pwPill.className = "pw-pill";
  const pwDots = document.createElement("span");
  const len = Number(data.passwordLength) || 10;
  pwDots.textContent = "•".repeat(Math.min(16, Math.max(8, len)));
  const pwCount = document.createElement("span");
  pwCount.textContent = data.passwordLength ? `${data.passwordLength} caracteres` : "Senha capturada";
  pwPill.append(pwDots, pwCount);

  const actions = document.createElement("div");
  actions.className = "actions";
  const okBtn = document.createElement("button");
  okBtn.className = "btn ok";
  okBtn.type = "button";
  okBtn.textContent = captureKind === "update" ? "Atualizar senha" : "Salvar no cofre";

  const noBtn = document.createElement("button");
  noBtn.className = "btn no";
  noBtn.type = "button";
  noBtn.textContent = "Agora não";
  actions.append(okBtn, noBtn);

  const foot = document.createElement("div");
  foot.className = "foot";
  const neverBtn = document.createElement("button");
  neverBtn.className = "never";
  neverBtn.type = "button";
  neverBtn.textContent = "Nunca neste site";
  foot.append(neverBtn);

  const statusMsg = document.createElement("div");
  statusMsg.className = "status-msg";
  statusMsg.hidden = true;

  card.append(head, lbl, userInp, pwPill, actions, foot, statusMsg);
  container.append(style, card);
  root.append(container);
  document.documentElement.appendChild(promptHost);

  const say = (text, isErr = false) => {
    statusMsg.hidden = false;
    statusMsg.className = isErr ? "status-msg err" : "status-msg";
    statusMsg.textContent = text;
  };

  const dismiss = async (never = false) => {
    await api.runtime.sendMessage({ type: "dismissSave", never }).catch(() => {});
    if (never) uiConfig.ignored = true;
    removePrompt();
  };

  closeBtn.addEventListener("click", () => void dismiss(false));
  noBtn.addEventListener("click", () => void dismiss(false));
  neverBtn.addEventListener("click", () => void dismiss(true));

  okBtn.addEventListener("click", async () => {
    okBtn.disabled = true;
    say("Salvando… se o cofre estiver bloqueado, digite a senha mestra no Whale Rocket.");
    const res = await api.runtime
      .sendMessage({
        type: "confirmSave",
        username: userInp.value.trim(),
        title: data.title || host,
      })
      .catch(() => ({ ok: false, error: "error" }));

    if (res?.ok) {
      say(
        res.result === "unchanged"
          ? "Essa senha já estava salva no cofre."
          : res.result === "updated"
            ? "Senha atualizada no WR Cofre!"
            : "Login salvo no WR Cofre!"
      );
      setTimeout(removePrompt, 1800);
    } else {
      okBtn.disabled = false;
      say(errorText(res?.error), true);
    }
  });
}

/* ============================================================================
 * UI 2: Atalho Rápido nos Campos + Mini-Popover Glass (Shadow DOM)
 * ========================================================================== */

let badgeHost = null;
let badgeRoot = null;
let badgeContainer = null;
let activeInput = null;
let popoverOpen = false;

function removeInlineBadge() {
  popoverOpen = false;
  activeInput = null;
  if (badgeHost) {
    badgeHost.remove();
    badgeHost = null;
    badgeRoot = null;
    badgeContainer = null;
  }
}

function hideInlinePopover() {
  popoverOpen = false;
  if (!badgeContainer) return;
  const pop = badgeContainer.querySelector(".wr-pop");
  if (pop) pop.remove();
}

function isEligibleForInlineBadge(inp) {
  if (!uiConfig.paired || !uiConfig.prefs.inlineBadge || uiConfig.ignored) return false;
  if (!(inp instanceof HTMLInputElement)) return false;
  if (inp.readOnly || inp.disabled || !isVisible(inp)) return false;
  if (isPasswordInput(inp)) return true;

  const pws = findPasswordFields(document, true);
  const score = scoreUsernameCandidate({
    type: inp.getAttribute("type") || inp.type || "text",
    role: inp.getAttribute("role") || "",
    autocomplete: inp.getAttribute("autocomplete") || "",
    name: inp.name || "",
    id: inp.id || "",
    placeholder: inp.placeholder || "",
    ariaLabel: inp.getAttribute("aria-label") || "",
    labelText: getInputLabelText(inp),
    maxLength: inp.maxLength,
    sameForm: Boolean(pws[0]?.form && inp.form === pws[0].form),
    sameScope: pws[0] ? findAuthScope(pws[0]).contains(inp) : false,
    precedesPassword: true,
    readOnly: false,
    disabled: false,
  });
  return score >= 45;
}

function positionInlineBadge() {
  if (!activeInput || !badgeContainer || !activeInput.isConnected || !isVisible(activeInput)) {
    removeInlineBadge();
    return;
  }
  const r = activeInput.getBoundingClientRect();
  if (r.width < 110 || r.height < 24) {
    removeInlineBadge();
    return;
  }
  const st = getComputedStyle(activeInput);
  const padRight = parseFloat(st.paddingRight) || 8;
  // Se o campo já tem padding grande à direita (ex.: botão de "olho" do próprio site), desloca para não sobrepor.
  const rightOffset = padRight >= 34 ? padRight + 4 : 8;
  const btnSize = 22;
  const top = Math.round(r.top + (r.height - btnSize) / 2);
  const left = Math.round(r.right - rightOffset - btnSize);

  const trigger = badgeContainer.querySelector(".wr-trigger");
  if (trigger) {
    trigger.style.top = `${top}px`;
    trigger.style.left = `${left}px`;
  }

  const pop = badgeContainer.querySelector(".wr-pop");
  if (pop) {
    const popWidth = 276;
    const clampedLeft = Math.max(10, Math.min(window.innerWidth - popWidth - 10, Math.round(r.right - popWidth)));
    const spaceBelow = window.innerHeight - r.bottom;
    pop.style.left = `${clampedLeft}px`;
    if (spaceBelow < 210 && r.top > 220) {
      pop.style.top = "auto";
      pop.style.bottom = `${Math.round(window.innerHeight - r.top + 6)}px`;
    } else {
      pop.style.bottom = "auto";
      pop.style.top = `${Math.round(r.bottom + 6)}px`;
    }
  }
}

async function openInlinePopover() {
  if (!activeInput || !badgeContainer) return;
  hideInlinePopover();
  popoverOpen = true;

  const pop = document.createElement("div");
  pop.className = "wr-pop";

  const loading = document.createElement("div");
  loading.className = "pop-empty";
  loading.textContent = "Consultando WR Cofre…";
  pop.append(loading);
  badgeContainer.append(pop);
  positionInlineBadge();

  const host = cleanHostname(location.hostname) || location.hostname;
  const st = await api.runtime.sendMessage({ type: "status" }).catch(() => ({ ok: false }));
  if (!popoverOpen || !pop.isConnected) return;

  if (st?.ui) {
    uiConfig.ui = st.ui;
    applyWrThemeToElement(badgeContainer, st.ui.theme, st.ui.glassMode);
  }

  pop.replaceChildren();

  const head = document.createElement("div");
  head.className = "pop-head";
  head.textContent = `WR Cofre • ${host}`;
  pop.append(head);

  const isPw = isPasswordInput(activeInput);
  const pwRole = isPw ? describePasswordInput(activeInput, 0).role : "generic";

  if (!st?.ok) {
    const msg = document.createElement("div");
    msg.className = "pop-empty";
    msg.textContent = "Abra o Whale Rocket para acessar suas senhas.";
    pop.append(msg);
  } else if (!st.unlocked) {
    const unlockBtn = document.createElement("button");
    unlockBtn.type = "button";
    unlockBtn.className = "pop-action primary";
    unlockBtn.textContent = "Desbloquear no Whale Rocket";
    unlockBtn.addEventListener("click", async () => {
      await api.runtime.sendMessage({ type: "requestUnlock" }).catch(() => {});
      hideInlinePopover();
    });
    pop.append(unlockBtn);
  } else {
    const found = await api.runtime.sendMessage({ type: "find", host }).catch(() => ({ ok: false }));
    if (!popoverOpen || !pop.isConnected) return;
    const items = found?.ok ? found.items || [] : [];

    if (items.length > 0 && pwRole !== "new" && pwRole !== "confirm") {
      for (const it of items.slice(0, 5)) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "pop-item";
        const b = document.createElement("b");
        b.textContent = it.title || host;
        const s = document.createElement("span");
        s.textContent = it.username || "(sem usuário)";
        row.append(b, s);
        row.addEventListener("click", async () => {
          row.disabled = true;
          await api.runtime.sendMessage({ type: "fill", id: it.id, host }).catch(() => {});
          hideInlinePopover();
        });
        pop.append(row);
      }
    } else if (pwRole !== "new" && pwRole !== "confirm") {
      const empty = document.createElement("div");
      empty.className = "pop-empty";
      empty.textContent = "Nenhum login salvo para este site.";
      pop.append(empty);
    }
  }

  if (isPw) {
    const genBtn = document.createElement("button");
    genBtn.type = "button";
    genBtn.className = "pop-action";
    genBtn.textContent = "Gerar e preencher senha forte";
    genBtn.addEventListener("click", () => {
      const pw = generateStrongPassword(st?.prefs?.genOpts || DEFAULT_GEN_OPTIONS);
      fillGeneratedPassword(pw);
    });
    pop.append(genBtn);
  }

  positionInlineBadge();
}

function maybeAttachInlineBadge(inp) {
  if (!isEligibleForInlineBadge(inp)) {
    if (activeInput && inp !== activeInput) removeInlineBadge();
    return;
  }
  if (activeInput === inp && badgeHost) {
    positionInlineBadge();
    return;
  }

  removeInlineBadge();
  activeInput = inp;

  badgeHost = document.createElement("div");
  badgeHost.style.cssText = "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483646;";
  badgeRoot = badgeHost.attachShadow({ mode: "closed" });

  badgeContainer = document.createElement("div");
  applyWrThemeToElement(badgeContainer, uiConfig.ui.theme, uiConfig.ui.glassMode);

  const style = document.createElement("style");
  style.textContent = `
    * { box-sizing: border-box; }
    .wr-trigger {
      all: unset;
      box-sizing: border-box;
      pointer-events: auto;
      position: fixed;
      width: 22px;
      height: 22px;
      border-radius: 7px;
      background: rgba(34, 197, 94, 0.90);
      color: #052e16;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28);
      transition: transform 130ms ease, background-color 140ms ease;
    }
    .wr-trigger:hover {
      background: #4ade80;
      transform: scale(1.06);
    }
    .wr-trigger svg { width: 13px; height: 13px; }
    .wr-pop {
      pointer-events: auto;
      position: fixed;
      width: 276px;
      padding: 9px;
      border-radius: 14px;
      color: var(--wr-text-primary);
      background: var(--wr-overlay-bg);
      backdrop-filter: blur(var(--wr-blur)) saturate(150%);
      -webkit-backdrop-filter: blur(var(--wr-blur)) saturate(150%);
      border: 1px solid var(--wr-border-strong);
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.42), inset 0 1px 0 var(--wr-inset-top);
      font: 12px/1.4 "Plus Jakarta Sans", "Segoe UI", system-ui, sans-serif;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .pop-head {
      font-size: 10.5px;
      font-weight: 700;
      color: var(--wr-text-muted);
      padding: 2px 4px 4px;
      border-bottom: 1px solid var(--wr-border-subtle);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .pop-item {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      padding: 7px 9px;
      border-radius: 10px;
      background: var(--wr-bg-subtle);
      border: 1px solid transparent;
      display: flex;
      flex-direction: column;
      transition: background-color 140ms ease, border-color 140ms ease;
    }
    .pop-item:hover {
      background: var(--wr-bg-card-hover);
      border-color: var(--wr-border-strong);
    }
    .pop-item b {
      font-size: 12px;
      font-weight: 650;
      color: var(--wr-text-primary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .pop-item span {
      font-size: 11px;
      color: var(--wr-text-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .pop-action {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      padding: 7px 10px;
      border-radius: 9px;
      font-size: 11.5px;
      font-weight: 700;
      text-align: center;
      background: var(--wr-bg-subtle);
      border: 1px solid var(--wr-border-subtle);
      color: var(--wr-accent-green-text);
    }
    .pop-action:hover { background: var(--wr-bg-card-hover); }
    .pop-action.primary {
      background: #22c55e;
      border-color: #22c55e;
      color: #052e16;
    }
    .pop-empty {
      padding: 8px 6px;
      font-size: 11.5px;
      color: var(--wr-text-muted);
      text-align: center;
    }
  `;

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "wr-trigger";
  trigger.tabIndex = -1; // não interfere na ordem natural do Tab do formulário
  trigger.title = "WR Cofre";
  trigger.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="12" cy="12" r="2"/><path d="m7.9 7.9 2.7 2.7"/><path d="m13.4 10.6 2.7-2.7"/><path d="m7.9 16.1 2.7-2.7"/><path d="m13.4 13.4 2.7 2.7"/></svg>`;

  trigger.addEventListener("pointerdown", (ev) => {
    // Evita tirar o foco do input ao clicar no botão rápido
    ev.preventDefault();
    ev.stopPropagation();
  });
  trigger.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (popoverOpen) hideInlinePopover();
    else void openInlinePopover();
  });

  badgeContainer.append(style, trigger);
  badgeRoot.append(badgeContainer);
  document.documentElement.appendChild(badgeHost);
  positionInlineBadge();
}

window.addEventListener("scroll", () => positionInlineBadge(), { capture: true, passive: true });
window.addEventListener("resize", () => positionInlineBadge(), { passive: true });

document.addEventListener(
  "pointerdown",
  (e) => {
    if (!badgeHost) return;
    const t = e.target;
    if (t === activeInput || badgeHost.contains(t)) return;
    removeInlineBadge();
  },
  true
);

document.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "Escape") {
      if (popoverOpen) hideInlinePopover();
      else if (promptHost) removePrompt();
    }
  },
  true
);

/* ============================================================================
 * Mensagens vindas do background.js e do popup.js
 * ========================================================================== */

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return false;

  if (msg.type === "fill") {
    sendResponse({ ok: fillCredentials(msg.username || "", msg.password || "") });
    return false;
  }

  if (msg.type === "fillGeneratedPassword") {
    sendResponse({ ok: fillGeneratedPassword(msg.password || "") });
    return false;
  }

  if (msg.type === "captureSnapshot") {
    const pws = findPasswordFields(document, true);
    const entries = pws.map((el, i) => describePasswordInput(el, i));
    const picked = selectCapturedPassword(entries);
    const anchor = pws[0] || null;
    const userField = findBestUsernameField(anchor, false);
    const username = userField?.value?.trim() || (anchor ? findFallbackStep2Username(anchor) : "");
    sendResponse({
      ok: true,
      hasPasswordField: pws.length > 0,
      username,
      password: picked ? picked.password : "",
    });
    return false;
  }

  if (msg.type === "showSavePrompt") {
    showSavePrompt(msg);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "uiConfigUpdated") {
    uiConfig = {
      paired: Boolean(msg.paired),
      ignored: uiConfig.ignored,
      ui: msg.ui || uiConfig.ui,
      prefs: msg.prefs || uiConfig.prefs,
    };
    if (!uiConfig.paired || !uiConfig.prefs.inlineBadge) {
      removeInlineBadge();
    } else if (badgeContainer) {
      applyWrThemeToElement(badgeContainer, uiConfig.ui.theme, uiConfig.ui.glassMode);
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});

/* ============================================================================
 * Inicialização: carrega tema/preferências e reexibe captura pendente pós-login
 * ========================================================================== */

api.runtime
  .sendMessage({ type: "getUiConfig", host: location.hostname })
  .then((cfg) => {
    if (cfg?.ok) {
      uiConfig = cfg;
      if (document.activeElement instanceof HTMLInputElement) {
        maybeAttachInlineBadge(document.activeElement);
      }
    }
  })
  .catch(() => {});

api.runtime
  .sendMessage({ type: "pendingPrompt", host: location.hostname })
  .then((res) => {
    if (res?.pending) showSavePrompt(res);
  })
  .catch(() => {});
