// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kanonicznej serializacji treści żądania. Odpowiada za stałą kolejność kluczy, pominięcie pól
// nieprzesyłanych w treści i identyczne bajty dla identycznych parametrów — warunek stabilnego prefiksu cache.

import type { MessageCreateParams } from "./types.ts";

// --- Kolejność kluczy treści żądania i kluczy bloków zagnieżdżonych ---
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

function canonical(value: unknown, order: readonly string[]): JsonValue {
  if (value === null || typeof value !== "object") return value as JsonValue;
  if (Array.isArray(value)) return value.map((item) => canonical(item, BLOCK_ORDER));
  const record = value as Record<string, unknown>;
  const result: { [key: string]: JsonValue } = {};
  for (const keyName of orderedKeys(record, order)) result[keyName] = canonical(record[keyName], BLOCK_ORDER);
  return result;
}

// --- Treść drutu: obiekt, napis JSON i bajty ---
function wireBody(params: MessageCreateParams): Record<string, JsonValue> {
  const { betas: _betas, ...body } = params;
  return canonical(body, BODY_ORDER) as Record<string, JsonValue>;
}

function serializeBody(params: MessageCreateParams): string {
  return JSON.stringify(wireBody(params));
}

function encodeBody(params: MessageCreateParams): Uint8Array {
  return new TextEncoder().encode(serializeBody(params));
}

export type { JsonValue };
export { BODY_ORDER, BLOCK_ORDER, canonical, wireBody, serializeBody, encodeBody };
