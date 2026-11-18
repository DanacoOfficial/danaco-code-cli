// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł argumentów trybu wydruku i trybu strumieniowego. Odpowiada za odczyt flag formatu wejścia
// i wyjścia, wiadomości częściowych, powtarzania wiadomości użytkownika, trybu uprawnień, limitu
// tur i sesji oraz za ich sprawdzenie w kolejności i z komunikatami pierwowzoru.

import { PERMISSION_MODES } from "./protocol.ts";
import type { PermissionMode } from "./protocol.ts";

// --- Odczytane argumenty ---
/** Format wejścia trybu wydruku. */
type InputFormat = "text" | "stream-json";

/** Format wyjścia trybu wydruku. */
type OutputFormat = "text" | "json" | "stream-json";

/** Argumenty wiersza poleceń po odczycie. */
interface CliOptions {
  version: boolean;
  print: boolean;
  prompt: string | undefined;
  model: string | undefined;
  inputFormat: string | undefined;
  outputFormat: string | undefined;
  verbose: boolean;
  includePartialMessages: boolean;
  replayUserMessages: boolean;
  permissionMode: string | undefined;
  maxTurns: string | undefined;
  sessionId: string | undefined;
  resume: string | undefined;
}

/** Flagi z wartością w osobnym argumencie albo po znaku równości. */
const VALUE_FLAGS: Record<string, keyof CliOptions> = {
  "--model": "model",
  "--input-format": "inputFormat",
  "--output-format": "outputFormat",
  "--permission-mode": "permissionMode",
  "--max-turns": "maxTurns",
  "--session-id": "sessionId",
  "--resume": "resume",
  "-r": "resume",
};

/** Flagi logiczne bez wartości. */
const BOOLEAN_FLAGS: Record<string, keyof CliOptions> = {
  "--version": "version",
  "-v": "version",
  "--verbose": "verbose",
  "--include-partial-messages": "includePartialMessages",
  "--replay-user-messages": "replayUserMessages",
};

/** Tworzy argumenty puste. */
function emptyOptions(): CliOptions {
  return {
    version: false,
    print: false,
    prompt: undefined,
    model: undefined,
    inputFormat: undefined,
    outputFormat: undefined,
    verbose: false,
    includePartialMessages: false,
    replayUserMessages: false,
    permissionMode: undefined,
    maxTurns: undefined,
    sessionId: undefined,
    resume: undefined,
  };
}

/** Zapisuje wartość flagi w argumentach. */
function assign(options: CliOptions, key: keyof CliOptions, value: string | boolean): void {
  (options as unknown as Record<string, unknown>)[key] = value;
}

/**
 * Czyta argumenty. `-p`/`--print` włącza tryb wydruku i bierze następny argument jako treść, o ile
 * nie jest flagą; flagi z wartością przyjmują postać osobną i `flaga=wartość`; pozostałe argumenty
 * składają treść wiadomości.
 */
function parseCliArguments(argv: readonly string[]): CliOptions {
  const options = emptyOptions();
  const rest: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const name = equals === -1 ? arg : arg.slice(0, equals);
    const valueKey = VALUE_FLAGS[name];
    const booleanKey = BOOLEAN_FLAGS[arg];
    if (arg === "-p" || arg === "--print") {
      options.print = true;
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith("-")) rest.push(argv[++index] ?? "");
    } else if (valueKey) {
      assign(options, valueKey, equals === -1 ? (argv[++index] ?? "") : arg.slice(equals + 1));
    } else if (booleanKey) {
      assign(options, booleanKey, true);
    } else {
      rest.push(arg);
    }
  }
  if (rest.length > 0) options.prompt = rest.join(" ");
  if (options.prompt !== undefined) options.print = true;
  return options;
}

// --- Sprawdzenie argumentów ---
/** Argumenty trybu strumieniowego po sprawdzeniu. */
interface StreamSettings {
  inputFormat: InputFormat;
  outputFormat: OutputFormat;
  includePartialMessages: boolean;
  replayUserMessages: boolean;
  permissionMode: PermissionMode | undefined;
  maxTurns: number | undefined;
}

