// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł żądania powłoki. Odpowiada za odczyt i walidację pól wywołań Bash i PowerShell
// (polecenie, tło, limity, wejście, środowisko, katalog, opcje wyjścia), zakaz poleceń
// czekających na pierwszym planie oraz wspólne funkcje odczytu argumentów dla Jobs i Monitor.

import fs from "node:fs";
import path from "node:path";
import { ToolError } from "../tool.ts";
import { checkPath, expandHome, isCredentialName } from "./guard.ts";
import { NOTIFY_MODES } from "./job.ts";
import type { JobLimits } from "./job.ts";
import { OUTPUT_MODES, defaultOutputOptions } from "./output.ts";
import type { OutputMode, OutputOptions } from "./output.ts";
import { DEFAULT_NAME, NAME_RE } from "./session.ts";
import { WAIT_MAX_S } from "./settings.ts";
import type { ShellSettings } from "./settings.ts";
import { sessionShellCwd } from "./state.ts";
import type { ShellRuntime } from "./state.ts";
import { compileProgressRegex } from "./text.ts";

// --- Odczyt argumentów ---
/** Wejście narzędzia po walidacji schematu. */
type Input = Record<string, unknown>;

/** Rzuca `invalid_argument` z komunikatem. */
function invalid(message: string, hint = ""): never {
  throw new ToolError("invalid_argument", message, hint);
}

/**
 * Pole tekstowe: brak albo puste daje `""` (chyba że wymagane); długość po przycięciu w `[low,
 * high]`.
 */
function textArgument(input: Input, name: string, options: { required?: boolean; low?: number; high?: number } = {}): string {
  const value = input[name];
  const low = options.low ?? 1;
  const high = options.high ?? 100000;
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "" && options.required !== true)) {
    if (options.required === true) invalid("Field " + name + " is required.");
    return "";
  }
  if (typeof value !== "string") invalid("Field " + name + " must be a string.");
  const text = (value as string).trim();
  if (text.length < low || text.length > high) invalid("Field " + name + " must have " + low + " to " + high + " characters; got " + text.length + ".");
  return text;
}

/** Pole liczbowe całkowite w zakresie `[low, high]`; brak daje `fallback`. */
function integerArgument(input: Input, name: string, fallback: number, low: number, high: number): number {
  const value = input[name] ?? fallback;
  if (typeof value !== "number" || !Number.isInteger(value)) invalid("Field " + name + " must be an integer from " + low + " to " + high + ".");
  if ((value as number) < low || (value as number) > high) invalid("Field " + name + " must be within " + low + " to " + high + "; got " + value + ".");
  return value as number;
}

/** Pole liczbowe (także ułamek) w zakresie `[low, high]`; brak daje `fallback`. */
function numberArgument(input: Input, name: string, fallback: number, low: number, high: number): number {
  const value = input[name] ?? fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) invalid("Field " + name + " must be a number from " + low + " to " + high + ".");
  if ((value as number) < low || (value as number) > high) invalid("Field " + name + " must be within " + low + " to " + high + "; got " + value + ".");
  return value as number;
}

/** Pole logiczne; brak daje `fallback` (także `null`, gdy dopuszczony). */
function booleanArgument(input: Input, name: string, fallback: boolean | null): boolean | null {
  const value = input[name];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") invalid("Field " + name + " must be true or false.");
  return value as boolean;
}

/** Pole z listy wartości; brak i pusty napis dają `fallback`. */
function choiceArgument(input: Input, name: string, allowed: readonly string[], fallback: string): string {
  const value = input[name];
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !allowed.includes(value)) invalid("Field " + name + " accepts only: " + allowed.join(", ") + "; got " + JSON.stringify(value) + ".");
  return value as string;
}

/** Wyrażenie regularne z pola (`null` gdy brak); niepoprawne daje `invalid_argument`. */
function regexArgument(input: Input, name: string, settings: ShellSettings): RegExp | null {
  const source = textArgument(input, name, { high: settings.REGEX_MAX_CHARS });
  if (source === "") return null;
  try {
    return new RegExp(source);
  } catch (failure) {
    return invalid("Field " + name + " is not a valid regular expression: " + (failure as Error).message + ".", "Use JavaScript RegExp syntax.");
  }
}

// --- Zakaz poleceń czekających ---
/**
 * Polecenia czekające zakazane na pierwszym planie: w pozycji polecenia, także po sudo, nohup,
 * time, env, nice, command, builtin, exec; `tail -f`, `read -t`, `Start-Sleep`.
 */
