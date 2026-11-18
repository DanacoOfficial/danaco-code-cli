// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł klienta danaco-vm. Odpowiada za identyfikator zadania, budowę i uruchomienie polecenia
// `danaco-vm [--zadanie ID] <pula> <operacja> …`, limit czasu, przycięcie długiego wyniku do pliku
// oraz środowisko procesu bez zmiennych niosących poświadczenia.

import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EnvSource } from "../../config/index.ts";
import type { Clock } from "../../shared/index.ts";
import { invalid, textArg } from "./arguments.ts";
import type { Input } from "./arguments.ts";
import { CLIENT_FLAGS, STUDIO_PROFILES } from "./names.ts";
import type { Pool } from "./names.ts";
import type { Call, ClientResult, Outcome, VmRuntime } from "./types.ts";

// --- Identyfikator sesji Code CLI i zadania ---
/** Zmienna identyfikatora sesji Code CLI ustawiana przez launcher. */
const SESSION_VARIABLE = "DANACO_CODE_CLI_SESSION_ID";
/** Wzorzec UUID identyfikatora sesji. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Zmienne systemowe przekazywane procesowi klienta. */
const COMMAND_NAMES: readonly string[] = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LANGUAGE", "LC_ALL", "TERM", "TZ", "TMPDIR", "SHELL", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR"];
/** Przedrostki nazw zmiennych przekazywanych procesowi klienta. */
const COMMAND_PREFIXES: readonly string[] = ["LC_"];
/** Nazwy przepuszczane mimo fragmentu poświadczenia: limit wyniku Code CLI jest liczbą. */
const PASSTHROUGH_NAMES: readonly string[] = ["MAX_MCP_OUTPUT_TOKENS"];
/** Przedrostki rodziny zmiennych narzędzi, w której fragment liczy się tylko jako cały człon. */
const FAMILY_PREFIXES: readonly string[] = ["DCC_TOOLS_", "DANACO_CODE_CLI_TOOLS_", "DANACO_TOOLS_"];
/** Fragmenty nazw zmiennych niosących poświadczenia, usuwanych ze środowiska klienta. */
const BLOCKED_FRAGMENTS: readonly string[] = ["TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "API_KEY", "APIKEY", "PRIVATE_KEY", "AUTH"];
/** Katalog plików tymczasowych, gdy środowisko nie wskazuje żadnego. */
const TEMP_FALLBACK = "/tmp";

/** UUID sesji Code CLI ze zmiennej sesji; pusty napis, gdy wartość nie jest UUID. */
function codeCliSessionId(env: EnvSource): string {
  const value = (env[SESSION_VARIABLE] ?? "").trim().toLowerCase();
  return UUID_PATTERN.test(value) ? value : "";
}

/**
 * Identyfikator zadania: pole `job`, a bez niego początek identyfikatora sesji Code CLI
 * (UUID ze zmiennej sesji albo jej surowa wartość).
 */
function jobId(input: Input, runtime: VmRuntime): string {
  const job = textArg(input, "job", runtime.settings.JOB_MAX_CHARS);
  if (job !== "") return job;
  const session = codeCliSessionId(runtime.env) || (runtime.env[SESSION_VARIABLE] ?? "");
  return session.slice(0, runtime.settings.JOB_SESSION_CHARS);
}

/** Przedrostek `--zadanie ID` polecenia albo pusta lista bez identyfikatora. */
function jobPrefix(input: Input, runtime: VmRuntime): string[] {
  const job = jobId(input, runtime);
  return job === "" ? [] : [CLIENT_FLAGS.job, job];
}

/**
 * Argumenty `--profil P` sandboxa studia z pola `profile`; wartość spoza wyliczenia jest błędem.
 */
function profileArgs(input: Input, runtime: VmRuntime): string[] {
  const profile = textArg(input, "profile", runtime.settings.PROFILE_MAX_CHARS);
  if (profile === "") return [];
  const value = STUDIO_PROFILES[profile];
  if (value === undefined) throw invalid("field profile accepts only: " + Object.keys(STUDIO_PROFILES).join(", ") + "; got " + JSON.stringify(profile));
  return [CLIENT_FLAGS.profile, value];
}

// --- Środowisko procesu klienta ---
/**
 * Czy nazwa zmiennej niesie poświadczenie; w rodzinie zmiennych narzędzi liczy się tylko cały
 * człon nazwy, więc `BUDGET_TOKENS` przechodzi.
 */
function isCredentialName(name: string): boolean {
  if (PASSTHROUGH_NAMES.includes(name)) return false;
  const upper = name.toUpperCase();
  if (!FAMILY_PREFIXES.some((prefix) => name.startsWith(prefix))) return BLOCKED_FRAGMENTS.some((fragment) => upper.includes(fragment));
  const segments = upper.split("_");
  for (const fragment of BLOCKED_FRAGMENTS) {
    const parts = fragment.split("_");
    for (let index = 0; index + parts.length <= segments.length; index += 1) {
      if (parts.every((part, offset) => segments[index + offset] === part)) return true;
    }
  }
  return false;
}

/**
 * Środowisko procesu klienta: zestaw zmiennych systemowych i zmienne `LC_*` z przekazanego
 * środowiska, bez nazw niosących poświadczenia.
 */
function commandEnvironment(env: EnvSource): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || isCredentialName(name)) continue;
    if (COMMAND_NAMES.includes(name) || COMMAND_PREFIXES.some((prefix) => name.startsWith(prefix))) result[name] = value;
  }
  return result;
}

