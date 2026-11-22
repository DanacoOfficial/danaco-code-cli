// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: stage (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł przygotowuje środowisko wykonania polecenia programu i obsługuje jego
//   cykl życia. Zakłada katalog roboczy z katalogami wejścia i wyjścia,
//   wykonuje polecenie w osobnej grupie procesów z egzekwowaniem limitów, przenosi wyniki do
//   katalogu docelowego, usuwa katalog roboczy, przenosi poprzednią zawartość do kosza sesji oraz
//   udostępnia wykaz plików wynikowych i tekst strumieni wyjścia.
// Zależności: typy i błędy narzędzia z sektora współdzielonego, kontrola zmian odwracalnych,
//   budowa limitów oraz cytowanie argumentów, a także standardowe
//   funkcje systemu plików i informacji o maszynie.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { closeSync, cpSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, renameSync, rmSync, rmdirSync, symlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { SpawnOutcome, ToolContext } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import { commandWords, limitPrelude } from "./limits.ts";
import type { RunLimits } from "./limits.ts";
import type { ProgramsSettings } from "./settings.ts";
import { quote } from "./text.ts";

const CAPTURE_CHARS = 20_000;
const HEAD_CHARS = 2000;

/** Typ dotyczy: katalogi jednego uruchomienia: roboczy z `input` i `output` oraz katalog wyników po stronie sesji. */
interface Stage {
  name: string;
  workDir: string;
  inputDir: string;
  outputDir: string;
  resultsDir: string;
}

/** Typ dotyczy: plik wynikowy: ścieżka względna wobec katalogu wyników oraz rozmiar w bajtach. */
interface ResultFile {
  name: string;
  size: number;
}

function makeResults(resultsDir: string): void {
  try {
    mkdirSync(resultsDir, { recursive: true });
  } catch (error) {
    throw new ToolError("results_dir", "Nie można założyć katalogu wyników " + resultsDir + ": " + (error instanceof Error ? error.message : String(error)) + ".", "Podaj inny results_dir.");
  }
}

/**
 * Funkcja zakłada katalog roboczy uruchomienia wraz z katalogiem wyników. Katalog
 * roboczy powstaje w obszarze sesji, a pliki wejściowe są udostępniane przez dowiązania.
 *
 * @param context Kontekst narzędzia udostępniający obszar sesji, zdarzenia oraz wykonanie poleceń.
 * @param settings Obowiązujące ustawienia grupy programów.
 * @param name Nazwa uruchomienia używana w ścieżce katalogu roboczego.
 * @param files Ścieżki plików wejściowych udostępnianych w katalogu wejścia.
 * @param resultsDir Ścieżka katalogu wyników po stronie sesji.
 * @param timeoutMs Limit czasu operacji przesyłania plików w milisekundach.
 * @returns Opis założonego katalogu roboczego uruchomienia.
 * @throws Błąd narzędzia, gdy założenie katalogu albo przesłanie plików się nie powiedzie.
 * Zakłada katalogi wejścia, wyjścia i wyników oraz przesyła pliki wejściowe.
 */
async function prepareStage(context: ToolContext, settings: ProgramsSettings, name: string, files: readonly string[], resultsDir: string, timeoutMs: number): Promise<Stage> {
  const root = join(context.session.area("programs"), "run");
  const workDir = join(root, name);
  const stage: Stage = { name, workDir, inputDir: join(workDir, "input"), outputDir: join(workDir, "output"), resultsDir };
  makeResults(resultsDir);
  mkdirSync(stage.inputDir, { recursive: true, mode: 0o700 });
  mkdirSync(stage.outputDir, { recursive: true, mode: 0o700 });
  for (const file of files) symlinkSync(file, join(stage.inputDir, basename(file)));
  return stage;
}

/**
 * Wykonuje polecenie w katalogu wyjścia uruchomienia z ustawionymi zmiennymi katalogów wejścia
 * i wyjścia oraz limitami zasobów. Polecenie należy do grupy procesów zadania, dlatego zatrzymanie
 * zadania kończy całą grupę, także po stronie zdalnej.
 *
 * @param context Kontekst narzędzia udostępniający wykonanie poleceń.
 * @param settings Obowiązujące ustawienia grupy programów.
 * @param stage Opis katalogu roboczego uruchomienia.
 * @param command Treść polecenia powłoki do wykonania.
 * @param timeoutS Limit czasu polecenia w sekundach.
 * @param limits Obowiązujące limity zasobów uruchomienia.
 * @param onLine Wywołanie zwrotne otrzymujące kolejne wiersze strumieni wyjścia.
 * @returns Wynik wykonania polecenia obejmujący kod wyjścia, strumienie i stan zakończenia.
 */
function execute(context: ToolContext, settings: ProgramsSettings, stage: Stage, command: string, timeoutS: number, limits: RunLimits, onLine: (stream: "stdout" | "stderr", line: string) => void): Promise<SpawnOutcome> {
  const prefix = "cd " + quote(stage.outputDir) + " && export INPUT_DIR=" + quote(stage.inputDir) + " OUTPUT_DIR=" + quote(stage.outputDir) + " && " + limitPrelude(limits);
  return context.spawn({ argv: ["bash", settings.login ? "-lc" : "-c", prefix + "exec " + commandWords(limits, command)], timeoutMs: timeoutS * 1000, captureChars: CAPTURE_CHARS, onLine });
}

/**
 * Usuwa pusty katalog wyników założony domyślnie oraz, gdy stał się pusty, katalog nadrzędny.
 *
 * @param resultsDir Ścieżka katalogu wyników.
 * @returns Wartość prawda, gdy katalog wyników usunięto, w przeciwnym razie fałsz.
 * Usuwa pusty katalog wyników oraz ewentualnie pusty katalog nadrzędny.
 */
