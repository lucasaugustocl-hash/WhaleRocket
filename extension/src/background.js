// Cérebro da extensão: coordena captura em 1 ou 2 etapas, autopreenchimento, cópia privada,
// sincronização de tema/transparência com o Whale Rocket e comunicação HMAC com o WR Cofre.
// Nenhum segredo (senha) é jamais gravado em storage.local ou em logs.

import { cleanHostname, sameRegistrableSite } from "./capture-heuristics.js";
import { DEFAULT_GEN_OPTIONS, sanitizeGenOptions } from "./password.js";
import { CofreError, call, clearPairing, getPairing, pair } from "./protocol.js";
import { normalizeWrGlassMode, normalizeWrThemeId } from "./themes.js";

const api = globalThis.browser ?? globalThis.chrome;
const PENDING_KEY = "pendingCapture";
const STEP_USERS_KEY = "stepUsers";
const PENDING_MAX_AGE_MS = 120_000;
const STEP_USER_MAX_AGE_MS = 240_000;

export const DEFAULT_PREFS = {
  offerSave: true,
  inlineBadge: true,
  syncTheme: true,
  manualTheme: "dark",
  glassMode: "balanced",
  genOpts: DEFAULT_GEN_OPTIONS,
};

function browserName() {
  const ua = navigator.userAgent;
  if (ua.includes("Edg/")) return "Microsoft Edge";
  if (ua.includes("OPR/")) return "Opera";
  if (ua.includes("Firefox/")) return "Firefox";
  if (ua.includes("Brave")) return "Brave";
  return "Chrome";
}

// Fallback exclusivamente em memória caso `storage.session` não exista — nunca grava senhas em disco.
const memoryFallback = new Map();
const sessionStore = api.storage?.session ?? {
  async get(key) {
    return { [key]: memoryFallback.get(key) };
  },
  async set(obj) {
    for (const [k, v] of Object.entries(obj)) memoryFallback.set(k, v);
  },
  async remove(key) {
    memoryFallback.delete(key);
  },
};

async function getPrefsAndUi() {
  const { prefs = {}, appUi = {}, neverHosts = [] } = await api.storage.local.get([
    "prefs",
    "appUi",
    "neverHosts",
  ]);
  const mergedPrefs = {
    offerSave: prefs.offerSave !== false,
    inlineBadge: prefs.inlineBadge !== false,
    syncTheme: prefs.syncTheme !== false,
    manualTheme: normalizeWrThemeId(prefs.manualTheme || "dark"),
    glassMode: normalizeWrGlassMode(prefs.glassMode || "balanced"),
    genOpts: sanitizeGenOptions(prefs.genOpts || DEFAULT_GEN_OPTIONS),
  };
  const syncedTheme = normalizeWrThemeId(appUi.theme || "dark");
  const syncedGlass = normalizeWrGlassMode(appUi.glassMode || "balanced");
  const ui = {
    theme: mergedPrefs.syncTheme ? syncedTheme : mergedPrefs.manualTheme,
    glassMode: mergedPrefs.syncTheme ? syncedGlass : mergedPrefs.glassMode,
    appTheme: syncedTheme,
    appGlassMode: syncedGlass,
  };
  return { prefs: mergedPrefs, ui, neverHosts: Array.isArray(neverHosts) ? neverHosts : [] };
}

async function updateAppUiCache(st) {
  if (!st || (!st.theme && !st.glassMode)) return;
  const next = {
    theme: normalizeWrThemeId(st.theme || "dark"),
    glassMode: normalizeWrGlassMode(st.glassMode || "balanced"),
  };
  await api.storage.local.set({ appUi: next });
}

async function broadcastUiConfig() {
  if (!api.tabs?.query) return;
  const { prefs, ui } = await getPrefsAndUi();
  const pairing = await getPairing();
  const tabs = await api.tabs.query({}).catch(() => []);
  for (const t of tabs) {
    if (t.id !== undefined) {
      api.tabs
        .sendMessage(t.id, {
          type: "uiConfigUpdated",
          paired: Boolean(pairing),
          ui,
          prefs: { offerSave: prefs.offerSave, inlineBadge: prefs.inlineBadge },
        })
        .catch(() => {});
    }
  }
}

/* ---------------- memória efêmera de captura e login em 2 etapas ---------------- */

