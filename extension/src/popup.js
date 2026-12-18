// Interface Glass do popup da extensão WR Cofre:
// sincronizada com os temas do Whale Rocket, abas (Neste site, Gerador, Ajustes),
// controles deslizantes WrToggleSwitch, cópia privada e captura manual sob demanda.

import { cleanHostname } from "./capture-heuristics.js";
import {
  DEFAULT_GEN_OPTIONS,
  estimatePasswordStrength,
  generateStrongPassword,
  sanitizeGenOptions,
} from "./password.js";
import { WR_THEMES, applyWrThemeToElement } from "./themes.js";

const api = globalThis.browser ?? globalThis.chrome;

const view = document.getElementById("view");
const chip = document.getElementById("chip");
const tabsEl = document.getElementById("tabs");
const bannerEl = document.getElementById("banner");
const lockBtn = document.getElementById("lock-btn");
const siteSubtitle = document.getElementById("site-subtitle");

const MESSAGES = {
  not_paired: "A extensão ainda não está pareada com o Whale Rocket.",
  no_app: "Não consegui falar com o Whale Rocket. Verifique se o programa está aberto.",
  host_missing:
    "Integração ainda não registrada. No Whale Rocket, abra WR Cofre → Navegador e clique em “Reparar integração”.",
  timeout: "O Whale Rocket demorou a responder. Tente novamente.",
  locked: "O cofre está bloqueado. Digite a senha mestra na janela do Whale Rocket.",
  approval_denied: "O uso do cofre pelo navegador não foi permitido no Whale Rocket.",
  host_mismatch: "Por segurança, este login pertence a outro endereço.",
  bad_server: "Resposta inesperada do aplicativo. Por segurança, nada foi feito.",
  bad_code: "Código incorreto ou expirado. Gere um novo código no Whale Rocket.",
  too_many: "Muitas tentativas seguidas. Aguarde um minuto e tente novamente.",
  no_pairing_open: "No Whale Rocket, vá em WR Cofre → Navegador → Parear navegador para gerar um código.",
  empty_field: "Este campo está vazio neste login.",
  clipboard_busy: "A área de transferência está ocupada no momento. Tente de novo.",
  full: "O cofre atingiu o limite máximo de itens.",
};

const msgText = (code) => MESSAGES[code] || "Não foi possível concluir a ação agora.";

const state = {
  tab: "site", // "site" | "generator" | "settings"
  status: null,
  activeTab: null,
  host: null,
  items: [],
  pending: null,
  pageInfo: null,
  addFormOpen: false,
  confirmUnpair: false,
  generatedPw: "",
  bannerTimer: null,
};

/* ---------------- Ícones SVG limpos ---------------- */

const ICONS = {
  key: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/></svg>`,
  user: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>`,
  lockOpen: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`,
  lock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
  sparkles: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/></svg>`,
  eye: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
};

function iconSpan(svgHtml) {
  const s = document.createElement("span");
  s.style.display = "inline-flex";
  s.setAttribute("aria-hidden", "true");
  s.innerHTML = svgHtml;
  return s;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, "");
    else node.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c !== null && c !== undefined && c !== false) node.append(c);
  }
  return node;
}

function setChip(text, cls = "") {
  chip.textContent = text;
  chip.className = `chip ${cls}`.trim();
}

function showBanner(text, tone = "ok") {
  if (state.bannerTimer) clearTimeout(state.bannerTimer);
  bannerEl.textContent = text;
  bannerEl.className = `notice ${tone}`;
  bannerEl.hidden = false;
  state.bannerTimer = setTimeout(() => {
    bannerEl.hidden = true;
  }, tone === "ok" ? 3800 : 5500);
}

/** Controle deslizante oficial WrToggleSwitch (à direita da linha). */
function wrSwitchRow(title, subtitle, checked, onChange) {
  const thumb = el("span", { class: "wr-switch-thumb" });
  const btn = el(
    "button",
    {
      type: "button",
      role: "switch",
      class: "wr-switch",
      "aria-checked": checked ? "true" : "false",
      "aria-label": title,
      onclick: () => onChange(!checked),
    },
    thumb
  );
  return el(
    "div",
    { class: "setting-row" },
    el("div", { class: "setting-copy" }, el("b", {}, title), subtitle ? el("span", {}, subtitle) : null),
    btn
  );
}

