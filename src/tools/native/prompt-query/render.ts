// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { isoStamp } from "../core/index.ts";
import { OPERATOR_ORIGIN } from "./model.ts";
import type { PromptItem, QueueState, Scope } from "./model.ts";

const PREVIEW_WIDTH = 80;

const STATE_LABELS: Readonly<Record<PromptItem["state"], string>> = { pending: "oczekuje", released: "wydana", skipped: "pominięta", removed: "usunięta" };

/** Treść w jednym wierszu, skrócona do podanej szerokości. */
function preview(content: string, width = PREVIEW_WIDTH): string {
  const flat = content.replace(/\s+/g, " ").trim();
  return flat.length <= width ? flat : flat.slice(0, width - 1) + "…";
}

function stamp(at: number | null): string {
  return at === null ? "—" : isoStamp(at);
}

function numberOf(state: QueueState, item: PromptItem): number | null {
  const index = state.pending.indexOf(item);
  return index < 0 ? null : index + 1;
}

function releasing(state: QueueState): string {
  return state.paused ? "wydawanie wstrzymane" : "wydawanie aktywne";
}

/** Oznaczenie pozycji, której treści nie napisał Operator; pozycja Operatora nie ma oznaczenia. */
function authorMark(item: PromptItem): string {
  return item.origin === OPERATOR_ORIGIN ? "" : "[" + item.origin + "] ";
}

/** Wykaz numerowany kolejki: numer kolejny, stały identyfikator i początek treści. */
function queueLines(state: QueueState): string[] {
  if (state.pending.length === 0) return ["Kolejka: pusta, " + releasing(state)];
  const width = String(state.pending.length).length;
  const rows = state.pending.map((item, index) => String(index + 1).padStart(width) + ". " + item.id + "  " + authorMark(item) + preview(item.content));
  return ["Kolejka: " + state.pending.length + ", " + releasing(state), ...rows];
}

function closing(item: PromptItem): string {
  if (item.state !== "released") return STATE_LABELS[item.state] + " " + stamp(item.closed_at);
  const delivery = item.delivered_at === null ? ", bez potwierdzenia doręczenia" : "";
  return "wydana " + stamp(item.closed_at) + " po turze " + String(item.released_turn) + delivery;
}

/** Historia od najnowszego wpisu: stan, chwila, tura wydania i początek treści. */
function historyLines(state: QueueState): string[] {
  if (state.history.length === 0) return ["Historia: pusta"];
  const rows = [...state.history].reverse().map((item) => item.id + "  " + closing(item) + "  " + authorMark(item) + preview(item.content));
  return ["Historia: " + state.history.length, ...rows];
}

function listText(state: QueueState, scope: Scope): string {
  const lines: string[] = [];
  if (scope !== "history") lines.push(...queueLines(state));
  if (scope !== "queue") lines.push(...historyLines(state));
  return lines.join("\n");
}

/** Pełny opis pozycji: metadane w pierwszych wierszach, po nich dosłowna treść. */
function itemText(item: PromptItem, number: number | null): string {
  const head = [item.id + (number === null ? "" : " nr " + number) + ": " + (item.state === "pending" ? "oczekuje" : closing(item)), "dodano " + stamp(item.added_at)];
  if (item.updated_at !== null) head.push("zmieniono " + stamp(item.updated_at));
  if (item.origin !== OPERATOR_ORIGIN) head.push("pochodzenie: koordynator " + item.origin);
  if (item.source !== null) head.push("wstawiono ponownie z " + item.source);
  return head.join("; ") + "\n" + item.content;
}

/** Wskazania pozycji po zmianie: identyfikator i bieżący numer kolejny. */
function placed(state: QueueState, items: readonly PromptItem[]): string {
  return items
    .map((item) => {
      const number = numberOf(state, item);
      return item.id + (number === null ? "" : " nr " + number);
    })
    .join(", ");
}

/** Wiersz skutku zmiany i wykaz kolejki po zmianie. */
function changeText(verb: string, state: QueueState, items: readonly PromptItem[]): string {
  const head = items.length === 0 ? verb : verb + ": " + placed(state, items);
  return [head, ...queueLines(state)].join("\n");
}

function countText(pending: number, paused: boolean): string {
  return "oczekujące: " + pending + (paused ? ", wydawanie wstrzymane" : ", wydawanie aktywne");
}

export { authorMark, preview, stamp, numberOf, queueLines, historyLines, listText, itemText, placed, changeText, countText };