/** Wynik sprawdzenia: ustawienia albo komunikat błędu z kodem wyjścia 1. */
type CheckResult = { ok: true; settings: StreamSettings } | { ok: false; error: string };

/** Tworzy wynik błędu. */
function failure(error: string): CheckResult {
  return { ok: false, error };
}

/**
 * Sprawdza argumenty w kolejności pierwowzoru: dozwolony format wejścia, wejście strumieniowe
 * wymaga wyjścia strumieniowego i trybu wydruku, powtarzanie wiadomości wymaga obu formatów
 * strumieniowych, wiadomości częściowe wymagają wydruku i wyjścia strumieniowego (bez nich są
 * pomijane, gdy podano je jawnie — błąd), wyjście strumieniowe w trybie wydruku wymaga `--verbose`.
 */
function checkStreamOptions(options: CliOptions): CheckResult {
  const input = options.inputFormat;
  const output = options.outputFormat;
  if (input && input !== "text" && input !== "stream-json") {
    return failure(`Error: Invalid input format "${input}".`);
  }
  if (output && output !== "text" && output !== "json" && output !== "stream-json") {
    return failure(`error: option '--output-format <format>' argument '${output}' is invalid.`);
  }
  if (input === "stream-json" && output !== "stream-json") {
    return failure("Error: --input-format=stream-json requires output-format=stream-json.");
  }
  if (input === "stream-json" && !options.print) {
    return failure("Error: --input-format=stream-json requires --print.");
  }
  if (options.replayUserMessages && (input !== "stream-json" || output !== "stream-json")) {
    return failure(
      "Error: --replay-user-messages requires both --input-format=stream-json and " +
        "--output-format=stream-json.",
    );
  }
  if (options.includePartialMessages && (!options.print || output !== "stream-json")) {
    return failure(
      "Error: --include-partial-messages requires --print and --output-format=stream-json.",
    );
  }
  if (options.print && output === "stream-json" && !options.verbose) {
    return failure("Error: When using --print, --output-format=stream-json requires --verbose");
  }
  const mode = options.permissionMode;
  if (mode !== undefined && !PERMISSION_MODES.includes(mode as PermissionMode)) {
    const allowed = PERMISSION_MODES.join(", ");
    const head = `error: option '--permission-mode <mode>' argument '${mode}' is invalid.`;
    return failure(`${head} Allowed choices are ${allowed}.`);
  }
  const turns = options.maxTurns === undefined ? undefined : Number(options.maxTurns);
  if (turns !== undefined && (!Number.isInteger(turns) || turns <= 0)) {
    const given = options.maxTurns;
    return failure(`error: option '--max-turns <turns>' argument '${given}' is invalid.`);
  }
  return {
    ok: true,
    settings: {
      inputFormat: (input ?? "text") as InputFormat,
      outputFormat: (output ?? "text") as OutputFormat,
      includePartialMessages: options.includePartialMessages,
      replayUserMessages: options.replayUserMessages,
      permissionMode: mode as PermissionMode | undefined,
      maxTurns: turns,
    },
  };
}

/**
 * Zwraca, czy argumenty kierują wywołanie do pętli usługi: podano format wejścia albo wyjścia,
 * wiadomości częściowe, powtarzanie wiadomości, tryb uprawnień, limit tur, sesję albo `--verbose`.
 */
function usesServiceFlags(options: CliOptions): boolean {
  return (
    options.inputFormat !== undefined ||
    options.outputFormat !== undefined ||
    options.includePartialMessages ||
    options.replayUserMessages ||
    options.permissionMode !== undefined ||
    options.maxTurns !== undefined ||
    options.sessionId !== undefined ||
    options.resume !== undefined ||
    options.verbose
  );
}

export { parseCliArguments, checkStreamOptions, usesServiceFlags };
export type { InputFormat, OutputFormat, CliOptions, StreamSettings, CheckResult };
