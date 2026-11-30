// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/read (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie odczytu plików tekstowych, obrazów, dokumentów
//   PDF oraz notebooków. Obsługuje wybór zakresu wierszy za pomocą selektorów, zarys struktury
//   pliku, różnicę względem wcześniejszego odczytu, potwierdzenie niezmienności treści przez
//   skrót oraz odczyt wielu celów w jednym wywołaniu z podziałem budżetu znaków wyniku.
// Zależności: moduł `node:path`, funkcje definicji narzędzia, błędu i typy z sektora rdzenia
//   narzędzi, funkcja różnicy z programu bezpieczeństwa oraz moduły `common`, `lines`,
//   `loader`, `media`, `settings` i `state` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { basename } from "node:path";
import { ToolError, authorizeRemoteRead, defineTool, errorText } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { unifiedDiff } from "../safety/index.ts";
import { SHARED_PROPERTIES, charLimit, commonDirectory, flagOf, formatSize, formatTime, invalid, isRemote, listOf, pickFields, textOf, wantsJson } from "./common.ts";
import type { Input } from "./common.ts";
import { activeSelector, fitOutline, outlineRows, renderSpans, selectLines, spansText } from "./lines.ts";
import { elementsOf, loadText, loadTextRemote, locate, locateRemote } from "./loader.ts";
import type { LoadedFile, Located } from "./loader.ts";
import { mediaKind, plainBlock, readImage, readJsonValue, readNotebook, readPdf } from "./media.ts";
import type { Block } from "./media.ts";
import { readFilesSettings } from "./settings.ts";
import type { FilesSettings } from "./settings.ts";
import { readState, recordRead } from "./state.ts";

/** Typ dotyczy: cel odczytu: plik i parametry wyboru zakresu. */
interface Target {
  file_path: string;
  args: Input;
}

/** Typ dotyczy: parametry przebiegu odczytu: budżet znaków wyniku, znacznik pojedynczego celu oraz oczekiwany skrót niezmienności. */
interface ReadOptions {
  limit: number;
  single: boolean;
  expected: string | undefined;
}

const FILES_MAX = 20;
const NOTE_RESERVE = 48;
const CUT_NOTE_RESERVE = 34;
const SESSION_NOTE_RESERVE = 170;
const TARGET_KEYS: readonly string[] = ["offset", "limit", "ranges", "tail", "around", "symbol", "section", "key", "cell", "json_path", "json_depth"];

const SELECTOR_PROPERTIES: Readonly<Record<string, JsonSchemaProperty>> = {
  offset: { type: "integer", minimum: 0, description: "Numer pierwszego wiersza; 0 oznacza 1. Domyślnie 1." },
  limit: { type: "integer", minimum: 1, description: "Liczba wierszy do odczytu. Domyślnie 2000." },
  ranges: { type: "array", minItems: 1, maxItems: 50, items: { type: "array", minItems: 2, maxItems: 2, items: { type: "integer", minimum: 1 } }, description: "Przedziały wierszy [[od, do], ...]; najwyżej 50. Domyślnie brak." },
  tail: { type: "integer", minimum: 1, description: "Liczba ostatnich wierszy pliku. Domyślnie brak." },
  around: {
    type: "object",
    properties: {
      pattern: { type: "string", minLength: 1, description: "Wyrażenie regularne dopasowywane do wierszy. Domyślnie brak (wymagany)." },
      context: { type: "integer", minimum: 0, maximum: 100, description: "Liczba wierszy otoczenia trafienia. Domyślnie 3." },
    },
    required: ["pattern"],
    additionalProperties: false,
    description: "Okolice trafień {pattern: wyrażenie regularne, context: 0–100}. Domyślnie brak.",
  },
  symbol: { type: "string", minLength: 1, description: "Funkcja, klasa, metoda, typ albo zmienna do odczytu (Klasa.metoda); TypeScript, JavaScript, Python, Go, Rust, Java, C, C++ i pokrewne. Domyślnie brak." },
  section: { type: "string", minLength: 1, description: "Sekcja Markdown wskazana nagłówkiem (Tytuł albo Tytuł > Podtytuł). Domyślnie brak." },
  key: { type: "string", minLength: 1, description: "Klucz YAML, TOML albo JSON do odczytu z numerami wierszy (a.b[0].c). Domyślnie brak." },
  cell: { type: ["integer", "string"], description: "Komórka notebooka: indeks od 0 albo identyfikator. Domyślnie brak." },
  json_path: { type: "string", description: "Ścieżka w pliku JSON (a.b[0].c); wynik to wartość, nie wiersze pliku. Domyślnie brak." },
  json_depth: { type: "integer", minimum: 0, maximum: 20, description: "Głębokość podglądu JSON; 1 pokazuje klucze najwyższego poziomu. Domyślnie brak." },
};

