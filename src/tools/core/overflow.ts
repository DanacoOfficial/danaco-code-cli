// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł przelewu wyniku. Odpowiada za oznaczenia modelu w pierwszym wierszu wyniku, odnośniki do
// plików wyniku bieżącego wywołania oraz zapis pełnej treści długiego wyniku do pliku 0600 z
// ucięciem tekstu na granicy wiersza i jedną linią sterującą.

import { randomBytes } from "node:crypto";
import { closeSync, constants, mkdirSync, openSync, readdirSync, statSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { CoreRuntime } from "./environment.ts";
import { coreSettings, readToolHint, resultLimit } from "./settings.ts";

// --- Oznaczenia modelu i środowiska ---
/** Oznaczenie pełne: pierwszy wiersz wyniku w trybie verbose i w plikach zapisu. */
const MARK_FULL = "Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official";
/** Oznaczenie krótkie: pierwszy wiersz wyniku w pozostałych trybach. */
const MARK_SHORT = "Danaco Agent [danaco-agent-5-0] · Danaco Code CLI";
/** Oznaczenie samego modelu. */
const MARK_MODEL = "Danaco Agent [danaco-agent-5-0]";

/** Dokłada pierwszy wiersz oznaczenia (pełne przy `verbose`, krótkie poza nim); idempotentnie. */
function stampText(text: string, verbosity = "normal"): string {
  if (text.startsWith(MARK_SHORT)) return text;
  return (verbosity === "verbose" ? MARK_FULL : MARK_SHORT) + "\n" + text;
}

/** Treść bez pierwszego wiersza oznaczenia; tekst bez oznaczenia wraca bez zmian. */
function stripMark(text: string): string {
  const index = text.indexOf("\n");
  if (index < 0) return text;
  return text.slice(0, index).startsWith(MARK_SHORT) ? text.slice(index + 1) : text;
}

// --- Odnośniki do plików wyniku bieżącego wywołania ---
/**
 * Odnośnik rdzenia: plik nadwyżki (`overflow`), plik katalogu sesji (`session`, `rel`) albo inny
 * plik.
 */
interface CoreLink {
  path: string;
  description: string;
  kind: "overflow" | "session" | "file";
  rel: string;
}

/**
 * Odnośnik narzędzia: ścieżka bezwzględna albo adres `danaco://` lub `file://` z opisem, typem
 * i nazwą.
 */
interface ToolLink {
  path: string;
  description: string;
  mime: string;
  name: string;
}

/**
 * Zbiera odnośniki jednego wywołania: `begin` czyści, `note` dokłada odnośnik rdzenia, `add`
 * odnośnik narzędzia, `take` zwraca oba zbiory i czyści je.
 */
class LinkCollector {
  #core: CoreLink[] = [];
  #tool: ToolLink[] = [];
  readonly #descriptionMax: number;

  /** Odczytuje limit długości opisu odnośnika z ustawień kontekstu. */
  constructor(runtime: CoreRuntime) {
    this.#descriptionMax = coreSettings(runtime.env).LINK_DESCRIPTION_MAX;
  }

  /** Czyści oba zbiory odnośników; wołane na początku wywołania narzędzia. */
  begin(): void {
    this.#core = [];
    this.#tool = [];
  }

  /** Dokłada odnośnik rdzenia do pliku wyniku bieżącego wywołania. */
  note(path: string, description: string, kind: CoreLink["kind"] = "file", rel = ""): void {
    this.#core.push({ path: String(path), description, kind, rel });
  }

  /** Dokłada odnośnik narzędzia z opisem przyciętym do limitu z ustawień. */
  add(pathOrUri: string, description = "", mime = "", name = ""): void {
    this.#tool.push({ path: pathOrUri, description: description.slice(0, this.#descriptionMax), mime, name });
  }

  /** Zwraca odnośniki rdzenia i narzędzia, po czym czyści oba zbiory. */
  take(): [CoreLink[], ToolLink[]] {
    const result: [CoreLink[], ToolLink[]] = [this.#core, this.#tool];
    this.begin();
    return result;
  }
}

// --- Katalog i plik nadwyżki ---
/** Katalog nadwyżki: `$TMPDIR` albo `~/.cache`, podkatalog o podanej nazwie, tryb 0700. */
function overflowDir(directoryName: string | undefined, runtime: CoreRuntime): string {
  const { env } = runtime;
  const base = env["TMPDIR"] || join(env["HOME"] ?? "", ".cache");
  const directory = join(base, directoryName ?? coreSettings(env).OVERFLOW_DIR_NAME);
  mkdirSync(directory, { mode: 0o700, recursive: true });
  return directory;
}

/** Usuwa pliki `*.txt` starsze niż retencja; błąd odczytu albo usunięcia jest pomijany. */
function pruneOverflow(directory: string, runtime: CoreRuntime): void {
  const keepMs = coreSettings(runtime.env).OVERFLOW_KEEP_S * 1000;
  let names: string[];
  try {
    names = readdirSync(directory).filter((name) => name.endsWith(".txt"));
  } catch {
    return;
  }
  for (const name of names) {
    try {
      const path = join(directory, name);
      if (runtime.clock.now() - statSync(path).mtimeMs > keepMs) unlinkSync(path);
    } catch {
      continue;
    }
  }
}

/** Czas zegara w postaci `YYYYmmdd-HHMMSS` (czas lokalny). */
function fileStamp(now: number): string {
  const date = new Date(now);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) + "-" + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
}

/** Tworzy plik nadwyżki 0600 (`O_EXCL`) w kilku próbach; `undefined`, gdy żadna się nie udała. */
function createOverflowFile(directory: string, label: string, runtime: CoreRuntime): [number, string] | undefined {
  for (let attempt = 0; attempt < coreSettings(runtime.env).OVERFLOW_ATTEMPTS; attempt++) {
    const path = join(directory, label + "-" + fileStamp(runtime.clock.now()) + "-" + randomBytes(3).toString("hex") + ".txt");
    try {
      return [openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600), path];
    } catch {
      continue;
    }
  }
  return undefined;
}