function strengthBarNode(password) {
  const s = estimatePasswordStrength(password);
  const bars = [0, 1, 2, 3, 4].map((i) => {
    const seg = el("span");
    if (password && i <= s.level) seg.style.backgroundColor = s.color;
    return seg;
  });
  return el(
    "div",
    { class: "strength" },
    el("div", { class: "strength-bars" }, ...bars),
    el(
      "div",
      { class: "strength-caption" },
      password ? `Senha ${s.label.toLowerCase()} • ~${s.bits} bits` : "Digite ou gere uma senha"
    )
  );
}

async function getActiveTab() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

function hostOfTab(tab) {
  if (!tab?.url) return null;
  try {
    const u = new URL(tab.url);
    const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !isLocal) return null;
    return cleanHostname(u.hostname) || u.hostname;
  } catch {
    return null;
  }
}

async function copyGeneratedSecret(pw) {
  const res = await api.runtime.sendMessage({ type: "copySecret", text: pw }).catch(() => ({ ok: false }));
  if (res?.ok) {
    showBanner(`Senha copiada com proteção. Área de transferência limpa em ${res.clearSecs}s.`);
    return;
  }
  try {
    await navigator.clipboard.writeText(pw);
    showBanner("Senha forte copiada para a área de transferência.");
  } catch {
    showBanner("Não foi possível copiar automaticamente. Selecione a senha na caixa.", "err");
  }
}

/* ---------------- Barra de Abas ---------------- */

function renderTabs() {
  if (!state.status?.paired) {
    tabsEl.hidden = true;
    return;
  }
  tabsEl.hidden = false;
  const defs = [
    {
      id: "site",
      label: "Neste site",
      count: state.status.unlocked && state.items.length ? state.items.length : 0,
      dot: Boolean(state.pending),
    },
    { id: "generator", label: "Gerador", count: 0, dot: false },
    { id: "settings", label: "Ajustes", count: 0, dot: false },
  ];
  tabsEl.replaceChildren(
    ...defs.map((d) =>
      el(
        "button",
        {
          type: "button",
          class: `tab-btn ${state.tab === d.id ? "active" : ""}`,
          onclick: () => {
            state.tab = d.id;
            renderCurrentView();
          },
        },
        d.label,
        d.dot ? el("span", { class: "tab-dot", title: "Captura pendente" }) : null,
        !d.dot && d.count > 0 ? el("span", { class: "tab-badge" }, String(d.count)) : null
      )
    )
  );
}

/* ---------------- Tela: Pareamento ---------------- */

function renderPairView() {
  tabsEl.hidden = true;
  lockBtn.hidden = true;
  setChip("Não pareada", "warn");

  const input = el("input", {
    type: "text",
    class: "code-input",
    placeholder: "XXXX-XXXX",
    maxlength: "12",
    autocomplete: "off",
    spellcheck: "false",
  });

  const submit = async () => {
    const code = input.value.trim();
    if (!code) return;
    btn.disabled = true;
    const res = await api.runtime.sendMessage({ type: "pair", code });
    btn.disabled = false;
    if (res?.ok) {
      showBanner("Navegador pareado com o Whale Rocket!");
      await load();
    } else {
      showBanner(msgText(res?.error), "err");
    }
  };

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void submit();
  });

  const btn = el(
    "button",
    { type: "button", class: "primary", style: "width:100%", onclick: () => void submit() },
    iconSpan(ICONS.key),
    "Conectar ao Whale Rocket"
  );

  view.replaceChildren(
    el(
      "section",
      { class: "glass-card" },
      el("div", { class: "section-title" }, "Parear este navegador"),
      el(
        "p",
        { class: "muted", style: "margin-bottom:10px" },
        "No Whale Rocket, abra WR Cofre → Navegador → Parear navegador e digite abaixo o código exibido na tela."
      ),
      el("div", { class: "field" }, input),
      btn
    )
  );
  input.focus();
}

/* ---------------- Cartão de Captura Pendente ---------------- */