function uniqueFiles(input: Input): string[] {
  const files = [textOf(input, "file_path"), ...listOf(input, "paths")].filter((item): item is string => item !== undefined);
  return [...new Set(files)];
}

/** Funkcja dotyczy: cele wywołania: pole `targets` albo `file_path` z `paths` i selektorem wspólnym. */
function targetsOf(input: Input): Target[] {
  const listed = Array.isArray(input["targets"]) ? (input["targets"] as Input[]) : [];
  const fallback = textOf(input, "file_path");
  const targets: Target[] = listed.map((item) => {
    const path = textOf(item, "file_path") ?? fallback;
    if (path === undefined) throw invalid("Cel w targets nie ma file_path, a wywołanie nie podaje pliku domyślnego.");
    return { file_path: path, args: item };
  });
  if (targets.length === 0) for (const path of uniqueFiles(input)) targets.push({ file_path: path, args: input });
  if (targets.length === 0) throw invalid("Wymagane jest file_path, paths albo targets.");
  if (targets.length > FILES_MAX) throw invalid("Jedno wywołanie czyta najwyżej " + String(FILES_MAX) + " celów; podano " + String(targets.length) + ".");
  return targets;
}

function eolName(text: string): string {
  const crlf = text.split("\r\n").length - 1;
  const lf = text.split("\n").length - 1 - crlf;
  if (crlf === 0) return lf === 0 ? "none" : "LF";
  return lf === 0 ? "CRLF" : "mixed";
}

function digestField(file: LoadedFile): string {
  return "sha256=" + file.sha256.slice(0, 12);
}

function metaFields(file: LoadedFile): string {
  return " size=" + formatSize(file.size) + " mtime=" + formatTime(file.mtimeMs) + " eol=" + eolName(file.text) + " encoding=utf-8";
}

function headerBlock(file: LoadedFile): Block {
  const data = { kind: "header", sha256: file.sha256, size: file.size, lines: file.lines.length, eol: eolName(file.text), encoding: "utf-8", mtime: formatTime(file.mtimeMs) };
  return plainBlock(file.path, file.sha256, digestField(file) + " lines=" + String(file.lines.length) + metaFields(file), [], data);
}

function diffBlock(context: ToolContext, file: LoadedFile, selector: string): Block {
  const previous = readState(context).snapshot(file.path, selector);
  if (previous === undefined) throw new ToolError("no_previous_read", "Brak wcześniejszego odczytu pliku zgodnego z diff_since=" + selector + ".", "Różnicę zwraca odczyt po wcześniejszym odczycie tego pliku w sesji.");
  const diff = unifiedDiff(previous.text, file.text, basename(file.path)).replace(/\n$/, "");
  const since = previous.sha256.slice(0, 12);
  if (diff === "") return plainBlock(file.path, file.sha256, digestField(file) + " bez zmian od " + since, [], { kind: "diff", changed: false });
  const rows = diff.split("\n").slice(2);
  const added = rows.filter((row) => row.startsWith("+")).length;
  const removed = rows.filter((row) => row.startsWith("-")).length;
  return plainBlock(file.path, file.sha256, digestField(file) + " diff od " + since + " +" + String(added) + " −" + String(removed), rows, { kind: "diff", changed: true, added, removed });
}

function outlineBlock(context: ToolContext, file: LoadedFile, symbolsOnly: boolean): Block {
  const rows = outlineRows(elementsOf(context, file), symbolsOnly);
  const head = digestField(file) + " " + (rows.length === 0 ? "brak rozpoznanej struktury" : "zarys: " + String(rows.length)) + ", w. " + String(file.lines.length);
  return plainBlock(file.path, file.sha256, head, rows, { kind: "outline", elements: rows.length, lines: file.lines.length });
}

