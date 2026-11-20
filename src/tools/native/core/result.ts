// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { KeepMode, ToolDefinition } from "./contract.ts";
import type { CoreSettings } from "./settings.ts";

/** Wspólny parametr limitu znaków wyniku, dodawany do schematu każdego narzędzia. */
const LIMIT_PARAMETER = "max_chars";

const RESULTS_DIRECTORY = "results";

interface ShapedResult {
  text: string;
  chars: number;
  omitted: number;
}

const ANSI_PATTERN = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g;

/** Nie rozcina pary zastępczej UTF-16 na granicy cięcia. */
function safeCut(text: string, index: number): number {
  const code = text.charCodeAt(index - 1);
  return index > 0 && index < text.length && code >= 0xd800 && code <= 0xdbff ? index - 1 : index;
}

function tailStart(text: string, count: number): number {
  const start = Math.max(0, text.length - count);
  const code = text.charCodeAt(start);
  return code >= 0xdc00 && code <= 0xdfff ? start + 1 : start;
}

function keptPart(text: string, limit: number, keep: KeepMode): string {
  if (limit <= 0) return "";
  if (keep === "tail") return text.slice(tailStart(text, limit));
  if (keep === "both") {
    const head = safeCut(text, Math.ceil(limit / 2));
    const tail = limit - head;
    return text.slice(0, head) + "\n…\n" + (tail > 0 ? text.slice(tailStart(text, tail)) : "");
  }
  return text.slice(0, safeCut(text, limit));
}

/** Ucina wynik do limitu; ucięty kończy się liczbą pominiętych znaków i ścieżką pełnego wyniku. */
function shapeResult(text: string, limit: number, path: string, keep: KeepMode = "head"): ShapedResult {
  if (text.length <= limit) return { text, chars: text.length, omitted: 0 };
  const kept = keptPart(text, limit, keep);
  const omitted = text.length - Math.min(limit, text.length);
  const separator = kept === "" || kept.endsWith("\n") ? "" : "\n";
  return { text: kept + separator + "[pominięto " + omitted + " zn.; pełny wynik: " + path + "]", chars: text.length, omitted };
}

function limitCandidate(tool: ToolDefinition, input: Record<string, unknown>): unknown {
  const own = tool.limitParameter === undefined ? undefined : input[tool.limitParameter];
  return own ?? input[LIMIT_PARAMETER];
}

/** Limit znaków wywołania: parametr wspólny albo nazwa zgodna z MCP, w granicach ustawień Operatora. */
function resolveLimit(tool: ToolDefinition, input: Record<string, unknown>, settings: CoreSettings): number {
  const candidate = limitCandidate(tool, input);
  if (typeof candidate !== "number" || !Number.isFinite(candidate) || candidate < 0) return settings.resultLimit;
  return Math.min(Math.trunc(candidate), settings.resultLimitMax);
}

function collapseRepeats(lines: string[]): string[] {
  const output: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    let count = 1;
    while (lines[index + count] === line) count += 1;
    output.push(count > 2 && line.trim() !== "" ? line + " (×" + count + ")" : line);
    if (count === 2 || (count > 2 && line.trim() === "")) output.push(line);
    index += count;
  }
  return output;
}

/** Czyści wyjście procesu: sekwencje terminala, powroty karetki, spacje końcowe, powtórzone wiersze. */
function cleanOutput(text: string, options: { repeats?: boolean } = {}): string {
  const lines = text
    .replace(ANSI_PATTERN, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => (line.includes("\r") ? (line.split("\r").filter((part) => part !== "").at(-1) ?? "") : line).trimEnd());
  const kept = options.repeats === false ? lines : collapseRepeats(lines);
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export { LIMIT_PARAMETER, RESULTS_DIRECTORY, shapeResult, resolveLimit, cleanOutput };
export type { ShapedResult };
