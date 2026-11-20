// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: stage (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł przygotowuje środowisko wykonania polecenia programu i obsługuje jego
//   cykl życia. Zakłada katalog roboczy z katalogami wejścia i wyjścia lokalnie albo zdalnie,
//   wykonuje polecenie w osobnej grupie procesów z egzekwowaniem limitów, przenosi wyniki do
//   katalogu docelowego, usuwa katalog roboczy, przenosi poprzednią zawartość do kosza sesji oraz
//   udostępnia wykaz plików wynikowych i tekst strumieni wyjścia.
// Zależności: typy i błędy narzędzia z sektora współdzielonego, kontrola zmian odwracalnych,
//   argumenty połączenia zdalnego, budowa limitów oraz cytowanie argumentów, a także standardowe
//   funkcje systemu plików i informacji o maszynie.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { closeSync, cpSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, renameSync, rmSync, rmdirSync, symlinkSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { SpawnOutcome, ToolContext } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import { SSH } from "./access.ts";
import { commandWords, limitPrelude } from "./limits.ts";
import type { RunLimits } from "./limits.ts";
import type { ProgramsSettings } from "./settings.ts";
import { quote } from "./text.ts";

const CAPTURE_CHARS = 20_000;
const HEAD_CHARS = 2000;
const SETUP_TIMEOUT_MS = 60_000;
const CLEANUP_TIMEOUT_MS = 300_000;
const REMOTE_MARGIN_S = 120;
const BATCH_FILES = 5;
const REMOTE_KILL_AFTER_S = 10;
const SETUP_FAILED = 125;

/** Katalogi jednego uruchomienia: roboczy z `input` i `output` oraz katalog wyników po stronie sesji. */
interface Stage {
  name: string;
  workDir: string;
  inputDir: string;
  outputDir: string;
  resultsDir: string;
  remote: boolean;
}

/** Plik wynikowy: ścieżka względna wobec katalogu wyników oraz rozmiar w bajtach. */
interface ResultFile {
  name: string;
  size: number;
}

const ACCOUNTS = new Map<string, string>();

function onNexus(context: ToolContext, settings: ProgramsSettings, script: string, timeoutMs: number): Promise<SpawnOutcome> {
  return context.spawn({ argv: [...SSH, settings.nexus, "bash -lc " + quote(script)], timeoutMs, captureChars: CAPTURE_CHARS });
}

/**
 * Ustala konto na serwerze programów wykorzystywane do rozmieszczenia zadań zdalnych, buforując
 * wynik dla danego serwera. Katalog wymiany zadań zdalnych należy do tego konta.
 *
 * @param context Kontekst narzędzia udostępniający wykonanie poleceń.
 * @param settings Obowiązujące ustawienia grupy programów.
 * @returns Nazwa konta na serwerze programów.
 * @throws Błąd narzędzia, gdy nie uda się nawiązać połączenia z serwerem programów.
 * @sideeffect Zapisuje ustalone konto w buforze dla danego serwera.
 */
async function nexusAccount(context: ToolContext, settings: ProgramsSettings): Promise<string> {
  const known = ACCOUNTS.get(settings.nexus);
  if (known !== undefined) return known;
  const outcome = await context.spawn({ argv: [...SSH, settings.nexus, "id -un"], timeoutMs: 30_000 });
  const account = outcome.exitCode === 0 ? outcome.stdout.trim() : "";
  if (account === "") throw new ToolError("nexus_unreachable", "Nie można połączyć się z " + settings.nexus + ".", "Sprawdź klucz techniczny konta i konfigurację ssh.");
  ACCOUNTS.set(settings.nexus, account);
  return account;
}

async function stageRemote(context: ToolContext, settings: ProgramsSettings, stage: Stage, files: readonly string[], timeoutMs: number): Promise<void> {
  const made = await onNexus(context, settings, "umask 077 && mkdir -p " + quote(stage.inputDir) + " " + quote(stage.outputDir), SETUP_TIMEOUT_MS);
  if (made.exitCode !== 0) throw new ToolError("stage_failed", "Nie można założyć katalogu zadania na " + settings.nexus + ": " + made.stderr.trim().slice(-500));
  const batches = files.length > BATCH_FILES ? files.map((file) => [file]) : files.length > 0 ? [[...files]] : [];
  for (const [index, batch] of batches.entries()) {
    context.emit("wysyłanie plików " + String(index + 1) + "/" + String(batches.length));
    const sent = await context.spawn({ argv: ["rsync", "-a", "-e", SSH.join(" "), ...batch, settings.nexus + ":" + stage.inputDir + "/"], timeoutMs });
    if (sent.exitCode !== 0) throw new ToolError("stage_failed", "Wysyłanie plików na " + settings.nexus + " nie powiodło się: " + sent.stderr.trim().slice(-800));
  }
}

function makeResults(resultsDir: string): void {
  try {
    mkdirSync(resultsDir, { recursive: true });
  } catch (error) {
    throw new ToolError("results_dir", "Nie można założyć katalogu wyników " + resultsDir + ": " + (error instanceof Error ? error.message : String(error)) + ".", "Podaj inny results_dir.");
  }
}

/**
 * Zakłada katalog roboczy uruchomienia wraz z katalogiem wyników. W trybie lokalnym katalog
 * roboczy powstaje w obszarze sesji, a pliki wejściowe są udostępniane przez dowiązania; w trybie
 * zdalnym katalog roboczy powstaje w katalogu wymiany, a pliki wejściowe są przesyłane partiami.
 *
 * @param context Kontekst narzędzia udostępniający obszar sesji, zdarzenia oraz wykonanie
 *   poleceń.
 * @param settings Obowiązujące ustawienia grupy programów.
 * @param name Nazwa uruchomienia używana w ścieżce katalogu roboczego.
 * @param files Ścieżki plików wejściowych udostępnianych w katalogu wejścia.
 * @param resultsDir Ścieżka katalogu wyników po stronie sesji.
 * @param timeoutMs Limit czasu operacji przesyłania plików w milisekundach.
 * @returns Opis założonego katalogu roboczego uruchomienia.
 * @throws Błąd narzędzia, gdy założenie katalogu albo przesłanie plików się nie powiedzie.
 * @sideeffect Zakłada katalogi wejścia, wyjścia i wyników oraz przesyła pliki wejściowe.
 */