/** Liczba wierszy: nowe linie plus jeden, gdy tekst nie kończy się nową linią i nie jest pusty. */
function linesIn(text: string): number {
  const breaks = text.split("\n").length - 1;
  return breaks + (text.endsWith("\n") || !text ? 0 : 1);
}

/**
 * Zapisuje pełną treść wyniku w pliku 0600 i zwraca jego ścieżkę; pusty napis, gdy zapis się nie
 * powiódł. Po zapisie dokłada odnośnik rdzenia `result overflow (<N> lines)`.
 */
function storeOverflow(
  label: string,
  text: string,
  directoryName: string | undefined,
  runtime: CoreRuntime,
  collector: LinkCollector,
): string {
  try {
    const directory = overflowDir(directoryName, runtime);
    pruneOverflow(directory, runtime);
    const created = createOverflowFile(directory, label, runtime);
    if (created === undefined) return "";
    const [fd, path] = created;
    try {
      writeSync(fd, text);
    } finally {
      closeSync(fd);
    }
    collector.note(path, "result overflow (" + linesIn(text) + " lines)", "overflow");
    return path;
  } catch {
    return "";
  }
}

// --- Ucięcie wyniku do limitu ---
/** Opcje przelewu: nazwa katalogu nadwyżki, kontekst i zbiór odnośników. */
interface DeliverOptions {
  directoryName?: string;
  runtime: CoreRuntime;
  collector: LinkCollector;
}

/**
 * Wynik w granicach `limit` (nie większego niż limit Code CLI); dłuższy jest zapisany w całości w
 * pliku, a odpowiedź podaje jego ścieżkę w formacie serwerów istniejących.
 */
function deliver(text: string, label: string, limit: number | undefined, options: DeliverOptions): string {
  const { runtime } = options;
  const ceiling = limit ?? coreSettings(runtime.env).RESULT_MAX_CHARS;
  const effective = Math.min(ceiling, resultLimit(runtime.env));
  if (text.length <= effective) return text;
  let cut = text.slice(0, effective);
  if (cut.slice(Math.trunc(effective / 2)).includes("\n")) cut = cut.slice(0, cut.lastIndexOf("\n"));
  const path = storeOverflow(label, text, options.directoryName, runtime, options.collector);
  const where = path ? "full content: " + path + " (read the file with the " + readToolHint(runtime.env) + " tool)" : "full content was not saved";
  return cut + "\n[… shown " + cut.length + " of " + text.length + " characters; " + where + "]";
}

/**
 * Wynik nowego typu: ucięcie na granicy wiersza, pełna treść w pliku 0600 i jedna linia sterująca
 * `…[+<N>L, file=<ścieżka>]`. Zwraca tekst, czy ucięto i ścieżkę pliku.
 */
function finalizeText(text: string, limit: number, label: string, options: DeliverOptions): [string, boolean, string] {
  if (text.length <= limit) return [text, false, ""];
  let cut = text.slice(0, limit);
  if (cut.slice(Math.trunc(limit / 3)).includes("\n")) cut = cut.slice(0, cut.lastIndexOf("\n"));
  const rest = text.slice(cut.length);
  const omitted = rest.split("\n").length - 1 + (text.endsWith("\n") ? 0 : 1);
  const path = storeOverflow(label, text, options.directoryName, options.runtime, options.collector);
  return [path ? cut + "\n…[+" + omitted + "L, file=" + path + "]" : cut + "\n…[+" + omitted + "L]", true, path];
}

export { MARK_FULL, MARK_SHORT, MARK_MODEL, stampText, stripMark, LinkCollector, overflowDir, linesIn, storeOverflow, deliver, finalizeText };
export type { CoreLink, ToolLink, DeliverOptions };
