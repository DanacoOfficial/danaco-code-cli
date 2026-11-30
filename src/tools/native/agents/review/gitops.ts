// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: gitops (składowa przeglądu programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł udostępnia operacje git używane przy zbieraniu materiału przeglądu:
//   uruchamia polecenia git w repozytorium, ustala korzeń i rewizje, kontroluje nazwy rewizji,
//   wyznacza identyfikatory obiektów plików oraz odcisk stanu drzewa roboczego.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, klasa błędu i typy rdzenia
//   narzędzi natywnych oraz funkcja skrótu z modułu bezpieczeństwa.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { SpawnOutcome, ToolContext } from "../../core/index.ts";
import { sha256 } from "../../safety/index.ts";

const GIT_ENV = { LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };
const CAPTURE_CHARS = 4_000_000;
const TIMEOUT_MS = 120_000;
const REVISION_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_./~^@{}-]*$/;

interface GitOptions {
  /** Kody wyjścia uznawane za poprawne poza zerem. */
  tolerate?: (code: number) => boolean;
  stdin?: string;
}

/**
 * Uruchamia polecenie git w katalogu repozytorium przez kontekst wywołania.
 *
 * @param context Kontekst wywołania, przez który uruchamiany jest proces polecenia.
 * @param directory Katalog repozytorium git.
 * @param args Argumenty polecenia git.
 * @param options Opcje uruchomienia: tolerowane kody wyjścia oraz treść wejścia standardowego.
 * @returns Wynik uruchomionego procesu git.
 * @throws ToolError o kodzie `git_failed`, gdy kod wyjścia jest niezerowy i nietolerowany.
 */
async function git(context: ToolContext, directory: string, args: readonly string[], options: GitOptions = {}): Promise<SpawnOutcome> {
  const request = { argv: ["git", "-C", directory, ...args], env: GIT_ENV, timeoutMs: TIMEOUT_MS, captureChars: CAPTURE_CHARS };
  const outcome = await context.spawn(options.stdin === undefined ? request : { ...request, stdin: options.stdin });
  const code = outcome.exitCode ?? -1;
  if (code !== 0 && options.tolerate?.(code) !== true) {
    const reason = outcome.stopped ? "zatrzymano" : outcome.timedOut ? "przekroczono limit czasu" : (outcome.stderr.trim().split("\n")[0] ?? "kod " + String(code));
    throw new ToolError("git_failed", "git " + (args[0] ?? "") + ": " + reason + ".");
  }
  return outcome;
}

/**
 * Dzieli tekst rozdzielony bajtem zerowym na niepuste elementy.
 *
 * @param text Tekst z elementami rozdzielonymi bajtem zerowym.
 * @returns Lista niepustych elementów.
 */
function splitZero(text: string): string[] {
  return text.split("\0").filter((item) => item !== "");
}

/**
 * Odczytuje pełne wyjście procesu jako bajty z pliku wyjścia, zachowując treść binarną.
 *
 * @param outcome Wynik uruchomionego procesu ze ścieżką pliku wyjścia.
 * @returns Zawartość wyjścia procesu w postaci bajtów.
 */
function outputBytes(outcome: SpawnOutcome): Uint8Array {
  return new Uint8Array(readFileSync(outcome.stdoutPath));
}

/**
 * Ustala korzeń repozytorium git zawierającego wskazany katalog.
 *
 * @param context Kontekst wywołania, przez który uruchamiane jest polecenie git.
 * @param directory Katalog badany pod kątem przynależności do repozytorium.
 * @returns Ścieżka korzenia repozytorium.
 * @throws ToolError, gdy katalog nie istnieje albo nie należy do repozytorium git.
 */
async function topLevel(context: ToolContext, directory: string): Promise<string> {
  if (!existsSync(directory)) throw new ToolError("not_found", "Brak katalogu: " + directory + ".");
  const outcome = await git(context, directory, ["rev-parse", "--show-toplevel"], { tolerate: () => true });
  if (outcome.exitCode !== 0) throw new ToolError("not_repository", "Katalog nie należy do repozytorium git: " + directory + ".");
  return outcome.stdout.trim();
}

