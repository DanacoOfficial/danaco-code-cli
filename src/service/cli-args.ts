// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Argumenty trybu wydruku i trybu strumieniowego: flagi formatu wejścia i wyjścia, wiadomości
// częściowe, powtarzanie wiadomości użytkownika, tryb uprawnień, limit tur i sesje. Są sprawdzane
// w kolejności i z komunikatami pierwowzoru.

import type { GateHost } from "../permissions/context.ts";
import { resolveModeAlias } from "../permissions/modes.ts";
import { PERMISSION_MODES } from "./protocol.ts";
import type { PermissionMode } from "./protocol.ts";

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
  appendSystemPrompt: string | undefined;
  managedSettings: string | undefined;
  settings: string | undefined;
  addDirs: string[];
  allowedTools: string[];
  disallowedTools: string[];
  mcpConfig: string | undefined;
  tools: string | undefined;
  style: string | undefined;
  socket: string | undefined;
  attachServe: boolean;
  // Sterowanie sesją: kontynuacja ostatniej, rozwidlenie, brak zapisu i wznowienie na turze.
  continueSession: boolean;
  forkSession: boolean;
  noSessionPersistence: boolean;
  resumeSessionAt: string | undefined;
}

type ListKey = "addDirs" | "allowedTools" | "disallowedTools";

type PermissionFlags = Pick<GateHost, "cli" | "addDirectories" | "settingsFlag" | "managedSettingsFlag">;

/** Flagi powtarzalne: każde wystąpienie niesie jedną wartość, osobno albo w postaci `flaga=wartość`. */
const LIST_FLAGS: Record<string, ListKey> = {
  "--add-dir": "addDirs",
  "--allowedTools": "allowedTools",
  "--allowed-tools": "allowedTools",
  "--disallowedTools": "disallowedTools",
  "--disallowed-tools": "disallowedTools",
};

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
  "--append-system-prompt": "appendSystemPrompt",
  "--managed-settings": "managedSettings",
  "--settings": "settings",
  "--mcp-config": "mcpConfig",
  "--tools": "tools",
  "--style": "style",
  "--socket": "socket",
  "--resume-session-at": "resumeSessionAt",
};

// Flagi z wartością, które nie są jeszcze używane; wartość jest pomijana, ponieważ profil ustawia launcher.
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
  "--resume-drops-turn",
]);

// Flagi bez wartości, które są przyjmowane i pomijane, ponieważ pierwowzór ich nie odrzuca.
const ACCEPTED_BOOLEAN_FLAGS: ReadonlySet<string> = new Set([
  "--include-hook-events",
  "--await-initialize",
  "--session-mirror",
  "--strict-mcp-config",
  "--sdk",
]);

/** Flagi logiczne bez wartości. */
const BOOLEAN_FLAGS: Record<string, keyof CliOptions> = {
  "--version": "version",
  "-v": "version",
  "--verbose": "verbose",
  "--include-partial-messages": "includePartialMessages",
  "--replay-user-messages": "replayUserMessages",
  "--attach-serve": "attachServe",
  "--continue": "continueSession",
  "-c": "continueSession",
  "--fork-session": "forkSession",
  "--no-session-persistence": "noSessionPersistence",
};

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
    appendSystemPrompt: undefined,
    managedSettings: undefined,
    settings: undefined,
    addDirs: [],
    allowedTools: [],
    disallowedTools: [],
    mcpConfig: undefined,
    tools: undefined,
    style: undefined,
    socket: undefined,
    attachServe: false,
    continueSession: false,
    forkSession: false,
    noSessionPersistence: false,
    resumeSessionAt: undefined,
  };
}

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
  if (value !== undefined && value !== "") options[key].push(...(key === "addDirs" ? [value] : splitRules(value)));
  return separate ? index + 1 : index;
}

/**
 * Czyta argumenty. `-p`/`--print` włącza tryb wydruku i bierze następny argument jako treść, o
 * ile nie jest flagą; flagi z wartością przyjmują postać osobną i `flaga=wartość`; pozostałe
 * argumenty składają treść wiadomości.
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
    const listKey = LIST_FLAGS[name];
    if (listKey) {
      index = readList(options, listKey, argv, index, equals === -1 ? undefined : arg.slice(equals + 1));
    } else if (arg === "-p" || arg === "--print") {
      options.print = true;
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith("-")) rest.push(argv[++index] ?? "");
    } else if (valueKey) {
      assign(options, valueKey, equals === -1 ? (argv[++index] ?? "") : arg.slice(equals + 1));
    } else if (booleanKey) {
      assign(options, booleanKey, true);
    } else if (ACCEPTED_VALUE_FLAGS.has(name)) {
      if (equals === -1) index++;
    } else if (ACCEPTED_BOOLEAN_FLAGS.has(arg)) {
      continue;
    } else if (arg.startsWith("-")) {
      continue;
    } else {
      rest.push(arg);
    }
  }
  if (rest.length > 0) options.prompt = rest.join(" ");
  if (options.prompt !== undefined) options.print = true;
  return options;
}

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

function failure(error: string): CheckResult {
  return { ok: false, error };
}

// Zgodność flag jest sprawdzana w kolejności pierwowzoru, z jego komunikatami.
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
  // Wejście stream-json razem z wyjściem stream-json bez --print to dwukierunkowa sesja usługi
  // (tryb serwowania klienta okienkowego); wymóg --print dotyczy tylko trybu jednorazowego.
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
 * Zwraca, czy argumenty kierują wywołanie do pętli usługi: podano format wejścia albo wyjścia,
 * wiadomości częściowe, powtarzanie wiadomości, tryb uprawnień, limit tur, sesję albo
 * `--verbose`.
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
    options.attachServe ||
    options.verbose
  );
}

/** Flagi uprawnień wiersza poleceń w postaci danych hosta dla sektora uprawnień. */
function permissionFlags(options: CliOptions): PermissionFlags {
  return {
    cli: {
      ...(options.permissionMode !== undefined ? { mode: options.permissionMode } : {}),
      ...(options.allowedTools.length > 0 ? { allow: options.allowedTools } : {}),
      ...(options.disallowedTools.length > 0 ? { deny: options.disallowedTools } : {}),
    },
    addDirectories: options.addDirs,
    ...(options.settings !== undefined ? { settingsFlag: options.settings } : {}),
    ...(options.managedSettings !== undefined ? { managedSettingsFlag: options.managedSettings } : {}),
  };
}

export { parseCliArguments, checkStreamOptions, usesServiceFlags, permissionFlags };
export type { InputFormat, OutputFormat, CliOptions, StreamSettings, CheckResult, PermissionFlags };
