// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: toolbox (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje cztery narzędzia agenta debugowania i ich wykonanie:
//   wyszukiwanie plików i treści, odczyt plików stronami z rejestrowaniem pokrycia oraz edycję
//   odczytanych fragmentów, a także uzgadnia rejestr pokrycia z plikami na dysku.
// Zależności: funkcje systemu plików środowiska wykonawczego, klasa błędu, funkcja maskowania i typy
//   rdzenia narzędzi natywnych, funkcje i typy modułu bezpieczeństwa oraz typy i funkcje modułów
//   `boundary`, `ledger`, `scope`, `settings` i `types`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { ToolError, maskResult } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";
import { applyChanges, decodeText, isBinary, openSafety, splitLines } from "../../safety/index.ts";
import type { OperationRecord } from "../../safety/index.ts";
import type { Boundary } from "./boundary.ts";
import { formatRanges } from "./ledger.ts";
import type { Ledger } from "./ledger.ts";
import { loadFile } from "./scope.ts";
import type { Loaded, LoadedText } from "./scope.ts";
import type { DebugSettings } from "./settings.ts";
import type { AllowedTool, EditEntry, ToolSpec } from "./types.ts";

const FILE_LIMIT = { default: 200, max: 1000 };
const MATCH_LIMIT = { default: 100, max: 500 };
const MATCH_LINE_CHARS = 240;
const MATCH_PROBE_CHARS = 2000;
const PATTERN_CHARS = 500;
const LINE_PREFIX_CHARS = 8;
const NOTE_BINARY_EDIT = "treść binarna po edycji agenta";

/** Stan roboczy jednego przebiegu debugowania, wspólny dla narzędzi agenta: kontekst, granica, rejestr pokrycia, pliki śledzone, ustawienia i edycje. */
interface Workspace {
  context: ToolContext;
  run: string;
  boundary: Boundary;
  ledger: Ledger;
  tracked: string[];
  settings: DebugSettings;
  edits: EditEntry[];
}

type Input = Record<string, unknown>;

/** Specyfikacje narzędzi udostępnianych agentowi debugowania. */
const TOOL_SPECS: readonly ToolSpec[] = [
  {
    name: "SearchFile",
    description: "Wyszukuje pliki śledzone repozytorium po wzorcu ścieżki względnej. Nie liczy się do pokrycia odczytu.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: { type: "string", minLength: 1, maxLength: PATTERN_CHARS, description: "Wzorzec glob ścieżek względnych, np. src/**/*.ts. Domyślnie brak (wymagany)." },
        limit: { type: "integer", minimum: 1, maximum: FILE_LIMIT.max, description: "Najwyższa liczba plików w wyniku. Domyślnie 200." },
      },
      required: ["pattern"],
      additionalProperties: false,
    },
  },
  {
    name: "SearchContent",
    description: "Wyszukuje wiersze pasujące do wyrażenia regularnego w plikach śledzonych repozytorium. Nie liczy się do pokrycia odczytu.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: { type: "string", minLength: 1, maxLength: PATTERN_CHARS, description: "Wyrażenie regularne dopasowywane do wiersza. Domyślnie brak (wymagany)." },
        glob: { type: "string", minLength: 1, maxLength: PATTERN_CHARS, description: "Wzorzec glob zawężający pliki. Domyślnie wszystkie pliki śledzone." },
        case_insensitive: { type: "boolean", description: "Pomija wielkość liter. Domyślnie false." },
        limit: { type: "integer", minimum: 1, maximum: MATCH_LIMIT.max, description: "Najwyższa liczba trafień w wyniku. Domyślnie 100." },
      },
      required: ["pattern"],
      additionalProperties: false,
    },
  },
  {
    name: "Read",
    description: "Czyta wiersze pliku repozytorium stronami. Do pokrycia liczą się wyłącznie wiersze zwrócone w całości.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: { type: "string", minLength: 1, description: "Ścieżka pliku względna wobec repozytorium. Domyślnie brak (wymagany)." },
        offset: { type: "integer", minimum: 1, description: "Numer pierwszego wiersza. Domyślnie 1." },
        limit: { type: "integer", minimum: 1, description: "Liczba wierszy; najwyżej rozmiar strony. Domyślnie rozmiar strony." },
        column: { type: "integer", minimum: 1, description: "Pierwszy znak odcinka wiersza dłuższego niż strona. Domyślnie 1." },
      },
      required: ["file_path"],
      additionalProperties: false,
    },
  },
  {
    name: "Edit",
    description: "Zamienia fragment istniejącego pliku. Wiersze fragmentu muszą być wcześniej odczytane; zmienione wiersze wymagają ponownego odczytu.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: { type: "string", minLength: 1, description: "Ścieżka pliku względna wobec repozytorium. Domyślnie brak (wymagany)." },
        old_string: { type: "string", minLength: 1, description: "Fragment do zastąpienia, dosłownie. Domyślnie brak (wymagany)." },
        new_string: { type: "string", description: "Tekst zastępczy; pusty napis usuwa fragment. Domyślnie brak (wymagany)." },
        replace_all: { type: "boolean", description: "Zastępuje wszystkie wystąpienia. Domyślnie false." },
        intended: { type: "array", items: { type: "string" }, maxItems: 50, description: "Elementy spoza celu potwierdzone po alarmie. Domyślnie brak." },
      },
      required: ["file_path", "old_string", "new_string"],
      additionalProperties: false,
    },
  },
];