async function getPending() {
  const data = await sessionStore.get(PENDING_KEY);
  const p = data[PENDING_KEY];
  if (!p) return null;
  if (Date.now() - p.at > PENDING_MAX_AGE_MS) {
    await sessionStore.remove(PENDING_KEY);
    return null;
  }
  return p;
}

async function setPending(p) {
  await sessionStore.set({ [PENDING_KEY]: { ...p, at: Date.now() } });
}

async function clearPending() {
  await sessionStore.remove(PENDING_KEY);
}

async function getStepUsersMap() {
  const data = await sessionStore.get(STEP_USERS_KEY);
  const raw = data[STEP_USERS_KEY];
  if (!raw || typeof raw !== "object") return {};
  const now = Date.now();
  let dirty = false;
  const out = {};
  for (const [tabKey, entry] of Object.entries(raw)) {
    if (entry && now - entry.at <= STEP_USER_MAX_AGE_MS) {
      out[tabKey] = entry;
    } else {
      dirty = true;
    }
  }
  if (dirty) await sessionStore.set({ [STEP_USERS_KEY]: out });
  return out;
}

async function setStepUser(tabId, host, username) {
  if (tabId === undefined || tabId === null) return;
  const cleanUser = String(username || "").trim();
  if (!cleanUser || cleanUser.length > 300) return;
  const map = await getStepUsersMap();
  map[String(tabId)] = { host: cleanHostname(host), username: cleanUser, at: Date.now() };
  await sessionStore.set({ [STEP_USERS_KEY]: map });
}

async function consumeStepUser(tabId, host) {
  if (tabId === undefined || tabId === null) return "";
  const map = await getStepUsersMap();
  const entry = map[String(tabId)];
  if (!entry) return "";
  if (!sameRegistrableSite(entry.host, host)) return "";
  return entry.username || "";
}

async function clearStepUser(tabId) {
  if (tabId === undefined || tabId === null) return;
  const map = await getStepUsersMap();
  if (map[String(tabId)]) {
    delete map[String(tabId)];
    await sessionStore.set({ [STEP_USERS_KEY]: map });
  }
}

if (api.tabs?.onRemoved) {
  api.tabs.onRemoved.addListener((tabId) => {
    clearStepUser(tabId).catch(() => {});
  });
}

/* ---------------- lista de sites silenciados ("Nunca neste site") ---------------- */

async function isNeverHost(host) {
  const h = cleanHostname(host);
  if (!h) return false;
  const { neverHosts = [] } = await api.storage.local.get("neverHosts");
  return neverHosts.some((saved) => cleanHostname(saved) === h);
}

async function addNeverHost(host) {
  const h = cleanHostname(host);
  if (!h) return;
  const { neverHosts = [] } = await api.storage.local.get("neverHosts");
  if (!neverHosts.some((saved) => cleanHostname(saved) === h)) {
    neverHosts.push(h);
    await api.storage.local.set({ neverHosts });
  }
}

async function removeNeverHost(host) {
  const h = cleanHostname(host);
  const { neverHosts = [] } = await api.storage.local.get("neverHosts");
  const next = neverHosts.filter((saved) => cleanHostname(saved) !== h);
  await api.storage.local.set({ neverHosts: next });
  return next;
}

/** Espera o cofre abrir (a pessoa digita a senha mestra no app, nunca no navegador). */
async function ensureUnlocked() {
  let st = await call("status");
  await updateAppUiCache(st);
  if (st.unlocked) return;
  await call("request_unlock");
  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 1800));
    st = await call("status");
    await updateAppUiCache(st);
    if (st.unlocked) return;
  }
  throw new CofreError("locked");
}

function errorOut(err) {
  return { ok: false, error: err instanceof CofreError ? err.code : "error" };
}

function pendingSummary(p, ui) {
  return {
    pending: true,
    host: p.host,
    title: p.title || p.host,
    username: p.username || "",
    passwordLength: p.password ? p.password.length : 0,
    captureKind: p.captureKind || "login",
    ui,
  };
}