const WAITING_COMMAND =
  /(?:^|[;&|(\n`]|\$\()\s*(?:(?:sudo|nohup|time|env|nice|command|builtin|exec)\s+(?:-\S+\s+)*)*(sleep|usleep|wait|watch|[Ss]tart-[Ss]leep|tail\s+(?:\S+\s+)*-(?:-follow|[a-zA-Z]*[fF][a-zA-Z]*)\b|read\s+(?:\S+\s+)*-[a-zA-Z]*t)(?=\s|$|;|&|\||\))/;

/** Nazwa polecenia czekającego w `command` albo `null`. */
function waitingCommand(command: string): string | null {
  const match = WAITING_COMMAND.exec(command);
  if (match === null) return null;
  return (match[1] ?? "").split(/\s+/)[0] ?? null;
}

// --- Opcje wyjścia, środowisko, katalog ---
/** Opcje wyjścia z pól wywołania i ustawień. */
function outputOptions(input: Input, settings: ShellSettings, pattern: RegExp | null): OutputOptions {
  const options = defaultOutputOptions(settings);
  const explicit = choiceArgument(input, "output", OUTPUT_MODES, "");
  if (explicit !== "") options.mode = explicit as OutputMode;
  else if (input["tail"] === true) options.mode = "tail";
  options.limit = integerArgument(input, "max_output_chars", options.limit, 0, settings.RESULT_MAX_CHARS);
  const dedupe = booleanArgument(input, "dedupe_lines", null);
  if (dedupe !== null) options.repeats = dedupe;
  options.pattern = pattern;
  options.context = integerArgument(input, "filter_context", 0, 0, settings.FILTER_CONTEXT_MAX);
  return options;
}

/**
 * Pole `env`: tylko nazwy z listy dozwolonej, nigdy nazwy niosące poświadczenia; wartości napisowe.
 */
function envArgument(input: Input, settings: ShellSettings): Record<string, string> {
  const value = input["env"];
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) invalid("Field env must be an object {name: value}.");
  const allowed = new Set(settings.ENV_ALLOWED);
  const result: Record<string, string> = {};
  for (const [name, item] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) invalid("Variable names in env must match [A-Za-z_][A-Za-z0-9_]*.");
    if (isCredentialName(name))
      invalid("Variable " + name + " carries a credential and cannot be passed to the command.", "Pass credentials through a 0600 file read by the command, not an environment variable.");
    if (!allowed.has(name)) invalid("Variable " + name + " is not on the allow list (DANACO_TOOLS_SHELL_ENV_ALLOWED).", "Set it inside the command: " + name + "=value command.");
    if (typeof item !== "string" || item.length > settings.ENV_VALUE_MAX_CHARS || item.includes("\u0000"))
      invalid("Value of variable " + name + " must be a string of at most " + settings.ENV_VALUE_MAX_CHARS + " characters without NUL.");
    result[name] = item as string;
  }
  return result;
}

/**
 * Katalog roboczy wywołania: podany albo bieżący katalog powłoki `shell`; przechodzi kontrolę
 * ścieżki.
 */
function resolveCwd(runtime: ShellRuntime, requested: string, shell: string): string {
  const remembered = sessionShellCwd(runtime, shell) || runtime.manager.getCwd(process.cwd());
  let target = remembered;
  if (requested !== "") {
    target = path.resolve(remembered, expandHome(requested, runtime.env));
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory())
      throw new ToolError("not_found", "Directory cwd does not exist.", "Pass an existing directory or omit cwd.");
  }
  return checkPath(target, runtime.settings, runtime.env);
}

/** Limit zasobu: zmienna administratora jest sufitem pola wywołania (0 oznacza brak limitu). */
function cappedLimit(requested: number, ceiling: number): number {
  const cap = Math.max(0, Math.floor(ceiling));
  if (cap > 0 && requested > 0) return Math.min(requested, cap);
  return requested > 0 ? requested : cap;
}

/**
 * Pole `progress_regex` (poprawne) albo `PROGRESS_REGEX`; pusty napis = brak postępu w procentach.
 */
function progressRegexArgument(input: Input, settings: ShellSettings): string {
  const source = textArgument(input, "progress_regex", { high: settings.PROGRESS_REGEX_MAX_CHARS });
  if (source !== "") {
    try {
      new RegExp(source);
    } catch (failure) {
      invalid("Argument error: progress_regex: " + (failure as Error).message + ".", "Use a RegExp with a numeric group 1, for example: (\\d+)%.");
    }
    return source;
  }
  const fallback = settings.PROGRESS_REGEX;
  return compileProgressRegex(fallback, settings.PROGRESS_REGEX_MAX_CHARS) !== null ? fallback : "";
}

/** Pole `notify` albo `JOBS_NOTIFY` (gdy ustawienie spoza listy, `exit`). */
function notifyArgument(input: Input, settings: ShellSettings): string {
  const explicit = choiceArgument(input, "notify", NOTIFY_MODES, "");
  if (explicit !== "") return explicit;
  return (NOTIFY_MODES as readonly string[]).includes(settings.JOBS_NOTIFY) ? settings.JOBS_NOTIFY : "exit";
}

// --- Żądanie powłoki ---
/** Zwalidowane żądanie Bash albo PowerShell. */
interface ShellRequest {
  command: string;
  background: boolean;
  timeoutS: number;
  stdinText: string | null;
  stdinFile: string;
  label: string;
  limits: JobLimits;
  options: OutputOptions;
  quietSuccess: boolean;
  extraEnv: Record<string, string>;
  mergeStderr: boolean;
  cwd: string;
  progressRegex: string;
  notify: string;
  shell: string;
  restart: boolean;
  oneOffCwd: boolean;
}

/**
 * Czyta i waliduje pola wywołania. Odrzuca NUL w poleceniu, polecenia czekające bez tła
 * (`denied`), pierwszy plan przy `FOREGROUND=false` (`disabled`), zły `shell`, zbyt długie
 * `stdin`, brakujący `stdin_file` (`not_found`) i `timeout_s` ponad `TIMEOUT_MAX_S`.
 */
function parseShellRequest(input: Input, runtime: ShellRuntime): ShellRequest {
  const settings = runtime.settings;
  const command = textArgument(input, "command", { required: true, low: 1, high: settings.COMMAND_MAX_CHARS });
  if (command.includes("\u0000")) invalid("Field command cannot contain a NUL character.");
  const background = booleanArgument(input, "background", false) === true || booleanArgument(input, "run_in_background", false) === true;
  const waiting = background ? null : waitingCommand(command);
  if (waiting !== null)
    throw new ToolError("denied", "Waiting command `" + waiting + "` is forbidden in the foreground (3-second rule).", "Run the command with background=true and read the result with Jobs or Monitor (wait_s at most " + WAIT_MAX_S + ").");
  if (!background && !settings.FOREGROUND)
    throw new ToolError("disabled", "Foreground commands are disabled (DANACO_TOOLS_SHELL_FOREGROUND=0).", "Add background=true and read the result with Jobs.");
  const timeoutMax = Math.max(1, Math.floor(settings.TIMEOUT_MAX_S));
  let timeoutS = 0;
  if (input["timeout_s"] !== undefined && input["timeout_s"] !== null) timeoutS = integerArgument(input, "timeout_s", 0, 1, timeoutMax);
  else if (input["timeout"] !== undefined && input["timeout"] !== null)
    timeoutS = Math.max(1, Math.ceil(integerArgument(input, "timeout", 0, 1, timeoutMax * 1000) / 1000));
  const shell = textArgument(input, "shell", { high: settings.SHELL_NAME_MAX_CHARS }) || DEFAULT_NAME;
  if (!NAME_RE.test(shell)) invalid("Field shell must match [A-Za-z0-9_-]{1,32}.");
  const stdin = input["stdin"];
  if (stdin !== undefined && stdin !== null && (typeof stdin !== "string" || stdin.length > settings.STDIN_MAX_CHARS))
    invalid("Field stdin must be a string of at most " + settings.STDIN_MAX_CHARS + " characters.");
  let stdinFile = textArgument(input, "stdin_file", { high: settings.PATH_MAX_CHARS });
  if (stdinFile !== "") {
    stdinFile = checkPath(stdinFile, settings, runtime.env);
    if (!fs.existsSync(stdinFile) || !fs.statSync(stdinFile).isFile())
      throw new ToolError("not_found", "File stdin_file does not exist.", "Pass an existing file or use the stdin field.");
  }
  const requestedCwd = textArgument(input, "cwd", { high: settings.PATH_MAX_CHARS });
  const quiet = booleanArgument(input, "quiet_on_success", null);
  return {
    command,
    background,
    timeoutS,
    stdinText: typeof stdin === "string" ? stdin : null,
    stdinFile,
    label: textArgument(input, "label", { high: settings.LABEL_MAX_CHARS }) || textArgument(input, "description", { high: settings.DESCRIPTION_MAX_CHARS }).slice(0, settings.LABEL_MAX_CHARS),
    limits: {
      max_mem_mb: cappedLimit(integerArgument(input, "max_mem_mb", 0, 0, settings.LIMIT_VALUE_MAX), settings.LIMIT_MEM_MB),
      max_cpu_s: cappedLimit(integerArgument(input, "max_cpu_s", 0, 0, settings.LIMIT_VALUE_MAX), settings.LIMIT_CPU_S),
      nice: integerArgument(input, "nice", 0, 0, settings.NICE_MAX),
    },
    options: outputOptions(input, settings, regexArgument(input, "output_filter", settings)),
    quietSuccess: quiet ?? settings.QUIET_ON_SUCCESS,
    extraEnv: envArgument(input, settings),
    mergeStderr: booleanArgument(input, "merge_stderr", false) === true,
    cwd: resolveCwd(runtime, requestedCwd, shell),
    progressRegex: progressRegexArgument(input, settings),
    notify: notifyArgument(input, settings),
    shell,
    restart: booleanArgument(input, "restart", false) === true,
    oneOffCwd: requestedCwd !== "",
  };
}

export {
  WAITING_COMMAND,
  waitingCommand,
  textArgument,
  integerArgument,
  numberArgument,
  booleanArgument,
  choiceArgument,
  regexArgument,
  outputOptions,
  envArgument,
  resolveCwd,
  cappedLimit,
  progressRegexArgument,
  notifyArgument,
  parseShellRequest,
};
export type { Input, ShellRequest };