/**
 * Rozwiązuje nazwę rewizji do pełnego identyfikatora rewizji.
 *
 * @param context Kontekst wywołania, przez który uruchamiane jest polecenie git.
 * @param directory Katalog repozytorium git.
 * @param name Nazwa rewizji do rozwiązania.
 * @returns Pełny identyfikator rewizji.
 * @throws ToolError, gdy nazwa rewizji nie wskazuje istniejącej rewizji.
 */
async function revision(context: ToolContext, directory: string, name: string): Promise<string> {
  return (await git(context, directory, ["rev-parse", "--verify", name + "^{commit}"])).stdout.trim();
}

/**
 * Kontroluje nazwę rewizji, odrzucając wartości mogące zostać odczytane jako opcja lub zawierające
 * znaki spoza dozwolonych w nazwach git.
 *
 * @param value Nazwa rewizji podana przez wywołującego.
 * @returns Nazwa rewizji po kontroli.
 * @throws ToolError, gdy nazwa rewizji jest niepoprawna.
 */
function checkedRevision(value: string): string {
  if (!REVISION_PATTERN.test(value)) throw new ToolError("invalid_argument", "Niepoprawna nazwa rewizji: " + value + ".");
  return value;
}

/**
 * Ocenia, czy ścieżka wskazuje istniejący plik zwykły.
 *
 * @param path Ścieżka badana w systemie plików.
 * @returns Wartość prawda, gdy ścieżka wskazuje plik zwykły; w przeciwnym razie wartość fałsz.
 */
function isRegularFile(path: string): boolean {
  return existsSync(path) && lstatSync(path).isFile();
}

/**
 * Wyznacza identyfikatory obiektów git dla plików drzewa roboczego.
 *
 * @param context Kontekst wywołania, przez który uruchamiane jest polecenie git.
 * @param root Korzeń repozytorium git.
 * @param paths Ścieżki plików względem korzenia repozytorium.
 * @returns Odwzorowanie ścieżki na identyfikator obiektu; plik nieistniejący albo niezwykły ma wartość `null`.
 */
async function hashPaths(context: ToolContext, root: string, paths: readonly string[]): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>(paths.map((path) => [path, null]));
  const present = paths.filter((path) => isRegularFile(join(root, path)));
  if (present.length === 0) return result;
  const outcome = await git(context, root, ["hash-object", "--stdin-paths"], { stdin: present.join("\n") + "\n" });
  const hashes = outcome.stdout.trim().split("\n");
  present.forEach((path, index) => result.set(path, hashes[index] ?? null));
  return result;
}

/**
 * Wyznacza identyfikatory obiektów wszystkich plików wskazanej rewizji.
 *
 * @param context Kontekst wywołania, przez który uruchamiane jest polecenie git.
 * @param directory Katalog repozytorium git.
 * @param commit Identyfikator rewizji.
 * @returns Odwzorowanie ścieżki pliku na identyfikator jego obiektu w rewizji.
 */
async function treeBlobs(context: ToolContext, directory: string, commit: string): Promise<Map<string, string>> {
  const outcome = await git(context, directory, ["ls-tree", "-r", "-z", commit]);
  const blobs = new Map<string, string>();
  for (const entry of splitZero(outcome.stdout)) {
    const tab = entry.indexOf("\t");
    const [, kind, hash] = entry.slice(0, tab).split(" ");
    if (kind === "blob" && hash !== undefined) blobs.set(entry.slice(tab + 1), hash);
  }
  return blobs;
}

/**
 * Wyznacza odcisk stanu drzewa roboczego złożony z rewizji oraz treści plików zmienionych,
 * usuniętych i nieśledzonych.
 *
 * @param context Kontekst wywołania, przez który uruchamiane jest polecenie git.
 * @param root Korzeń repozytorium git.
 * @returns Odcisk stanu drzewa roboczego.
 */
async function treeFingerprint(context: ToolContext, root: string): Promise<string> {
  const head = (await git(context, root, ["rev-parse", "HEAD"], { tolerate: () => true })).stdout.trim();
  const listed = await git(context, root, ["ls-files", "-z", "--modified", "--deleted", "--others", "--exclude-standard"]);
  const paths = [...new Set(splitZero(listed.stdout))].sort();
  const hashes = await hashPaths(context, root, paths);
  return sha256(head + "\n" + paths.map((path) => path + " " + (hashes.get(path) ?? "-")).join("\n"));
}

export { git, splitZero, outputBytes, topLevel, revision, checkedRevision, isRegularFile, hashPaths, treeBlobs, treeFingerprint };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
