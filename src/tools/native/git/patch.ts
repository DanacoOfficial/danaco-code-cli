// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: git/patch (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł przetwarza różnice git: rozdziela różnicę unified na pliki
//   i fragmenty, czyta wynik numstat i raw, składa poprawną różnicę pojedynczego pliku,
//   zawęża fragmenty do wybranych wierszy, rozpoznaje bloki przeniesione i pliki zwijane
//   oraz składa zwięzłą postać różnicy przeznaczoną do wyniku narzędzia.
// Zależności: funkcja `sha256` warstwy bezpieczeństwa oraz funkcja `signed` modułu
//   `common` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { sha256 } from "../safety/index.ts";
import { signed } from "./common.ts";

/** Typ dotyczy: fragment różnicy pliku: nagłówek, zakresy wierszy starej i nowej wersji, wiersze oraz liczniki zmian. */
interface Hunk {
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: string[];
  added: number;
  removed: number;
}

/** Stan pliku w różnicy: dodany, usunięty, zmieniony albo o zmienionej nazwie. */
type FileStatus = "A" | "D" | "M" | "R";

/** Typ dotyczy: zmiana jednego pliku: nagłówek różnicy, fragmenty i liczniki wierszy. */
interface PatchFile {
  path: string;
  from: string;
  status: FileStatus;
  binary: boolean;
  header: string[];
  hunks: Hunk[];
  added: number;
  removed: number;
}

/** Typ dotyczy: wiersz dodany fragmentu wraz z numerem w nowej wersji pliku. */
interface AddedLine {
  line: number;
  text: string;
}

/** Typ dotyczy: opcje złożenia zwięzłej postaci różnicy: samo zestawienie, oznaczanie bloków przeniesionych, postać skrócona i jednostka liczników. */
interface RenderOptions {
  statOnly?: boolean;
  moved?: boolean;
  quiet?: boolean;
  /** Jednostka liczników wiersza sumy z odstępem na końcu (na przykład `słowa `); bez niej liczone są wiersze. */
  unit?: string;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const LOCKS = new Set(["package-lock.json", "bun.lock", "bun.lockb", "yarn.lock", "pnpm-lock.yaml", "Cargo.lock", "poetry.lock", "uv.lock", "go.sum", "composer.lock", "Gemfile.lock", "flake.lock"]);
const GENERATED = [/\.min\.(js|css)$/, /\.map$/, /\.snap$/, /\.pb\.go$/, /_pb2\.py$/, /\.generated\./, /(^|\/)(dist|build|node_modules|vendor|__snapshots__)\//];
const MOVED_MIN_LINES = 3;

function emptyFile(header: string): PatchFile {
  const path = /^diff --git a\/(.*) b\/\1$/.exec(header)?.[1] ?? "";
  return { path, from: "", status: "M", binary: false, header: [header], hunks: [], added: 0, removed: 0 };
}

function readHeaderLine(file: PatchFile, line: string): void {
  if (line.startsWith("new file mode")) file.status = "A";
  else if (line.startsWith("deleted file mode")) file.status = "D";
  else if (line.startsWith("rename from ")) {
    file.status = "R";
    file.from = line.slice(12);
  } else if (line.startsWith("rename to ")) file.path = line.slice(10);
  else if (line.startsWith("+++ b/")) file.path = line.slice(6);
  else if (line.startsWith("--- a/") && file.path === "") file.path = line.slice(6);
  else if (line.startsWith("Binary files ") || line === "GIT binary patch") file.binary = true;
}

function openHunk(line: string, match: RegExpExecArray): Hunk {
  return { header: line, oldStart: Number(match[1]), oldCount: Number(match[2] ?? 1), newStart: Number(match[3]), newCount: Number(match[4] ?? 1), lines: [], added: 0, removed: 0 };
}

function readHunkLine(file: PatchFile, hunk: Hunk, line: string): void {
  hunk.lines.push(line);
  if (line.startsWith("+")) {
    hunk.added += 1;
    file.added += 1;
  } else if (line.startsWith("-")) {
    hunk.removed += 1;
    file.removed += 1;
  }
}

/** Dzieli różnicę unified na pliki i fragmenty. */
function splitPatch(patch: string): PatchFile[] {
  const files: PatchFile[] = [];
  const lines = patch.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  let file: PatchFile | undefined;
  let hunk: Hunk | undefined;
  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      file = emptyFile(line);
      hunk = undefined;
      files.push(file);
      continue;
    }
    if (file === undefined) continue;
    const match = HUNK.exec(line);
    if (match !== null) {
      hunk = openHunk(line, match);
      file.hunks.push(hunk);
    } else if (hunk === undefined) {
      file.header.push(line);
      readHeaderLine(file, line);
    } else readHunkLine(file, hunk, line);
  }
  return files;
}

