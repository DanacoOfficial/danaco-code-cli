// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł czyszczenia transkryptu sesji z argumentów poleceń hasła (/auth, /auth-set, /auth-delete
// i ich aliasów). Odpowiada za zasłonięcie argumentu znakami `*` tej samej długości w bajtach
// bezpośrednio w pliku (odsunięcia w pliku się nie zmieniają), za odczyt rodzaju źródła wiadomości
// po `promptId` oraz za przebiegi opóźnione w oderwanym procesie. Port `guards/transcript.py`.

import { closeSync, constants, fstatSync, openSync, readSync, writeSync } from "node:fs";
import { isPyDict } from "../work-mode/python-value.ts";
import { loadsJson, pythonErrorRepr } from "./python-os.ts";

// --- Stałe czyszczenia ---
/** Największy rozmiar transkryptu, który moduł czyści (512 MiB). */
const MAXIMUM_SIZE = 512 * 1024 * 1024;

/** Odstępy (sekundy) kolejnych przebiegów opóźnionych. */
const PASS_INTERVALS: readonly number[] = [1, 2, 5, 10, 20];

/** Bajt zasłaniający argument (`*`). */
const COVER_BYTE = 0x2a;

/** Najwyższa liczba wierszy czytanych przy szukaniu źródła wiadomości. */
const MAX_ORIGIN_ROWS = 4000;

/** Tekst użycia programu (wyjście błędów, kod 2); brak klucza w `messages.json`. */
const TRANSCRIPT_USAGE = "Użycie: transcript.py --delayed <plik> albo --test";

/** Początek komunikatu o nieudanym uruchomieniu czyszczenia; brak klucza w `messages.json`. */
const SPAWN_FAILED_PREFIX = "[danaco-guard] nie uruchomiono czyszczenia transkryptu: ";

// --- Wzorce bajtowe (tekst latin1: jeden znak to jeden bajt, klasy ASCII jak w `re` dla bajtów)
// ---
/** Nazwa polecenia hasła z opcjonalną przestrzenią pluginu. */
const COMMAND = String.raw`/(?:[A-Za-z0-9_.-]+:)?(?:auth(?:-(?:set|new|delete))?|password(?:-(?:set|remove))?|haslo(?:-(?:nowe|usun))?)`;

/** Biały znak przed argumentem: spacja, tabulator albo sekwencja ucieczki JSON. */
const BLANK = String.raw`(?:[ \t]|\\n|\\r|\\t)`;

/** Argument w napisie JSON do cudzysłowu zamykającego (z sekwencjami ucieczki). */
const STRING_ARGUMENT = String.raw`((?:[^"\\]|\\[^\n])+)`;

/** Wpis kolejki (`queue-operation`) z treścią zaczynającą się od polecenia hasła. */
const QUEUE_ENTRY = new RegExp(String.raw`"content":[ \t\n\r\f\v]*"` + BLANK + "*" + COMMAND + BLANK + "+" + STRING_ARGUMENT, "gid");

/** Wpis informacyjny o zatrzymaniu wiadomości (`Original prompt: …`). */
const HOLD_ENTRY = new RegExp("Original prompt: " + BLANK + "*" + COMMAND + BLANK + "+" + STRING_ARGUMENT, "gid");

/** Polecenie rozwinięte przez aplikację (`<command-name>` i `<command-args>`). */
const EXPANDED_ARGUMENTS = new RegExp(
  String.raw`<command-name>/?(?:[A-Za-z0-9_.-]+:)?(?:auth|password|haslo)[^<]*</command-name>[\s\S]*?<command-args>`
    + String.raw`((?:(?!</command-args>)[\s\S])+)</command-args>`,
  "gid",
);

/** Znacznik rodzaju wpisu i wzorce argumentów sprawdzane w wierszu z tym znacznikiem. */
const ENTRY_PATTERNS: readonly (readonly [string, readonly RegExp[]])[] = [
  ["queue-operation", [QUEUE_ENTRY, EXPANDED_ARGUMENTS]],
  ["Original prompt", [HOLD_ENTRY, EXPANDED_ARGUMENTS]],
];

// --- Zakresy argumentów i zasłonięcie w pliku ---
/** Zwraca zakresy bajtów argumentów poleceń hasła w wierszu (tekst latin1); powtórzenia zostają. */
function argumentRanges(line: string): [number, number][] {
  const ranges: [number, number][] = [];
  for (const [marker, patterns] of ENTRY_PATTERNS) {
    if (!line.includes(marker)) continue;
    for (const pattern of patterns) {
      for (const match of line.matchAll(pattern)) {
        const span = match.indices?.[1];
        if (span === undefined) continue;
        if (line.slice(span[0], span[1]).replace(/^\*+|\*+$/g, "") !== "") ranges.push([span[0], span[1]]);
      }
    }
  }
  return ranges;
}

/** Czyta cały plik od początku przez deskryptor. */
function readDescriptor(descriptor: number, size: number): Buffer {
  const chunks: Buffer[] = [];
  let position = 0;
  for (;;) {
    const chunk = Buffer.alloc(Math.max(65536, size - position + 1));
    const count = readSync(descriptor, chunk, 0, chunk.length, position);
    if (count === 0) break;
    chunks.push(chunk.subarray(0, count));
    position += count;
  }
  return Buffer.concat(chunks);
}

