// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/service/cli-args.ts
// Responsibility:   moduł odczytuje i sprawdza argumenty wiersza poleceń trybu wydruku oraz trybu strumieniowego: flagi formatu wejścia i wyjścia, wiadomości częściowe, powtarzanie wiadomości użytkownika, tryb uprawnień, limit tur oraz flagi sesji. Flagi są sprawdzane w ustalonej kolejności, a niepoprawne argumenty skutkują komunikatem błędu z kodem wyjścia jeden.
// Dependencies:     typ `GateHost` z kontekstu uprawnień; funkcja `resolveModeAlias` z modułu trybów uprawnień; stała `PERMISSION_MODES` i typ `PermissionMode` z modułu protokołu sektora service.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { GateHost } from "../permissions/context.ts";
import { resolveModeAlias } from "../permissions/modes.ts";
import { PERMISSION_MODES } from "./protocol.ts";
import type { PermissionMode } from "./protocol.ts";

/** Ten typ opisuje format wejścia trybu wydruku. */
type InputFormat = "text" | "stream-json";

/** Ten typ opisuje format wyjścia trybu wydruku. */
type OutputFormat = "text" | "json" | "stream-json";

/** Ten opis zawiera argumenty wiersza poleceń po odczycie. */
interface CliOptions {
  version: boolean;
  help: boolean;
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
  /** Wartość `--resume`; `true` oznacza flagę bez wartości. */
  resume: string | true | undefined;
  continue: boolean;
  forkSession: boolean;
  resumeSessionAt: string | undefined;
  resumeDropsTurn: string | undefined;
  replyOnResume: boolean;
  noSessionPersistence: boolean;
  appendSystemPrompt: string | undefined;
  systemPrompt: string | undefined;
  dangerouslySkipPermissions: boolean;
  managedSettings: string | undefined;
  settings: string | undefined;
  addDirs: string[];
  allowedTools: string[];
  disallowedTools: string[];
  /** Pole zawiera wartości flag `--mcp-config` (ścieżki plików albo teksty JSON) w kolejności podania. */
  mcpConfig: string[];
  strictMcpConfig: boolean;
  tools: string | undefined;
  style: string | undefined;
  socket: string | undefined;
  attachServe: boolean;
  /** Pole zawiera flagi, których parser nie zna, w kolejności wystąpienia. */
  unknown: string[];
}

type ListKey = "addDirs" | "allowedTools" | "disallowedTools" | "mcpConfig";

type PermissionFlags = Pick<GateHost, "cli" | "addDirectories" | "settingsFlag" | "managedSettingsFlag">;

/** Flagi powtarzalne: każde wystąpienie niesie jedną wartość, osobno albo w postaci `flaga=wartość`. */
const LIST_FLAGS: Record<string, ListKey> = {
  "--add-dir": "addDirs",
  "--allowedTools": "allowedTools",
  "--allowed-tools": "allowedTools",
  "--disallowedTools": "disallowedTools",
  "--disallowed-tools": "disallowedTools",
  "--mcp-config": "mcpConfig",
};

/** Ta mapa zawiera flagi z wartością w osobnym argumencie albo po znaku równości. */
const VALUE_FLAGS: Record<string, keyof CliOptions> = {
  "--model": "model",
  "--input-format": "inputFormat",
  "--output-format": "outputFormat",
  "--permission-mode": "permissionMode",
  "--max-turns": "maxTurns",
  "--session-id": "sessionId",
  "--resume-session-at": "resumeSessionAt",
  "--resume-drops-turn": "resumeDropsTurn",
  "--append-system-prompt": "appendSystemPrompt",
  "--system-prompt": "systemPrompt",
  "--managed-settings": "managedSettings",
  "--settings": "settings",
  "--tools": "tools",
  "--style": "style",
  "--socket": "socket",
};

/** Flagi z wartością przyjmowane i pomijane; ich wartości wyznacza wywołanie polecenia. */
const ACCEPTED_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--fallback-model",
  "--effort",
  "--max-thinking-tokens",
  "--max-budget-usd",
  "--betas",
  "--setting-sources",
  "--agent",
  "--permission-prompt-tool",
  "--sdk-url",
  "--debug-file",
]);

