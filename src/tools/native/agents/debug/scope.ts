// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: scope (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł ustala katalog główny repozytorium oraz zakres przebiegu debugowania:
//   pliki tekstowe śledzone przez git, zawężone wzorcami, z pominięciem plików binarnych
//   i dowiązań, a także wczytuje treść pojedynczego pliku.
// Zależności: funkcje systemu plików środowiska wykonawczego, klasa błędu i typ kontekstu rdzenia
//   narzędzi natywnych, funkcje modułu bezpieczeństwa oraz klasy i typy modułów `boundary`,
//   `ledger` i `types`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { ToolError } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";
import { decodeText, isBinary, sha256, splitLines } from "../../safety/index.ts";
import { Boundary } from "./boundary.ts";
import { Ledger } from "./ledger.ts";
import type { SkippedFiles } from "./types.ts";

const GIT_ENV = { LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };
const GIT_TIMEOUT_MS = 120_000;
const GIT_CAPTURE_CHARS = 50_000_000;

/** Wczytany plik tekstowy: tekst, podział na wiersze i skrót treści. */
interface LoadedText {
  text: string;
  lines: string[];
  hash: string;
  size: number;
  mtimeMs: number;
}

/** Typ dotyczy: wynik wczytania pliku: treść tekstowa albo informacja o braku pliku, treści binarnej lub dowiązaniu. */
type Loaded = { kind: "text"; file: LoadedText } | { kind: "missing" | "binary" | "link" };

/**
 * Wczytuje plik tekstowy; dowiązanie, katalog, brak pliku oraz treść binarna nie są traktowane jako tekst.
 *
 * @param path Ścieżka pliku do wczytania.
 * @param followLinks Wartość prawda pozwala podążać za dowiązaniami symbolicznymi.
 * @returns Wczytany plik tekstowy albo oznaczenie przyczyny pominięcia.
 */
function loadFile(path: string, followLinks: boolean): Loaded {
  if (!existsSync(path)) return { kind: "missing" };
  if (!followLinks && lstatSync(path).isSymbolicLink()) return { kind: "link" };
  const stat = statSync(path);
  if (!stat.isFile()) return { kind: "missing" };
  const data = new Uint8Array(readFileSync(path));
  const text = isBinary(data) ? null : decodeText(data);
  if (text === null) return { kind: "binary" };
  return { kind: "text", file: { text, lines: splitLines(text), hash: sha256(data), size: stat.size, mtimeMs: stat.mtimeMs } };
}

/** Typ dotyczy: zakres przebiegu: granica zakresu, wszystkie pliki śledzone repozytorium oraz pozostałe dane zakresu. */
interface Scope {
  boundary: Boundary;
  /** Pole dotyczy: wszystkie pliki śledzone repozytorium (ścieżki względne), także spoza zakresu odczytu. */
  tracked: string[];
  ledger: Ledger;
  skipped: SkippedFiles;
}

async function git(context: ToolContext, directory: string, args: readonly string[]): Promise<{ code: number; stdout: string }> {
  const outcome = await context.spawn({ argv: ["git", "-C", directory, ...args], env: GIT_ENV, timeoutMs: GIT_TIMEOUT_MS, captureChars: GIT_CAPTURE_CHARS });
  const stdout = outcome.stdoutChars > outcome.stdout.length ? readFileSync(outcome.stdoutPath, "utf8") : outcome.stdout;
  return { code: outcome.exitCode ?? -1, stdout };
}

/**
 * Ustala katalog główny repozytorium na podstawie wskazanego katalogu, który musi nim być.
 *
 * @param context Kontekst wywołania, przez który uruchamiane jest polecenie git.
 * @param input Ścieżka katalogu wskazanego przez wywołującego.
 * @returns Ścieżka katalogu głównego repozytorium.
 * @throws ToolError, gdy katalog nie istnieje, nie jest repozytorium git albo nie jest jego katalogiem głównym.
 */
async function repositoryRoot(context: ToolContext, input: string): Promise<string> {
  const directory = context.guard.check("read", input, context.cwd);
  if (!existsSync(directory) || !statSync(directory).isDirectory()) throw new ToolError("not_found", "Brak katalogu repozytorium: " + input + ".");
  const top = await git(context, directory, ["rev-parse", "--show-toplevel"]);
  if (top.code !== 0) throw new ToolError("not_repository", "Katalog nie jest repozytorium git: " + input + ".");
  const root = realpathSync(top.stdout.trim());
  if (root !== realpathSync(directory)) throw new ToolError("not_repository", "Katalog nie jest katalogiem głównym repozytorium: " + input + ".", "Katalog główny: " + root + ".");
  return root;
}

function matcher(boundary: Boundary, patterns: readonly string[]): (path: string) => boolean {
  if (patterns.length === 0) return () => true;
  const globs = patterns.map((pattern) => new Bun.Glob(boundary.pattern(pattern, "Wzorzec zakresu")));
  return (path) => globs.some((glob) => glob.match(path));
}

/**
 * Ustala zakres przebiegu obejmujący pliki tekstowe śledzone przez git, zawężone wzorcami, z
 * pominięciem plików binarnych i dowiązań.
 *
 * @param context Kontekst wywołania, przez który uruchamiane jest polecenie git.
 * @param root Katalog główny repozytorium.
 * @param patterns Wzorce zawężające zakres; lista pusta obejmuje wszystkie śledzone pliki.
 * @returns Zakres przebiegu z granicą, wykazem plików śledzonych, rejestrem pokrycia i licznikami pominięć.
 * @throws ToolError, gdy nie uda się odczytać wykazu plików albo zakres nie zawiera żadnego pliku tekstowego.
 */
async function establishScope(context: ToolContext, root: string, patterns: readonly string[]): Promise<Scope> {
  const boundary = new Boundary(root);
  const matches = matcher(boundary, patterns);
  const listed = await git(context, root, ["ls-files", "-z", "--cached"]);
  if (listed.code !== 0) throw new ToolError("git_failed", "Nie udało się odczytać wykazu plików śledzonych.");
  const tracked = [...new Set(listed.stdout.split("\0").filter((item) => item !== ""))].sort();
  const ledger = new Ledger();
  const skipped: SkippedFiles = { binary: 0, missing: 0, links: 0 };
  for (const path of tracked.filter(matches)) {
    const absolute = boundary.absolute(path);
    const loaded = loadFile(absolute, false);
    if (loaded.kind === "text") ledger.add({ path, scope: true, lines: loaded.file.lines.length, hash: loaded.file.hash, size: loaded.file.size, mtimeMs: loaded.file.mtimeMs, ranges: [], partial: null, note: "" }, loaded.file.lines);
    else if (loaded.kind === "binary") skipped.binary += 1;
    else if (loaded.kind === "link") skipped.links += 1;
    else skipped.missing += 1;
  }
  if (ledger.entries.size === 0) throw new ToolError("empty_scope", "Zakres nie zawiera żadnego pliku tekstowego śledzonego przez git.", patterns.length === 0 ? "" : "Wzorce: " + patterns.join(", ") + ".");
  return { boundary, tracked, ledger, skipped };
}

export { establishScope, repositoryRoot, loadFile };
export type { Scope, LoadedText, Loaded };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
