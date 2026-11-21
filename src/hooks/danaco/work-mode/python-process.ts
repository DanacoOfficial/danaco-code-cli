// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/python-process.
//
// Odpowiedzialność: moduł realizuje uruchamianie procesów potomnych, operacje na katalogach, odczyt
// plików tekstowych, formatowanie czasu lokalnego oraz konwersję liczb całkowitych zgodnie z
// semantyką środowiska wykonawczego Python, w tym odwzorowanie odpowiednich wyjątków.
//
// Zależności: biblioteki standardowe node:child_process, node:os, node:fs i node:path, moduły
// python-format, python-os i gate/python oraz moduły work-mode python-value i python-io.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { spawnSync } from "node:child_process";
import { constants as osConstants } from "node:os";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { PYTHON_SPACE_CLASS } from "../python-format.ts";
import { PythonValueError } from "../python-os.ts";
import { pyRepr, pyStr } from "../gate/python.ts";
import { PythonFloat, pyNumber } from "./python-value.ts";
import { PythonDecodeError, decodeUtf8, translateNewlines, universalLines } from "./python-io.ts";

/** Typ dotyczy: wynik zakończonego procesu obejmujący kod zakończenia oraz strumienie wyjścia jako bajty. */
interface ProcessResult {
  readonly returncode: number;
  readonly stdoutBytes: Buffer;
  readonly stderrBytes: Buffer;
}

/** Klasa dotyczy: wyjątek odwzorowujący `subprocess.TimeoutExpired`, zgłaszany po przekroczeniu czasu procesu. */
class ProcessTimeout extends Error {
  override name = "TimeoutExpired";
  readonly command: readonly string[];
  readonly timeoutText: string;

  constructor(command: readonly string[], seconds: number | PythonFloat) {
    const timeoutText = pyStr(seconds);
    super(`Command '${pyRepr([...command])}' timed out after ${timeoutText} seconds`);
    this.command = command;
    this.timeoutText = timeoutText;
  }

  /**
   * Składa reprezentację tekstową wyjątku zgodnie z semantyką funkcji `repr()`.
   *
   * @returns Reprezentacja tekstowa wyjątku wraz z poleceniem i wartością limitu czasu.
   */
  repr(): string {
    return `TimeoutExpired(${pyRepr([...this.command])}, ${this.timeoutText})`;
  }
}

/** Typ dotyczy: opcje uruchomienia procesu: dane wejściowe, katalog roboczy, środowisko oraz limit czasu. */
interface ProcessOptions {
  readonly input?: Uint8Array | string;
  readonly devnull?: boolean;
  readonly cwd?: string | null;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly timeoutSeconds?: number | PythonFloat | null;
}

/**
 * Wyznacza numer sygnału systemowego o zadanej nazwie.
 *
 * @param name Nazwa sygnału albo wartość pusta.
 * @returns Numer sygnału albo zero, gdy nazwa jest pusta lub nieznana.
 */
function signalNumber(name: string | null): number {
  if (!name) return 0;
  return (osConstants.signals as Record<string, number>)[name] ?? 0;
}

/**
 * Sprawdza, czy wskazana ścieżka jest istniejącym katalogiem, zgodnie z zachowaniem uruchomienia
 * procesu z zadanym katalogiem roboczym.
 *
 * @param path Ścieżka katalogu roboczego.
 * @returns Brak wartości.
 * @throws Błąd systemu operacyjnego ze ścieżką katalogu, gdy katalog nie istnieje albo ścieżka nie wskazuje katalogu.
 */
function checkDirectory(path: string): void {
  let info;
  try {
    info = statSync(path);
  } catch (failure) {
    (failure as NodeJS.ErrnoException).path = path;
    throw failure;
  }
  if (!info.isDirectory()) throw Object.assign(new Error("ENOTDIR: not a directory"), { code: "ENOTDIR", errno: -20, path });
}

/**
 * Odczytuje zawartość pliku jako bajty, uzupełniając błąd systemu operacyjnego o ścieżkę pliku.
 *
 * @param path Ścieżka pliku.
 * @returns Bufor bajtów zawartości pliku.
 * @throws Błąd systemu operacyjnego przy niepowodzeniu odczytu.
 */
function readPythonFile(path: string): Buffer {
  try {
    return readFileSync(path);
  } catch (failure) {
    const error = failure as NodeJS.ErrnoException;
    if (error.path === undefined) error.path = path;
    throw failure;
  }
}

/**
 * Uruchamia polecenie jako proces potomny, przechwytując jego strumienie wyjścia i nie zgłaszając
 * błędu dla niezerowego kodu zakończenia.
 *
 * @param command Polecenie złożone z programu oraz argumentów.
 * @param options Opcje uruchomienia procesu.
 * @returns Wynik procesu obejmujący kod zakończenia oraz strumienie wyjścia.
 * @throws ProcessTimeout po przekroczeniu limitu czasu oraz błąd systemu operacyjnego przy innym niepowodzeniu uruchomienia.
 */