/** Funkcja dotyczy: wiersze dodane fragmentu z numerami w nowej wersji pliku. */
function addedLines(hunk: Hunk): AddedLine[] {
  const result: AddedLine[] = [];
  let line = hunk.newStart;
  for (const entry of hunk.lines) {
    if (entry.startsWith("+")) result.push({ line, text: entry.slice(1) });
    if (!entry.startsWith("-") && !entry.startsWith("\\")) line += 1;
  }
  return result;
}

/** Funkcja dotyczy: rodzaj pliku zwijanego do jednego wiersza albo pusty napis. */
function noiseKind(file: PatchFile): string {
  if (file.binary) return "binarny";
  const name = file.path.split("/").pop() ?? "";
  if (LOCKS.has(name)) return "blokada zależności";
  return GENERATED.some((pattern) => pattern.test(file.path)) ? "generowany" : "";
}

/** Wiersz etykiety pliku: stan, nazwa (ze starą nazwą przy zmianie nazwy), liczniki zmian oraz adnotacja zwinięcia. */
function fileLabel(file: PatchFile): string {
  const name = file.status === "R" && file.from !== "" ? file.from + "→" + file.path : file.path;
  const noise = noiseKind(file);
  return file.status + " " + name + (file.binary ? "" : " " + signed(file.added, file.removed)) + (noise === "" ? "" : " (zwinięty: " + noise + ")");
}

/** Funkcja dotyczy: odcisk fragmentu: sześć znaków skrótu treści, odporny na przesunięcie numerów wierszy. */
function hunkHash(hunk: Hunk): string {
  return sha256(hunk.lines.join("\n")).slice(0, 6);
}

/** Funkcja dotyczy: identyfikator fragmentu: ścieżka pliku, numer fragmentu oraz odcisk jego treści. */
function hunkId(file: PatchFile, index: number): string {
  const hunk = file.hunks[index];
  return file.path + "#" + String(index + 1) + (hunk === undefined ? "" : ":" + hunkHash(hunk));
}

/** Składa poprawną różnicę jednego pliku z wybranych fragmentów. */
function buildPatch(file: PatchFile, hunks: readonly Hunk[]): string {
  return [...file.header, ...hunks.flatMap((hunk) => [hunk.header, ...hunk.lines])].join("\n") + "\n";
}

function countSign(lines: readonly string[], sign: string): number {
  return lines.filter((line) => line.startsWith(sign)).length;
}

interface Row {
  line: string;
  /** Pole dotyczy: pozycja wiersza w treści fragmentu, od 1. */
  position: number;
  /** Pole dotyczy: wiersz „\ No newline at end of file” należący do tego wiersza albo pusty napis. */
  trailer: string;
}

/** Wiersze fragmentu z blokami zmian ułożonymi parami: usunięty, dodany, usunięty, dodany; dzięki temu wiersz zostawiony jako kontekst nie zmienia kolejności treści. */
function pairedRows(lines: readonly string[]): Row[] {
  const ordered: Row[] = [];
  let removed: Row[] = [];
  let added: Row[] = [];
  let last: Row | undefined;
  const flush = (): void => {
    for (let index = 0; index < Math.max(removed.length, added.length); index += 1) ordered.push(...[removed[index], added[index]].filter((row) => row !== undefined));
    removed = [];
    added = [];
  };
  lines.forEach((line, index) => {
    const sign = signOf(line);
    if (sign === "\\") {
      if (last !== undefined) last.trailer = line;
      return;
    }
    last = { line, position: index + 1, trailer: "" };
    if (sign === "-") removed.push(last);
    else if (sign === "+") added.push(last);
    else {
      flush();
      ordered.push(last);
    }
  });
  flush();
  return ordered;
}

/**
 * Funkcja dotyczy: fragment zawężony do wybranych wierszy zmian (pozycje od 1 w treści fragmentu). Wiersz zmiany spoza wyboru znika albo staje się kontekstem,
 * zależnie od wersji pliku, na którą łatka będzie nakładana: przy `reverse` jest nią nowa wersja (zdjęcie z indeksu, odrzucenie zmian).
 */
function partialHunk(hunk: Hunk, rows: ReadonlySet<number>, reverse: boolean): Hunk {
  const absent = reverse ? "-" : "+";
  const lines: string[] = [];
  for (const row of pairedRows(hunk.lines)) {
    const sign = signOf(row.line);
    const chosen = sign === " " || rows.has(row.position);
    if (!chosen && sign === absent) continue;
    lines.push(chosen ? row.line : " " + row.line.slice(1));
    if (row.trailer !== "") lines.push(row.trailer);
  }
  const added = countSign(lines, "+");
  const removed = countSign(lines, "-");
  const context = countSign(lines, " ");
  const header = "@@ -" + String(hunk.oldStart) + "," + String(context + removed) + " +" + String(hunk.newStart) + "," + String(context + added) + " @@";
  return { header, oldStart: hunk.oldStart, oldCount: context + removed, newStart: hunk.newStart, newCount: context + added, lines, added, removed };
}