/** Wiersze pliku wybrane selektorem; plik dłuższy niż limit znaków dostaje zarys przed treścią, gdy nie wskazano zakresu. */
function linesBlock(context: ToolContext, settings: FilesSettings, file: LoadedFile, args: Input, flags: Input, options: ReadOptions): Block {
  const selection = selectLines(context, file, args, settings.readMaxLines);
  const numbers = flagOf(flags, "numbers", true);
  const rows = renderSpans(file.lines, selection.spans, numbers, settings.readLineMax);
  const total = file.lines.length;
  const range = selection.spans.length === 0 ? "0" : spansText(selection.spans);
  let head = digestField(file) + " w. " + range + "/" + String(total) + (selection.label === "" ? "" : " " + selection.label);
  if (flags["verbosity"] === "verbose") head += metaFields(file);
  const length = rows.reduce((sum, row) => sum + row.text.length + 1, 0);
  const wantsOutline = options.single && !selection.targeted && numbers && length > options.limit - NOTE_RESERVE;
  const first = selection.spans[0];
  const whole = first !== undefined && selection.spans.length === 1 && first[0] === 1 && first[1] === total;
  return {
    path: file.path,
    sha256: file.sha256,
    head,
    rows,
    outline: wantsOutline ? fitOutline(elementsOf(context, file), Math.floor(options.limit * 0.4)) : [],
    lined: true,
    contiguous: selection.spans.length === 1,
    nextOffset: selection.nextOffset,
    unchanged: false,
    data: { kind: "text", sha256: file.sha256, lines: total, spans: selection.spans, partial: total > 0 && !whole },
  };
}

function textBlock(context: ToolContext, settings: FilesSettings, file: LoadedFile, args: Input, flags: Input, options: ReadOptions): Block {
  const selector = activeSelector(args);
  if (flags["header_only"] === true) return headerBlock(file);
  const since = textOf(flags, "diff_since");
  if (since !== undefined) return diffBlock(context, file, since);
  if (mediaKind(file.path) === "notebook" && (selector === null || selector === "cell") && args["json_depth"] === undefined) return readNotebook(file, args);
  if (selector === "json_path" || args["json_depth"] !== undefined) return readJsonValue(file, args);
  if (selector === "cell") throw invalid("Pole cell dotyczy wyłącznie notebooków (.ipynb).");
  const syntax = textOf(flags, "syntax");
  if (selector === null && (syntax !== undefined || flags["outline_first"] === true)) return outlineBlock(context, file, syntax === "symbols");
  return linesBlock(context, settings, file, args, flags, options);
}

function unchangedBlock(path: string, digest: string): Block {
  return { ...plainBlock(path, digest, "sha256=" + digest.slice(0, 12), [], { kind: "unchanged", sha256: digest }), unchanged: true };
}

/** Odpowiedź bez czytania pliku, gdy stan sesji potwierdza zgodność rozmiaru, czasu zmiany i skrótu. */
function knownWithoutRead(context: ToolContext, located: Located, expected: string | undefined): Block | null {
  if (expected === undefined) return null;
  const record = readState(context).get(located.path);
  const same = record !== undefined && record.mtimeMs === located.stats.mtimeMs && record.size === located.stats.size && record.sha256.startsWith(expected.toLowerCase());
  return same ? unchangedBlock(located.path, record.sha256) : null;
}

async function readTarget(context: ToolContext, settings: FilesSettings, target: Target, flags: Input, options: ReadOptions): Promise<Block> {
  const remote = isRemote(context);
  const located = remote ? await locateRemote(context, target.file_path) : locate(context, target.file_path);
  const quick = knownWithoutRead(context, located, options.expected);
  if (quick !== null) return quick;
  const kind = mediaKind(located.path);
  if (remote && (kind === "image" || kind === "pdf")) throw new ToolError("unsupported_remote", "Odczyt obrazów i dokumentów PDF nie działa na celu zdalnym: " + located.path + ".", "Plik pobiera się na host lokalny poleceniem terminala, a odczytuje lokalnie.");
  if (kind === "image") return readImage(settings, located);
  if (kind === "pdf") return readPdf(context, settings, located, { ...target.args, pages: flags["pages"], pdf_mode: flags["pdf_mode"] });
  const selective = TARGET_KEYS.some((name) => target.args[name] !== undefined) || flags["header_only"] === true;
  const file = remote ? await loadTextRemote(context, settings, located, selective) : loadText(context, settings, located, selective);
  if (options.expected !== undefined && file.sha256.startsWith(options.expected.toLowerCase())) return unchangedBlock(file.path, file.sha256);
  const block = textBlock(context, settings, file, target.args, flags, options);
  const partial = block.data["kind"] === "text" ? block.data["partial"] === true : block.data["kind"] !== "notebook" || target.args["cell"] !== undefined;
  recordRead(context, file.path, { sha256: file.sha256, mtimeMs: file.mtimeMs, size: file.size, lines: file.lines.length, partial, at: context.clock.now() });
  readState(context).remember(file.path, file.sha256, file.text);
  return block;
}