const handlers = {
  async status() {
    const pairing = await getPairing();
    if (!pairing) {
      const { prefs, ui, neverHosts } = await getPrefsAndUi();
      return { ok: true, paired: false, prefs, ui, neverHosts };
    }
    try {
      const st = await call("status", {}, 12000);
      await updateAppUiCache(st);
      const { prefs, ui, neverHosts } = await getPrefsAndUi();
      return {
        ok: true,
        paired: true,
        unlocked: Boolean(st.unlocked),
        version: st.version || 1,
        prefs,
        ui,
        neverHosts,
      };
    } catch (err) {
      const out = errorOut(err);
      const { prefs, ui, neverHosts } = await getPrefsAndUi();
      return { ...out, paired: out.error !== "not_paired", prefs, ui, neverHosts };
    }
  },

  async getUiConfig(msg) {
    const pairing = await getPairing();
    const { prefs, ui } = await getPrefsAndUi();
    const ignored = msg.host ? await isNeverHost(msg.host) : false;
    return {
      ok: true,
      paired: Boolean(pairing),
      ignored,
      ui,
      prefs: { offerSave: prefs.offerSave, inlineBadge: prefs.inlineBadge },
    };
  },

  async savePrefs(msg) {
    const { prefs: current } = await getPrefsAndUi();
    const patch = msg.patch || {};
    const next = {
      ...current,
      ...(typeof patch.offerSave === "boolean" ? { offerSave: patch.offerSave } : {}),
      ...(typeof patch.inlineBadge === "boolean" ? { inlineBadge: patch.inlineBadge } : {}),
      ...(typeof patch.syncTheme === "boolean" ? { syncTheme: patch.syncTheme } : {}),
      ...(patch.manualTheme ? { manualTheme: normalizeWrThemeId(patch.manualTheme) } : {}),
      ...(patch.glassMode ? { glassMode: normalizeWrGlassMode(patch.glassMode) } : {}),
      ...(patch.genOpts ? { genOpts: sanitizeGenOptions(patch.genOpts) } : {}),
    };
    await api.storage.local.set({ prefs: next });
    const updated = await getPrefsAndUi();
    void broadcastUiConfig();
    return { ok: true, prefs: updated.prefs, ui: updated.ui };
  },

  async removeNeverHost(msg) {
    const neverHosts = await removeNeverHost(msg.host || "");
    return { ok: true, neverHosts };
  },

  async pair(msg) {
    try {
      await pair(msg.code, browserName());
      try {
        const st = await call("status", {}, 8000);
        await updateAppUiCache(st);
      } catch {
        // segue com o tema padrão caso o status inicial falhe
      }
      void broadcastUiConfig();
      return { ok: true };
    } catch (err) {
      return errorOut(err);
    }
  },

  async unpair() {
    await clearPairing();
    await clearPending();
    void broadcastUiConfig();
    return { ok: true };
  },

  async requestUnlock() {
    try {
      await call("request_unlock");
      return { ok: true };
    } catch (err) {
      return errorOut(err);
    }
  },

  async lockVault() {
    try {
      await call("lock");
      await clearPending();
      return { ok: true };
    } catch (err) {
      return errorOut(err);
    }
  },

  async find(msg) {
    try {
      const data = await call("find", { host: msg.host });
      return { ok: true, items: data.items || [] };
    } catch (err) {
      return errorOut(err);
    }
  },

  /** Busca o login no app e manda a aba preencher. O endereço é conferido de novo no app. */
  async fill(msg, sender) {
    const targetTabId = msg.tabId ?? sender?.tab?.id;
    if (targetTabId === undefined) return { ok: false, error: "no_tab" };
    try {
      const data = await call("get", { id: msg.id, host: msg.host });
      const res = await api.tabs.sendMessage(targetTabId, {
        type: "fill",
        username: data.username || "",
        password: data.password || "",
      });
      return { ok: true, filled: Boolean(res?.ok) };
    } catch (err) {
      return errorOut(err);
    }
  },

  /** Copia usuário ou senha direto pela área de transferência privada do Whale Rocket (limpa em 20s). */
  async copyField(msg) {
    try {
      const data = await call("copy", { id: msg.id, host: msg.host, field: msg.field });
      return { ok: true, clearSecs: data.clearSecs || 20 };
    } catch (err) {
      return errorOut(err);
    }
  },

  /** Copia uma senha recém-gerada pela área de transferência privada do Whale Rocket, se disponível. */
  async copySecret(msg) {
    try {
      const data = await call("copy_secret", { text: msg.text });
      return { ok: true, clearSecs: data.clearSecs || 20, privateClipboard: true };
    } catch (err) {
      return errorOut(err);
    }
  },

  /** Salva manualmente um login enviado pelo painel do popup. */
  async saveDirect(msg) {
    if (!msg.host || !msg.password) return { ok: false, error: "bad_request" };
    try {
      await ensureUnlocked();
      const res = await call("save", {
        host: msg.host,
        url: msg.url || `https://${cleanHostname(msg.host)}`,
        username: String(msg.username || "").trim(),
        password: msg.password,
        title: String(msg.title || msg.host).trim() || msg.host,
      });
      const pending = await getPending();
      if (pending && sameRegistrableSite(pending.host, msg.host)) {
        await clearPending();
      }
      return { ok: true, result: res.result };
    } catch (err) {
      return errorOut(err);
    }
  },

  /** Guarda temporariamente na memória o usuário digitado na Etapa 1 de um login em duas etapas. */
  async stageUsername(msg, sender) {
    const pairing = await getPairing();
    if (!pairing || !msg.host || !msg.username) return { ok: true };
    const { prefs } = await getPrefsAndUi();
    if (!prefs.offerSave || (await isNeverHost(msg.host))) return { ok: true };
    await setStepUser(sender?.tab?.id, msg.host, msg.username);
    return { ok: true };
  },

  /** A página capturou um login/cadastro/troca de senha: guarda em sessão e mostra o cartão Glass. */
  async captured(msg, sender) {
    const pairing = await getPairing();
    if (!pairing || !msg.password || !msg.host) return { ok: true };
    const { prefs, ui } = await getPrefsAndUi();
    if (!prefs.offerSave && !msg.forcePrompt) return { ok: true };
    if (!msg.forcePrompt && (await isNeverHost(msg.host))) return { ok: true };

    let username = String(msg.username || "").trim();
    if (!username && sender?.tab?.id !== undefined) {
      username = await consumeStepUser(sender.tab.id, msg.host);
    }

    const cleanHost = cleanHostname(msg.host) || msg.host;
    const item = {
      host: cleanHost,
      url: msg.url || `https://${cleanHost}`,
      title: String(msg.title || cleanHost).trim() || cleanHost,
      username,
      password: msg.password,
      captureKind: msg.captureKind || "login",
    };
    await setPending(item);

    if (sender?.tab?.id !== undefined) {
      api.tabs
        .sendMessage(sender.tab.id, {
          type: "showSavePrompt",
          ...pendingSummary(item, ui),
        })
        .catch(() => {});
    }
    return { ok: true };
  },

  /** Depois de um redirecionamento ou ao abrir o popup, informa se há uma captura pendente. */
  async pendingPrompt(msg) {
    const p = await getPending();
    if (!p) return { ok: true, pending: false };
    if (await isNeverHost(p.host)) {
      await clearPending();
      return { ok: true, pending: false };
    }
    if (msg.host && !sameRegistrableSite(msg.host, p.host)) {
      return { ok: true, pending: false };
    }
    const { ui } = await getPrefsAndUi();
    return { ok: true, ...pendingSummary(p, ui) };
  },

  async confirmSave(msg, sender) {
    const p = await getPending();
    if (!p) return { ok: false, error: "nothing_pending" };
    const finalUsername =
      typeof msg?.username === "string" ? msg.username.trim() : String(p.username || "").trim();
    const finalTitle =
      typeof msg?.title === "string" && msg.title.trim() ? msg.title.trim() : p.title || p.host;
    try {
      await ensureUnlocked();
      const res = await call("save", {
        host: p.host,
        url: p.url,
        username: finalUsername,
        password: p.password,
        title: finalTitle,
      });
      await clearPending();
      if (sender?.tab?.id !== undefined) {
        await clearStepUser(sender.tab.id);
      }
      return { ok: true, result: res.result };
    } catch (err) {
      return errorOut(err);
    }
  },

  async dismissSave(msg, sender) {
    const p = await getPending();
    if (msg?.never && p) await addNeverHost(p.host);
    await clearPending();
    if (sender?.tab?.id !== undefined) {
      await clearStepUser(sender.tab.id);
    }
    return { ok: true };
  },
};

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = msg && handlers[msg.type];
  if (!handler) return false;
  handler(msg, sender)
    .then(sendResponse)
    .catch((err) => sendResponse(errorOut(err)));
  return true; // resposta assíncrona
});
