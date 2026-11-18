// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Procesy, katalogi, czas lokalny i liczby całkowite według semantyki Pythona.

import { spawnSync } from "node:child_process";
import { constants as osConstants } from "node:os";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { PYTHON_SPACE_CLASS } from "../python-format.ts";
import { PythonValueError } from "../guards/python-os.ts";
import { pyRepr, pyStr } from "../gate/python.ts";
import { PythonFloat, pyNumber } from "./python-value.ts";
import { PythonDecodeError, decodeUtf8, translateNewlines, universalLines } from "./python-io.ts";

/** Wynik zakończonego procesu: kod i strumienie jako bajty. */
interface ProcessResult {
  readonly returncode: number;
  readonly stdoutBytes: Buffer;
  readonly stderrBytes: Buffer;
}

/** Odpowiednik `subprocess.TimeoutExpired`. */
class ProcessTimeout extends Error {
  override name = "TimeoutExpired";
  readonly command: readonly string[];
  readonly timeoutText: string;

  /** Tworzy błąd z poleceniem i limitem czasu w postaci, w jakiej podał go wywołujący. */
  constructor(command: readonly string[], seconds: number | PythonFloat) {
    const timeoutText = pyStr(seconds);
    super(`Command '${pyRepr([...command])}' timed out after ${timeoutText} seconds`);
    this.command = command;
    this.timeoutText = timeoutText;
  }

  /** Zapis jak `repr()` wyjątku. */
  repr(): string {
    return `TimeoutExpired(${pyRepr([...this.command])}, ${this.timeoutText})`;
  }
}

/** Opcje uruchomienia procesu. */
interface ProcessOptions {
  readonly input?: Uint8Array | string;
  readonly devnull?: boolean;
  readonly cwd?: string | null;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly timeoutSeconds?: number | PythonFloat | null;
}

/** Numer sygnału o nazwie albo 0. */
function signalNumber(name: string | null): number {
  if (!name) return 0;
  return (osConstants.signals as Record<string, number>)[name] ?? 0;
}

/** Brak katalogu roboczego zgłasza błąd systemowy ze ścieżką katalogu, jak `subprocess.run(cwd=…)`. */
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

/** Odczytuje plik; błąd systemowy dostaje ścieżkę, jak `open()` Pythona. */
function readPythonFile(path: string): Buffer {
  try {
    return readFileSync(path);
  } catch (failure) {
    const error = failure as NodeJS.ErrnoException;
    if (error.path === undefined) error.path = path;
    throw failure;
  }
}

/** Uruchamia polecenie jak `subprocess.run(capture_output=True, check=False)`. */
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

/** Pierwszy błąd UTF-8: zakres bajtów i przyczyna jak w dekoderze Pythona, albo null. */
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

/** Dekoduje ścisłe UTF-8; błąd ma treść `UnicodeDecodeError` Pythona. */
function decodeStrict(bytes: Uint8Array): string {
  const problem = firstUtf8Problem(bytes);
  if (problem === null) return decodeUtf8(bytes);
  const where = problem.end - problem.start === 1
    ? `byte 0x${(bytes[problem.start] as number).toString(16).padStart(2, "0")} in position ${String(problem.start)}`
    : `bytes in position ${String(problem.start)}-${String(problem.end - 1)}`;
  throw new PythonDecodeError(`'utf-8' codec can't decode ${where}: ${problem.reason}`);
}

/** Dekoduje strumień jak `text=True`: UTF-8 ścisły i końce wierszy `\n`. */
function decodeText(bytes: Uint8Array): string {
  return translateNewlines(decodeStrict(bytes));
}

/** Wiersze pliku tekstowego UTF-8 jak iteracja po `open()`; błąd dekodowania ma treść `UnicodeDecodeError`. */
function readLinesStrict(path: string): string[] {
  return universalLines(decodeText(readPythonFile(path)));
}

/** Dekoduje bajty jak `.decode("utf-8", "replace")`. */
function decodeLossy(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/** Jak `os.makedirs(path, mode, exist_ok=True)`: prawa `mode` ma tylko ostatni katalog. */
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

/** Liczba uzupełniona zerami do dwóch cyfr. */
function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

/** Czas lokalny jak `time.strftime("%Y%m%d-%H%M%S")`. */
function compactLocalStamp(milliseconds: number): string {
  const moment = new Date(milliseconds);
  return `${String(moment.getFullYear()).padStart(4, "0")}${twoDigits(moment.getMonth() + 1)}${twoDigits(moment.getDate())}-`
    + `${twoDigits(moment.getHours())}${twoDigits(moment.getMinutes())}${twoDigits(moment.getSeconds())}`;
}

/** Znak uznawany przez `str.isdigit()`. */
const DIGIT_CHARACTER = /^[\p{Nd}²³¹⁰⁴-⁹₀-₉①-⑨⑴-⑼⒈-⒐⓪⓵-⓽❶-❾➀-➈➊-➒]$/u;

/** Jak `str.isdigit()`. */
function isDigits(text: string): boolean {
  if (text === "") return false;
  for (const character of text) if (!DIGIT_CHARACTER.test(character)) return false;
  return true;
}

/** Wartość cyfry dziesiętnej Unicode (kategoria Nd). */
function decimalValue(character: string): number {
  const code = character.codePointAt(0) as number;
  let start = code;
  while (/^\p{Nd}$/u.test(String.fromCodePoint(start - 1))) start--;
  return (code - start) % 10;
}

/** Brzegi z białych znaków Pythona. */
const EDGE_SPACE = new RegExp(`^[${PYTHON_SPACE_CLASS}]+|[${PYTHON_SPACE_CLASS}]+$`, "gu");

/** Jak `int(text)`: znak, cyfry Unicode Nd i pojedyncze podkreślenia; inny napis rzuca `ValueError`. */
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