function buildPendingCard() {
  if (!state.pending) return null;
  const p = state.pending;
  const isUpdate = p.captureKind === "update";
  const userInp = el("input", {
    type: "text",
    value: p.username || "",
    placeholder: "Usuário ou e-mail (opcional)",
    autocomplete: "off",
    spellcheck: "false",
  });

  const saveBtn = el(
    "button",
    {
      type: "button",
      class: "primary compact",
      onclick: async () => {
        saveBtn.disabled = true;
        saveBtn.textContent = "Salvando…";
        const res = await api.runtime.sendMessage({
          type: "confirmSave",
          username: userInp.value,
          title: p.title || p.host,
        });
        if (res?.ok) {
          state.pending = null;
          showBanner(
            res.result === "updated"
              ? "Senha atualizada no WR Cofre."
              : res.result === "unchanged"
                ? "Essa senha já estava salva no cofre."
                : "Login salvo no WR Cofre."
          );
          await load();
        } else {
          saveBtn.disabled = false;
          saveBtn.textContent = "Salvar no cofre";
          showBanner(msgText(res?.error), "err");
        }
      },
    },
    "Salvar no cofre"
  );

  const dismissBtn = el(
    "button",
    {
      type: "button",
      class: "compact",
      onclick: async () => {
        await api.runtime.sendMessage({ type: "dismissSave", never: false });
        state.pending = null;
        renderCurrentView();
      },
    },
    "Descartar"
  );

  return el(
    "section",
    { class: "glass-card highlight" },
    el(
      "div",
      { class: "section-title" },
      el("span", {}, isUpdate ? "Atualizar senha capturada?" : "Salvar login capturado?"),
      el("span", { class: "muted" }, p.host)
    ),
    el("div", { class: "field" }, el("span", { class: "label" }, "Usuário / E-mail"), userInp),
    el(
      "p",
      { class: "muted", style: "margin-bottom:8px" },
      `Senha detectada (${p.passwordLength || "•"} caracteres)`
    ),
    el("div", { class: "row grow" }, saveBtn, dismissBtn)
  );
}

/* ---------------- Aba 1: Neste Site ---------------- */

function buildManualSaveCard() {
  if (!state.host) return null;

  if (!state.addFormOpen) {
    return el(
      "button",
      {
        type: "button",
        style: "width:100%",
        onclick: async () => {
          state.addFormOpen = true;
          if (state.activeTab?.id !== undefined) {
            state.pageInfo = await api.tabs
              .sendMessage(state.activeTab.id, { type: "captureSnapshot" })
              .catch(() => null);
          }
          renderCurrentView();
        },
      },
      iconSpan(ICONS.plus),
      "Capturar ou salvar login neste site"
    );
  }

  const snap = state.pageInfo || {};
  const titleInp = el("input", {
    type: "text",
    value: state.host,
    placeholder: "Nome do site",
  });
  const userInp = el("input", {
    type: "text",
    value: snap.username || "",
    placeholder: "E-mail, CPF ou usuário",
    autocomplete: "off",
    spellcheck: "false",
  });
  const pwInp = el("input", {
    type: "password",
    value: snap.password || "",
    placeholder: "Senha para salvar",
    autocomplete: "off",
  });
  let strengthNode = strengthBarNode(pwInp.value);

  pwInp.addEventListener("input", () => {
    const next = strengthBarNode(pwInp.value);
    strengthNode.replaceWith(next);
    strengthNode = next;
  });

  const toggleShowBtn = el(
    "button",
    {
      type: "button",
      class: "icon-btn",
      title: "Mostrar ou ocultar senha",
      onclick: () => {
        pwInp.type = pwInp.type === "password" ? "text" : "password";
      },
    },
    iconSpan(ICONS.eye)
  );

  const quickGenBtn = el(
    "button",
    {
      type: "button",
      class: "icon-btn",
      title: "Gerar senha forte e preencher",
      onclick: async () => {
        const gen = generateStrongPassword(state.status?.prefs?.genOpts || DEFAULT_GEN_OPTIONS);
        pwInp.value = gen;
        pwInp.type = "text";
        pwInp.dispatchEvent(new Event("input"));
        if (state.activeTab?.id !== undefined) {
          await api.tabs
            .sendMessage(state.activeTab.id, { type: "fillGeneratedPassword", password: gen })
            .catch(() => {});
        }
      },
    },
    iconSpan(ICONS.sparkles)
  );

  const saveBtn = el(
    "button",
    {
      type: "button",
      class: "primary compact",
      onclick: async () => {
        if (!pwInp.value) {
          showBanner("Digite ou gere uma senha para salvar.", "err");
          return;
        }
        saveBtn.disabled = true;
        const res = await api.runtime.sendMessage({
          type: "saveDirect",
          host: state.host,
          url: state.activeTab?.url || `https://${state.host}`,
          title: titleInp.value.trim() || state.host,
          username: userInp.value.trim(),
          password: pwInp.value,
        });
        saveBtn.disabled = false;
        if (res?.ok) {
          state.addFormOpen = false;
          state.pageInfo = null;
          showBanner(res.result === "updated" ? "Senha atualizada no cofre." : "Login salvo no WR Cofre!");
          await load();
        } else {
          showBanner(msgText(res?.error), "err");
        }
      },
    },
    "Salvar no cofre"
  );

  return el(
    "section",
    { class: "glass-card" },
    el(
      "div",
      { class: "section-title" },
      el("span", {}, "Salvar login em " + state.host),
      snap.password ? el("span", { class: "muted" }, "Capturado da página") : null
    ),
    el("div", { class: "field" }, el("span", { class: "label" }, "Título"), titleInp),
    el("div", { class: "field" }, el("span", { class: "label" }, "Usuário / E-mail"), userInp),
    el(
      "div",
      { class: "field" },
      el("span", { class: "label" }, "Senha"),
      el("div", { class: "input-row" }, pwInp, toggleShowBtn, quickGenBtn),
      strengthNode
    ),
    el(
      "div",
      { class: "row grow", style: "margin-top:10px" },
      saveBtn,
      el(
        "button",
        {
          type: "button",
          class: "compact",
          onclick: () => {
            state.addFormOpen = false;
            state.pageInfo = null;
            renderCurrentView();
          },
        },
        "Cancelar"
      )
    )
  );
}