/** Ten zbiór zawiera flagi bez wartości, które parser przyjmuje i pomija bez wpływu na tryb pracy. */
const ACCEPTED_BOOLEAN_FLAGS: ReadonlySet<string> = new Set([
  "--include-hook-events",
  "--await-initialize",
  "--session-mirror",
  "--sdk",
]);

/** Ta mapa zawiera flagi logiczne bez wartości. */
const BOOLEAN_FLAGS: Record<string, keyof CliOptions> = {
  "--version": "version",
  "-v": "version",
  "--help": "help",
  "-h": "help",
  "--dangerously-skip-permissions": "dangerouslySkipPermissions",
  "--verbose": "verbose",
  "--include-partial-messages": "includePartialMessages",
  "--replay-user-messages": "replayUserMessages",
  "--attach-serve": "attachServe",
  "--continue": "continue",
  "-c": "continue",
  "--fork-session": "forkSession",
  "--reply-on-resume": "replyOnResume",
  "--no-session-persistence": "noSessionPersistence",
  "--strict-mcp-config": "strictMcpConfig",
};

const RESUME_FLAGS: ReadonlySet<string> = new Set(["--resume", "-r"]);

/** Ten zbiór zawiera flagi sesji, które parser trybu terminala pomija. */
const SESSION_FLAGS: ReadonlySet<string> = new Set([
  ...RESUME_FLAGS,
  "--session-id",
  "--resume-session-at",
  "--resume-drops-turn",
  "--continue",
  "-c",
  "--fork-session",
  "--reply-on-resume",
  "--no-session-persistence",
]);

/**
 * Tworzy zestaw argumentów wiersza poleceń z wartościami domyślnymi.
 *
 * @returns Zestaw argumentów z wartościami domyślnymi.
 */
function emptyOptions(): CliOptions {
  return {
    version: false,
    help: false,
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
    continue: false,
    forkSession: false,
    resumeSessionAt: undefined,
    resumeDropsTurn: undefined,
    replyOnResume: false,
    noSessionPersistence: false,
    appendSystemPrompt: undefined,
    systemPrompt: undefined,
    dangerouslySkipPermissions: false,
    managedSettings: undefined,
    settings: undefined,
    addDirs: [],
    allowedTools: [],
    disallowedTools: [],
    mcpConfig: [],
    strictMcpConfig: false,
    tools: undefined,
    style: undefined,
    socket: undefined,
    attachServe: false,
    unknown: [],
  };
}

/**
 * Przypisuje wartość do pola zestawu argumentów wskazanego kluczem.
 *
 * @param options Zestaw argumentów modyfikowany w miejscu.
 * @param key Klucz pola zestawu argumentów.
 * @param value Wartość przypisywana do pola.
 */
function assign(options: CliOptions, key: keyof CliOptions, value: string | boolean): void {
  (options as unknown as Record<string, unknown>)[key] = value;
}

/** Dzieli listę reguł na przecinkach i odstępach poza nawiasami, bo specyfikator reguły może zawierać oba znaki. */
function splitRules(text: string): string[] {
  const rules: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(") depth++;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && (char === "," || /\s/.test(char))) {
      if (current !== "") rules.push(current);
      current = "";
    } else current += char;
  }
  return current === "" ? rules : [...rules, current];
}

/** Dopisuje wartość flagi powtarzalnej i zwraca indeks ostatniego zużytego argumentu. */
function readList(options: CliOptions, key: ListKey, argv: readonly string[], index: number, inline: string | undefined): number {
  const next = argv[index + 1];
  const separate = inline === undefined && next !== undefined && !next.startsWith("-");
  const value = inline ?? (separate ? next : undefined);
  if (value !== undefined && value !== "") options[key].push(...(key === "addDirs" || key === "mcpConfig" ? [value] : splitRules(value)));
  return separate ? index + 1 : index;
}

