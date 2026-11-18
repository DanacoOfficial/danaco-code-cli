// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Odczyt nazwy modelu, parametrów żądania i błędu dostawcy do dziennika oraz alias modeli
// (zamiana przedrostka nazwy modelu w żądaniu i w odpowiedzi).

import { dumpedLength, formatValue } from "./json-format.ts";

function parseBody(body: Uint8Array | string): unknown {
  try {
    const text = typeof body === "string" ? body : new TextDecoder("utf-8", { fatal: true }).decode(body);
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function codePoints(text: string): number {
  return Array.from(text).length;
}

function requestModel(body: Uint8Array | string): string {
  const data = parseBody(body);
  const name = isRecord(data) ? data["model"] : undefined;
  return typeof name === "string" && codePoints(name) <= 80 ? name : "-";
}

function toolsCount(tools: unknown): number {
  if (Array.isArray(tools) || typeof tools === "string") return tools.length;
  if (isRecord(tools)) return Object.keys(tools).length;
  return 0;
}

/**
 * Zwraca parametry żądania do wpisu o odrzuceniu, bez treści żądania: `max_tokens`, `thinking`,
 * `stream`, liczbę narzędzi, rozmiar pola `system` i liczbę wiadomości.
 */
function requestShape(body: Uint8Array | string): string {
  const data = parseBody(body);
  if (!isRecord(data)) return "params=?";
  const thinkingRaw = data["thinking"];
  const thinking = isRecord(thinkingRaw) ? thinkingRaw["type"] : thinkingRaw;
  const system = data["system"];
  const messages = data["messages"];
  const systemSize = system === undefined || system === null ? 0 : dumpedLength(system);
  const messageCount = Array.isArray(messages) ? String(messages.length) : "?";
  return (
    `params=[max_tokens=${formatValue(data["max_tokens"])}, thinking=${formatValue(thinking)}, ` +
    `stream=${formatValue(data["stream"])}, tools=${toolsCount(data["tools"])}, ` +
    `system=${systemSize}, messages=${messageCount}]`
  );
}

/** Zastępuje znaki spoza drukowalnego ASCII znakiem `?` i obcina otaczające spacje. */
function cleanAscii(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    out += code >= 32 && code < 127 ? char : "?";
  }
  return out.trim();
}

function firstPoints(text: string, limit: number): string {
  return Array.from(text).slice(0, limit).join("");
}

/** Zwraca pola `error.type` (do 40 znaków) i `error.message` (do 200) w drukowalnym ASCII. */
function providerError(body: Uint8Array | string): [type: string, message: string] {
  const data = parseBody(body);
  if (!isRecord(data)) return ["", ""];
  const error = "error" in data ? data["error"] : {};
  if (!isRecord(error)) return ["", ""];
  const kind = "type" in error ? formatValue(error["type"]) : "";
  const message = "message" in error ? formatValue(error["message"]) : "";
  return [cleanAscii(firstPoints(kind, 40)), cleanAscii(firstPoints(message, 200))];
}

/** Zwraca typ i komunikat błędu dostawcy do wpisu dziennika albo pusty tekst. */
function errorBodySummary(body: Uint8Array | string): string {
  const [kind, message] = providerError(body);
  const text = `${kind}: ${message}`.replace(/^[: ]+|[: ]+$/g, "");
  return text ? `, provider error: ${text}` : "";
}

function organizationDenial(errorType: string, errorMessage: string): boolean {
  return errorType === "permission_error" && errorMessage.toLowerCase().includes("organization");
}

/**
 * Zwraca treść żądania z przedrostkiem nazwy modelu klienta zamienionym na przedrostek
 * dostawcy; treść bez takiej nazwy wraca bez zmian. Treść jest serializowana ponownie w postaci
 * zwartej (bez spacji).
 */
function aliasRequestModel(body: Uint8Array, clientPrefix: string, upstreamPrefix: string): Uint8Array {
  const data = parseBody(body);
  const model = isRecord(data) ? data["model"] : undefined;
  if (!isRecord(data) || typeof model !== "string" || !model.startsWith(clientPrefix)) return body;
  data["model"] = upstreamPrefix + model.slice(clientPrefix.length);
  return new TextEncoder().encode(JSON.stringify(data));
}

/** Zwraca wyrażenie rozpoznające nazwę modelu albo identyfikator z przedrostkiem dostawcy. */
function aliasResponsePattern(upstreamPrefix: string): RegExp {
  const prefix = Buffer.from(upstreamPrefix, "utf8")
    .toString("latin1")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp('("(?:model|id)"[ \\t\\n\\r\\f\\v]*:[ \\t\\n\\r\\f\\v]*")' + prefix, "g");
}

function aliasResponse(data: Uint8Array, pattern: RegExp, clientPrefix: string): Uint8Array {
  const replacement = Buffer.from(clientPrefix, "utf8").toString("latin1");
  const text = Buffer.from(data).toString("latin1");
  return Buffer.from(text.replace(pattern, (_match, head: string) => head + replacement), "latin1");
}

export {
  aliasRequestModel,
  aliasResponse,
  aliasResponsePattern,
  errorBodySummary,
  organizationDenial,
  providerError,
  requestModel,
  requestShape,
};