function renderSiteTab() {
  const nodes = [];
  const pendingCard = buildPendingCard();
  if (pendingCard) nodes.push(pendingCard);

  if (!state.status.ok) {
    nodes.push(
      el(
        "section",
        { class: "glass-card empty-state" },
        el("div", { class: "empty-icon" }, iconSpan(ICONS.lock)),
        el("div", { class: "section-title", style: "justify-content:center" }, "Whale Rocket desconectado"),
        el("p", { class: "muted", style: "margin-bottom:12px" }, msgText(state.status.error)),
        el(
          "button",
          { type: "button", class: "primary", style: "width:100%", onclick: () => void load() },
          iconSpan(ICONS.refresh),
          "Tentar novamente"
        )
      )
    );
    view.replaceChildren(...nodes);
    return;
  }

  if (!state.status.unlocked) {
    nodes.push(
      el(
        "section",
        { class: "glass-card empty-state" },
        el("div", { class: "empty-icon" }, iconSpan(ICONS.lock)),
        el("div", { class: "section-title", style: "justify-content:center" }, "Seu cofre está bloqueado"),
        el(
          "p",
          { class: "muted", style: "margin-bottom:12px" },
          "Por segurança, a senha mestra só é digitada dentro do aplicativo Whale Rocket."
        ),
        el(
          "button",
          {
            type: "button",
            class: "primary",
            style: "width:100%",
            onclick: async () => {
              const res = await api.runtime.sendMessage({ type: "requestUnlock" });
              if (!res?.ok) showBanner(msgText(res?.error), "err");
              else window.close();
            },
          },
          iconSpan(ICONS.lockOpen),
          "Desbloquear no Whale Rocket"
        )
      )
    );
    view.replaceChildren(...nodes);
    return;
  }

  if (!state.host) {
    nodes.push(
      el(
        "section",
        { class: "glass-card empty-state" },
        el("div", { class: "empty-icon" }, iconSpan(ICONS.key)),
        el("div", { class: "section-title", style: "justify-content:center" }, "Página sem login HTTPS"),
        el(
          "p",
          { class: "muted" },
          "Abra um site seguro (HTTPS) para preencher ou capturar suas credenciais com o WR Cofre."
        )
      )
    );
    view.replaceChildren(...nodes);
    return;
  }

  if (state.items.length > 0) {
    const list = el(
      "div",
      { class: "login-list" },
      ...state.items.map((it) =>
        el(
          "div",
          { class: "login-item" },
          el("span", { class: "login-avatar" }, iconSpan(ICONS.key)),
          el(
            "div",
            { class: "login-meta" },
            el("b", {}, it.title || state.host),
            el("span", {}, it.username || "(sem usuário)")
          ),
          el(
            "div",
            { class: "login-actions" },
            it.username
              ? el(
                  "button",
                  {
                    type: "button",
                    class: "icon-btn",
                    title: "Copiar usuário (limpa em 20s)",
                    onclick: async () => {
                      const res = await api.runtime.sendMessage({
                        type: "copyField",
                        id: it.id,
                        host: state.host,
                        field: "username",
                      });
                      if (res?.ok) showBanner(`Usuário copiado (limpo em ${res.clearSecs}s).`);
                      else showBanner(msgText(res?.error), "err");
                    },
                  },
                  iconSpan(ICONS.user)
                )
              : null,
            el(
              "button",
              {
                type: "button",
                class: "icon-btn",
                title: "Copiar senha protegida (limpa em 20s)",
                onclick: async () => {
                  const res = await api.runtime.sendMessage({
                    type: "copyField",
                    id: it.id,
                    host: state.host,
                    field: "password",
                  });
                  if (res?.ok) {
                    showBanner(`Senha copiada fora do histórico. Limpa em ${res.clearSecs}s.`);
                  } else {
                    showBanner(msgText(res?.error), "err");
                  }
                },
              },
              iconSpan(ICONS.copy)
            ),
            el(
              "button",
              {
                type: "button",
                class: "primary compact",
                onclick: async (ev) => {
                  const btn = ev.currentTarget;
                  btn.disabled = true;
                  const res = await api.runtime.sendMessage({
                    type: "fill",
                    id: it.id,
                    host: state.host,
                    tabId: state.activeTab.id,
                  });
                  if (res?.ok) {
                    showBanner("Campos preenchidos na página!");
                    setTimeout(() => window.close(), 700);
                  } else {
                    btn.disabled = false;
                    showBanner(msgText(res?.error), "err");
                  }
                },
              },
              "Preencher"
            )
          )
        )
      )
    );
    nodes.push(list);
  } else {
    nodes.push(
      el(
        "section",
        { class: "glass-card empty-state" },
        el("div", { class: "empty-icon" }, iconSpan(ICONS.key)),
        el("div", { class: "section-title", style: "justify-content:center" }, `Nenhum login para ${state.host}`),
        el(
          "p",
          { class: "muted" },
          "Ao entrar no site, o WR Cofre oferece salvar automaticamente — ou adicione agora pelo botão abaixo."
        )
      )
    );
  }

  const manualCard = buildManualSaveCard();
  if (manualCard) nodes.push(manualCard);

  view.replaceChildren(...nodes);
}

