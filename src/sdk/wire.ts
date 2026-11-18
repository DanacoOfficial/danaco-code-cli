// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kanonicznej serializacji treści żądania. Odpowiada za stałą kolejność kluczy,
// pominięcie pól nieprzesyłanych w treści i identyczne bajty dla identycznych parametrów —
// warunek stabilnego prefiksu cache.

import type { MessageCreateParams } from "./types.ts";

// --- Kolejność kluczy treści żądania i kluczy bloków zagnieżdżonych ---
/** Kolejność kluczy najwyższego poziomu treści żądania. */
const BODY_ORDER = [
  "model",
  "max_tokens",
  "messages",
  "system",
  "tools",
  "tool_choice",
  "thinking",
  "stop_sequences",
  "temperature",
  "top_p",
  "top_k",
  "metadata",
  "stream",
] as const;

/** Kolejność kluczy w blokach i obiektach zagnieżdżonych; klucze spoza listy idą alfabetycznie. */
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

// --- Porządkowanie rekurencyjne wartości według zadanej kolejności ---
/** Wartość JSON: prymityw, tablica albo obiekt o kluczach tekstowych. */
type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** Pozycja klucza w zadanej kolejności; klucz spoza listy dostaje pozycję za ostatnim. */
function rank(order: readonly string[], keyName: string): number {
  const index = order.indexOf(keyName);
  return index === -1 ? order.length : index;
}

/**
 * Klucze obiektu bez wartości `undefined`, ułożone według kolejności, a przy remisie alfabetycznie.
 */
function orderedKeys(value: Record<string, unknown>, order: readonly string[]): string[] {
  return Object.keys(value)
    .filter((keyName) => value[keyName] !== undefined)
    .sort((a, b) => rank(order, a) - rank(order, b) || (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Zwraca wartość z kluczami w kolejności kanonicznej: obiekt najwyższego poziomu według podanej
 * kolejności, obiekty zagnieżdżone i elementy tablic według kolejności bloków.
 */
function canonical(value: unknown, order: readonly string[]): JsonValue {
  if (value === null || typeof value !== "object") return value as JsonValue;
  if (Array.isArray(value)) return value.map((item) => canonical(item, BLOCK_ORDER));
  const record = value as Record<string, unknown>;
  const result: { [key: string]: JsonValue } = {};
  for (const keyName of orderedKeys(record, order)) result[keyName] = canonical(record[keyName], BLOCK_ORDER);
  return result;
}

// --- Treść drutu: obiekt, napis JSON i bajty ---
/** Treść żądania jako obiekt kanoniczny, bez pola `betas` (ono trafia do nagłówka). */
function wireBody(params: MessageCreateParams): Record<string, JsonValue> {
  const { betas: _betas, ...body } = params;
  return canonical(body, BODY_ORDER) as Record<string, JsonValue>;
}

/** Treść żądania jako napis JSON bez odstępów. */
function serializeBody(params: MessageCreateParams): string {
  return JSON.stringify(wireBody(params));
}

/** Treść żądania jako bajty UTF-8. */
function encodeBody(params: MessageCreateParams): Uint8Array {
  return new TextEncoder().encode(serializeBody(params));
}

export type { JsonValue };
export { BODY_ORDER, BLOCK_ORDER, canonical, wireBody, serializeBody, encodeBody };