function clean(ws: Workspace, text: string): string {
  return maskResult(text, ws.context.settings)[0];
}

/** Ścieżka pliku bez dowiązania symbolicznego w żadnym członie; dowiązanie mogłoby wskazywać poza repozytorium. */
function isDirect(absolute: string): boolean {
  try {
    return realpathSync(absolute) === absolute;
  } catch {
    return false;
  }
}

/** Treść pliku repozytorium; ścieżka z dowiązaniem nie jest czytana. */
function loadDirect(absolute: string): Loaded {
  if (!existsSync(absolute)) return { kind: "missing" };
  return isDirect(absolute) ? loadFile(absolute, false) : { kind: "link" };
}

const DROP_NOTES = { binary: "plik binarny", link: "dowiązanie symboliczne", missing: "plik usunięty" } as const;

/** Uzgadnia wpis rejestru z bieżącą treścią pliku; zmiana treści unieważnia pokrycie zmienionych wierszy. */
function syncFile(ws: Workspace, path: string): Loaded {
  const loaded = loadDirect(ws.boundary.absolute(path));
  const entry = ws.ledger.get(path);
  if (loaded.kind !== "text") {
    const held = entry !== undefined && entry.note === NOTE_BINARY_EDIT && loaded.kind === "binary";
    if (entry !== undefined && !held && entry.note !== DROP_NOTES[loaded.kind]) ws.ledger.drop(path, DROP_NOTES[loaded.kind]);
    return loaded;
  }
  const { hash, size, mtimeMs, lines } = loaded.file;
  if (entry === undefined) ws.ledger.add({ path, scope: false, lines: lines.length, hash, size, mtimeMs, ranges: [], partial: null, note: "" }, lines);
  else if (entry.hash !== hash) {
    ws.ledger.replace(path, lines, { hash, size, mtimeMs });
    entry.note = "";
  } else Object.assign(entry, { size, mtimeMs });
  return loaded;
}

/**
 * Uzgadnia rejestr pokrycia z plikami zakresu na dysku, wykrywając zmiany wykonane poza agentem.
 *
 * @param ws Stan roboczy przebiegu debugowania.
 * @returns Funkcja nie zwraca wartości; jej efektem jest aktualizacja rejestru pokrycia.
 */
