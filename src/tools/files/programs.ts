// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł programów pomocniczych podsystemu files. Odpowiada za odnajdywanie programów katalogu
// (rg, pdftotext, pdfinfo, pdftoppm, magick, ctags, python3) i uruchamianie ich bez powłoki
// z minimalnym środowiskiem i limitem czasu.

import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { EnvSource } from "../../config/index.ts";
import { tempDir } from "./settings.ts";

// --- Odnajdywanie programów ---
/** Katalogi przeszukiwane po PATH: katalog programów Danaco, `/usr/local/bin`, `/usr/bin`. */
const PROGRAM_DIRS = ["/danaco-nexus/danaco-programs/bin", "/usr/local/bin", "/usr/bin"];

/** Czy ścieżka wskazuje plik wykonywalny. */
function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Wartość PATH przy braku zmiennej w przekazanym środowisku. */
const DEFAULT_PATH = "/usr/bin:/bin";

/** PATH przekazanego środowiska albo wartość domyślna. */
function searchPath(env: EnvSource): string {
  return env["PATH"] ?? DEFAULT_PATH;
}

/** Ścieżka programu: nazwa bezwzględna, PATH, potem katalogi programów; pusty napis, gdy brak. */
function findProgram(env: EnvSource, name: string): string {
  if (isAbsolute(name)) return executable(name) ? name : "";
  const fromPath = Bun.which(name, { PATH: searchPath(env) });
  if (fromPath !== null) return fromPath;
  for (const directory of PROGRAM_DIRS) {
    const candidate = join(directory, name);
    if (executable(candidate)) return candidate;
  }
  return "";
}

// --- Uruchamianie programów ---
/**
 * Wynik programu: kod wyjścia (−1 brak programu, −2 limit czasu), stdout jako bajty, stderr tekst.
 */
interface ProgramOutcome {
  code: number;
  stdout: Uint8Array;
  stderr: string;
}

/** Minimalne środowisko podprocesu z przekazanego środowiska: PATH, LC_ALL, HOME i TMPDIR. */
function programEnvironment(env: EnvSource): Record<string, string> {
  const temp = tempDir(env);
  return { PATH: searchPath(env), LC_ALL: "C.UTF-8", HOME: env["HOME"] ?? temp, TMPDIR: temp };
}

/**
 * Uruchamia program synchronicznie bez powłoki. Brak programu daje kod −1, przekroczenie limitu
 * czasu −2; stderr jest przycinany do 2000 znaków.
 */
function runProgram(env: EnvSource, name: string, args: string[], timeoutS: number, stdin?: Uint8Array): ProgramOutcome {
  const program = findProgram(env, name);
  if (program === "") return { code: -1, stdout: new Uint8Array(), stderr: "program " + name + " unavailable" };
  try {
    const done = Bun.spawnSync([program, ...args], {
      env: programEnvironment(env),
      stdin: stdin ?? "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: Math.max(1, Math.round(timeoutS * 1000)),
    });
    const stderr = Buffer.from(done.stderr).toString("utf-8").slice(0, 2000);
    if (done.exitedDueToTimeout === true) return { code: -2, stdout: new Uint8Array(), stderr: "program " + name + " exceeded the limit of " + timeoutS + "s" };
    return { code: done.exitCode ?? -1, stdout: new Uint8Array(done.stdout), stderr };
  } catch (failure) {
    return { code: -1, stdout: new Uint8Array(), stderr: "program " + name + ": " + (failure instanceof Error ? failure.message : String(failure)) };
  }
}

export { PROGRAM_DIRS, findProgram, programEnvironment, runProgram };
export type { ProgramOutcome };