function splitFlag(arg: string): { name: string; inline: string | undefined } {
  const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
  return equals === -1 ? { name: arg, inline: undefined } : { name: arg.slice(0, equals), inline: arg.slice(equals + 1) };
}

/**
 * Odczytuje flagę `--resume` o wartości opcjonalnej.
 *
 * Flaga bez wartości ustawia pole na wartość prawda; wartość może być podana po znaku równości albo
 * jako kolejny argument.
 *
 * @param options Zestaw argumentów modyfikowany w miejscu.
 * @param argv Tablica argumentów wiersza poleceń.
 * @param index Indeks bieżącego argumentu.
 * @param inline Wartość podana po znaku równości albo wartość niezdefiniowana.
 * @returns Indeks ostatniego zużytego argumentu.
 */
function readResume(options: CliOptions, argv: readonly string[], index: number, inline: string | undefined): number {
  const next = argv[index + 1];
  if (inline !== undefined) options.resume = inline === "" ? true : inline;
  else if (next === undefined || next.startsWith("-")) options.resume = true;
  else {
    options.resume = next;
    return index + 1;
  }
  return index;
}

/** `-p`/`--print` włącza tryb wydruku i bierze następny argument jako treść, o ile nie jest flagą. */
function readPrint(options: CliOptions, rest: string[], argv: readonly string[], index: number): number {
  options.print = true;
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("-")) return index;
  rest.push(next);
  return index + 1;
}

/** Zwraca indeks ostatniego zużytego argumentu; tekst trafia do `rest`. */
function readArgument(options: CliOptions, rest: string[], argv: readonly string[], index: number): number {
  const arg = argv[index] ?? "";
  const { name, inline } = splitFlag(arg);
  const valueKey = VALUE_FLAGS[name];
  const booleanKey = BOOLEAN_FLAGS[arg];
  const listKey = LIST_FLAGS[name];
  if (listKey) return readList(options, listKey, argv, index, inline);
  if (RESUME_FLAGS.has(name)) return readResume(options, argv, index, inline);
  if (arg === "-p" || arg === "--print") return readPrint(options, rest, argv, index);
  if (valueKey) {
    assign(options, valueKey, inline ?? argv[index + 1] ?? "");
    return inline === undefined ? index + 1 : index;
  }
  if (booleanKey) assign(options, booleanKey, true);
  else if (ACCEPTED_VALUE_FLAGS.has(name)) return inline === undefined ? index + 1 : index;
  else if (ACCEPTED_BOOLEAN_FLAGS.has(arg)) return index;
  else if (arg.startsWith("-") && arg.length > 1) options.unknown.push(name);
  else rest.push(arg);
  return index;
}

/** Flagi z wartością przyjmują postać osobną i `flaga=wartość`; pozostałe argumenty składają treść. */
function parseCliArguments(argv: readonly string[]): CliOptions {
  const options = emptyOptions();
  const rest: string[] = [];
  for (let index = 0; index < argv.length; index++) index = readArgument(options, rest, argv, index);
  if (rest.length > 0) options.prompt = rest.join(" ");
  if (options.prompt !== undefined) options.print = true;
  return options;
}

/** Indeks ostatniego argumentu flagi sesji spod `index`; `undefined`, gdy to nie flaga sesji. */
function sessionFlagEnd(argv: readonly string[], index: number): number | undefined {
  if (!SESSION_FLAGS.has(splitFlag(argv[index] ?? "").name)) return undefined;
  return readArgument(emptyOptions(), [], argv, index);
}

/** Ten opis zawiera argumenty trybu strumieniowego po sprawdzeniu. */
interface StreamSettings {
  inputFormat: InputFormat;
  outputFormat: OutputFormat;
  includePartialMessages: boolean;
  replayUserMessages: boolean;
  permissionMode: PermissionMode | undefined;
  maxTurns: number | undefined;
}

/** Ten typ opisuje wynik sprawdzenia: ustawienia albo komunikat błędu z kodem wyjścia 1. */
type CheckResult = { ok: true; settings: StreamSettings } | { ok: false; error: string };