function refreshScope(ws: Workspace): void {
  for (const entry of [...ws.ledger.entries.values()]) {
    const absolute = ws.boundary.absolute(entry.path);
    if (existsSync(absolute)) {
      const stat = statSync(absolute);
      if (entry.note === "" && stat.size === entry.size && stat.mtimeMs === entry.mtimeMs && isDirect(absolute)) continue;
    }
    syncFile(ws, entry.path);
  }
}

function openText(ws: Workspace, input: unknown, operation: "read" | "write"): { path: string; absolute: string; file: LoadedText } {
  const absolute = ws.boundary.resolve(input);
  ws.context.guard.check(operation, absolute);
  const path = ws.boundary.relative(absolute);
  const loaded = syncFile(ws, path);
  if (loaded.kind === "link") throw new ToolError("outside_repository", "Ścieżka prowadzi przez dowiązanie symboliczne: " + path + ".");
  if (loaded.kind === "binary") throw new ToolError("binary_file", "Plik binarny nie jest czytany ani edytowany: " + path + ".");
  if (loaded.kind !== "text") throw new ToolError("not_found", "Brak pliku: " + path + ".", operation === "write" ? "Tworzenie plików jest zablokowane." : "");
  return { path, absolute, file: loaded.file };
}

function optionalInteger(input: Input, key: string, fallback: number): number {
  const value = input[key];
  return typeof value === "number" ? value : fallback;
}

/** Odcinek wiersza dłuższego niż strona; wiersz liczy się po dostarczeniu wszystkich odcinków po kolei. */
function readSegment(ws: Workspace, path: string, number: number, line: string, column: number, total: number): string {
  if (column > line.length) throw new ToolError("out_of_range", "Wiersz " + number + " ma " + line.length + " znaków.");
  const end = Math.min(line.length, column - 1 + ws.settings.pageChars);
  const before = ws.ledger.get(path)?.partial;
  const expected = before !== null && before !== undefined && before.line === number ? before.upto + 1 : 1;
  const counted = ws.ledger.markSegment(path, number, column - 1, end, line.length);
  const next = end < line.length ? "dalej: offset=" + number + " column=" + (end + 1) : number < total ? "wiersz odczytany; dalej: offset=" + (number + 1) : "koniec pliku";
  const gap = column > expected ? "; odcinek pominął znaki od " + expected + " i nie liczy się do pokrycia" : "";
  const state = counted ? "" : gap;
  return path + " wiersz " + number + " z " + total + ", znaki " + column + "-" + end + " z " + line.length + "; " + next + state + "\n" + clean(ws, line.slice(column - 1, end));
}

function readTool(ws: Workspace, input: Input): string {
  const { path, file } = openText(ws, input["file_path"], "read");
  const total = file.lines.length;
  if (total === 0) return path + ": plik pusty (0 wierszy)";
  const offset = optionalInteger(input, "offset", 1);
  if (offset > total) throw new ToolError("out_of_range", "Plik " + path + " ma " + total + " wierszy.");
  const column = optionalInteger(input, "column", 1);
  const first = file.lines[offset - 1] ?? "";
  if (first.length > ws.settings.pageChars) return readSegment(ws, path, offset, first, column, total);
  if (column > 1) throw new ToolError("invalid_argument", "Parametr column dotyczy wyłącznie wiersza dłuższego niż strona (" + ws.settings.pageChars + " znaków).");
  const limit = Math.min(optionalInteger(input, "limit", ws.settings.pageLines), ws.settings.pageLines);
  const body: string[] = [];
  let chars = 0;
  for (let number = offset; number <= total && body.length < limit; number += 1) {
    const line = file.lines[number - 1] ?? "";
    chars += line.length + LINE_PREFIX_CHARS;
    if (line.length > ws.settings.pageChars || (chars > ws.settings.pageChars && body.length > 0)) break;
    body.push(number + "\t" + line);
  }
  const last = offset + body.length - 1;
  ws.ledger.markRead(path, offset, last);
  const next = last < total ? "dalej: offset=" + (last + 1) : "koniec pliku";
  return path + " wiersze " + offset + "-" + last + " z " + total + "; " + next + "\n" + clean(ws, body.join("\n"));
}