function runProcess(command: readonly string[], options: ProcessOptions = {}): ProcessResult {
  const timeout = options.timeoutSeconds === undefined || options.timeoutSeconds === null ? undefined : pyNumber(options.timeoutSeconds) * 1000;
  const [program, ...args] = command;
  const hasInput = options.input !== undefined;
  if (options.cwd) checkDirectory(options.cwd);
  const result = spawnSync(program as string, args, {
    cwd: options.cwd ?? undefined,
    env: options.env === undefined ? undefined : (options.env as NodeJS.ProcessEnv),
    input: hasInput ? (options.input as string | Uint8Array) : undefined,
    stdio: [hasInput ? "pipe" : options.devnull === true ? "ignore" : "inherit", "pipe", "pipe"],
    ...(timeout === undefined ? {} : { timeout }),
    killSignal: "SIGKILL",
    maxBuffer: 1 << 30,
  });
  const failure = result.error as NodeJS.ErrnoException | undefined;
  if (failure) {
    if (failure.code === "ETIMEDOUT") throw new ProcessTimeout(command, options.timeoutSeconds as number | PythonFloat);
    throw failure;
  }
  const code = result.status !== null ? result.status : -signalNumber(result.signal);
  return { returncode: code, stdoutBytes: Buffer.from(result.stdout ?? []), stderrBytes: Buffer.from(result.stderr ?? []) };
}

/**
 * Wyszukuje pierwsze miejsce niepoprawnej sekwencji UTF-8, zwracając jego zakres oraz przyczynę
 * zgodne z opisem dekodera środowiska wykonawczego Python.
 *
 * @param bytes Bajty poddawane sprawdzeniu.
 * @returns Opis pierwszego problemu z zakresem i przyczyną albo wartość null, gdy bajty są poprawne.
 */
function firstUtf8Problem(bytes: Uint8Array): { start: number; end: number; reason: string } | null {
  let index = 0;
  while (index < bytes.length) {
    const lead = bytes[index] as number;
    if (lead < 0x80) {
      index++;
      continue;
    }
    let need = 0;
    let low = 0x80;
    let high = 0xbf;
    if (lead >= 0xc2 && lead <= 0xdf) need = 1;
    else if (lead >= 0xe0 && lead <= 0xef) {
      need = 2;
      if (lead === 0xe0) low = 0xa0;
      if (lead === 0xed) high = 0x9f;
    } else if (lead >= 0xf0 && lead <= 0xf4) {
      need = 3;
      if (lead === 0xf0) low = 0x90;
      if (lead === 0xf4) high = 0x8f;
    } else return { start: index, end: index + 1, reason: "invalid start byte" };
    for (let step = 1; step <= need; step++) {
      if (index + step >= bytes.length) return { start: index, end: bytes.length, reason: "unexpected end of data" };
      const next = bytes[index + step] as number;
      if (next < (step === 1 ? low : 0x80) || next > (step === 1 ? high : 0xbf)) return { start: index, end: index + step, reason: "invalid continuation byte" };
    }
    index += need + 1;
  }
  return null;
}

/**
 * Dekoduje bajty jako UTF-8 w trybie ścisłym, składając komunikat błędu zgodny z dekoderem Python.
 *
 * @param bytes Bajty do zdekodowania.
 * @returns Zdekodowany tekst.
 * @throws PythonDecodeError, gdy bajty zawierają niepoprawną sekwencję UTF-8.
 */
function decodeStrict(bytes: Uint8Array): string {
  const problem = firstUtf8Problem(bytes);
  if (problem === null) return decodeUtf8(bytes);
  const where = problem.end - problem.start === 1
    ? `byte 0x${(bytes[problem.start] as number).toString(16).padStart(2, "0")} in position ${String(problem.start)}`
    : `bytes in position ${String(problem.start)}-${String(problem.end - 1)}`;
  throw new PythonDecodeError(`'utf-8' codec can't decode ${where}: ${problem.reason}`);
}

/**
 * Dekoduje bajty jako tekst UTF-8 i ujednolica końce wierszy.
 *
 * @param bytes Bajty do zdekodowania.
 * @returns Zdekodowany tekst z ujednoliconymi końcami wierszy.
 * @throws PythonDecodeError, gdy bajty zawierają niepoprawną sekwencję UTF-8.
 */
function decodeText(bytes: Uint8Array): string {
  return translateNewlines(decodeStrict(bytes));
}

/**
 * Odczytuje wiersze pliku tekstowego UTF-8 zgodnie z iteracją po otwartym pliku.
 *
 * @param path Ścieżka pliku.
 * @returns Tablica wierszy pliku.
 * @throws PythonDecodeError przy niepoprawnym kodowaniu oraz błąd systemu operacyjnego przy odczycie.
 */
function readLinesStrict(path: string): string[] {
  return universalLines(decodeText(readPythonFile(path)));
}

