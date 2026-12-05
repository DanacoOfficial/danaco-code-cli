// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/operator/common.ts
// Responsibility:   moduł udostępnia obszar magazynu sesji, właściwości schematu parametrów, odczyt i analizę plików sesji oraz funkcje formatujące liczby, kwoty i momenty.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułu node:fs.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, readFileSync } from "node:fs";
import { ToolError } from "../../core/index.ts";
import type { EnvSource, JsonSchemaProperty, ToolContext, ToolResult } from "../../core/index.ts";

/** To obszar programu w katalogu sesji: `$DANACO_SESSION/native/session`. */
const AREA = "session";
/** To przedrostek zmiennych środowiska konfigurujących programy sesji. */
const ENV_PREFIX = "DANACO_CODE_CLI_TOOLS_SESSION_";

/** To właściwość schematu: format wyniku, tekstowy albo JSON. */
const FORMAT_PROPERTY: JsonSchemaProperty = {
  type: "string",
  enum: ["text", "json"],
  description: "Postać wyniku: text (zwięzłe wiersze) albo json (dane strukturalne). Domyślnie text.",
};

/** Właściwość schematu: początek przedziału czasu, od którego wynik jest zestawiany. */
const SINCE_PROPERTY: JsonSchemaProperty = {
  type: "string",
  minLength: 1,
  maxLength: 40,
  description: "Początek okresu: czas ISO 8601 albo liczba minut wstecz z przyrostkiem m (np. 30m). Domyślnie początek sesji.",
};

/** Właściwość schematu: koniec przedziału czasu, do którego wynik jest zestawiany. */
const UNTIL_PROPERTY: JsonSchemaProperty = {
  type: "string",
  minLength: 1,
  maxLength: 40,
  description: "Koniec okresu: czas ISO 8601 albo liczba minut wstecz z przyrostkiem m. Domyślnie chwila bieżąca.",
};

/** Czyta plik z katalogu sesji; brak pliku daje pusty tekst. */
function readSessionFile(context: ToolContext, ...segments: string[]): string {
  const path = context.session.path(...segments);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

/** Rozkłada plik JSONL na obiekty; wiersze nieczytelne i niebędące obiektami są pomijane. */
function parseJsonLines(text: string): Record<string, unknown>[] {
  return text.split("\n").flatMap((line) => {
    if (line.trim() === "") return [];
    try {
      const value: unknown = JSON.parse(line);
      return isRecord(value) ? [value] : [];
    } catch {
      return [];
    }
  });
}

/**
 * Rozstrzyga, czy wartość jest zwykłym obiektem, a więc ani tablicą, ani wartością `null`.
 *
 * @param value Sprawdzana wartość.
 * @returns `true`, gdy wartość jest obiektem o dowolnych kluczach.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Zwraca wartość, jeżeli jest tekstem.
 *
 * @param value Dowolna wartość.
 * @param fallback Wartość zastępcza.
 * @returns Tekst albo wartość zastępcza.
 */
function textOf(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

/**
 * Zwraca wartość, jeżeli jest liczbą skończoną.
 *
 * @param value Dowolna wartość.
 * @param fallback Wartość zastępcza.
 * @returns Liczba albo wartość zastępcza.
 */
function numberOf(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Zamienia parametr czasu (ISO 8601 albo `Nm`) na milisekundy epoki; brak wartości daje `fallback`. */
function parseMoment(value: unknown, name: string, now: number, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  const text = String(value).trim();
  const relative = /^(\d+(?:\.\d+)?)m$/.exec(text);
  if (relative !== null) return now - Number(relative[1]) * 60_000;
  const parsed = Date.parse(text);
  if (Number.isNaN(parsed)) throw new ToolError("invalid_argument", "Parametr " + name + " nie jest czasem ISO 8601 ani liczbą minut z przyrostkiem m.", "Przykład: 2026-11-19T10:00:00Z albo 30m.");
  return parsed;
}

/** Liczba z ustawienia programu `DANACO_TOOLS_SESSION_<NAZWA>`; wartość niepoprawna daje `fallback`. */
function settingNumber(env: EnvSource, name: string, fallback: number, minimum = 0): number {
  const raw = (env[ENV_PREFIX + name] ?? "").trim();
  if (raw === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= minimum ? value : fallback;
}

/** Obiekt JSON z ustawienia programu; brak albo treść niepoprawna daje `null` i wpis w `problems`. */
function settingObject(env: EnvSource, name: string, problems: string[]): Record<string, unknown> | null {
  const raw = (env[ENV_PREFIX + name] ?? "").trim();
  if (raw === "") return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (isRecord(value)) return value;
  } catch {
    problems.push("ustawienie " + ENV_PREFIX + name + " nie jest poprawnym JSON");
    return null;
  }
  problems.push("ustawienie " + ENV_PREFIX + name + " nie jest obiektem JSON");
  return null;
}

/** To kwota w USD: cztery miejsca poniżej jednego dolara, dwa powyżej. */
function usd(value: number): string {
  const absolute = Math.abs(value);
  return (value < 0 ? "-$" : "$") + (absolute >= 1 || absolute === 0 ? absolute.toFixed(2) : absolute.toFixed(4));
}

/** To liczba w zapisie skróconym: 950, 12.3k, 4.5M. */
function compact(value: number): string {
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000) return (value / 1_000_000).toFixed(1) + "M";
  if (absolute >= 10_000) return (value / 1000).toFixed(1) + "k";
  return String(Math.round(value));
}

/**
 * Zapisuje część całości jako udział procentowy z jednym miejscem po przecinku.
 *
 * @param part Część.
 * @param whole Całość.
 * @returns Udział w procentach; „0%” dla całości nieprzekraczającej zera.
 */
function percent(part: number, whole: number): string {
  return whole <= 0 ? "0%" : ((part / whole) * 100).toFixed(1) + "%";
}

/** Składa wynik w wybranej postaci; pełne dane trafiają do pola `data`, a tekst JSON może być ich skrótem `brief`. */
function render(input: Record<string, unknown>, lines: string[], data: unknown, brief: unknown = data): ToolResult {
  if (input["format"] === "json") return { text: JSON.stringify(brief), data };
  return { text: lines.filter((line) => line !== "").join("\n"), data };
}

/** Pobiera opcjonalną usługę innego programu; brak podłączenia daje `null` zamiast błędu. */
function optionalService<T>(context: ToolContext, name: string): T | null {
  try {
    return context.service<T>(name);
  } catch (failure) {
    if (failure instanceof ToolError && failure.code === "service_missing") return null;
    throw failure;
  }
}

export { AREA, ENV_PREFIX, FORMAT_PROPERTY, SINCE_PROPERTY, UNTIL_PROPERTY, readSessionFile, parseJsonLines, isRecord, textOf, numberOf, parseMoment, settingNumber, settingObject, usd, compact, percent, render, optionalService };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