function occurrences(text: string, fragment: string): number[] {
  const found: number[] = [];
  for (let index = text.indexOf(fragment); index !== -1; index = text.indexOf(fragment, index + fragment.length)) found.push(index);
  return found;
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let position = text.indexOf("\n"); position !== -1 && position < index; position = text.indexOf("\n", position + 1)) line += 1;
  return line;
}

/** Odrzuca edycję fragmentu, którego wiersze nie zostały odczytane. */
function requireRead(ws: Workspace, path: string, text: string, hits: readonly number[], length: number): [number, number] {
  let first = Number.MAX_SAFE_INTEGER;
  let last = 0;
  for (const index of hits) {
    const from = lineOf(text, index);
    const to = lineOf(text, index + length - 1);
    const missing = ws.ledger.missingIn(path, from, to);
    if (missing.length > 0) throw new ToolError("unread_fragment", "Edytowany fragment nie został odczytany: " + path + " wiersze " + formatRanges(missing) + ".", "Odczytaj te wiersze narzędziem Read i powtórz edycję.");
    first = Math.min(first, from);
    last = Math.max(last, to);
  }
  return [first, last];
}

function editHits(path: string, text: string, input: Input): number[] {
  const hits = occurrences(text, String(input["old_string"]));
  if (hits.length === 0) throw new ToolError("no_match", "Fragment old_string nie występuje w pliku " + path + ".");
  if (hits.length > 1 && input["replace_all"] !== true) {
    const where = hits.slice(0, 10).map((index) => lineOf(text, index));
    throw new ToolError("ambiguous", "Fragment old_string występuje " + hits.length + " razy w pliku " + path + " (wiersze " + where.join(", ") + ").", "Rozszerz fragment albo ustaw replace_all=true.");
  }
  return hits;
}

/**
 * Zapisuje wykonaną edycję w wykazie przebiegu i unieważnia pokrycie zmienionych wierszy.
 *
 * @param ws Stan roboczy przebiegu debugowania.
 * @param path Ścieżka pliku względem repozytorium.
 * @param absolute Bezwzględna ścieżka pliku.
 * @param operation Rekord operacji zapisu.
 * @param span Zakres wierszy objęty edycją przed uzgodnieniem z nową treścią.
 * @returns Tekstowe potwierdzenie zapisu edycji wraz ze wskazaniem wierszy do ponownego odczytu.
 */
function recordEdit(ws: Workspace, path: string, absolute: string, operation: OperationRecord, span: [number, number]): string {
  const added = operation.files[0]?.added ?? 0;
  const removed = operation.files[0]?.removed ?? 0;
  const loaded = loadDirect(absolute);
  const changed = loaded.kind === "text" ? ws.ledger.replace(path, loaded.file.lines, { hash: loaded.file.hash, size: loaded.file.size, mtimeMs: loaded.file.mtimeMs }) : null;
  if (loaded.kind !== "text") ws.ledger.invalidate(path, NOTE_BINARY_EDIT);
  const range = changed ?? span;
  ws.edits.push({ operation: operation.id, path, fromLine: range[0], toLine: Math.max(range[0], range[1]), added, removed });
  const reread = changed === null ? "" : "; wiersze " + formatRanges([changed]) + " wymagają ponownego odczytu";
  return operation.id + " zapisano: " + path + " +" + added + " −" + removed + reread;
}