/**
 * Zasłania argumenty poleceń hasła w transkrypcie (bez podążania za dowiązaniem); zwraca liczbę
 * zasłoniętych argumentów albo -1 przy błędzie, zbyt dużym pliku albo dowiązaniu.
 */
function cleanFile(path: string): number {
  let descriptor: number;
  try {
    descriptor = openSync(path, constants.O_RDWR | constants.O_NOFOLLOW);
  } catch {
    return -1;
  }
  try {
    const size = fstatSync(descriptor).size;
    if (size > MAXIMUM_SIZE) return -1;
    const content = readDescriptor(descriptor, size).toString("latin1");
    let covered = 0;
    let offset = 0;
    for (const line of content.split("\n")) {
      for (const [start, end] of argumentRanges(line)) {
        writeSync(descriptor, Buffer.alloc(end - start, COVER_BYTE), 0, end - start, offset + start);
        covered++;
      }
      offset += line.length + 1;
    }
    return covered;
  } catch {
    return -1;
  } finally {
    closeSync(descriptor);
  }
}

// --- Źródło wiadomości po `promptId` ---
/** Czyta wiersze pliku tekstowego (UTF-8 z zamianą błędów, nowe wiersze `\n`, `\r`, `\r\n`). */
function readTextLines(path: string, limit: number): string[] {
  const descriptor = openSync(path, constants.O_RDONLY);
  try {
    const decoder = new TextDecoder("utf-8", { fatal: false });
    const lines: string[] = [];
    let pending = "";
    const chunk = Buffer.alloc(65536);
    for (;;) {
      const count = readSync(descriptor, chunk, 0, chunk.length, null);
      pending += count === 0 ? decoder.decode() : decoder.decode(chunk.subarray(0, count), { stream: true });
      const held = count !== 0 && pending.endsWith("\r") ? "\r" : "";
      const parts = (held ? pending.slice(0, -1) : pending).split(/\r\n|\r|\n/);
      pending = (parts.pop() ?? "") + held;
      lines.push(...parts);
      if (lines.length >= limit || count === 0) break;
    }
    if (pending !== "") lines.push(pending);
    return lines.slice(0, limit);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Zwraca `origin.kind` (albo `source`) ostatniego wiersza `user` transkryptu o podanym `promptId`;
 * brak ścieżki, identyfikatora, pasującego wiersza albo błąd odczytu daje `null`.
 */
function originByPromptId(path: string, promptId: string): string | null {
  if (!path || !promptId) return null;
  let lines: string[];
  try {
    lines = readTextLines(path, MAX_ORIGIN_ROWS);
  } catch {
    return null;
  }
  let found: string | null = null;
  for (const line of lines) {
    if (!line.includes('"promptId"') || !line.includes(promptId)) continue;
    let entry: unknown;
    try {
      entry = loadsJson(line);
    } catch {
      continue;
    }
    if (!isPyDict(entry) || entry["promptId"] !== promptId) continue;
    const type = entry["type"];
    if (type !== undefined && type !== null && type !== "user") continue;
    const origin = entry["origin"];
    const kind = isPyDict(origin) ? origin["kind"] : entry["source"];
    if (typeof kind === "string" && kind !== "") found = kind;
  }
  return found;
}

// --- Przebiegi opóźnione ---
/** Uruchamianie oderwanego procesu czyszczenia: polecenie programu i funkcja uruchomienia. */
interface TranscriptLauncher {
  command: readonly string[];
  spawnDetached(argv: string[]): void;
}

/**
 * Uruchamia oderwany proces w nowej sesji, bez wejścia i wyjścia; błąd uruchomienia jest zgłaszany.
 */
function spawnDetachedProcess(argv: string[]): void {
  Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true }).unref();
}

/**
 * Uruchamia oderwany proces kilku przebiegów czyszczenia (wpis o zatrzymaniu powstaje po hooku);
 * zwraca tekst dla wyjścia błędów (bez końca wiersza), gdy procesu nie udało się uruchomić.
 */
function cleanInBackground(path: string, launcher: TranscriptLauncher): string | undefined {
  if (!path) return undefined;
  try {
    launcher.spawnDetached([...launcher.command, "--delayed", path]);
  } catch (error) {
    return SPAWN_FAILED_PREFIX + pythonErrorRepr(error);
  }
  return undefined;
}

/** Wynik uruchomienia programu czyszczenia: kod wyjścia i tekst wyjścia błędów. */
interface TranscriptRun {
  exitCode: number;
  stderr: string;
}

/**
 * Uruchamia program: `--delayed <plik>` wykonuje przebiegi z odstępami, inne argumenty dają użycie.
 */
function transcriptMain(argv: readonly string[], sleep: (seconds: number) => void): TranscriptRun {
  if (argv.length === 3 && argv[1] === "--delayed") {
    for (const interval of PASS_INTERVALS) {
      sleep(interval);
      cleanFile(argv[2] ?? "");
    }
    return { exitCode: 0, stderr: "" };
  }
  return { exitCode: 2, stderr: TRANSCRIPT_USAGE + "\n" };
}

export {
  MAXIMUM_SIZE,
  MAX_ORIGIN_ROWS,
  PASS_INTERVALS,
  TRANSCRIPT_USAGE,
  argumentRanges,
  cleanFile,
  cleanInBackground,
  originByPromptId,
  spawnDetachedProcess,
  transcriptMain,
};
export type { TranscriptLauncher, TranscriptRun };
