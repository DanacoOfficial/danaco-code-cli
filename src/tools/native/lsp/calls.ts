// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/calls (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wyznacza hierarchię wywołań symbolu — funkcje wołające cel oraz funkcje
//   wołane przez cel — korzystając z serwera języka, a przy jego braku z analizy lokalnej opartej na
//   odwołaniach i indeksie symboli. Moduł udostępnia też wykaz akcji kodu serwera języka dla zakresu
//   wierszy; obie operacje składają wynik w raport i nie wykonują zmian w plikach.
// Zależności: konwersja adresu pliku, typ błędu narzędzia z sektora rdzenia, maskowanie i rozpoznawanie
//   regionów kodu z sektora bezpieczeństwa oraz moduły client, navigate, symbols i workbench programu
//   analizy języka.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { fileURLToPath } from "node:url";
import { ToolError } from "../core/index.ts";
import { languageOf, maskNonCode, scanRegions } from "../safety/index.ts";
import { fileUri } from "./client.ts";
import { collectReferences, localDefinitions, summaryLine } from "./navigate.ts";
import { LSP_KINDS } from "./symbols.ts";
import type { CodeSymbol } from "./symbols.ts";
import { clip, displayPath, lspPosition } from "./workbench.ts";
import type { RawRange, Report, Target, Workbench } from "./workbench.ts";

/** Typ dotyczy: kierunek hierarchii wywołań: funkcje wołające cel (`incoming`), wołane przez cel (`outgoing`) albo oba kierunki (`both`). */
type Direction = "incoming" | "outgoing" | "both";

/** Typ dotyczy: pozycja hierarchii wywołań: funkcja wołająca cel (`incoming`) albo wołana przez cel (`outgoing`). */
interface CallItem {
  direction: "incoming" | "outgoing";
  name: string;
  kind: string;
  path: string;
  line: number;
  container: string;
  count: number;
}

interface RawCallItem {
  name?: string;
  kind?: number;
  detail?: string;
  uri?: string;
  range?: RawRange;
  selectionRange?: RawRange;
}

interface RawCall {
  from?: RawCallItem;
  to?: RawCallItem;
  fromRanges?: unknown[];
}

const CALLABLE = new Set(["function", "method", "class", "struct"]);
const CALL_PATTERN = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g;

function callItem(bench: Workbench, direction: "incoming" | "outgoing", call: RawCall): CallItem | null {
  const raw = direction === "incoming" ? call.from : call.to;
  const start = (raw?.selectionRange ?? raw?.range)?.start;
  if (raw === undefined || typeof raw.name !== "string" || typeof raw.uri !== "string" || !raw.uri.startsWith("file:") || start === undefined) return null;
  const path = fileURLToPath(raw.uri);
  return { direction, name: raw.name, kind: LSP_KINDS[raw.kind ?? 0] ?? "function", path, line: start.line + 1, container: raw.detail ?? "", count: Math.max(1, call.fromRanges?.length ?? 1) };
}

async function serverCalls(bench: Workbench, target: Target, direction: Direction): Promise<{ calls: CallItem[]; server: string } | null> {
  return bench.withServer(target.language, target.root, async (client) => {
    bench.open(client, target.path);
    const prepared = (await bench.ask(client, "textDocument/prepareCallHierarchy", lspPosition(target))) as RawCallItem[] | null;
    const item = prepared?.[0];
    const calls: CallItem[] = [];
    if (item === undefined) return { calls, server: client.name };
    for (const side of ["incoming", "outgoing"] as const) {
      if (direction !== "both" && direction !== side) continue;
      const raw = (await bench.ask(client, "callHierarchy/" + side + "Calls", { item })) as RawCall[] | null;
      for (const call of raw ?? []) {
        const found = callItem(bench, side, call);
        if (found !== null) calls.push(found);
      }
    }
    return { calls, server: client.name };
  });
}

function enclosing(symbols: readonly CodeSymbol[], line: number): CodeSymbol | undefined {
  return symbols.filter((symbol) => CALLABLE.has(symbol.kind) && symbol.line <= line && line <= symbol.end_line).sort((left, right) => left.end_line - left.line - (right.end_line - right.line))[0];
}

function addCall(calls: Map<string, CallItem>, direction: "incoming" | "outgoing", symbol: CodeSymbol): void {
  const key = direction + ":" + symbol.path + ":" + String(symbol.line);
  const known = calls.get(key);
  if (known !== undefined) known.count += 1;
  else calls.set(key, { direction, name: symbol.name, kind: symbol.kind, path: symbol.path, line: symbol.line, container: symbol.container, count: 1 });
}

/** Funkcja dotyczy: wołający z analizy lokalnej: elementy kodu zawierające odwołania do nazwy celu. */
async function localIncoming(bench: Workbench, target: Target, calls: Map<string, CallItem>): Promise<void> {
  const found = await collectReferences(bench, target, false);
  for (const position of found.positions) {
    if (position.role === "import") continue;
    const caller = enclosing(bench.symbols(position.path), position.line);
    if (caller !== undefined && caller.name !== target.word) addCall(calls, "incoming", caller);
  }
}

