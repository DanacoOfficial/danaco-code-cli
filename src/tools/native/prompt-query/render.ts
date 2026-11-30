// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: prompt-query/render (prezentacja tekstowa kolejki).
// Odpowiedzialność: moduł buduje tekstowe przedstawienia stanu kolejki promptów: wykaz numerowany, historię,
//   opis pojedynczej pozycji oraz wiersze skutku zmiany, wspólne dla narzędzia i interfejsu
//   wiersza poleceń.
// Zależności: moduł rdzenia narzędzi (znacznik czasu) oraz moduł modelu kolejki.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { isoStamp } from "../core/index.ts";
import { OPERATOR_ORIGIN } from "./model.ts";
import type { PromptItem, QueueState, Scope } from "./model.ts";

/**
 * Domyślna szerokość podglądu treści pozycji w znakach.
 */
const PREVIEW_WIDTH = 80;

/**
 * Polskie nazwy stanów pozycji używane w wykazach.
 */
const STATE_LABELS: Readonly<Record<PromptItem["state"], string>> = { pending: "oczekuje", released: "wydana", skipped: "pominięta", removed: "usunięta" };

/**
 * Skraca treść do jednego wiersza o podanej szerokości.
 *
 * @param content treść pozycji.
 * @param width największa liczba znaków wyniku.
 * @returns Treść w jednym wierszu, zakończona wielokropkiem po skróceniu.
 */
function preview(content: string, width = PREVIEW_WIDTH): string {
  const flat = content.replace(/\s+/g, " ").trim();
  return flat.length <= width ? flat : flat.slice(0, width - 1) + "…";
}

/**
 * Zapisuje chwilę jako znacznik czasu albo kreskę, gdy chwila nie jest ustalona.
 *
 * @param at chwila w milisekundach albo null.
 * @returns Tekst znacznika czasu.
 */
function stamp(at: number | null): string {
  return at === null ? "—" : isoStamp(at);
}

/**
 * Wyznacza numer kolejny pozycji oczekującej.
 *
 * @param state stan kolejki.
 * @param item pozycja.
 * @returns Numer liczony od 1 albo null, gdy pozycja nie oczekuje.
 */
function numberOf(state: QueueState, item: PromptItem): number | null {
  const index = state.pending.indexOf(item);
  return index < 0 ? null : index + 1;
}

function releasing(state: QueueState): string {
  return state.paused ? "wydawanie wstrzymane" : "wydawanie aktywne";
}

/**
 * Zwraca oznaczenie pozycji, której treści nie napisał Operator; pozycja Operatora nie ma
 * oznaczenia.
 *
 * @param item pozycja kolejki.
 * @returns Oznaczenie w nawiasach kwadratowych albo pusty tekst.
 */
function authorMark(item: PromptItem): string {
  return item.origin === OPERATOR_ORIGIN ? "" : "[" + item.origin + "] ";
}

/**
 * Buduje numerowany wykaz kolejki: numer kolejny, stały identyfikator i początek treści.
 *
 * @param state stan kolejki.
 * @returns Wiersze wykazu.
 */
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

/**
 * Buduje wykaz historii od najnowszego wpisu: stan, chwila, tura wydania i początek treści.
 *
 * @param state stan kolejki.
 * @returns Wiersze historii.
 */
function historyLines(state: QueueState): string[] {
  if (state.history.length === 0) return ["Historia: pusta"];
  const rows = [...state.history].reverse().map((item) => item.id + "  " + closing(item) + "  " + authorMark(item) + preview(item.content));
  return ["Historia: " + state.history.length, ...rows];
}

/**
 * Składa wykaz kolejki i historii zgodnie z zakresem.
 *
 * @param state stan kolejki.
 * @param scope zakres: kolejka, historia albo oba.
 * @returns Tekst wykazu.
 */
function listText(state: QueueState, scope: Scope): string {
  const lines: string[] = [];
  if (scope !== "history") lines.push(...queueLines(state));
  if (scope !== "queue") lines.push(...historyLines(state));
  return lines.join("\n");
}

/**
 * Buduje pełny opis pozycji: metadane w pierwszym wierszu, po nich dosłowna treść.
 *
 * @param item pozycja.
 * @param number numer kolejny albo null.
 * @returns Tekst opisu pozycji.
 */
function itemText(item: PromptItem, number: number | null): string {
  const head = [item.id + (number === null ? "" : " nr " + number) + ": " + (item.state === "pending" ? "oczekuje" : closing(item)), "dodano " + stamp(item.added_at)];
  if (item.updated_at !== null) head.push("zmieniono " + stamp(item.updated_at));
  if (item.origin !== OPERATOR_ORIGIN) head.push("pochodzenie: koordynator " + item.origin);
  if (item.source !== null) head.push("wstawiono ponownie z " + item.source);
  return head.join("; ") + "\n" + item.content;
}

/**
 * Wskazuje pozycje po zmianie jako identyfikatory z bieżącymi numerami kolejnymi.
 *
 * @param state stan kolejki.
 * @param items pozycje objęte zmianą.
 * @returns Lista rozdzielona przecinkami.
 */
function placed(state: QueueState, items: readonly PromptItem[]): string {
  return items
    .map((item) => {
      const number = numberOf(state, item);
      return item.id + (number === null ? "" : " nr " + number);
    })
    .join(", ");
}

/**
 * Buduje wiersz skutku zmiany oraz wykaz kolejki po zmianie.
 *
 * @param verb opis wykonanej czynności.
 * @param state stan po zmianie.
 * @param items pozycje objęte zmianą.
 * @returns Tekst odpowiedzi.
 */
function changeText(verb: string, state: QueueState, items: readonly PromptItem[]): string {
  const head = items.length === 0 ? verb : verb + ": " + placed(state, items);
  return [head, ...queueLines(state)].join("\n");
}

/**
 * Buduje jednowierszowy opis liczby pozycji oczekujących i stanu wydawania.
 *
 * @param pending liczba pozycji oczekujących.
 * @param paused znacznik wstrzymania.
 * @returns Tekst opisu.
 */
function countText(pending: number, paused: boolean): string {
  return "oczekujące: " + pending + (paused ? ", wydawanie wstrzymane" : ", wydawanie aktywne");
}

export { authorMark, preview, stamp, numberOf, queueLines, historyLines, listText, itemText, placed, changeText, countText };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