/* ---------------- Aba 2: Gerador de Senhas ---------------- */

function renderGeneratorTab() {
  const opts = sanitizeGenOptions(state.status?.prefs?.genOpts || DEFAULT_GEN_OPTIONS);
  if (!state.generatedPw) {
    state.generatedPw = generateStrongPassword(opts);
  }

  const updateOpts = async (patch) => {
    const candidate = { ...opts, ...patch };
    if (!candidate.lower && !candidate.upper && !candidate.digits && !candidate.symbols) return;
    const clean = sanitizeGenOptions(candidate);
    const res = await api.runtime.sendMessage({ type: "savePrefs", patch: { genOpts: clean } });
    if (res?.ok) {
      state.status.prefs = res.prefs;
      state.generatedPw = generateStrongPassword(clean);
      renderGeneratorTab();
    }
  };

  const canFillPage = Boolean(state.host && state.activeTab?.id !== undefined);

  const range = el("input", {
    type: "range",
    min: "8",
    max: "64",
    value: String(opts.length),
  });
  const lenLabel = el("span", { style: "color:var(--wr-text-primary);font-weight:700" }, `${opts.length} caracteres`);
  range.addEventListener("input", () => {
    lenLabel.textContent = `${range.value} caracteres`;
  });
  range.addEventListener("change", () => {
    void updateOpts({ length: Number(range.value) });
  });

  view.replaceChildren(
    el(
      "section",
      { class: "glass-card" },
      el("div", { class: "pw-box" }, state.generatedPw),
      strengthBarNode(state.generatedPw),
      el(
        "div",
        { class: "row grow", style: "margin-top:10px" },
        el(
          "button",
          {
            type: "button",
            onclick: () => {
              state.generatedPw = generateStrongPassword(opts);
              renderGeneratorTab();
            },
          },
          iconSpan(ICONS.refresh),
          "Nova"
        ),
        el(
          "button",
          {
            type: "button",
            class: canFillPage ? "" : "primary",
            onclick: () => void copyGeneratedSecret(state.generatedPw),
          },
          iconSpan(ICONS.copy),
          "Copiar"
        ),
        canFillPage
          ? el(
              "button",
              {
                type: "button",
                class: "primary",
                title: "Preenche nos campos de senha da aba atual e prepara para salvar",
                onclick: async () => {
                  const res = await api.tabs
                    .sendMessage(state.activeTab.id, {
                      type: "fillGeneratedPassword",
                      password: state.generatedPw,
                    })
                    .catch(() => ({ ok: false }));
                  if (res?.ok) {
                    showBanner("Senha preenchida na página! Confirme o envio para salvar.");
                  } else {
                    await copyGeneratedSecret(state.generatedPw);
                    showBanner("Nenhum campo de senha visível na página — senha copiada!");
                  }
                },
              },
              "Usar no site"
            )
          : null
      )
    ),
    el(
      "section",
      { class: "glass-card" },
      el(
        "div",
        { class: "row", style: "justify-content:space-between;margin-bottom:4px" },
        el("span", { class: "label" }, "Tamanho da senha"),
        lenLabel
      ),
      range,
      el(
        "div",
        { class: "toggle-grid" },
        wrSwitchRow("Letras minúsculas (a-z)", null, opts.lower, (v) => void updateOpts({ lower: v })),
        wrSwitchRow("Letras maiúsculas (A-Z)", null, opts.upper, (v) => void updateOpts({ upper: v })),
        wrSwitchRow("Números (0-9)", null, opts.digits, (v) => void updateOpts({ digits: v })),
        wrSwitchRow("Símbolos (!@#$%&*)", null, opts.symbols, (v) => void updateOpts({ symbols: v })),
        wrSwitchRow(
          "Evitar caracteres confusos",
          "Remove l, 1, I, O e 0 para facilitar leitura",
          opts.avoidAmbiguous,
          (v) => void updateOpts({ avoidAmbiguous: v })
        )
      )
    )
  );
}

