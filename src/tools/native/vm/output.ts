// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: formatowanie wyników operacji maszyn wirtualnych.
// Odpowiedzialność: moduł przekształca wynik wykonania maszyny w zwięzły zapis tekstowy, zapisuje
// wartości JSON w jednym wierszu lub w zapisie wielowierszowym, rozpoznaje dokument JSON w wyjściu,
// buduje wiersz stanu operacji oraz składa wynik narzędzia dla powodzenia i dla błędu.
// Zależności: moduł korzysta z funkcji skrótu środowiska wykonawczego, z funkcji cleanOutput oraz
// formatDuration i typu ToolResult rdzenia narzędzi, a także z typu VmResult i funkcji scalania wyjścia.

import { createHash } from "node:crypto";
import { cleanOutput, formatDuration } from "../core/index.ts";
import type { ToolResult } from "../core/index.ts";
import { mergedOutput } from "./backend.ts";
import type { VmResult } from "./backend.ts";

/** Wartość JSON: null, wartość logiczna, liczba, tekst, lista wartości JSON albo obiekt o wartościach JSON. */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function isEmpty(value: Json | undefined): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === "object" && Object.keys(value).length === 0;
}

/**
 * Sprawdza, czy wartość jest obiektem JSON o kluczach tekstowych.
 *
 * @param value Wartość do sprawdzenia.
 * @returns Prawda, gdy wartość jest obiektem różnym od `null` i niebędącym listą.
 */
function isRecord(value: unknown): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Wartość w jednym wierszu: obiekt jako `{a=1, b=2}`, lista przez przecinki. */
function inline(value: Json): string {
  if (Array.isArray(value)) return value.map(inline).join(", ");
  if (isRecord(value)) {
    const pairs = Object.entries(value).filter(([, item]) => !isEmpty(item));
    return "{" + pairs.map(([key, item]) => key + "=" + inline(item)).join(", ") + "}";
  }
  return String(value);
}

function listLines(key: string, items: Json[]): string[] {
  if (!items.some(isRecord)) return [key + ": " + inline(items)];
  return [key + " (" + items.length + "):", ...items.map((item) => "- " + inline(item).replace(/^\{|\}$/g, ""))];
}

/** Zwięzły zapis odpowiedzi JSON: wiersz na pole, pola puste pominięte, bez wcięć i cudzysłowów. */
function compact(value: Json): string {
  if (Array.isArray(value)) return value.length === 0 ? "" : listLines("pozycje", value).join("\n");
  if (!isRecord(value)) return String(value ?? "");
  const lines: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    if (isEmpty(item)) continue;
    if (Array.isArray(item)) lines.push(...listLines(key, item));
    else lines.push(key + ": " + inline(item));
  }
  return lines.join("\n");
}

/** Odpowiedź jako JSON albo `undefined`, gdy wyjście nie jest dokumentem JSON. */
function parseJson(text: string): Json | undefined {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  try {
    return JSON.parse(trimmed) as Json;
  } catch {
    return undefined;
  }
}

/** Wiersz stanu jak w narzędziach terminala: `OK 0 1.2s`, `EXIT 3 0.4s` albo `TIMEOUT 124 60s`. */
function statusLine(result: VmResult): string {
  const label = result.timedOut ? "TIMEOUT" : result.code === 0 ? "OK" : "EXIT";
  return label + " " + result.code + " " + formatDuration(result.durationMs);
}

/** Wynik błędu operacji: wiersz stanu i oczyszczone wyjście. */
function failure(result: VmResult): ToolResult {
  const body = mergedOutput(result);
  return { text: statusLine(result) + (body === "" ? "" : "\n" + body), isError: true, keep: "tail", exitCode: result.code, data: { exit_code: result.code } };
}

/** Wynik operacji: błąd jako wiersz stanu z wyjściem, powodzenie jako zwięzły zapis odpowiedzi. */
function operationOutcome(result: VmResult, fallback = "OK"): ToolResult {
  if (result.code !== 0) return failure(result);
  const json = parseJson(result.stdout);
  const warnings = cleanOutput(result.stderr);
  const text = json === undefined ? mergedOutput(result) : compact(json) + (warnings === "" ? "" : "\n" + warnings);
  return { text: text === "" ? fallback : text, data: { exit_code: 0, ...(isRecord(json) ? { response: json } : {}) } };
}

/**
 * Oblicza skrócony skrót SHA-256 treści.
 *
 * @param content Treść binarna albo tekstowa.
 * @param length Liczba znaków szesnastkowych wyniku; wartość domyślna wynosi 12.
 * @returns Początkowy fragment skrótu SHA-256 zapisany szesnastkowo.
 */
function shortHash(content: Uint8Array | string, length = 12): string {
  return createHash("sha256").update(content).digest("hex").slice(0, length);
}

/**
 * Zapisuje rozmiar w bajtach jako tekst z jednostką.
 *
 * @param bytes Rozmiar w bajtach.
 * @returns Rozmiar wyrażony w bajtach, kilobajtach albo megabajtach zależnie od rzędu wielkości.
 */
function sizeText(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

export { isRecord, inline, compact, parseJson, statusLine, failure, operationOutcome, shortHash, sizeText };
export type { Json };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