interface Run {
  hunk: Hunk;
  file: PatchFile;
  start: number;
  length: number;
  sign: string;
  line: number;
  key: string;
}

function signOf(line: string | undefined): string {
  return (line ?? "")[0] ?? " ";
}

/** Funkcja dotyczy: koniec ciągu wierszy o tym samym znaku zaczynającego się na pozycji `index`. */
function runEnd(lines: readonly string[], index: number): number {
  const sign = signOf(lines[index]);
  let end = index;
  while (end < lines.length && signOf(lines[end]) === sign) end += 1;
  return end;
}

/** Funkcja dotyczy: klucz porównania bloku: treść wierszy bez znaku i białych znaków brzegowych; pusty dla bloku samych białych znaków. */
function runKey(lines: readonly string[]): string {
  const key = lines.map((line) => line.slice(1).trim()).join("\n");
  return key.replace(/\s/g, "").length > 0 ? key : "";
}

function hunkRuns(file: PatchFile, hunk: Hunk): Run[] {
  const runs: Run[] = [];
  let oldLine = hunk.oldStart;
  let newLine = hunk.newStart;
  for (let index = 0; index < hunk.lines.length; ) {
    const sign = signOf(hunk.lines[index]);
    const end = runEnd(hunk.lines, index);
    const length = end - index;
    const changed = sign === "+" || sign === "-";
    const key = changed && length >= MOVED_MIN_LINES ? runKey(hunk.lines.slice(index, end)) : "";
    if (key !== "") runs.push({ hunk, file, start: index, length, sign, line: sign === "+" ? newLine : oldLine, key });
    const step = sign === "\\" ? 0 : length;
    if (sign !== "+") oldLine += step;
    if (sign !== "-") newLine += step;
    index = end;
  }
  return runs;
}

/** Zastępuje bloki przeniesione (usunięte w jednym miejscu, dodane w innym) jednym wierszem opisu; zwraca liczbę bloków. */
function markMoved(files: PatchFile[]): number {
  const runs = files.flatMap((file) => file.hunks.flatMap((hunk) => hunkRuns(file, hunk)));
  const removed = new Map<string, Run>();
  for (const run of runs) if (run.sign === "-" && !removed.has(run.key)) removed.set(run.key, run);
  const pairs: Array<[Run, Run]> = [];
  for (const run of runs) {
    const source = run.sign === "+" ? removed.get(run.key) : undefined;
    if (source === undefined) continue;
    removed.delete(run.key);
    pairs.push([source, run]);
  }
  const replacements = pairs.flatMap(([source, target]) => [
    { run: source, note: "~ przeniesiono " + String(source.length) + " w. → " + target.file.path + ":" + String(target.line) },
    { run: target, note: "~ przeniesiono " + String(target.length) + " w. ← " + source.file.path + ":" + String(source.line) },
  ]);
  replacements.sort((left, right) => right.run.start - left.run.start);
  for (const { run, note } of replacements) run.hunk.lines.splice(run.start, run.length, note);
  return pairs.length;
}

/** Zostawia fragmenty obejmujące wskazany zakres wierszy nowej wersji pliku. */
function hunksInRange(file: PatchFile, firstLine: number, lastLine: number): Hunk[] {
  return file.hunks.filter((hunk) => hunk.newStart <= lastLine && hunk.newStart + Math.max(hunk.newCount, 1) - 1 >= firstLine);
}

/** Funkcja dotyczy: suma liczby dodanych i usuniętych wierszy wszystkich plików. */
function totals(files: readonly PatchFile[]): { added: number; removed: number } {
  return files.reduce((sum, file) => ({ added: sum.added + file.added, removed: sum.removed + file.removed }), { added: 0, removed: 0 });
}

function summaryLine(files: readonly PatchFile[], moved: number, unit = ""): string {
  const sum = totals(files);
  return "pliki " + String(files.length) + " | " + unit + signed(sum.added, sum.removed) + (moved > 0 ? " | przeniesione bloki " + String(moved) : "");
}

