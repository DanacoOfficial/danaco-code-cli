// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wire (sektor SDK Danaco Code).
// Odpowiedzialność: moduł serializuje treść żądania wiadomości do postaci przesyłanej w protokole,
//   zachowując ustaloną, kanoniczną kolejność pól najwyższego poziomu.
// Zależności: typ MessageCreateParams z modułu typów.

import type { MessageCreateParams } from "./types.ts";

// Kolejność najwyższego poziomu wyznacza prefiks pamięci podręcznej: najpierw `tools`, potem `system`, na końcu `messages`.
/** Kanoniczna kolejność kluczy treści żądania w postaci serializowanej. */
const BODY_ORDER = [
  "model",
  "max_tokens",
  "tools",
  "system",
  "messages",
  "tool_choice",
  "thinking",
  "stop_sequences",
  "temperature",
  "top_p",
  "top_k",
  "metadata",
  "stream",
] as const;

// Kolejność kluczy w blokach; spoza listy alfabetycznie.
/** Kanoniczna kolejność kluczy bloków treści w postaci serializowanej. */
const BLOCK_ORDER = [
  "type",
  "role",
  "id",
  "name",
  "text",
  "thinking",
  "signature",
  "data",
  "source",
  "tool_use_id",
  "is_error",
  "input",
  "description",
  "input_schema",
  "content",
  "cache_control",
  "ttl",
  "scope",
  "budget_tokens",
  "disable_parallel_tool_use",
  "user_id",
  "media_type",
  "url",
] as const;

/** Dowolna wartość możliwa do zapisu w formacie JSON. */
type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

function rank(order: readonly string[], keyName: string): number {
  const index = order.indexOf(keyName);
  return index === -1 ? order.length : index;
}

function orderedKeys(value: Record<string, unknown>, order: readonly string[]): string[] {
  return Object.keys(value)
    .filter((keyName) => value[keyName] !== undefined)
    .sort((a, b) => rank(order, a) - rank(order, b) || (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Zwraca kopię wartości z kluczami obiektów ułożonymi w kanonicznej kolejności; tablice
 * przetwarza rekurencyjnie.
 */
function canonical(value: unknown, order: readonly string[]): JsonValue {
  if (value === null || typeof value !== "object") return value as JsonValue;
  if (Array.isArray(value)) return value.map((item) => canonical(item, BLOCK_ORDER));
  const record = value as Record<string, unknown>;
  const result: { [key: string]: JsonValue } = {};
  for (const keyName of orderedKeys(record, order)) result[keyName] = canonical(record[keyName], BLOCK_ORDER);
  return result;
}

// Bez pola betas — trafia do nagłówka.
/**
 * Buduje kanoniczną treść żądania z parametrów, pomijając pole `betas`, które jest przekazywane
 * w nagłówku.
 */
function wireBody(params: MessageCreateParams): Record<string, JsonValue> {
  const { betas: _betas, ...body } = params;
  return canonical(body, BODY_ORDER) as Record<string, JsonValue>;
}

/** Serializuje treść żądania do tekstu JSON w kanonicznej kolejności kluczy. */
function serializeBody(params: MessageCreateParams): string {
  return JSON.stringify(wireBody(params));
}

/** Koduje treść żądania jako bajty UTF-8. */
function encodeBody(params: MessageCreateParams): Uint8Array {
  return new TextEncoder().encode(serializeBody(params));
}

export type { JsonValue };
export { BODY_ORDER, BLOCK_ORDER, canonical, wireBody, serializeBody, encodeBody };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
