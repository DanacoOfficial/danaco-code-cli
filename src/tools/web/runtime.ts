// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wspólnego środowiska narzędzi web. Odpowiada za złożenie limitów renderowania z ustawień,
// ustawienia podglądu z kontekstu wywołania, skrót etag treści, zapis nadwyżki wyniku do pliku
// prywatnego, mapowanie błędów transportu i statusów HTTP na błędy narzędzia oraz bramkę uprawnień.

import { createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../tool.ts";
import type { ToolContext } from "../tool.ts";
import type { WebSettings } from "./config.ts";
import { writePrivate } from "./cache.ts";
import type { WebResponse } from "./http.ts";
import type { PreviewSettings } from "./preview.ts";
import type { RenderLimits } from "./render.ts";
import { WebError } from "./url.ts";

// --- Limity i ustawienia ---
/** Limity renderowania zebrane z ustawień grupy TOOLS_WEB. */
function renderLimits(settings: WebSettings): RenderLimits {
  return {
    parse: { maxDepth: settings.HTML_MAX_DEPTH, maxNodes: settings.HTML_MAX_NODES, alternatesMax: settings.META_ALTERNATES_MAX, closeLookback: settings.HTML_CLOSE_LOOKBACK },
    main: { mainMinChars: settings.MAIN_MIN_CHARS, articleMinChars: settings.ARTICLE_MIN_CHARS, boilerShare: settings.MAIN_BOILER_SHARE, dominantShare: settings.MAIN_DOMINANT_SHARE, linkWeight: settings.MAIN_LINK_WEIGHT },
    select: { findMaxLength: settings.FIND_MAX_LENGTH, matchMaxChars: settings.MATCH_MAX_CHARS, jsonPrettyMax: settings.JSON_PRETTY_MAX, sectionHintHeadings: settings.SECTION_HINT_HEADINGS, sectionHintChars: settings.SECTION_HINT_CHARS },
    tables: { cellMax: settings.TABLE_CELL_MAX, headingMax: settings.TABLE_HEADING_MAX, colspanMax: settings.TABLE_COLSPAN_MAX },
    charsetSniffBytes: settings.CHARSET_SNIFF_BYTES,
    classifySniffBytes: settings.CLASSIFY_SNIFF_BYTES,
    metaAlternatesShown: settings.META_ALTERNATES_SHOWN,
    outlineHeadingsMax: settings.OUTLINE_HEADINGS_MAX,
    outlineStartChars: settings.OUTLINE_START_CHARS,
    outlineFirstMinChars: settings.OUTLINE_FIRST_MIN_CHARS,
  };
}

/** Ustawienia kanału podglądu z ustawień grupy i katalogu sesji kontekstu. */
function previewSettings(settings: WebSettings, context: ToolContext): PreviewSettings {
  return { enabled: settings.PREVIEW_ENABLED, sessionDir: context.session.dir, maxBytes: settings.PREVIEW_MAX_BYTES, keep: settings.PREVIEW_KEEP, clock: context.clock };
}

// --- Etag i nadwyżka ---
/** Skrót SHA-256 treści przycięty do długości etag (4–64 znaki). */
function etagOf(text: string, length: number): string {
  return createHash("sha256").update(text, "utf-8").digest("hex").slice(0, Math.max(4, Math.min(64, length)));
}

/** Czas zegara w postaci `YYYYmmdd-HHMMSS` (czas lokalny), jak w nazwach plików pierwowzoru. */
function fileStamp(now: number): string {
  const date = new Date(now);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) + "-" + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
}

/**
 * Zapisuje pełną treść wyniku w pliku 0600 w katalogu nadwyżki i zwraca ścieżkę; pusty napis po
 * błędzie.
 */
function storeOverflow(directory: string, label: string, text: string, now: number): string {
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stamp = fileStamp(now);
    const path = join(directory, label + "-" + stamp + "-" + randomBytes(3).toString("hex") + ".txt");
    writePrivate(path, new TextEncoder().encode(text));
    return path;
  } catch {
    return "";
  }
}

// --- Błędy ---
/** Błąd transportu jako błąd narzędzia z tym samym kodem, komunikatem i podpowiedzią. */
function toToolError(error: WebError): ToolError {
  return new ToolError(error.code, error.message, error.hint);
}

/** Błąd narzędzia dla odpowiedzi HTTP >= 400 (kody listy rdzenia); `undefined` dla pozostałych. */
function httpError(resp: WebResponse): ToolError | undefined {
  const status = resp.status;
  if (status < 400) return undefined;
  const reason = ("HTTP " + status + " " + resp.reason).trim() + ".";
  if (status === 404 || status === 410) return new ToolError("not_found", reason, "Check the address.");
  if (status === 408 || status === 504 || status === 524) return new ToolError("timeout", reason, "Try again later.");
  if (status === 429 || status === 503) return new ToolError("limit", reason, "The server is rate limiting requests; retry later.");
  if (status === 401 || status === 403) return new ToolError("permission", reason, "The server denies access; the tool does not send credentials.");
  return new ToolError(status >= 500 ? "network" : "invalid_argument", reason, "Status and headers: result_format=headers.");
}

/** Zamienia dowolny błąd transportu na błąd narzędzia; inne błędy przechodzą bez zmian. */
function asToolError(failure: unknown): unknown {
  return failure instanceof WebError ? toToolError(failure) : failure;
}

// --- Uprawnienia ---
/**
 * Pyta bramkę uprawnień o zgodę na żądanie sieciowe; odmowa i pytanie bez zgody to błąd
 * permission.
 */
async function requireNetwork(context: ToolContext, tool: string, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool, sideEffects: "network", input, target });
  if (decision.behavior === "allow") return;
  const reason = decision.reason ?? (decision.behavior === "ask" ? "the operator has not approved the network request" : "the network request was denied");
  throw new ToolError("permission", "Permission denied for " + tool + ": " + reason + ".", "Ask the operator to allow network access.");
}

export { renderLimits, previewSettings, etagOf, storeOverflow, toToolError, httpError, asToolError, requireNetwork };
