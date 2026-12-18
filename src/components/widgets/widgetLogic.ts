/* Regras dos widgets sem React, testadas em tests/widgetLogic.test.ts. */
import type { ChecklistItem } from "../../types/widgets";

export const TODO_LIMIT = 30;

/** Lista cheia devolve a mesma lista: nada antigo é descartado sem o usuário pedir. */
export function addTodo(list: ChecklistItem[], text: string, id: string): ChecklistItem[] {
  const clean = text.trim();
  if (!clean || list.length >= TODO_LIMIT) return list;
  return [...list, { id, text: clean, done: false }];
}

export const removeTodo = (list: ChecklistItem[], id: string) => list.filter((i) => i.id !== id);
export const clearDone = (list: ChecklistItem[]) => list.filter((i) => !i.done);

export interface Timer {
  id: string;
  total: number; // segundos
  rem: number; // segundos que faltavam ao parar
  endsAt: number | null; // hora do fim (ms) enquanto está rodando
}

export function newTimer(id: string, minutes: number): Timer {
  return { id, total: minutes * 60, rem: minutes * 60, endsAt: null };
}

export function timerLeft(t: Timer, now: number): number {
  return t.endsAt === null ? t.rem : Math.max(0, Math.ceil((t.endsAt - now) / 1000));
}

export function toggleTimer(t: Timer, now: number): Timer {
  if (t.endsAt !== null) return { ...t, rem: timerLeft(t, now), endsAt: null };
  const rem = t.rem > 0 ? t.rem : t.total;
  return { ...t, rem, endsAt: now + rem * 1000 };
}

export function setMinutes(t: Timer, minutes: number): Timer {
  return newTimer(t.id, Math.max(1, Math.min(180, Math.round(minutes) || 1)));
}

/** Lê os timers salvos; qualquer coisa inesperada volta para 5, 15 e 25 minutos. */
export function restoreTimers(raw: string | null): Timer[] {
  try {
    const list: unknown = JSON.parse(raw ?? "");
    const valid =
      Array.isArray(list) &&
      list.length === 3 &&
      list.every(
        (t) =>
          t &&
          typeof t.id === "string" &&
          Number.isFinite(t.total) &&
          Number.isFinite(t.rem) &&
          (t.endsAt === null || Number.isFinite(t.endsAt))
      );
    if (valid) return list as Timer[];
  } catch {
    // dado estragado: usa o padrão
  }
  return [newTimer("t1", 5), newTimer("t2", 15), newTimer("t3", 25)];
}

/** mm:ss, ou h:mm:ss a partir de uma hora. */
export function formatLeft(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const rest = `${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
  return h > 0 ? `${h}:${rest}` : rest;
}

export function sizeText(bytes: number): string {
  const mb = bytes / 1024 ** 2;
  if (mb >= 1024) return `${(mb / 1024).toFixed(1).replace(".", ",")} GB`;
  return `${Math.round(mb)} MB`;
}

export function totalFreedText(bytes: number): string {
  return bytes < 1024 ** 2 ? "Nada para apagar agora" : `${sizeText(bytes)} liberados`;
}

export const clockText = (ms: number) =>
  new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
