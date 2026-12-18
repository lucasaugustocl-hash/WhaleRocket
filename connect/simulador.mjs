// Simulador de celular do WR Connect, para testar o canal de comandos no próprio PC.
//
//   node connect/simulador.mjs CODIGO [ações...]
//   node connect/simulador.mjs A1B2C3D4 volume.up volume.down media.play
//
// CODIGO é o que aparece em "Parear um celular". Aprove no PC e escolha o nível.
// Só fala com 127.0.0.1 (por isso não confere o certificado) e não grava a chave:
// depois do teste, remova o "Simulador" da lista de celulares pareados.

import { createHmac, randomBytes } from "node:crypto";
import tls from "node:tls";

const [code, ...actions] = process.argv.slice(2);
if (!code) {
  console.error("Uso: node connect/simulador.mjs CODIGO [ações...]");
  process.exit(1);
}
const port = Number(process.env.WR_CONNECT_PORT ?? 47653);

/** WebSocket mínimo (só texto) sobre TLS, sem dependências. */
function open() {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host: "127.0.0.1", port, rejectUnauthorized: false, minVersion: "TLSv1.3" });
    let buf = Buffer.alloc(0);
    let upgraded = false;
    let closed = false;
    const queue = [];
    const waiting = [];
    const deliver = (msg) => (waiting.length ? waiting.shift()(msg) : queue.push(msg));

    const frame = (opcode, payload) => {
      const mask = randomBytes(4);
      const n = payload.length;
      const head = n < 126 ? Buffer.from([0x80 | opcode, 0x80 | n]) : Buffer.from([0x80 | opcode, 0x80 | 126, n >> 8, n & 255]);
      const body = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
      sock.write(Buffer.concat([head, mask, body]));
    };

    const api = {
      send: (obj) => frame(1, Buffer.from(JSON.stringify(obj))),
      next: () =>
        new Promise((res) => {
          if (queue.length) res(queue.shift());
          else if (closed) res(null);
          else waiting.push(res);
        }),
      close: () => sock.end(),
    };

    sock.on("secureConnect", () => {
      sock.write(
        "GET /v1/stream HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const end = buf.indexOf("\r\n\r\n");
        if (end < 0) return;
        if (!buf.subarray(0, end).toString().startsWith("HTTP/1.1 101")) return reject(new Error("o PC recusou a conexão"));
        buf = buf.subarray(end + 4);
        upgraded = true;
        resolve(api);
      }
      for (;;) {
        if (buf.length < 2) return;
        let len = buf[1] & 127;
        let at = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          at = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          at = 10;
        }
        if (buf.length < at + len) return;
        const opcode = buf[0] & 15;
        const payload = buf.subarray(at, at + len);
        buf = buf.subarray(at + len);
        if (opcode === 1) deliver(JSON.parse(payload.toString()));
      }
    });
    sock.on("close", () => {
      closed = true;
      while (waiting.length) waiting.shift()(null);
    });
    sock.on("error", reject);
  });
}

/** Próxima mensagem que não seja leitura periódica. */
async function reply(ws) {
  for (;;) {
    const m = await ws.next();
    if (!m) throw new Error("o PC fechou a conexão");
    if (m.t === "error") throw new Error(`o PC respondeu: ${m.e}`);
    if (m.t !== "snapshot" && m.t !== "alert") return m;
  }
}

const hmac = (key, text) => createHmac("sha256", key).update(text).digest("base64");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const pairing = await open();
  console.log("Pareando… aprove na janela do PC.");
  pairing.send({ t: "pair", code, name: "Simulador" });
  const paired = await reply(pairing);
  pairing.close();
  const key = Buffer.from(paired.key, "base64");

  const ws = await open();
  const cn = randomBytes(16).toString("base64");
  ws.send({ t: "hello", id: paired.id, cn });
  const hello = await reply(ws);
  if (hello.mac !== hmac(key, `S|${cn}|${hello.sn}`)) throw new Error("o PC não provou que tem a chave");
  ws.send({ t: "auth", mac: hmac(key, `A|${hello.sn}|${cn}`) });
  const ready = await reply(ws);
  console.log(`Conectado. Nível: ${ready.perm}. Liberado: ${ready.caps.join(", ") || "nada"}.`);

  let seq = 0;
  for (const action of actions) {
    seq += 1;
    ws.send({ t: "cmd", id: `s${seq}`, seq, action, mac: hmac(key, `K|${hello.sn}|${cn}|${seq}|${action}|`) });
    const res = await reply(ws);
    console.log(`${action}: ${res.status}${res.msg ? ` (${res.msg})` : ""}`);
    await pause(1200);
  }
  ws.close();
}

main().catch((e) => {
  console.error(`Falhou: ${e.message}`);
  process.exit(1);
});
