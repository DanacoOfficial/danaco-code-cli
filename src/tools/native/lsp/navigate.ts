// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/navigate (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł realizuje operacje nawigacji po kodzie: definicje, definicje typu,
//   implementacje, odwołania z rolą, podgląd symbolu oraz wykaz symboli pliku i projektu. Każda
//   operacja korzysta z serwera języka, a przy jego braku z analizy lokalnej opartej na indeksie i
//   wyszukiwaniu wystąpień, a następnie składa wynik w raport prezentacyjny.
// Zależności: konwersja adresu pliku, typ błędu narzędzia z sektora rdzenia oraz moduły client,
//   languages, symbols i workbench programu analizy języka.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { fileURLToPath } from "node:url";
import { ToolError } from "../core/index.ts";
import { fileUri } from "./client.ts";
import { isTestPath, languageFor } from "./languages.ts";
import { LSP_KINDS, escapeRegExp, nameMatcher } from "./symbols.ts";
import type { CodeSymbol } from "./symbols.ts";
import { clip, displayPath, lspPosition } from "./workbench.ts";
import type { Position, RawRange, Report, Target, Workbench } from "./workbench.ts";

const IMPORT_LINE = /^\s*(?:import\b|from\s+\S+\s+import\b|export\s[^=]*\bfrom\b|use\s|#\s*include\b|using\s|require\b)|\brequire\s*\(|\bimport\s*\(/;
const ROLE_ORDER: readonly string[] = ["definition", "import", "usage", "test"];
const ROLE_LABELS: Readonly<Record<string, string>> = { definition: "definicja", import: "import", usage: "użycie", test: "test" };
const ROLE_TAGS: Readonly<Record<string, string>> = { definition: "[def] ", import: "[imp] ", usage: "", test: "[test] " };
const TEXT_MAX = 100;
const REFERENCE_SCAN_MAX = 5000;

/**
 * Składa wiersz podsumowania operacji nawigacji: etykietę, liczbę wyników, źródło analizy, uwagi oraz
 * zapis korzenia.
 *
 * @param label Etykieta operacji prezentowana na początku podsumowania.
 * @param count Liczba wyników operacji.
 * @param analysis Źródło wyniku: nazwa serwera języka albo oznaczenie analizy lokalnej.
 * @param bench Kontekst roboczy wywołania dostarczający uwag i zapisu korzenia.
 * @param root Korzeń projektu uwzględniany w podsumowaniu.
 * @param extra Dodatkowy człon podsumowania dołączany po liczbie wyników.
 * @returns Jednowierszowy tekst podsumowania operacji.
 */
function summaryLine(label: string, count: number, analysis: string, bench: Workbench, root: string, extra = ""): string {
  const notes = bench.notes.length === 0 ? "" : "; " + bench.notes.join("; ");
  return label + ": " + String(count) + extra + " (" + analysis + notes + ")" + bench.inPlace(root);
}

function symbolPosition(symbol: CodeSymbol): Position {
  return { path: symbol.path, line: symbol.line, column: symbol.column, text: symbol.signature };
}

/**
 * Składa raport prezentacyjny z listy miejsc w kodzie.
 *
 * @param label Etykieta operacji prezentowana w podsumowaniu.
 * @param positions Lista miejsc w kodzie objętych raportem.
 * @param analysis Źródło wyniku: nazwa serwera języka albo oznaczenie analizy lokalnej.
 * @param bench Kontekst roboczy wywołania dostarczający uwag i zapisu korzenia.
 * @param root Korzeń projektu, względem którego zapisywane są ścieżki.
 * @param limit Najwyższa liczba miejsc prezentowanych w treści raportu.
 * @returns Raport z podsumowaniem, treścią, treścią skróconą i danymi strukturalnymi.
 */
function positionsReport(label: string, positions: readonly Position[], analysis: string, bench: Workbench, root: string, limit: number): Report {
  const shown = positions.slice(0, limit);
  const more = positions.length > shown.length ? ["… +" + String(positions.length - shown.length)] : [];
  return {
    summary: summaryLine(label, positions.length, analysis, bench, root),
    body: [...shown.map((item) => displayPath(item.path, root) + ":" + String(item.line) + ":" + String(item.column) + " " + clip(item.text, TEXT_MAX)), ...more],
    brief: [...shown.map((item) => displayPath(item.path, root) + ":" + String(item.line)), ...more],
    data: { analysis, root, count: positions.length, items: shown },
  };
}

/**
 * Kieruje żądanie pozycyjne do serwera języka i sprowadza odpowiedź do listy miejsc bez powtórzeń.
 *
 * @param bench Kontekst roboczy wywołania z dostępem do serwera języka.
 * @param target Cel operacji wskazujący plik, język, korzeń i pozycję.
 * @param method Nazwa metody protokołu serwera języka do wywołania.
 * @param extra Dodatkowe parametry metody dołączane do pozycji celu.
 * @returns Lista miejsc wraz z nazwą serwera albo `null`, gdy serwer jest niedostępny lub zwrócił błąd.
 */
async function serverPositions(bench: Workbench, target: Target, method: string, extra: Record<string, unknown> = {}): Promise<{ positions: Position[]; server: string } | null> {
  return bench.withServer(target.language, target.root, async (client) => {
    bench.open(client, target.path);
    if (method === "textDocument/references") await bench.openCandidates(client, target);
    const raw = await bench.ask(client, method, { ...lspPosition(target), ...extra });
    return { positions: bench.positions(raw), server: client.name };
  });
}

/** Funkcja dotyczy: definicje nazwy z analizy lokalnej: najpierw z pliku celu, potem z indeksu korzenia projektu. */
async function localDefinitions(bench: Workbench, target: Target): Promise<CodeSymbol[]> {
  if (target.word === "") return [];
  const own = bench.symbols(target.path).filter((symbol) => symbol.name === target.word);
  const indexed = (await bench.index(target.root)).symbols.filter((symbol) => symbol.name === target.word);
  const seen = new Set(own.map((symbol) => symbol.path + ":" + String(symbol.line)));
  return [...own, ...indexed.filter((symbol) => !seen.has(symbol.path + ":" + String(symbol.line)))];
}

/**
 * Wyznacza definicje symbolu i składa z nich raport; przy braku wyniku serwera stosuje definicje z indeksu.
 *
 * @param bench Kontekst roboczy wywołania.
 * @param target Cel operacji wskazujący symbol.
 * @param limit Najwyższa liczba definicji prezentowanych w treści raportu.
 * @returns Raport z definicjami symbolu.
 */
async function definition(bench: Workbench, target: Target, limit: number): Promise<Report> {
  const served = await serverPositions(bench, target, "textDocument/definition");
  if (served !== null && served.positions.length > 0) return positionsReport("definicje", served.positions, served.server, bench, target.root, limit);
  return positionsReport("definicje", (await localDefinitions(bench, target)).map(symbolPosition), "index", bench, target.root, limit);
}

/**
 * Wyznacza definicje typu symbolu i składa z nich raport.
 *
 * @param bench Kontekst roboczy wywołania.
 * @param target Cel operacji wskazujący symbol.
 * @param limit Najwyższa liczba definicji typu prezentowanych w treści raportu.
 * @returns Raport z definicjami typu symbolu.
 * @throws ToolError o kodzie `unavailable`, gdy serwer języka nie jest dostępny.
 */
async function typeDefinition(bench: Workbench, target: Target, limit: number): Promise<Report> {
  const served = await serverPositions(bench, target, "textDocument/typeDefinition");
  if (served === null) throw new ToolError("unavailable", "Operacja type_definition wymaga serwera języka " + target.language + ".", bench.notes.join("; "));
  return positionsReport("definicje typu", served.positions, served.server, bench, target.root, limit);
}

/** Typy rozszerzające albo implementujące nazwę według sygnatur z indeksu (analiza lokalna). */
async function localImplementations(bench: Workbench, target: Target): Promise<Position[]> {
  const name = escapeRegExp(target.word);
  const pattern = new RegExp("(?:\\b(?:extends|implements|for)\\b[^{]*|[(:,]\\s*)(?<![\\w$])" + name + "(?![\\w$])");
  const kinds = new Set(["class", "struct", "interface", "enum"]);
  return (await bench.index(target.root)).symbols.filter((symbol) => kinds.has(symbol.kind) && symbol.name !== target.word && pattern.test(symbol.signature)).map(symbolPosition);
}

/**
 * Wyznacza implementacje symbolu i składa z nich raport; przy braku wyniku serwera stosuje analizę lokalną.
 *
 * @param bench Kontekst roboczy wywołania.
 * @param target Cel operacji wskazujący symbol.
 * @param limit Najwyższa liczba implementacji prezentowanych w treści raportu.
 * @returns Raport z implementacjami symbolu.
 */
async function implementations(bench: Workbench, target: Target, limit: number): Promise<Report> {
  const served = await serverPositions(bench, target, "textDocument/implementation");
  if (served !== null && served.positions.length > 0) return positionsReport("implementacje", served.positions, served.server, bench, target.root, limit);
  return positionsReport("implementacje", target.word === "" ? [] : await localImplementations(bench, target), "index", bench, target.root, limit);
}

/**
 * Wyznacza kolumnę pierwszego wystąpienia całego słowa w wierszu.
 *
 * @param lineText Treść wiersza, w którym poszukiwane jest słowo.
 * @param word Słowo poszukiwane jako cały identyfikator.
 * @returns Kolumna liczona od jednego; wartość jeden, gdy słowa nie znaleziono.
 */
function wordColumn(lineText: string, word: string): number {
  const match = new RegExp("(?<![\\w$])" + escapeRegExp(word) + "(?![\\w$])").exec(lineText);
  return match === null ? 1 : match.index + 1;
}

/** Funkcja dotyczy: wystąpienia identyfikatora w kodzie plików źródłowych korzenia (analiza lokalna, bez komentarzy i napisów). */
async function textReferences(bench: Workbench, target: Target): Promise<Position[]> {
  if (target.word === "") return [];
  const report = await bench.scan(target.word, target.root, REFERENCE_SCAN_MAX);
  return report.references
    .filter((reference) => reference.region === "code" && reference.line > 0 && languageFor(reference.path) !== null)
    .map((reference) => {
      const text = bench.lineText(reference.path, reference.line);
      return { path: reference.path, line: reference.line, column: wordColumn(text, target.word), text: text.trim() };
    });
}

function roleOf(bench: Workbench, position: Position, word: string): string {
  if (bench.symbols(position.path).some((symbol) => symbol.name === word && symbol.line === position.line)) return "definition";
  if (IMPORT_LINE.test(position.text)) return "import";
  return isTestPath(position.path) ? "test" : "usage";
}

function groupByFile(positions: readonly Position[]): Map<string, Position[]> {
  const groups = new Map<string, Position[]>();
  for (const position of positions) groups.set(position.path, [...(groups.get(position.path) ?? []), position]);
  return groups;
}

/** Funkcja dotyczy: odwołania z rolą (definicja, import, użycie, test), posortowane według pliku i wiersza. */
async function collectReferences(bench: Workbench, target: Target, includeDeclaration: boolean): Promise<{ positions: Position[]; analysis: string }> {
  const served = await serverPositions(bench, target, "textDocument/references", { context: { includeDeclaration } });
  const positions = served === null ? await textReferences(bench, target) : served.positions;
  const tagged = positions.map((position) => ({ ...position, role: roleOf(bench, position, target.word) })).filter((position) => includeDeclaration || position.role !== "definition");
  tagged.sort((left, right) => (left.path === right.path ? left.line - right.line : left.path < right.path ? -1 : 1));
  return { positions: tagged, analysis: served === null ? "text" : served.server };
}

function roleCounts(positions: readonly Position[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const position of positions) counts[position.role ?? "usage"] = (counts[position.role ?? "usage"] ?? 0) + 1;
  return counts;
}

/**
 * Zbiera odwołania do symbolu z podziałem na role i składa z nich raport pogrupowany według plików.
 *
 * @param bench Kontekst roboczy wywołania.
 * @param target Cel operacji wskazujący symbol.
 * @param includeDeclaration Decyduje, czy wśród odwołań uwzględnić definicje symbolu.
 * @param limit Najwyższa liczba odwołań prezentowanych w treści raportu.
 * @returns Raport z odwołaniami do symbolu oraz podziałem na role.
 */
async function references(bench: Workbench, target: Target, includeDeclaration: boolean, limit: number): Promise<Report> {
  const found = await collectReferences(bench, target, includeDeclaration);
  const counts = roleCounts(found.positions);
  const shown = found.positions.slice(0, limit);
  const groups = groupByFile(shown);
  const split = ROLE_ORDER.filter((role) => counts[role] !== undefined).map((role) => (ROLE_LABELS[role] ?? role) + " " + String(counts[role])).join(", ");
  const body: string[] = [];
  const brief: string[] = [];
  for (const [path, items] of groups) {
    body.push(displayPath(path, target.root) + " [" + String(items.length) + "]");
    for (const item of items) body.push("  " + String(item.line) + " " + (ROLE_TAGS[item.role ?? "usage"] ?? "") + clip(item.text, TEXT_MAX));
    brief.push(displayPath(path, target.root) + " [" + String(items.length) + "] " + items.map((item) => String(item.line)).join(","));
  }
  if (found.positions.length > shown.length) for (const lines of [body, brief]) lines.push("… +" + String(found.positions.length - shown.length));
  const files = new Set(found.positions.map((item) => item.path)).size;
  const extra = found.positions.length === 0 ? "" : " w " + String(files) + " plikach; " + split;
  return {
    summary: summaryLine("odwołania do " + target.word, found.positions.length, found.analysis, bench, target.root, extra),
    body,
    brief,
    data: { analysis: found.analysis, root: target.root, symbol: target.word, count: found.positions.length, files, roles: counts, items: shown },
  };
}

function hoverText(contents: unknown): string {
  if (typeof contents === "string") return contents;
  if (Array.isArray(contents)) return contents.map(hoverText).filter((part) => part !== "").join("\n\n");
  const item = contents as { language?: string; value?: string } | null | undefined;
  if (item === null || item === undefined || typeof item.value !== "string") return "";
  return item.language === undefined ? item.value : "```" + item.language + "\n" + item.value + "\n```";
}

function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const end = /[.!?](?:\s|$)/.exec(flat);
  return clip(end === null ? flat : flat.slice(0, end.index + 1), 200);
}