function firstLine(block: Block): number {
  const spans = block.data["spans"] as Array<[number, number]> | undefined;
  return spans?.[0]?.[0] ?? 1;
}

/** Funkcja dotyczy: liczba początkowych wierszy mieszczących się w budżecie znaków. */
function rowsWithin(block: Block, budget: number): number {
  let used = 0;
  let count = 0;
  for (const row of block.rows) {
    used += row.text.length + 1;
    if (used > budget) break;
    count += 1;
  }
  return count;
}

function lastVisibleLine(block: Block, count: number): number {
  let last = firstLine(block) - 1;
  for (const row of block.rows.slice(0, count)) last = Math.max(last, row.last);
  return last;
}

/**
 * Funkcja dotyczy: wynik jednego celu: nagłówek, zarys i treść. Gdy treść przekracza limit znaków, nagłówek podaje ostatni
 * wiersz widoczny w kontekście i `next_offset`; pełny wynik zapisuje rdzeń w pliku wyniku.
 */
function composeSingle(block: Block, limit: number, quiet: boolean): string {
  const body = block.rows.map((row) => row.text);
  if (quiet) return body.join("\n");
  const framed = block.outline.length > 0 ? ["# zarys (wiersze, element)", ...block.outline, "# treść"] : [];
  let head = "@ " + (block.unchanged ? "bez zmian " : "") + block.head;
  let next = block.nextOffset;
  if (block.lined) {
    const fixed = head.length + 1 + framed.reduce((sum, row) => sum + row.length + 1, 0);
    const visible = rowsWithin(block, limit - fixed - NOTE_RESERVE);
    if (visible < block.rows.length) {
      const last = lastVisibleLine(block, visible);
      head += " w limicie do w. " + String(last);
      if (block.contiguous) next = last + 1;
    }
  }
  if (next !== null) head += " next_offset=" + String(next);
  return [head, ...framed, ...body].join("\n");
}

/** Dzieli budżet znaków między cele: cel krótszy od udziału oddaje nadwyżkę pozostałym. */
function allot(sizes: readonly number[], budget: number): number[] {
  const shares = sizes.map(() => 0);
  let pending = sizes.map((_, index) => index);
  let left = Math.max(0, budget);
  while (pending.length > 0) {
    const share = Math.floor(left / pending.length);
    const small = pending.filter((index) => (sizes[index] ?? 0) <= share);
    if (small.length === 0) {
      for (const index of pending) shares[index] = share;
      break;
    }
    for (const index of small) {
      shares[index] = sizes[index] ?? 0;
      left -= sizes[index] ?? 0;
    }
    pending = pending.filter((index) => (sizes[index] ?? 0) > share);
  }
  return shares;
}

function blockLines(block: Block, label: string): string[] {
  const mark = block.unchanged ? "= " : "@ ";
  const next = block.nextOffset === null ? "" : " next_offset=" + String(block.nextOffset);
  return [mark + label + (block.head === "" ? "" : " " + block.head) + next, ...block.rows.map((row) => row.text)];
}

function cutBlock(block: Block, label: string, share: number): string[] {
  const head = "@ " + label + " " + block.head;
  const count = rowsWithin(block, share - head.length - 1 - CUT_NOTE_RESERVE);
  const omitted = block.rows.length - count;
  const next = block.lined && block.contiguous ? "; next_offset=" + String(lastVisibleLine(block, count) + 1) : "";
  return [head, ...block.rows.slice(0, count).map((row) => row.text), "…[+" + String(omitted) + " w." + next + "]"];
}

/**
 * Wynik wielu celów z podziałem limitu znaków: cele ucięte kończy wiersz z liczbą pominiętych wierszy,
 * a pełna treść wszystkich celów trafia do pliku w katalogu sesji wskazanego w pierwszym wierszu.
 */