/**
 * Buduje wynik sprawdzenia oznaczający niepowodzenie z komunikatem błędu.
 *
 * @param error Komunikat błędu.
 * @returns Wynik sprawdzenia o wariancie niepowodzenia.
 */
function failure(error: string): CheckResult {
  return { ok: false, error };
}

/**
 * Sprawdza zgodność flag trybu strumieniowego i buduje jego ustawienia.
 *
 * Flagi są sprawdzane w ustalonej kolejności; niepoprawny format wejścia lub wyjścia, niezgodne
 * połączenia flag, niedozwolony tryb uprawnień oraz niepoprawny limit tur skutkują niepowodzeniem z
 * komunikatem błędu.
 *
 * @param options Zestaw argumentów wiersza poleceń.
 * @returns Wynik sprawdzenia z ustawieniami trybu strumieniowego albo komunikatem błędu.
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
  // Wejście stream-json razem z wyjściem stream-json bez flagi --print oznacza dwukierunkową sesję
  // usługi w trybie serwowania klienta okienkowego; wymóg flagi --print dotyczy wyłącznie trybu
  // jednorazowego.
  const serveMode = !options.print && input === "stream-json" && output === "stream-json";
  if (options.replayUserMessages && (input !== "stream-json" || output !== "stream-json")) {
    return failure(
      "Error: --replay-user-messages requires both --input-format=stream-json and " +
        "--output-format=stream-json.",
    );
  }
  if (options.includePartialMessages && (!(options.print || serveMode) || output !== "stream-json")) {
    return failure(
      "Error: --include-partial-messages requires --print and --output-format=stream-json.",
    );
  }
  if (options.print && output === "stream-json" && !options.verbose) {
    return failure("Error: When using --print, --output-format=stream-json requires --verbose");
  }
  const mode = options.permissionMode === undefined ? undefined : resolveModeAlias(options.permissionMode);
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
 * Sprawdza, czy argumenty kierują wywołanie do pętli usługi.
 *
 * Wywółanie trafia do pętli usługi, gdy podano format wejścia albo wyjścia, wiadomości częściowe,
 * powtarzanie wiadomości, tryb uprawnień, limit tur, flagę `--attach-serve` albo flagę `--verbose`.
 * Flagi sesji nie wybierają trybu pracy.
 *
 * @param options Zestaw argumentów wiersza poleceń.
 * @returns Wartość prawda, gdy argumenty kierują wywołanie do pętli usługi.
 */
function usesServiceFlags(options: CliOptions): boolean {
  return (
    options.inputFormat !== undefined ||
    options.outputFormat !== undefined ||
    options.includePartialMessages ||
    options.replayUserMessages ||
    options.attachServe ||
    // Tryb uprawnień, limit tur i szczegółowy dziennik bez trybu wydruku dotyczą sesji interaktywnej w terminalu.
    (options.print && (options.permissionMode !== undefined || options.maxTurns !== undefined || options.verbose))
  );
}

/**
 * Buduje dane hosta uprawnień na podstawie flag uprawnień wiersza poleceń.
 *
 * @param options Zestaw argumentów wiersza poleceń.
 * @returns Dane hosta uprawnień dla sektora uprawnień.
 */
function permissionFlags(options: CliOptions): PermissionFlags {
  return {
    cli: {
      ...(options.permissionMode !== undefined
        ? { mode: options.permissionMode }
        : options.dangerouslySkipPermissions
          ? { mode: "bypassPermissions" }
          : {}),
      ...(options.allowedTools.length > 0 ? { allow: options.allowedTools } : {}),
      ...(options.disallowedTools.length > 0 ? { deny: options.disallowedTools } : {}),
    },
    addDirectories: options.addDirs,
    ...(options.settings !== undefined ? { settingsFlag: options.settings } : {}),
    ...(options.managedSettings !== undefined ? { managedSettingsFlag: options.managedSettings } : {}),
  };
}

export { parseCliArguments, checkStreamOptions, usesServiceFlags, permissionFlags, sessionFlagEnd };
export type { InputFormat, OutputFormat, CliOptions, StreamSettings, CheckResult, PermissionFlags };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