/** Sygnatura z bloku kodu w jednym wierszu: parametry zapisane w kolejnych wierszach są łączone bez odstępu przy nawiasie i bez przecinka końcowego. */
function flatSignature(block: string): string {
  let flat = "";
  for (const line of block.trim().split("\n").map((item) => item.trim()).filter((item) => item !== "").slice(0, 12)) {
    const closing = /^[)\]}]/.test(line);
    if (closing && flat.endsWith(",")) flat = flat.slice(0, -1);
    flat += (flat === "" || closing || /[([{]$/.test(flat) ? "" : " ") + line;
  }
  return flat;
}

/** Skraca treść hover do sygnatury (pierwszy blok kodu) i pierwszego zdania dokumentacji. */
function shortenHover(text: string): { signature: string; doc: string } {
  const block = /```[^\n]*\n([\s\S]*?)```/.exec(text);
  if (block === null) {
    const lines = text.split("\n").filter((line) => line.trim() !== "");
    return { signature: clip((lines[0] ?? "").trim(), 240), doc: firstSentence(lines.slice(1).join(" ")) };
  }
  const prose = text.replace(/```[\s\S]*?```/g, " ").replace(/^[\s\-*_]+$/gm, " ");
  return { signature: clip(flatSignature(block[1] ?? ""), 240), doc: firstSentence(prose) };
}

const COMMENT_PREFIX = /^\s*(?:\/\/+|\/\*+|\*+\/?|#+|"""|''')\s?/;

/** Funkcja dotyczy: dokumentacja symbolu z kodu: komentarz bezpośrednio nad deklaracją albo docstring pod nią. */
function localDoc(bench: Workbench, symbol: CodeSymbol): string {
  const lines = (bench.text(symbol.path) ?? "").split(/\r\n|\r|\n/);
  const below = (lines[symbol.line] ?? "").trim();
  if (/^(?:[rRbBuU]{0,2})("""|''')/.test(below)) return firstSentence(below.replace(/^[rRbBuU]{0,2}("""|''')/, "").replace(/("""|''')\s*$/, ""));
  const collected: string[] = [];
  for (let index = symbol.line - 2; index >= 0 && COMMENT_PREFIX.test(lines[index] ?? ""); index -= 1) collected.unshift((lines[index] ?? "").replace(COMMENT_PREFIX, "").replace(/\*\/\s*$/, ""));
  return firstSentence(collected.join(" "));
}

/**
 * Składa podgląd symbolu z sygnaturą i dokumentacją; przy braku wyniku serwera korzysta z definicji i
 * komentarzy odczytanych z kodu.
 *
 * @param bench Kontekst roboczy wywołania.
 * @param target Cel operacji wskazujący symbol.
 * @param verbose Decyduje, czy treść podglądu obejmuje pełny tekst serwera, czy tylko skrócony opis.
 * @returns Raport z podglądem symbolu.
 */
async function hover(bench: Workbench, target: Target, verbose: boolean): Promise<Report> {
  const served = await bench.withServer(target.language, target.root, async (client) => {
    bench.open(client, target.path);
    const raw = (await bench.ask(client, "textDocument/hover", lspPosition(target))) as { contents?: unknown } | null;
    return { text: hoverText(raw?.contents).trim(), server: client.name };
  });
  if (served !== null && served.text !== "") {
    const short = shortenHover(served.text);
    const body = verbose ? served.text.split("\n") : short.doc === "" ? [] : [short.doc];
    return { summary: short.signature + " (" + served.server + ")", body, brief: [], data: { analysis: served.server, signature: short.signature, doc: short.doc, text: served.text } };
  }
  const symbols = (await localDefinitions(bench, target)).slice(0, 3);
  if (symbols.length === 0) return { summary: "brak informacji o " + (target.word === "" ? "pozycji" : target.word) + " (index)", body: [], brief: [], data: { analysis: "index", signature: "", doc: "" } };
  const items = symbols.map((symbol) => ({ kind: symbol.kind, signature: symbol.signature, doc: localDoc(bench, symbol), path: symbol.path, line: symbol.line }));
  const lines = items.map((item) => item.kind + " " + item.signature + " — " + displayPath(item.path, target.root) + ":" + String(item.line) + (item.doc === "" ? "" : "\n" + item.doc));
  const notes = bench.notes.length === 0 ? "" : "; " + bench.notes.join("; ");
  return { summary: (lines[0] ?? "").split("\n")[0] + " (index" + notes + ")", body: [...(lines[0] ?? "").split("\n").slice(1), ...lines.slice(1)], brief: [], data: { analysis: "index", signature: items[0]?.signature ?? "", doc: items[0]?.doc ?? "", items } };
}

interface RawSymbol {
  name?: string;
  kind?: number;
  detail?: string;
  containerName?: string;
  range?: RawRange;
  selectionRange?: RawRange;
  location?: { uri?: string; range?: RawRange };
  children?: RawSymbol[];
}

/** Funkcja dotyczy: symbol narzędzia z pozycji odpowiedzi serwera; `null` dla pozycji niepełnej. */
function toSymbol(bench: Workbench, item: RawSymbol, fallbackPath: string, container: string): CodeSymbol | null {
  const range = item.selectionRange ?? item.location?.range ?? item.range;
  const uri = item.location?.uri;
  const path = uri?.startsWith("file:") === true ? fileURLToPath(uri) : fallbackPath;
  if (typeof item.name !== "string" || range === undefined || path === "") return null;
  const whole = item.range ?? range;
  return { name: item.name, kind: LSP_KINDS[item.kind ?? 0] ?? "variable", path, line: range.start.line + 1, column: range.start.character + 1, end_line: whole.end.line + 1, container: item.containerName ?? container, signature: item.detail ?? "", exported: true };
}

/** Spłaszcza odpowiedź serwera (`DocumentSymbol` z zagnieżdżeniem albo `SymbolInformation`) do symboli narzędzia. */
function flattenSymbols(bench: Workbench, raw: readonly RawSymbol[], fallbackPath: string, container: string, into: CodeSymbol[]): CodeSymbol[] {
  for (const item of raw) {
    const symbol = toSymbol(bench, item, fallbackPath, container);
    if (symbol === null) continue;
    into.push(symbol);
    if (item.children !== undefined) flattenSymbols(bench, item.children, symbol.path, symbol.container === "" ? symbol.name : symbol.container + "." + symbol.name, into);
  }
  return into;
}

/**
 * Składa nazwę symbolu kwalifikowaną nazwą kontenera.
 *
 * @param symbol Symbol, którego nazwa jest składana.
 * @returns Sama nazwa symbolu albo nazwa kontenera połączona z nazwą symbolu kropką.
 */
function qualified(symbol: CodeSymbol): string {
  return symbol.container === "" ? symbol.name : symbol.container + "." + symbol.name;
}

/**
 * Wyznacza symbole jednego pliku i składa z nich raport; przy braku wyniku serwera korzysta z analizy lokalnej.
 *
 * @param bench Kontekst roboczy wywołania.
 * @param path Ścieżka pliku, którego symbole są wyznaczane.
 * @param language Nazwa języka pliku.
 * @param root Korzeń projektu, względem którego zapisywane są ścieżki.
 * @param limit Najwyższa liczba symboli prezentowanych w treści raportu.
 * @returns Raport z symbolami pliku.
 */
async function documentSymbols(bench: Workbench, path: string, language: string, root: string, limit: number): Promise<Report> {
  const served = await bench.withServer(language, root, async (client) => {
    bench.open(client, path);
    const raw = (await bench.ask(client, "textDocument/documentSymbol", { textDocument: { uri: fileUri(path) } })) as RawSymbol[] | null;
    return { symbols: flattenSymbols(bench, raw ?? [], path, "", []), server: client.name };
  });
  const symbols = served === null || served.symbols.length === 0 ? bench.symbols(path) : served.symbols;
  const analysis = served === null || served.symbols.length === 0 ? "outline" : served.server;
  const shown = symbols.slice(0, limit);
  const more = symbols.length > shown.length ? ["… +" + String(symbols.length - shown.length)] : [];
  return {
    summary: summaryLine("symbole", symbols.length, analysis, bench, displayPath(path, root)),
    body: [...shown.map((symbol) => String(symbol.line) + (symbol.end_line > symbol.line ? "-" + String(symbol.end_line) : "") + " " + symbol.kind + " " + qualified(symbol)), ...more],
    brief: [...shown.filter((symbol) => symbol.container === "").map((symbol) => String(symbol.line) + " " + symbol.kind + " " + symbol.name), ...more],
    data: { analysis, root, count: symbols.length, items: shown },
  };
}

/**
 * Składa wiersz opisu symbolu z rodzajem, nazwą, położeniem oraz kontenerem.
 *
 * @param symbol Symbol, którego wiersz opisu jest składany.
 * @param root Korzeń projektu, względem którego zapisywana jest ścieżka.
 * @returns Jednowierszowy opis symbolu.
 */
function symbolLine(symbol: CodeSymbol, root: string): string {
  return symbol.kind + " " + symbol.name + " " + displayPath(symbol.path, root) + ":" + String(symbol.line) + (symbol.container === "" ? "" : " [" + symbol.container + "]");
}

/**
 * Wyszukuje symbole w projekcie według zapytania i składa z nich raport; przy braku wyniku serwera
 * korzysta z indeksu z oceną dopasowania nazwy.
 *
 * @param bench Kontekst roboczy wywołania.
 * @param query Zapytanie określające poszukiwaną nazwę symbolu.
 * @param language Nazwa języka albo `null`, gdy wyszukiwanie serwerowe jest pomijane.
 * @param root Korzeń projektu objętego wyszukiwaniem.
 * @param limit Najwyższa liczba symboli prezentowanych w treści raportu.
 * @returns Raport z symbolami projektu pasującymi do zapytania.
 */
async function workspaceSymbols(bench: Workbench, query: string, language: string | null, root: string, limit: number): Promise<Report> {
  const served = language === null ? null : await bench.withServer(language, root, async (client) => {
    const raw = (await bench.ask(client, "workspace/symbol", { query })) as RawSymbol[] | null;
    return { symbols: flattenSymbols(bench, raw ?? [], "", "", []), server: client.name };
  });
  let symbols = served?.symbols ?? [];
  let analysis = served?.server ?? "index";
  if (symbols.length === 0) {
    const score = nameMatcher(query, "substring");
    symbols = (await bench.index(root)).symbols.map((symbol) => ({ symbol, rank: score(symbol.name) })).filter((item) => item.rank > 0).sort((left, right) => right.rank - left.rank).map((item) => item.symbol);
    analysis = "index";
  }
  const shown = symbols.slice(0, limit);
  const more = symbols.length > shown.length ? ["… +" + String(symbols.length - shown.length)] : [];
  return { summary: summaryLine("symbole " + query, symbols.length, analysis, bench, root), body: [...shown.map((symbol) => symbolLine(symbol, root)), ...more], brief: [...shown.map((symbol) => symbol.name + " " + displayPath(symbol.path, root) + ":" + String(symbol.line)), ...more], data: { analysis, root, count: symbols.length, items: shown } };
}

export { definition, typeDefinition, implementations, references, collectReferences, textReferences, localDefinitions, hover, shortenHover, documentSymbols, workspaceSymbols, symbolLine, summaryLine, positionsReport, serverPositions, wordColumn, qualified };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