function composeMulti(context: ToolContext, blocks: readonly Block[], limit: number): string {
  const prefix = commonDirectory(blocks.map((block) => block.path));
  const labels = blocks.map((block) => block.path.slice(prefix.length));
  const full = blocks.map((block, index) => blockLines(block, labels[index] ?? block.path));
  const sizes = full.map((lines) => lines.join("\n").length + 1);
  const lead = prefix === "" ? "" : "# " + prefix;
  const total = sizes.reduce((sum, size) => sum + size, 0) + lead.length + 1;
  if (total <= limit || limit === 0) return [...(lead === "" ? [] : [lead]), ...full.flat()].join("\n");
  const shares = allot(sizes, limit - lead.length - SESSION_NOTE_RESERVE);
  const parts = blocks.map((block, index) => ((sizes[index] ?? 0) <= (shares[index] ?? 0) ? (full[index] ?? []) : cutBlock(block, labels[index] ?? block.path, shares[index] ?? 0)));
  const cut = sizes.filter((size, index) => size > (shares[index] ?? 0)).length;
  const stored = context.session.write("files/read-" + context.call.id + ".txt", [...(lead === "" ? [] : [lead]), ...full.flat()].join("\n") + "\n");
  return [(lead === "" ? "#" : lead) + " · ucięte cele: " + String(cut) + "; pełna treść: " + stored, ...parts.flat()].join("\n");
}

function blockData(block: Block): Record<string, unknown> {
  return { path: block.path, head: block.head, next_offset: block.nextOffset, unchanged: block.unchanged, ...block.data, content: block.rows.map((row) => row.text).join("\n") };
}

function failedBlock(target: Target, failure: unknown): Block {
  if (!(failure instanceof ToolError)) throw failure;
  return plainBlock(target.file_path, "", errorText(failure), [], { kind: "error", code: failure.code });
}

function expectedFor(input: Input, target: Target, single: boolean): string | undefined {
  if (single) return textOf(input, "unchanged_since");
  const known = (typeof input["known"] === "object" && input["known"] !== null ? input["known"] : {}) as Input;
  return textOf(known, target.file_path);
}

/**
 * Realizuje wywołanie narzędzia odczytu: wyznacza cele, dzieli budżet znaków, odczytuje każdy cel
 * i składa wynik tekstowy albo strukturalny, obsługując pojedynczy cel oraz wiele celów naraz.
 *
 * @param input Wartości wejściowe wywołania narzędzia (cele, selektory, parametry wspólne).
 * @param context Kontekst wywołania narzędzia dostarczający kontrolę dostępu, stan sesji,
 *   Funkcja dotyczy: zmienne środowiskowe, zegar oraz sygnał zatrzymania.
 * @returns Obietnica rozwiązywana wynikiem narzędzia z treścią odczytanych celów.
 * @throws Błąd narzędzia, gdy odczyt pojedynczego celu zakończy się niepowodzeniem.
 */
async function run(input: Input, context: ToolContext): Promise<ToolResult> {
  await authorizeRemoteRead(context, input);
  const settings = readFilesSettings(context.env);
  const targets = targetsOf(input);
  const limit = charLimit(input, context);
  const single = targets.length === 1;
  const blocks: Block[] = [];
  for (const target of targets) {
    if (context.signal.aborted) break;
    const options: ReadOptions = { limit, single, expected: expectedFor(input, target, single) };
    try {
      blocks.push(await readTarget(context, settings, target, input, options));
    } catch (failure) {
      if (single) throw failure;
      blocks.push(failedBlock(target, failure));
    }
  }
  const first = blocks[0];
  if (first === undefined) return { text: "przerwano przed odczytem", isError: true };
  const data: Record<string, unknown> = single ? blockData(first) : { files: blocks.map(blockData) };
  const failed = blocks.every((block) => block.data["kind"] === "error");
  if (wantsJson(input)) return { text: JSON.stringify(pickFields(data, listOf(input, "fields"))), data, isError: failed };
  const text = single ? composeSingle(first, limit, input["verbosity"] === "quiet") : composeMulti(context, blocks, limit);
  const result: ToolResult = { text, data, isError: failed };
  if (single && first.view !== undefined) result.view = first.view;
  return result;
}

