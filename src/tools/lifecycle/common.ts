// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
//
// Moduł: lifecycle/common
// Odpowiedzialność: Moduł udostępnia wspólne mechanizmy narzędzi cyklu życia rozmowy, czyli
//   rozwiązywanie limitu długości tekstu z konfiguracji DANACO_*, normalizację pól tekstowych
//   i list oraz budowę widoków dla operatora.
// Zależności: moduł view, moduł config oraz kontrakt narzędzia (moduł tool).
// Autor: Danaco Official — Danaco Agent
// Wersja: 1.0.0
// Licencja: Własnościowa, Danaco Official.

import { keyValue, panel } from "../../view/index.ts";
import type { KeyValueEntry, ViewNode } from "../../view/index.ts";
import { envBoolean } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { ToolError } from "../tool.ts";

/** Nazwa zmiennej konfiguracji określającej maksymalną długość pojedynczego pola tekstowego. */
const LIFECYCLE_TEXT_LIMIT_ENV = "DANACO_LIFECYCLE_TEXT_LIMIT";

/** Nazwa zmiennej konfiguracji zezwalającej narzędziu EndConversation na zakończenie rozmowy. */
const LIFECYCLE_END_ENABLE_ENV = "DANACO_LIFECYCLE_END_ENABLE";

/** Domyślna maksymalna długość pojedynczego pola tekstowego, wyrażona w znakach. */
const DEFAULT_TEXT_LIMIT = 2000;

/** Najmniejsza dopuszczalna wartość limitu długości pola tekstowego. */
const MIN_TEXT_LIMIT = 1;

/** Największa dopuszczalna wartość limitu długości pola tekstowego; stanowi też granicę schematów wejścia. */
const MAX_TEXT_LIMIT = 20000;

/** Maksymalna liczba elementów w jednym polu będącym listą. */
const MAX_LIST_ITEMS = 32;

/**
 * Rozwiązuje limit długości pola tekstowego na podstawie zmiennej DANACO_LIFECYCLE_TEXT_LIMIT.
 * Wartość nieustawiona, niebędąca liczbą całkowitą albo spoza zakresu dopuszczalnego skutkuje
 * zastosowaniem wartości domyślnej.
 *
 * @param env Mapa zmiennych środowiskowych, z której odczytywany jest limit.
 * @returns Maksymalna liczba znaków pojedynczego pola tekstowego.
 */
function resolveTextLimit(env: EnvSource): number {
  const raw = env[LIFECYCLE_TEXT_LIMIT_ENV];
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return DEFAULT_TEXT_LIMIT;
  const parsed = Number(raw.trim());
  return parsed >= MIN_TEXT_LIMIT && parsed <= MAX_TEXT_LIMIT ? parsed : DEFAULT_TEXT_LIMIT;
}

/**
 * Rozstrzyga, czy narzędzie EndConversation może zakończyć rozmowę, na podstawie zmiennej
 * DANACO_LIFECYCLE_END_ENABLE. Wartość nieustawiona albo nierozpoznana oznacza zgodę na zakończenie.
 *
 * @param env Mapa zmiennych środowiskowych, z której odczytywane jest ustawienie.
 * @returns `true`, gdy zakończenie rozmowy jest dozwolone.
 */
function resolveEndEnabled(env: EnvSource): boolean {
  return envBoolean(env, LIFECYCLE_END_ENABLE_ENV, true);
}

/**
 * Odczytuje wymagane pole tekstowe, usuwa otaczające białe znaki i sprawdza limit długości.
 *
 * @param input Zwalidowane wejście narzędzia.
 * @param field Nazwa pola.
 * @param limit Maksymalna liczba znaków pola.
 * @returns Przycięty, niepusty tekst pola.
 * @throws ToolError z kodem invalid_argument, gdy pole jest puste, nie jest tekstem albo przekracza limit.
 */
