// Testes do protocolo da extensão. Rodar: node --test extension/tests
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { b64decode, b64encode, hmacB64, macText, safeEqual } from "../shared/protocol.js";

const KEY = new Uint8Array(32).fill(7);

test("base64 vai e volta", () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 255]);
  assert.deepEqual(b64decode(b64encode(bytes)), bytes);
});

test("hmac confere com a implementação do Node (HMAC-SHA256)", async () => {
  const text = 'C|c24=|Y24=|1|{"op":"status","args":{}}';
  const expected = createHmac("sha256", Buffer.from(KEY)).update(text).digest("base64");
  assert.equal(await hmacB64(KEY, text), expected);
});

test("textos autenticados têm o formato esperado pelo app (Rust)", () => {
  assert.equal(macText.server("cn", "sn"), "S|cn|sn");
  assert.equal(macText.request("sn", "cn", 1, '{"op":"x"}'), 'C|sn|cn|1|{"op":"x"}');
  assert.equal(macText.response("sn", "cn", 2, '{"ok":true}'), 'R|sn|cn|2|{"ok":true}');
});

test("comparação em tempo constante", () => {
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "abcd"), false);
  assert.equal(safeEqual("abc", undefined), false);
});

test("vetor fixo (o mesmo valor é conferido no teste em Rust)", async () => {
  const v = await hmacB64(KEY, 'C|c24=|Y24=|1|{"op":"status","args":{}}');
  console.log("VETOR_HMAC_JS=" + v);
  assert.ok(v.length > 20);
});