async function prepareStage(context: ToolContext, settings: ProgramsSettings, name: string, files: readonly string[], resultsDir: string, timeoutMs: number): Promise<Stage> {
  const root = settings.remote ? join(settings.exchange, await nexusAccount(context, settings), hostname()) : join(context.session.area("programs"), "run");
  const workDir = join(root, name);
  const stage: Stage = { name, workDir, inputDir: join(workDir, "input"), outputDir: join(workDir, "output"), resultsDir, remote: settings.remote };
  makeResults(resultsDir);
  if (settings.remote) {
    await stageRemote(context, settings, stage, files, timeoutMs);
    return stage;
  }
  mkdirSync(stage.inputDir, { recursive: true, mode: 0o700 });
  mkdirSync(stage.outputDir, { recursive: true, mode: 0o700 });
  for (const file of files) symlinkSync(file, join(stage.inputDir, basename(file)));
  return stage;
}

/**
 * Skrypt strony zdalnej: polecenie działa w osobnej grupie procesów pod `timeout`, a podproces czytający wejście połączenia
 * kończy tę grupę, gdy połączenie zostanie zamknięte (zatrzymanie zadania); bez tego polecenie działałoby dalej na serwerze.
 */
function remoteScript(prefix: string, limits: RunLimits, command: string, timeoutS: number): string {
  return [
    prefix + "exec 3<&0 || exit " + String(SETUP_FAILED),
    "timeout -k " + String(REMOTE_KILL_AFTER_S) + " " + String(timeoutS) + " " + commandWords(limits, command) + " </dev/null & main=$!",
    '( while read -r _ <&3; do :; done; kill -TERM -- "-$main" ) 2>/dev/null & watch=$!',
    'wait "$main"; code=$?',
    'kill "$watch" 2>/dev/null',
    'exit "$code"',
  ].join("\n");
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
  if (stage.remote) {
    const argv = [...SSH, settings.nexus, "bash -lc " + quote(remoteScript(prefix, limits, command, timeoutS))];
    return context.spawn({ argv, timeoutMs: (timeoutS + REMOTE_MARGIN_S) * 1000, captureChars: CAPTURE_CHARS, onLine, onStart: () => undefined });
  }
  return context.spawn({ argv: ["bash", settings.login ? "-lc" : "-c", prefix + "exec " + commandWords(limits, command)], timeoutMs: timeoutS * 1000, captureChars: CAPTURE_CHARS, onLine });
}

/**
 * Usuwa pusty katalog wyników założony domyślnie oraz, gdy stał się pusty, katalog nadrzędny.
 *
 * @param resultsDir Ścieżka katalogu wyników.
 * @returns Wartość prawda, gdy katalog wyników usunięto, w przeciwnym razie fałsz.
 * @sideeffect Usuwa pusty katalog wyników oraz ewentualnie pusty katalog nadrzędny.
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
 * Przenosi poprzednią zawartość katalogu wyników do kosza sesji, aby operację dało się cofnąć.
 *
 * @param context Kontekst narzędzia udostępniający kontrolę zmian odwracalnych.
 * @param resultsDir Ścieżka katalogu wyników.
 * @returns Identyfikator operacji umożliwiającej cofnięcie albo pusty napis, gdy katalog był
 *   pusty.
 * @sideeffect Przenosi zawartość katalogu wyników do kosza sesji.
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
 * @sideeffect Przenosi albo kopiuje pliki wynikowe do katalogu wyników.
 */
async function fetchResults(context: ToolContext, settings: ProgramsSettings, stage: Stage, keepWork: boolean, timeoutMs: number): Promise<string> {
  try {
    if (!stage.remote) {
      moveLocal(stage, keepWork);
      return "";
    }
    const fetched = await context.spawn({ argv: ["rsync", "-a", "-e", SSH.join(" "), settings.nexus + ":" + stage.outputDir + "/", stage.resultsDir + "/"], timeoutMs: Math.max(600_000, timeoutMs) });
    return fetched.exitCode === 0 ? "" : fetched.stderr.trim().slice(-500) || "kod wyjścia " + String(fetched.exitCode);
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
 * @sideeffect Usuwa katalog roboczy uruchomienia wraz z jego zawartością.
 */
async function removeWork(context: ToolContext, settings: ProgramsSettings, stage: Stage): Promise<void> {
  if (stage.remote) await onNexus(context, settings, "/usr/bin/rm -rf -- " + quote(stage.workDir), CLEANUP_TIMEOUT_MS);
  else rmSync(stage.workDir, { recursive: true, force: true });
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
 * Składa tekst strumienia wyjścia. Gdy całe wyjście mieści się w części zachowanej w pamięci,
 * zwraca je w całości; w przeciwnym razie zwraca początek z pamięci oraz koniec odczytany z pliku
 * strumienia, rozdzielone znacznikiem pominięcia.
 *
 * @param captured Część wyjścia zachowana w pamięci.
 * @param chars Całkowita liczba znaków wyjścia strumienia.
 * @param path Ścieżka pliku strumienia wyjścia.
 * @returns Tekst strumienia w całości albo złożony z początku i końca, gdy wyjście przekroczyło
 *   pamięć.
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