function requiredText(input: Record<string, unknown>, field: string, limit: number): string {
  const value = input[field];
  if (typeof value !== "string" || value.trim() === "") throw new ToolError("invalid_argument", field + " must be a non-empty string.");
  return checkedLength(value.trim(), field, limit);
}

/**
 * Odczytuje opcjonalne pole tekstowe i sprawdza limit długości.
 *
 * @param input Zwalidowane wejście narzędzia.
 * @param field Nazwa pola.
 * @param limit Maksymalna liczba znaków pola.
 * @returns Przycięty tekst pola albo undefined, gdy pole jest nieobecne lub puste.
 * @throws ToolError z kodem invalid_argument, gdy pole nie jest tekstem albo przekracza limit.
 */
function optionalText(input: Record<string, unknown>, field: string, limit: number): string | undefined {
  const value = input[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new ToolError("invalid_argument", field + " must be a string.");
  const trimmed = value.trim();
  return trimmed === "" ? undefined : checkedLength(trimmed, field, limit);
}

/**
 * Odczytuje opcjonalne pole będące listą tekstów; pomija elementy puste.
 *
 * @param input Zwalidowane wejście narzędzia.
 * @param field Nazwa pola.
 * @param limit Maksymalna liczba znaków pojedynczego elementu.
 * @returns Lista przyciętych, niepustych tekstów; pusta lista, gdy pole jest nieobecne.
 * @throws ToolError z kodem invalid_argument, gdy pole nie jest tablicą tekstów, ma zbyt wiele elementów
 *   albo element przekracza limit.
 */
function textList(input: Record<string, unknown>, field: string, limit: number): string[] {
  const value = input[field];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ToolError("invalid_argument", field + " must be an array.");
  if (value.length > MAX_LIST_ITEMS) throw new ToolError("invalid_argument", field + " must have at most " + MAX_LIST_ITEMS + " items.");
  const items: string[] = [];
  value.forEach((item, index) => {
    if (typeof item !== "string") throw new ToolError("invalid_argument", field + "[" + index + "] must be a string.");
    const trimmed = item.trim();
    if (trimmed !== "") items.push(checkedLength(trimmed, field + "[" + index + "]", limit));
  });
  return items;
}

/** Zwraca tekst, jeżeli mieści się w limicie; w przeciwnym razie zgłasza błąd argumentu. */
function checkedLength(text: string, label: string, limit: number): string {
  if (text.length > limit) throw new ToolError("invalid_argument", label + " must have at most " + limit + " characters.");
  return text;
}

/**
 * Buduje widok panelu z tytułem i listą par klucz–wartość.
 *
 * @param title Tytuł panelu.
 * @param entries Pary prezentowane w panelu; pary o pustej wartości są pomijane.
 * @returns Węzeł widoku do umieszczenia w modelu widoku wyniku narzędzia.
 */
function entriesView(title: string, entries: readonly KeyValueEntry[]): ViewNode {
  const present = entries.filter((entry) => entry.value !== "");
  return { ...panel(title), children: [keyValue([...present])] };
}

/**
 * Zapisuje listę jako tekst wypunktowany do prezentacji w widoku i w tekście zapasowym.
 *
 * @param items Elementy listy.
 * @returns Elementy poprzedzone myślnikiem, połączone znakiem nowego wiersza; pusty tekst dla pustej listy.
 */
function bulletList(items: readonly string[]): string {
  return items.map((item) => "- " + item).join("\n");
}

export {
  DEFAULT_TEXT_LIMIT,
  LIFECYCLE_END_ENABLE_ENV,
  LIFECYCLE_TEXT_LIMIT_ENV,
  MAX_LIST_ITEMS,
  MAX_TEXT_LIMIT,
  MIN_TEXT_LIMIT,
  bulletList,
  entriesView,
  optionalText,
  requiredText,
  resolveEndEnabled,
  resolveTextLimit,
  textList,
};

// Copyright (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; kopiowanie, modyfikowanie i redystrybucja wymagają pisemnej zgody Danaco Official.
// Wsparcie: support@danaco-group.pl
// Koniec pliku: lifecycle/common