/* ---------------- Aba 3: Ajustes ---------------- */

function renderSettingsTab() {
  const prefs = state.status?.prefs || {};
  const neverHosts = state.status?.neverHosts || [];

  const updatePref = async (patch) => {
    const res = await api.runtime.sendMessage({ type: "savePrefs", patch });
    if (res?.ok) {
      state.status.prefs = res.prefs;
      state.status.ui = res.ui;
      applyWrThemeToElement(document.documentElement, res.ui.theme, res.ui.glassMode);
      renderSettingsTab();
    }
  };

  const themeSelect = el(
    "select",
    {
      onchange: (e) => void updatePref({ manualTheme: e.target.value }),
    },
    ...WR_THEMES.map((t) =>
      el("option", { value: t.id, selected: prefs.manualTheme === t.id ? "selected" : false }, t.label)
    )
  );

  const glassSelect = el(
    "select",
    {
      onchange: (e) => void updatePref({ glassMode: e.target.value }),
    },
    el("option", { value: "high", selected: prefs.glassMode === "high" ? "selected" : false }, "Alta transparência"),
    el("option", { value: "balanced", selected: prefs.glassMode === "balanced" ? "selected" : false }, "Equilibrada (Vidro)"),
    el("option", { value: "solid", selected: prefs.glassMode === "solid" ? "selected" : false }, "Sólida")
  );

  view.replaceChildren(
    el(
      "section",
      { class: "glass-card" },
      el("div", { class: "section-title" }, "Captura e Aparência"),
      wrSwitchRow(
        "Oferecer salvar senhas",
        "Detecta logins, cadastros e trocas de senha ao entrar",
        prefs.offerSave !== false,
        (v) => void updatePref({ offerSave: v })
      ),
      wrSwitchRow(
        "Atalho nos campos da página",
        "Mostra o botão rápido do WR Cofre dentro do campo focado",
        prefs.inlineBadge !== false,
        (v) => void updatePref({ inlineBadge: v })
      ),
      wrSwitchRow(
        "Seguir tema do Whale Rocket",
        "Sincroniza cores e transparência com o aplicativo no PC",
        prefs.syncTheme !== false,
        (v) => void updatePref({ syncTheme: v })
      ),
      !prefs.syncTheme
        ? el(
            "div",
            { style: "margin-top:8px;display:grid;grid-template-columns:1fr 1fr;gap:8px" },
            el("div", { class: "field" }, el("span", { class: "label" }, "Tema"), themeSelect),
            el("div", { class: "field" }, el("span", { class: "label" }, "Vidro"), glassSelect)
          )
        : null
    ),
    el(
      "section",
      { class: "glass-card" },
      el("div", { class: "section-title" }, "Sites silenciados"),
      neverHosts.length === 0
        ? el("p", { class: "muted" }, "Nenhum site marcado com “Nunca neste site”.")
        : el(
            "div",
            { class: "ignored-list" },
            ...neverHosts.map((h) =>
              el(
                "div",
                { class: "ignored-chip" },
                el("span", {}, h),
                el(
                  "button",
                  {
                    type: "button",
                    class: "compact",
                    onclick: async () => {
                      const res = await api.runtime.sendMessage({ type: "removeNeverHost", host: h });
                      if (res?.ok) {
                        state.status.neverHosts = res.neverHosts;
                        renderSettingsTab();
                      }
                    },
                  },
                  "Reativar"
                )
              )
            )
          )
    ),
    el(
      "section",
      { class: "glass-card" },
      el("div", { class: "section-title" }, "Conexão com o computador"),
      el(
        "p",
        { class: "muted", style: "margin-bottom:10px" },
        "Comunicação local autenticada por HMAC-SHA256. Nenhuma senha passa pela internet."
      ),
      state.confirmUnpair
        ? el(
            "div",
            { class: "row grow" },
            el(
              "button",
              {
                type: "button",
                class: "danger compact",
                onclick: async () => {
                  await api.runtime.sendMessage({ type: "unpair" });
                  state.confirmUnpair = false;
                  await load();
                },
              },
              "Sim, desparear"
            ),
            el(
              "button",
              {
                type: "button",
                class: "compact",
                onclick: () => {
                  state.confirmUnpair = false;
                  renderSettingsTab();
                },
              },
              "Cancelar"
            )
          )
        : el(
            "button",
            {
              type: "button",
              class: "danger compact",
              style: "width:100%",
              onclick: () => {
                state.confirmUnpair = true;
                renderSettingsTab();
              },
            },
            "Desparear este navegador"
          )
    )
  );
}

