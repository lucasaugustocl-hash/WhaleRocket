import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addTodo,
  clearDone,
  formatLeft,
  newTimer,
  removeTodo,
  restoreTimers,
  setMinutes,
  TODO_LIMIT,
  timerLeft,
  toggleTimer,
  totalFreedText,
} from "../src/components/widgets/widgetLogic.ts";

const item = (id: string, done = false) => ({ id, text: id, done });

test("apagar um item não mexe nos outros", () => {
  assert.deepEqual(removeTodo([item("a"), item("b")], "a"), [item("b")]);
});

test("limpar feitos mantém só os pendentes", () => {
  assert.deepEqual(clearDone([item("a", true), item("b")]), [item("b")]);
});

test("adicionar além do limite não apaga itens antigos", () => {
  const cheia = Array.from({ length: TODO_LIMIT }, (_, i) => item(String(i)));
  assert.equal(addTodo(cheia, "novo", "n"), cheia);
  assert.equal(addTodo([], "  ", "n").length, 0);
  assert.deepEqual(addTodo([], " leite ", "n"), [{ id: "n", text: "leite", done: false }]);
});

test("o timer conta pelo relógio, mesmo com o widget fechado", () => {
  const t = toggleTimer(newTimer("t1", 5), 1_000);
  assert.equal(timerLeft(t, 1_000), 300);
  assert.equal(timerLeft(t, 61_000), 240);
  assert.equal(timerLeft(t, 999_999_999), 0);
});

test("pausar guarda o que falta e retomar continua dali", () => {
  const rodando = toggleTimer(newTimer("t1", 5), 0);
  const parado = toggleTimer(rodando, 100_000);
  assert.equal(parado.endsAt, null);
  assert.equal(timerLeft(parado, 999_000), 200);
  assert.equal(timerLeft(toggleTimer(parado, 500_000), 550_000), 150);
});

test("timer terminado recomeça do tempo cheio", () => {
  const fim = { ...newTimer("t1", 5), rem: 0 };
  assert.equal(timerLeft(toggleTimer(fim, 0), 0), 300);
});

test("trocar os minutos zera o timer e respeita os limites", () => {
  assert.equal(setMinutes(toggleTimer(newTimer("t1", 5), 0), 10).total, 600);
  assert.equal(setMinutes(newTimer("t1", 5), 0).total, 60);
  assert.equal(setMinutes(newTimer("t1", 5), 999).total, 180 * 60);
});

test("dados salvos estragados voltam para 5, 15 e 25 minutos", () => {
  for (const ruim of [null, "x", "[1,2]", '[{"id":"t1"}]']) {
    assert.deepEqual(restoreTimers(ruim).map((t) => t.total), [300, 900, 1500]);
  }
  const bom = JSON.stringify([newTimer("t1", 1), newTimer("t2", 2), newTimer("t3", 3)]);
  assert.deepEqual(restoreTimers(bom).map((t) => t.total), [60, 120, 180]);
});

test("contagem do desligamento", () => {
  assert.equal(formatLeft(3599), "59:59");
  assert.equal(formatLeft(7200), "2:00:00");
  assert.equal(formatLeft(-5), "00:00");
});

test("o texto da limpeza mostra o valor liberado", () => {
  assert.equal(totalFreedText(0), "Nada para apagar agora");
  assert.equal(totalFreedText(5 * 1024 * 1024), "5 MB liberados");
  assert.equal(totalFreedText(1.8 * 1024 ** 3), "1,8 GB liberados");
});
