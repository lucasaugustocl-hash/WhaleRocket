import assert from "node:assert/strict";
import { test } from "node:test";
import { DIA_MS, deveMostrarAviso, deveVerificar } from "../src/lib/atualizacao.ts";

const agora = 1_800_000_000_000;

test("verifica na primeira vez", () => {
  assert.equal(deveVerificar({ updateCheckEnabled: true, lastUpdateCheckMs: 0 }, agora), true);
});

test("não verifica se o usuário desligou", () => {
  assert.equal(deveVerificar({ updateCheckEnabled: false, lastUpdateCheckMs: 0 }, agora), false);
});

test("não repete antes de 24 horas", () => {
  assert.equal(deveVerificar({ updateCheckEnabled: true, lastUpdateCheckMs: agora - DIA_MS + 1000 }, agora), false);
});

test("repete depois de 24 horas", () => {
  assert.equal(deveVerificar({ updateCheckEnabled: true, lastUpdateCheckMs: agora - DIA_MS - 1 }, agora), true);
});

test("relógio atrasado (data futura salva) não trava a verificação para sempre", () => {
  assert.equal(deveVerificar({ updateCheckEnabled: true, lastUpdateCheckMs: agora + 10 * DIA_MS }, agora), true);
});

test("aviso some só para a versão dispensada", () => {
  assert.equal(deveMostrarAviso("0.11.16", ""), true);
  assert.equal(deveMostrarAviso("0.11.16", "0.11.16"), false);
  assert.equal(deveMostrarAviso("0.11.17", "0.11.16"), true);
  assert.equal(deveMostrarAviso(null, ""), false);
});