/**
 * Dekoduje bajty jako UTF-8 z zastępowaniem niepoprawnych sekwencji znakiem zastępczym.
 *
 * @param bytes Bajty do zdekodowania.
 * @returns Zdekodowany tekst.
 */
function decodeLossy(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/**
 * Tworzy katalog wraz z brakującymi katalogami nadrzędnymi zgodnie z semantyką funkcji
 * `os.makedirs` z dopuszczeniem istnienia; zadane prawa dostępu otrzymuje wyłącznie ostatni katalog.
 *
 * @param path Ścieżka tworzonego katalogu.
 * @param mode Prawa dostępu nadawane ostatniemu katalogowi.
 * @returns Brak wartości; utworzenie katalogów jest efektem ubocznym.
 * @throws Błąd systemu operacyjnego przy niepowodzeniu utworzenia katalogu.
 */
function makeDirectories(path: string, mode: number): void {
  if (existsSync(path)) {
    if (!statSync(path).isDirectory()) mkdirSync(path, { mode });
    return;
  }
  const parent = dirname(path);
  if (parent !== path && !existsSync(parent)) makeDirectories(parent, 0o777);
  try {
    mkdirSync(path, { mode });
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code !== "EEXIST" || !statSync(path).isDirectory()) throw failure;
  }
}

/**
 * Zapisuje liczbę uzupełnioną zerem wiodącym do dwóch cyfr.
 *
 * @param value Liczba do zapisania.
 * @returns Dwucyfrowa reprezentacja tekstowa liczby.
 */
function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Formatuje czas lokalny w postaci zwartą zgodnej z wzorcem `%Y%m%d-%H%M%S`.
 *
 * @param milliseconds Znacznik czasu wyrażony w milisekundach.
 * @returns Zwarta tekstowa reprezentacja czasu lokalnego.
 */
function compactLocalStamp(milliseconds: number): string {
  const moment = new Date(milliseconds);
  return `${String(moment.getFullYear()).padStart(4, "0")}${twoDigits(moment.getMonth() + 1)}${twoDigits(moment.getDate())}-`
    + `${twoDigits(moment.getHours())}${twoDigits(moment.getMinutes())}${twoDigits(moment.getSeconds())}`;
}

/** Stała dotyczy: znak uznawany przez `str.isdigit()`. */
const DIGIT_CHARACTER = /^[\p{Nd}²³¹⁰⁴-⁹₀-₉①-⑨⑴-⑼⒈-⒐⓪⓵-⓽❶-❾➀-➈➊-➒]$/u;

/**
 * Rozstrzyga, czy cały tekst składa się z cyfr zgodnie z semantyką metody `str.isdigit()`.
 *
 * @param text Badany tekst.
 * @returns Wartość prawda, gdy tekst jest niepusty i wszystkie jego znaki są cyframi.
 */
function isDigits(text: string): boolean {
  if (text === "") return false;
  for (const character of text) if (!DIGIT_CHARACTER.test(character)) return false;
  return true;
}

/**
 * Wyznacza wartość dziesiętną cyfry Unicode należącej do kategorii cyfr dziesiętnych.
 *
 * @param character Pojedynczy znak cyfry.
 * @returns Wartość dziesiętna cyfry od zera do dziewięciu.
 */
function decimalValue(character: string): number {
  const code = character.codePointAt(0) as number;
  let start = code;
  while (/^\p{Nd}$/u.test(String.fromCodePoint(start - 1))) start--;
  return (code - start) % 10;
}

/** Stała dotyczy: brzegi z białych znaków Pythona. */
const EDGE_SPACE = new RegExp(`^[${PYTHON_SPACE_CLASS}]+|[${PYTHON_SPACE_CLASS}]+$`, "gu");

/**
 * Konwertuje tekst na liczbę całkowitą zgodnie z semantyką funkcji `int()`, dopuszczając znak,
 * cyfry Unicode kategorii dziesiętnej oraz pojedyncze znaki podkreślenia między cyframi.
 *
 * @param text Tekst reprezentujący liczbę całkowitą.
 * @returns Liczba całkowita będąca wynikiem konwersji.
 * @throws PythonValueError, gdy tekst nie jest poprawnym zapisem liczby całkowitej.
 */
function pythonInt(text: string): number {
  const trimmed = text.replace(EDGE_SPACE, "");
  const match = /^([+-]?)(\p{Nd}+(?:_\p{Nd}+)*)$/u.exec(trimmed);
  if (!match) throw new PythonValueError(`invalid literal for int() with base 10: ${pyRepr(text)}`);
  let value = 0;
  for (const character of (match[2] as string).replaceAll("_", "")) value = value * 10 + decimalValue(character);
  return match[1] === "-" ? -value : value;
}

export { runProcess, readLinesStrict, decimalValue, readPythonFile, decodeStrict, decodeText, decodeLossy, makeDirectories, compactLocalStamp, isDigits, pythonInt, ProcessTimeout, PythonDecodeError };
export type { ProcessResult, ProcessOptions };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