/** Wołani z analizy lokalnej: nazwy wywoływane w treści definicji celu, które mają definicję w indeksie. */
async function localOutgoing(bench: Workbench, target: Target, calls: Map<string, CallItem>): Promise<void> {
  const own = (await localDefinitions(bench, target)).find((symbol) => CALLABLE.has(symbol.kind));
  const text = own === undefined ? null : bench.text(own.path);
  if (own === undefined || text === null) return;
  const masked = maskNonCode(text, scanRegions(text, languageOf(own.path))).split("\n").slice(own.line - 1, own.end_line).join("\n");
  const byName = new Map<string, CodeSymbol>();
  for (const symbol of (await bench.index(target.root)).symbols) if (CALLABLE.has(symbol.kind) && !byName.has(symbol.name)) byName.set(symbol.name, symbol);
  for (const match of masked.matchAll(CALL_PATTERN)) {
    const callee = byName.get(match[1] ?? "");
    if (callee !== undefined && callee.name !== own.name) addCall(calls, "outgoing", callee);
  }
}

async function localCalls(bench: Workbench, target: Target, direction: Direction): Promise<CallItem[]> {
  const calls = new Map<string, CallItem>();
  if (target.word === "") return [];
  if (direction !== "outgoing") await localIncoming(bench, target, calls);
  if (direction !== "incoming") await localOutgoing(bench, target, calls);
  return [...calls.values()];
}

/**
 * Wyznacza hierarchię wywołań symbolu w zadanym kierunku i składa z niej raport prezentacyjny.
 * Korzysta z serwera języka, a przy jego braku z analizy lokalnej; operacja nie zmienia plików.
 *
 * @param bench Kontekst roboczy wywołania z dostępem do serwera języka, indeksu i odwołań.
 * @param target Cel operacji wskazujący symbol oraz korzeń projektu.
 * @param direction Kierunek hierarchii wywołań.
 * @param limit Najwyższa liczba pozycji prezentowanych w treści raportu.
 * @returns Raport z podsumowaniem, treścią, treścią skróconą i danymi strukturalnymi hierarchii wywołań.
 */
async function callHierarchy(bench: Workbench, target: Target, direction: Direction, limit: number): Promise<Report> {
  const served = await serverCalls(bench, target, direction);
  const calls = served === null ? await localCalls(bench, target, direction) : served.calls;
  const analysis = served === null ? "text" : served.server;
  const incoming = calls.filter((call) => call.direction === "incoming").length;
  const shown = calls.slice(0, limit);
  const line = (call: CallItem): string => (call.direction === "incoming" ? "← " : "→ ") + call.kind + " " + (call.container === "" ? "" : clip(call.container, 40) + " ") + call.name + " " + displayPath(call.path, target.root) + ":" + String(call.line) + (call.count > 1 ? " ×" + String(call.count) : "");
  const more = calls.length > shown.length ? ["… +" + String(calls.length - shown.length)] : [];
  return {
    summary: summaryLine("wywołania " + target.word, calls.length, analysis, bench, target.root, "; wołający " + String(incoming) + ", wołani " + String(calls.length - incoming)),
    body: [...shown.map(line), ...more],
    brief: [...shown.map((call) => (call.direction === "incoming" ? "← " : "→ ") + call.name), ...more],
    data: { analysis, root: target.root, symbol: target.word, count: calls.length, incoming, outgoing: calls.length - incoming, items: shown },
  };
}

interface RawAction {
  title?: string;
  kind?: string;
  isPreferred?: boolean;
  edit?: { changes?: Record<string, unknown[]>; documentChanges?: unknown[] };
  command?: unknown;
}

function overlaps(diagnostic: unknown, firstLine: number, lastLine: number): boolean {
  const range = (diagnostic as { range?: RawRange }).range;
  return range !== undefined && range.start.line <= lastLine && range.end.line >= firstLine;
}

/** Akcje kodu serwera języka dla zakresu wierszy; narzędzie je wymienia, zmian nie wykonuje. */
async function codeActions(bench: Workbench, target: Target, endLine: number, limit: number): Promise<Report> {
  const first = target.line - 1;
  const last = Math.max(first, endLine - 1);
  const served = await bench.withServer(target.language, target.root, async (client) => {
    bench.open(client, target.path);
    const known = ((await client.diagnostics(target.path, Math.min(bench.remainingMs(), 2000), bench.context.signal)) ?? []).filter((item) => overlaps(item, first, last));
    const range = { start: { line: first, character: 0 }, end: { line: last, character: bench.lineText(target.path, last + 1).length } };
    const raw = (await bench.ask(client, "textDocument/codeAction", { textDocument: { uri: fileUri(target.path) }, range, context: { diagnostics: known } })) as RawAction[] | null;
    return { actions: raw ?? [], server: client.name };
  });
  if (served === null) throw new ToolError("unavailable", "Operacja code_actions wymaga serwera języka " + target.language + ".", bench.notes.join("; "));
  const items = served.actions.filter((action) => typeof action.title === "string").map((action) => ({ title: action.title ?? "", kind: action.kind ?? "command", preferred: action.isPreferred === true, files: Object.keys(action.edit?.changes ?? {}).length + (action.edit?.documentChanges?.length ?? 0) }));
  const shown = items.slice(0, limit);
  const place = displayPath(target.path, target.root) + ":" + String(target.line) + (last > first ? "-" + String(last + 1) : "");
  return {
    summary: summaryLine("akcje kodu", items.length, served.server, bench, place),
    body: shown.map((item) => (item.preferred ? "* " : "") + item.kind + ": " + item.title),
    brief: shown.map((item) => item.title),
    data: { analysis: served.server, root: target.root, count: items.length, items: shown },
  };
}

export { callHierarchy, codeActions };
export type { Direction, CallItem };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
