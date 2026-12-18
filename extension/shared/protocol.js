// Protocolo entre a extensão e o WR Cofre (app).
//
// Caminho: extensão -> (mensagens nativas) -> cofre-host.exe -> (canal local) -> Whale Rocket.
// O cofre-host só repassa bytes. TODA a autenticação acontece aqui e no app:
//   - pareamento: um código curto, mostrado no app, troca por uma chave de 256 bits;
//   - cada conexão: autenticação mútua por HMAC-SHA256 (o app prova que conhece a chave ANTES
//     de a extensão enviar qualquer coisa, e cada pedido/resposta leva o seu HMAC).
// Os textos autenticados são sempre o `body` exatamente como enviado (sem recanonizar JSON).

export const HOST_NAME = "com.whalerocket.cofre";

const api = globalThis.browser ?? globalThis.chrome;
const te = new TextEncoder();

export function b64encode(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function b64decode(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function hmacB64(keyBytes, text) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, te.encode(text));
  return b64encode(new Uint8Array(sig));
}

/** Comparação em tempo constante. */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Textos que entram no HMAC (prefixo de domínio impede reaproveitar um MAC em outro papel).
export const macText = {
  server: (cn, sn) => `S|${cn}|${sn}`,
  request: (sn, cn, seq, body) => `C|${sn}|${cn}|${seq}|${body}`,
  response: (sn, cn, seq, body) => `R|${sn}|${cn}|${seq}|${body}`,
};

class NativePort {
  constructor() {
    this.queue = [];
    this.waiter = null;
    this.closedReason = null;
    this.port = api.runtime.connectNative(HOST_NAME);
    this.port.onMessage.addListener((msg) => {
      if (this.waiter) {
        const w = this.waiter;
        this.waiter = null;
        clearTimeout(w.timer);
        w.resolve(msg);
      } else {
        this.queue.push(msg);
      }
    });
    this.port.onDisconnect.addListener(() => {
      const err = api.runtime.lastError;
      this.closedReason = (err && err.message) || "desconectado";
      if (this.waiter) {
        const w = this.waiter;
        this.waiter = null;
        clearTimeout(w.timer);
        w.reject(new Error(this.closedReason));
      }
    });
  }

  send(msg) {
    this.port.postMessage(msg);
  }

  next(timeoutMs) {
    return new Promise((resolve, reject) => {
      if (this.queue.length) return resolve(this.queue.shift());
      if (this.closedReason) return reject(new Error(this.closedReason));
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new Error("tempo esgotado"));
      }, timeoutMs);
      this.waiter = { resolve, reject, timer };
    });
  }

  close() {
    try {
      this.port.disconnect();
    } catch {
      // já fechada
    }
  }
}

/** Traduz falhas técnicas em códigos simples para a interface. */
function classify(err) {
  const m = String((err && err.message) || err || "").toLowerCase();
  if (m.includes("not found") || m.includes("forbidden") || m.includes("not exist")) return "host_missing";
  if (m.includes("tempo esgotado")) return "timeout";
  return "no_app";
}

export class CofreError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

export async function getPairing() {
  const { pairing } = await api.storage.local.get("pairing");
  return pairing && pairing.id && pairing.key ? pairing : null;
}

export async function clearPairing() {
  await api.storage.local.remove("pairing");
}

/** Pareia com o app usando o código mostrado no WR Cofre. */
export async function pair(code, name) {
  let port;
  try {
    port = new NativePort();
    port.send({ t: "pair", code: String(code).trim().toUpperCase(), name });
    const res = await port.next(15000);
    if (res.t !== "paired" || !res.id || !res.key) {
      throw new CofreError(res.e || "pair_failed");
    }
    await api.storage.local.set({ pairing: { id: res.id, key: res.key } });
    return true;
  } catch (err) {
    if (err instanceof CofreError) throw err;
    throw new CofreError(classify(err));
  } finally {
    port?.close();
  }
}

/** Faz uma chamada autenticada ao app. Devolve `data` ou lança CofreError(código). */
export async function call(op, args = {}, timeoutMs = 70000) {
  const pairing = await getPairing();
  if (!pairing) throw new CofreError("not_paired");
  const key = b64decode(pairing.key);

  let port;
  try {
    port = new NativePort();
    const cn = b64encode(crypto.getRandomValues(new Uint8Array(16)));
    port.send({ t: "hello", id: pairing.id, cn });
    const hello = await port.next(10000);
    if (hello.t === "error") {
      if (hello.e === "unknown_client") await clearPairing();
      throw new CofreError(hello.e === "unknown_client" ? "not_paired" : hello.e || "hello_failed");
    }
    if (hello.t !== "hello_ok" || !hello.sn || !hello.mac) throw new CofreError("bad_server");
    const expected = await hmacB64(key, macText.server(cn, hello.sn));
    // O app precisa provar que conhece a chave antes de recebermos qualquer segredo.
    if (!safeEqual(expected, hello.mac)) throw new CofreError("bad_server");

    const seq = 1;
    const body = JSON.stringify({ op, args });
    const mac = await hmacB64(key, macText.request(hello.sn, cn, seq, body));
    port.send({ t: "req", seq, body, mac });

    const res = await port.next(timeoutMs);
    if (res.t === "error") throw new CofreError(res.e || "request_failed");
    if (res.t !== "res" || res.seq !== seq || typeof res.body !== "string" || !res.mac) {
      throw new CofreError("bad_server");
    }
    const expectedRes = await hmacB64(key, macText.response(hello.sn, cn, seq, res.body));
    if (!safeEqual(expectedRes, res.mac)) throw new CofreError("bad_server");

    const parsed = JSON.parse(res.body);
    if (!parsed.ok) throw new CofreError(parsed.e || "request_failed");
    return parsed.data;
  } catch (err) {
    if (err instanceof CofreError) throw err;
    throw new CofreError(classify(err));
  } finally {
    port?.close();
  }
}