function renderCurrentView() {
  if (!state.status?.paired) {
    renderPairView();
    return;
  }
  renderTabs();
  if (state.tab === "generator") renderGeneratorTab();
  else if (state.tab === "settings") renderSettingsTab();
  else renderSiteTab();
}

lockBtn.addEventListener("click", async () => {
  const res = await api.runtime.sendMessage({ type: "lockVault" });
  if (res?.ok) {
    showBanner("Cofre bloqueado com segurança.");
    await load();
  } else {
    showBanner(msgText(res?.error), "err");
  }
});

async function load() {
  setChip("Conectando…");
  const [status, tab] = await Promise.all([
    api.runtime.sendMessage({ type: "status" }),
    getActiveTab(),
  ]);
  state.status = status;
  state.activeTab = tab;
  state.host = hostOfTab(tab);

  if (status?.ui) {
    applyWrThemeToElement(document.documentElement, status.ui.theme, status.ui.glassMode);
  }
  siteSubtitle.textContent = state.host ? state.host : "Whale Rocket Suite";

  if (!status?.paired) {
    renderPairView();
    return;
  }

  const pendingRes = await api.runtime
    .sendMessage({ type: "pendingPrompt", host: state.host || "" })
    .catch(() => ({ ok: false }));
  state.pending = pendingRes?.pending ? pendingRes : null;

  if (!status.ok) {
    lockBtn.hidden = true;
    setChip("Sem conexão", "warn");
    state.items = [];
    renderCurrentView();
    return;
  }

  if (!status.unlocked) {
    lockBtn.hidden = true;
    setChip("Bloqueado", "warn");
    state.items = [];
    renderCurrentView();
    return;
  }

  lockBtn.hidden = false;
  setChip("Aberto", "ok");

  if (state.host) {
    const found = await api.runtime.sendMessage({ type: "find", host: state.host });
    if (found?.ok) {
      state.items = found.items || [];
    } else {
      state.items = [];
      showBanner(msgText(found?.error), "err");
    }
  } else {
    state.items = [];
  }

  renderCurrentView();
}

load().catch(() => {
  setChip("Erro", "warn");
  view.replaceChildren(
    el("section", { class: "glass-card" }, el("p", { class: "muted" }, "Não foi possível carregar o WR Cofre."))
  );
});