/** Katalog plików tymczasowych z przekazanego środowiska: `TMPDIR`, `TEMP`, `TMP` albo `/tmp`. */
function tempDir(env: EnvSource): string {
  return env["TMPDIR"] || env["TEMP"] || env["TMP"] || TEMP_FALLBACK;
}

// --- Pliki tymczasowe i przycięcie wyniku ---
/**
 * Nowa nazwa pliku w `$TMPDIR` (wspólnym dla sesji konta): znacznik czasu zegara i losowy sufiks,
 * więc równoległe operacje nie nadpisują się.
 */
function uniquePath(runtime: VmRuntime, clock: Clock, pool: Pool, label: string, extension: string): string {
  const directory = tempDir(runtime.env);
  const stamp = Math.floor(clock.now() / 1000);
  return join(directory, "danaco-vm-" + pool + "-" + label + "-" + stamp + "-" + randomBytes(4).toString("hex") + "." + extension);
}

/**
 * Tekst w granicach `RESULT_LIMIT`; dłuższy jest ucięty, a całość zapisana w pliku, którego
 * ścieżkę podaje dopisek. Nieudany zapis zostawia sam ucięty tekst z informacją.
 */
function clipResult(text: string, call: Pick<Call, "runtime" | "ctx" | "pool">, label: string): string {
  const limit = call.runtime.settings.RESULT_LIMIT;
  if (text.length <= limit) return text;
  const path = uniquePath(call.runtime, call.ctx.clock, call.pool, label, "txt");
  try {
    writeFileSync(path, text, "utf8");
  } catch {
    return text.slice(0, limit) + "\n[result truncated; saving the full text failed]";
  }
  return text.slice(0, limit) + "\n[result truncated to " + limit + " characters; full text: " + path + "]";
}

// --- Uruchomienie klienta ---
/** Czyta cały strumień procesu jako tekst; brak strumienia daje pusty napis. */
async function readStream(stream: ReadableStream<Uint8Array> | number | null | undefined): Promise<string> {
  if (stream === null || stream === undefined || typeof stream === "number") return "";
  return new Response(stream).text();
}

/**
 * Wywołuje `danaco-vm [--zadanie ID] <pula> <operacja> …` ze stdin zamkniętym i zwraca kod wraz
 * z połączonym wyjściem. Brak polecenia w PATH daje kod 127, przekroczenie limitu czasu kod 124
 * z częściowym wyjściem; limit czasu odlicza zegar kontekstu.
 */
async function runVm(call: Call, operation: string[], timeoutS: number): Promise<ClientResult> {
  const { settings } = call.runtime;
  const env = commandEnvironment(call.runtime.env);
  const executable = Bun.which(settings.CLIENT, { PATH: env["PATH"] ?? "" });
  if (executable === null) return { code: settings.MISSING_CLIENT_EXIT_CODE, output: settings.CLIENT + " command not found in PATH" };
  const command = [executable, ...jobPrefix(call.input, call.runtime), call.pool, ...operation];
  const process = Bun.spawn({ cmd: command, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  let timedOut = false;
  const cancel = call.ctx.clock.setTimeout(() => {
    timedOut = true;
    process.kill();
  }, timeoutS * 1000);
  const [stdout, stderr, code] = await Promise.all([readStream(process.stdout), readStream(process.stderr), process.exited]);
  cancel();
  if (timedOut) return { code: settings.TIMEOUT_EXIT_CODE, output: stdout + "\nclient time limit exceeded (" + timeoutS + " s)" };
  let output = stdout;
  if (stderr !== "") output += (output !== "" && !output.endsWith("\n") ? "\n" : "") + stderr;
  return { code, output };
}

/**
 * Składa wynik operacji z odpowiedzi klienta: kod różny od zera otwiera tekst wierszem
 * `exit code: N` i oznacza błąd; kod zero daje samo wyjście albo `exit code: 0`, gdy jest puste.
 */
function outcome(call: Call, result: ClientResult, label: string): Outcome {
  const body = clipResult(result.output.replace(/\s+$/, ""), call, label);
  const text = result.code !== 0 ? "exit code: " + result.code + "\n" + body : body || "exit code: 0";
  return { text, failed: result.code !== 0, exitCode: result.code };
}

export { codeCliSessionId, jobId, jobPrefix, profileArgs, isCredentialName, commandEnvironment, tempDir, uniquePath, clipResult, runVm, outcome };
