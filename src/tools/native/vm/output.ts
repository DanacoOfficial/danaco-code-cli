// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { createHash } from "node:crypto";
import { cleanOutput, formatDuration } from "../core/index.ts";
import type { ToolResult } from "../core/index.ts";
import { mergedOutput, TIMEOUT_CODE } from "./client.ts";
import type { ClientResult } from "./client.ts";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function isEmpty(value: Json | undefined): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === "object" && Object.keys(value).length === 0;
}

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

/** Zwięzły zapis odpowiedzi JSON klienta: wiersz na pole, pola puste pominięte, bez wcięć i cudzysłowów. */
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

/** Odpowiedź klienta jako JSON albo `undefined`, gdy wyjście nie jest dokumentem JSON. */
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
function statusLine(result: ClientResult): string {
  const label = result.timedOut || result.code === TIMEOUT_CODE ? "TIMEOUT" : result.code === 0 ? "OK" : "EXIT";
  return label + " " + result.code + " " + formatDuration(result.durationMs);
}

/** Wynik błędu klienta: wiersz stanu i oczyszczone wyjście. */
function failure(result: ClientResult): ToolResult {
  const body = mergedOutput(result);
  return { text: statusLine(result) + (body === "" ? "" : "\n" + body), isError: true, keep: "tail", exitCode: result.code, data: { exit_code: result.code } };
}

/** Wynik operacji klienta: błąd jako wiersz stanu z wyjściem, powodzenie jako zwięzły zapis odpowiedzi. */
function clientOutcome(result: ClientResult, fallback = "OK"): ToolResult {
  if (result.code !== 0) return failure(result);
  const json = parseJson(result.stdout);
  const warnings = cleanOutput(result.stderr);
  const text = json === undefined ? mergedOutput(result) : compact(json) + (warnings === "" ? "" : "\n" + warnings);
  return { text: text === "" ? fallback : text, data: { exit_code: 0, ...(isRecord(json) ? { response: json } : {}) } };
}

function shortHash(content: Uint8Array | string, length = 12): string {
  return createHash("sha256").update(content).digest("hex").slice(0, length);
}

function sizeText(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

export { isRecord, inline, compact, parseJson, statusLine, failure, clientOutcome, shortHash, sizeText };
export type { Json };