/** Stała dotyczy: definicja narzędzia `Read` udostępniającego odczyt plików tekstowych, obrazów, dokumentów PDF i notebooków. */
const read: ToolDefinition = defineTool<Input>({
  name: "Read",
  title: "Odczyt pliku",
  description:
    "Czyta plik tekstowy, obraz, PDF albo notebook; jedno wywołanie obsługuje wiele plików i zakresów. Pierwszy wiersz wyniku (@) podaje sha256 (12 znaków, wartość dla expect_sha256 i unchanged_since), zakres i liczbę wierszy oraz next_offset; treść ma numery w postaci 12│, a seria pustych wierszy jest zwijana do 13–15│.\n" +
    "- Zakres wybiera jeden selektor: offset z limit, ranges, tail, around, symbol, section, key, cell albo json_path; granice elementu (funkcja, sekcja, klucz) wyznacza narzędzie.\n" +
    "- Plik dłuższy niż limit znaków bez selektora zwraca zarys (wiersze i nazwy elementów) oraz początek treści; cel do edycji odczytuje następnie symbol, section, key albo ranges.\n" +
    "- targets czyta wiele zakresów i plików naraz z podziałem limitu znaków między cele; paths czyta dodatkowe pliki z tym samym selektorem.\n" +
    "- unchanged_since (sha256) i known zwracają potwierdzenie bez treści, gdy plik się nie zmienił; diff_since zwraca różnicę względem wcześniejszego odczytu.\n" +
    "- Listę plików zwraca SearchFile, treść wielu plików przeszukuje SearchContent.",
  sideEffects: "read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  inputSchema: {
    type: "object",
    properties: {
      file_path: { type: "string", minLength: 1, description: "Ścieżka pliku do odczytu. Domyślnie brak (wymagany, gdy paths i targets są pominięte)." },
      ...SELECTOR_PROPERTIES,
      paths: { type: "array", items: { type: "string", minLength: 1 }, maxItems: FILES_MAX, description: "Dodatkowe pliki do odczytu; razem z file_path najwyżej 20. Domyślnie brak." },
      targets: {
        type: "array",
        minItems: 1,
        maxItems: FILES_MAX,
        items: {
          type: "object",
          properties: { file_path: { type: "string", minLength: 1, description: "Ścieżka pliku celu. Domyślnie file_path wywołania." }, ...SELECTOR_PROPERTIES },
          additionalProperties: false,
        },
        description: "Cele odczytu [{file_path, ranges | symbol | section | key | offset, limit | tail | around | cell | json_path}]; najwyżej 20, limit znaków dzielony między cele. Domyślnie brak.",
      },
      pages: { type: "string", pattern: "^[0-9, -]+$", description: "Strony PDF (3, 1-5 albo 2,5-7); najwyżej 20 stron. Domyślnie pierwsze 20 stron." },
      pdf_mode: { type: "string", enum: ["text", "image"], description: "Tryb PDF: text albo image (strony jako obrazy PNG w katalogu sesji, najwyżej 3). Domyślnie text." },
      syntax: { type: "string", enum: ["outline", "symbols"], description: "Wartość outline zwraca zarys pliku; symbols zwraca wyłącznie funkcje, metody, klasy i typy z numerami wierszy (bez treści). Domyślnie brak." },
      outline_first: { type: "boolean", description: "Zwraca zarys pliku zamiast treści, gdy wywołanie nie ma selektora. Domyślnie false." },
      header_only: { type: "boolean", description: "Zwraca tylko sha256, liczbę wierszy, rozmiar, czas zmiany, EOL i kodowanie. Domyślnie false." },
      numbers: { type: "boolean", description: "Dodaje numery wierszy i zwija serie pustych wierszy; false zwraca treść dosłowną. Domyślnie true." },
      diff_since: { type: "string", minLength: 4, maxLength: 64, description: "Początek sha256 wcześniejszego odczytu albo last; wynik zawiera różnicę względem tego odczytu. Domyślnie brak." },
      known: { type: "object", description: "Znane sha256 plików {ścieżka: początek sha256, co najmniej 6 znaków}; plik zgodny daje wiersz = zamiast treści (odczyt wielu plików). Domyślnie brak." },
      ...SHARED_PROPERTIES,
    },
    additionalProperties: false,
  },
  run,
});

export { read, targetsOf, allot, composeSingle };
export type { Target };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