function dropEmptyResults(resultsDir: string): boolean {
  try {
    rmdirSync(resultsDir);
  } catch {
    return false;
  }
  try {
    rmdirSync(dirname(resultsDir));
  } catch {
    return true;
  }
  return true;
}

/**
 * Funkcja przenosi poprzednią zawartość katalogu wyników do kosza sesji, aby operację dało się cofnąć.
 *
 * @param context Kontekst narzędzia udostępniający kontrolę zmian odwracalnych.
 * @param resultsDir Ścieżka katalogu wyników.
 * @returns Identyfikator operacji umożliwiającej cofnięcie albo pusty napis, gdy katalog był pusty.
 * Przenosi zawartość katalogu wyników do kosza sesji.
 */
function trashPrevious(context: ToolContext, resultsDir: string): string {
  const existing = readdirSync(resultsDir);
  if (existing.length === 0) return "";
  const transaction = openSafety(context).changes.begin({ tool: context.call.tool, summary: "poprzednia zawartość katalogu wyników " + resultsDir });
  for (const name of existing) transaction.remove(join(resultsDir, name));
  return transaction.commit()?.id ?? "";
}

function moveLocal(stage: Stage, keepWork: boolean): void {
  for (const name of readdirSync(stage.outputDir)) {
    const source = join(stage.outputDir, name);
    const target = join(stage.resultsDir, name);
    if (!keepWork) {
      try {
        renameSync(source, target);
        continue;
      } catch {
        cpSync(source, target, { recursive: true, force: true, verbatimSymlinks: true, preserveTimestamps: true });
        continue;
      }
    }
    cpSync(source, target, { recursive: true, force: true, verbatimSymlinks: true, preserveTimestamps: true });
  }
}

/**
 * Przenosi zawartość katalogu wyjścia do katalogu wyników. W trybie lokalnym przenosi pliki
 * w obrębie systemu plików, a w trybie zdalnym pobiera je z serwera programów.
 *
 * @param context Kontekst narzędzia udostępniający wykonanie poleceń.
 * @param settings Obowiązujące ustawienia grupy programów.
 * @param stage Opis katalogu roboczego uruchomienia.
 * @param keepWork Wartość prawda zachowuje katalog roboczy i kopiuje pliki zamiast je przenosić.
 * @param timeoutMs Limit czasu operacji pobierania w milisekundach.
 * @returns Opis błędu przeniesienia albo pusty napis, gdy operacja się powiodła.
 * Przenosi albo kopiuje pliki wynikowe do katalogu wyników.
 */
async function fetchResults(context: ToolContext, settings: ProgramsSettings, stage: Stage, keepWork: boolean, timeoutMs: number): Promise<string> {
  try {
    moveLocal(stage, keepWork);
    return "";
  } catch (error) {
    return (error instanceof Error ? error.message : String(error)).slice(-500);
  }
}

/**
 * Usuwa katalog roboczy uruchomienia lokalnie albo na serwerze programów w trybie zdalnym.
 *
 * @param context Kontekst narzędzia udostępniający wykonanie poleceń.
 * @param settings Obowiązujące ustawienia grupy programów.
 * @param stage Opis katalogu roboczego uruchomienia.
 * Usuwa katalog roboczy uruchomienia wraz z jego zawartością.
 */
async function removeWork(context: ToolContext, settings: ProgramsSettings, stage: Stage): Promise<void> {
  rmSync(stage.workDir, { recursive: true, force: true });
}

/**
 * Zbiera pliki katalogu wyników wraz ze ścieżką względną i rozmiarem, przechodząc katalogi
 * zagnieżdżone i porządkując pozycje według nazwy.
 *
 * @param root Ścieżka katalogu wyników.
 * @param prefix Ścieżka względna bieżącego poziomu używana przy przejściu rekurencyjnym.
 * @returns Lista plików wynikowych ze ścieżką względną i rozmiarem.
 */
function listFiles(root: string, prefix = ""): ResultFile[] {
  const files: ResultFile[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(join(root, prefix)).sort();
  } catch {
    return files;
  }
  for (const name of names) {
    const relative = prefix === "" ? name : prefix + "/" + name;
    const info = lstatSync(join(root, relative));
    if (info.isDirectory()) files.push(...listFiles(root, relative));
    else files.push({ name: relative, size: info.size });
  }
  return files;
}

/**
 * Funkcja składa tekst strumienia wyjścia. Gdy całe wyjście mieści się w części zachowanej w pamięci,
 * zwraca je w całości; w przeciwnym razie zwraca początek z pamięci oraz koniec odczytany z pliku
 * strumienia, rozdzielone znacznikiem pominięcia.
 *
 * @param captured Część wyjścia zachowana w pamięci.
 * @param chars Całkowita liczba znaków wyjścia strumienia.
 * @param path Ścieżka pliku strumienia wyjścia.
 * @returns Tekst strumienia w całości albo złożony z początku i końca, gdy wyjście przekroczyło pamięć.
 */
function streamText(captured: string, chars: number, path: string): string {
  if (chars <= captured.length) return captured;
  try {
    const size = lstatSync(path).size;
    const length = Math.min(size, CAPTURE_CHARS);
    const buffer = Buffer.alloc(length);
    const descriptor = openSync(path, "r");
    readSync(descriptor, buffer, 0, length, size - length);
    closeSync(descriptor);
    const text = buffer.toString("utf8");
    return captured.slice(0, HEAD_CHARS) + "\n[…]\n" + text.slice(text.indexOf("\n") + 1);
  } catch {
    return captured;
  }
}

export { prepareStage, execute, dropEmptyResults, trashPrevious, fetchResults, removeWork, listFiles, streamText };
export type { Stage, ResultFile };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