/** Funkcja dotyczy: zwięzła postać różnicy: wiersz sumy, zestawienie plików, potem fragmenty bez nagłówków git; pliki generowane, blokad i binarne w jednym wierszu. */
function renderFiles(files: PatchFile[], options: RenderOptions = {}): string {
  if (files.length === 0) return "brak zmian";
  const moved = options.moved === true ? markMoved(files) : 0;
  const lines = [summaryLine(files, moved, options.unit)];
  if (options.quiet === true) return lines.join("\n");
  const single = files.length === 1;
  if (!single || options.statOnly === true) lines.push(...files.map(fileLabel));
  if (options.statOnly === true) return lines.join("\n");
  for (const file of files) {
    if (noiseKind(file) !== "") {
      if (single) lines.push(fileLabel(file));
      continue;
    }
    lines.push(single ? fileLabel(file) : "--- " + file.path);
    for (const hunk of file.hunks) lines.push(hunk.header, ...hunk.lines);
  }
  return lines.join("\n");
}

/** Typ dotyczy: stan pliku z wiersza `--raw`: litera stanu i ścieżki. */
interface RawEntry {
  status: FileStatus;
  from: string;
  path: string;
}

/** Litera stanu `--raw` jako stan pliku; kopia jest plikiem nowym, a zmiana typu zmianą. */
function rawStatus(code: string): FileStatus {
  const letter = code.charAt(0);
  if (letter === "C") return "A";
  return letter === "A" || letter === "D" || letter === "R" ? letter : "M";
}

/** Nadaje plikom stan z wierszy `--raw`, które git podaje w tej samej kolejności co `--numstat`; przy innej liczbie wierszy stan pozostaje. */
function applyRaw(files: PatchFile[], raw: readonly RawEntry[]): PatchFile[] {
  if (raw.length !== files.length) return files;
  for (const [index, file] of files.entries()) {
    const entry = raw[index];
    if (entry === undefined) continue;
    file.status = entry.status;
    if (entry.status === "R") {
      file.from = entry.from;
      file.path = entry.path;
    }
  }
  return files;
}

/** Funkcja dotyczy: wiersze `--raw` wyniku bez `-z`: metadane, tabulator i ścieżka albo dwie ścieżki przy zmianie nazwy. */
function rawLines(body: string): RawEntry[] {
  const entries: RawEntry[] = [];
  for (const line of body.split("\n")) {
    const match = /^:\d+ \d+ \w+ \w+ ([A-Z])\d*\t([^\t]+)(?:\t([^\t]+))?$/.exec(line);
    if (match === null) continue;
    const status = rawStatus(match[1] ?? "");
    entries.push({ status, from: match[3] === undefined ? "" : (match[2] ?? ""), path: match[3] ?? match[2] ?? "" });
  }
  return entries;
}

/** Funkcja dotyczy: wiersz `--raw` wyniku `-z`: metadane, a w kolejnych rekordach ścieżka albo dwie ścieżki przy zmianie nazwy i kopii. */
function rawRecord(records: readonly string[], index: number): { entry: RawEntry; used: number } {
  const code = (records[index] ?? "").split(" ").at(-1) ?? "";
  const status = rawStatus(code);
  if (code.startsWith("R") || code.startsWith("C")) return { entry: { status, from: records[index + 1] ?? "", path: records[index + 2] ?? "" }, used: 2 };
  return { entry: { status, from: "", path: records[index + 1] ?? "" }, used: 1 };
}

/** Czyta wynik `--numstat -z` jako pliki bez fragmentów; z wierszami `--raw` w tym samym wyniku pliki dostają stan A, D, M albo R. */
function parseNumstat(output: string): PatchFile[] {
  const files: PatchFile[] = [];
  const raw: RawEntry[] = [];
  const records = output.split("\0");
  for (let index = 0; index < records.length; index += 1) {
    if (/^:\d/.test(records[index] ?? "")) {
      const { entry, used } = rawRecord(records, index);
      raw.push(entry);
      index += used;
      continue;
    }
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(records[index] ?? "");
    if (match === null) continue;
    const binary = match[1] === "-";
    const file: PatchFile = { path: match[3] ?? "", from: "", status: "M", binary, header: [], hunks: [], added: binary ? 0 : Number(match[1]), removed: binary ? 0 : Number(match[2]) };
    if (file.path === "") {
      file.from = records[index + 1] ?? "";
      file.path = records[index + 2] ?? "";
      file.status = "R";
      index += 2;
    }
    files.push(file);
  }
  return applyRaw(files, raw);
}

/** Funkcja dotyczy: strukturalny opis pliku różnicy do danych wyniku: ścieżka, nazwa źródłowa, stan, znacznik binarny, liczniki zmian i liczba fragmentów. */
function fileData(file: PatchFile): Record<string, unknown> {
  return { path: file.path, from: file.from, status: file.status, binary: file.binary, added: file.added, removed: file.removed, hunks: file.hunks.length };
}

export { splitPatch, partialHunk, addedLines, noiseKind, fileLabel, hunkHash, hunkId, buildPatch, markMoved, hunksInRange, totals, renderFiles, parseNumstat, rawLines, applyRaw, fileData };
export type { Hunk, PatchFile, FileStatus, AddedLine, RenderOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