async function editTool(ws: Workspace, input: Input): Promise<string> {
  const { path, absolute, file } = openText(ws, input["file_path"], "write");
  const before = String(input["old_string"]);
  const after = String(input["new_string"]);
  if (before === after) throw new ToolError("invalid_argument", "Parametry old_string i new_string są identyczne.");
  const hits = editHits(path, file.text, input);
  const span = requireRead(ws, path, file.text, hits, before.length);
  const content = file.text.split(before).join(after);
  if (after.includes("\0") || decodeText(new TextEncoder().encode(content)) === null) throw new ToolError("binary_content", "Edycja wprowadza do pliku " + path + " znak zerowy albo treść binarną.", "Edit zapisuje wyłącznie tekst; usuń znak zerowy z new_string.");
  const intended = Array.isArray(input["intended"]) ? { intended: input["intended"] as string[] } : {};
  const outcome = await applyChanges(openSafety(ws.context).changes, { summary: "AgentDebug " + ws.run + ": " + path, tool: "AgentDebug", edits: [{ path: absolute, content }], ...intended });
  if (outcome.status === "applied" && outcome.operation !== null) return recordEdit(ws, path, absolute, outcome.operation, span);
  throw new ToolError("edit_" + outcome.status, outcome.text);
}

function visibleFiles(ws: Workspace, pattern: unknown): string[] {
  const glob = pattern === undefined ? null : new Bun.Glob(ws.boundary.pattern(pattern));
  return ws.tracked.filter((path) => (glob === null || glob.match(path)) && !ws.context.guard.isProtected(ws.boundary.absolute(path)));
}

function searchFileTool(ws: Workspace, input: Input): string {
  const files = visibleFiles(ws, input["pattern"]);
  const limit = optionalInteger(input, "limit", FILE_LIMIT.default);
  if (files.length === 0) return "brak plików pasujących do wzorca";
  const rest = files.length > limit ? "\n… oraz " + (files.length - limit) + " kolejnych" : "";
  return "plików " + files.length + "\n" + files.slice(0, limit).join("\n") + rest;
}

function compilePattern(input: Input): RegExp {
  try {
    return new RegExp(String(input["pattern"]), input["case_insensitive"] === true ? "i" : "");
  } catch (error) {
    throw new ToolError("invalid_argument", "Niepoprawne wyrażenie regularne: " + (error instanceof Error ? error.message : String(error)) + ".");
  }
}

async function textLines(path: string): Promise<string[]> {
  if (!isDirect(path)) return [];
  try {
    const data = new Uint8Array(await readFile(path));
    const text = isBinary(data) ? null : decodeText(data);
    return text === null ? [] : splitLines(text);
  } catch {
    return [];
  }
}

async function searchContentTool(ws: Workspace, input: Input): Promise<string> {
  const expression = compilePattern(input);
  const limit = optionalInteger(input, "limit", MATCH_LIMIT.default);
  const found: string[] = [];
  let total = 0;
  for (const path of visibleFiles(ws, input["glob"])) {
    if (ws.context.signal.aborted) break;
    const lines = await textLines(ws.boundary.absolute(path));
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? "";
      if (!expression.test(line.slice(0, MATCH_PROBE_CHARS))) continue;
      total += 1;
      if (found.length < limit) found.push(path + ":" + (index + 1) + ": " + (line.length > MATCH_LINE_CHARS ? line.slice(0, MATCH_LINE_CHARS) + "…" : line));
    }
  }
  if (total === 0) return "brak trafień";
  return clean(ws, "trafień " + total + (total > found.length ? " (pokazano " + found.length + ")" : "") + "\n" + found.join("\n"));
}

/** Odwzorowanie nazw dozwolonych narzędzi na funkcje je wykonujące. */
const RUNNERS: Readonly<Record<AllowedTool, (ws: Workspace, input: Input) => string | Promise<string>>> = {
  SearchFile: searchFileTool,
  SearchContent: searchContentTool,
  Read: readTool,
  Edit: editTool,
};

export { TOOL_SPECS, RUNNERS, syncFile, refreshScope };
export type { Workspace };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
