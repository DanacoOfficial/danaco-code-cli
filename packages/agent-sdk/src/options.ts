// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/agent-sdk/src/options.ts
// Responsibility:   Typy opcji query() oraz budowa listy argumentów procesu Danaco Code CLI z opcji SDK.
// Dependencies:     moduł mcp; biblioteka standardowa (node:fs, node:url).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { SdkMcpServer } from "./mcp.ts";

/** Tryby uprawnień przyjmowane od klienta SDK. */
type PermissionMode = "default" | "plan" | "acceptEdits" | "dontAsk" | "auto" | "bypassPermissions";

/** Źródła ustawień ładowane przez proces. */
type SettingSource = "user" | "project" | "local";

/** Rozstrzygnięcie uprawnienia zwracane przez `canUseTool`. */
type PermissionResult =
  | { behavior: "allow"; updatedInput?: Record<string, unknown>; updatedPermissions?: Record<string, unknown>[] }
  | { behavior: "deny"; message: string; interrupt?: boolean };

/** Kontekst żądania uprawnienia. */
interface CanUseToolContext {
  signal: AbortSignal;
  toolUseID: string;
  suggestions?: Record<string, unknown>[];
  blockedPath?: string;
  decisionReason?: string;
  agentID?: string;
}

/** Wywołanie zwrotne decydujące o użyciu narzędzia, gdy silnik pyta o zgodę. */
type CanUseTool = (toolName: string, input: Record<string, unknown>, context: CanUseToolContext) => Promise<PermissionResult> | PermissionResult;

/** Kontekst wywołania hooka klienta. */
interface HookContext {
  signal: AbortSignal;
}

/** Wynik hooka klienta: pola przekazywane silnikowi (decision, reason, hookSpecificOutput, continue, systemMessage). */
type HookOutput = Record<string, unknown>;

/** Hook klienta wywoływany w procesie SDK, gdy silnik zgłasza zdarzenie. */
type HookCallback = (input: Record<string, unknown>, toolUseID: string | undefined, context: HookContext) => Promise<HookOutput | void> | HookOutput | void;

/** Dopasowanie hooków: wzorzec nazwy narzędzia, wywołania i limit czasu w sekundach. */
interface HookMatcher {
  matcher?: string;
  hooks: HookCallback[];
  timeout?: number;
}

/** Konfiguracja serwera MCP uruchamianego przez proces (nie w procesie klienta). */
type ExternalMcpServer =
  | { type?: "stdio"; command: string; args?: string[]; env?: Record<string, string> }
  | { type: "sse" | "http"; url: string; headers?: Record<string, string> };

/** Opcje query(). */
interface QueryOptions {
  /** Katalog roboczy procesu. Domyślnie katalog bieżący. */
  cwd?: string;
  /** Zmienne środowiska procesu. Domyślnie środowisko bieżące. */
  env?: Record<string, string | undefined>;
  model?: string;
  /** Model używany, gdy główny jest przeciążony. */
  fallbackModel?: string;
  permissionMode?: PermissionMode;
  maxTurns?: number;
  /** Zastępuje prompt systemowy. */
  customSystemPrompt?: string;
  /** Dopisuje do promptu systemowego. */
  appendSystemPrompt?: string;
  allowedTools?: string[];
  disallowedTools?: string[];
  additionalDirectories?: string[];
  /** Serwery MCP: `type: "sdk"` działa w procesie klienta, pozostałe uruchamia proces. */
  mcpServers?: Record<string, SdkMcpServer | ExternalMcpServer>;
  canUseTool?: CanUseTool;
  /** Hooki w procesie klienta pogrupowane według zdarzenia (PreToolUse, PostToolUse, UserPromptSubmit, Stop…). */
  hooks?: Record<string, HookMatcher[]>;
  /** Nazwa narzędzia MCP rozstrzygającego uprawnienia w procesie (`mcp__<serwer>__<narzędzie>`). */
  permissionPromptToolName?: string;
  /** Źródła ustawień; pusta lista wyłącza wszystkie. */
  settingSources?: SettingSource[];
  /** Dodatkowe flagi procesu: klucz bez `--`, wartość `null` dla flagi logicznej. */
  extraArgs?: Record<string, string | null>;
  /** Największy rozmiar jednego wiersza wyjścia procesu w bajtach. Domyślnie 16 MiB. */
  maxBufferSize?: number;
  /** Program uruchamiający skrypt, na przykład `bun`. Domyślnie `bun`, gdy `pathToExecutable` kończy się `.ts`, inaczej brak. */
  executable?: string;
  executableArgs?: string[];
  /** Plik wykonywalny albo skrypt Danaco Code CLI. Domyślnie `apps/cli/src/cli.ts` repozytorium, a w razie braku `danaco-code` z PATH. */
  pathToExecutable?: string;
  /** Odbiornik wyjścia diagnostycznego procesu. */
  stderr?: (data: string) => void;
  abortController?: AbortController;
  /** Identyfikator sesji do wznowienia. */
  resume?: string;
  continue?: boolean;
  sessionId?: string;
  includePartialMessages?: boolean;
}

/** Rozstrzygnięte uruchomienie procesu: polecenie i argumenty. */
interface Launch {
  command: string;
  args: string[];
}

/** Domyślny skrypt CLI w repozytorium; `null`, gdy go nie ma (instalacja spoza repozytorium). */
function defaultScript(): string | null {
  const path = fileURLToPath(new URL("../../../apps/cli/src/cli.ts", import.meta.url));
  return existsSync(path) ? path : null;
}

/** Wybiera polecenie i argumenty uruchomienia zgodnie z `executable`, `executableArgs` i `pathToExecutable`. */
function resolveLaunch(options: QueryOptions, script: string | null = defaultScript()): Launch {
  const path = options.pathToExecutable ?? script;
  if (path === null) return { command: options.executable ?? "danaco-code", args: [...(options.executableArgs ?? [])] };
  const runner = options.executable ?? (/\.(ts|js|mjs|cjs)$/.test(path) ? "bun" : undefined);
  return runner === undefined ? { command: path, args: [...(options.executableArgs ?? [])] } : { command: runner, args: [...(options.executableArgs ?? []), path] };
}

/** Argumenty procesu w trybie strumieniowym wynikające z opcji. */
function buildArguments(options: QueryOptions): string[] {
  const args = ["--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--await-initialize", "--sdk"];
  const value = (flag: string, text: string | number | undefined): void => {
    if (text !== undefined && text !== "") args.push(flag, String(text));
  };
  value("--model", options.model);
  value("--fallback-model", options.fallbackModel);
  value("--permission-mode", options.permissionMode);
  value("--max-turns", options.maxTurns);
  value("--permission-prompt-tool", options.permissionPromptToolName);
  value("--session-id", options.sessionId);
  if (options.resume !== undefined) value("--resume", options.resume);
  if (options.continue === true) args.push("--continue");
  if (options.includePartialMessages === true) args.push("--include-partial-messages");
  if (options.settingSources !== undefined) args.push("--setting-sources", options.settingSources.join(","));
  if (options.allowedTools !== undefined && options.allowedTools.length > 0) args.push("--allowed-tools", options.allowedTools.join(","));
  if (options.disallowedTools !== undefined && options.disallowedTools.length > 0) args.push("--disallowed-tools", options.disallowedTools.join(","));
  for (const directory of options.additionalDirectories ?? []) args.push("--add-dir", directory);
  const external = Object.fromEntries(Object.entries(options.mcpServers ?? {}).filter(([, server]) => (server as { type?: string }).type !== "sdk"));
  if (Object.keys(external).length > 0) args.push("--mcp-config", JSON.stringify({ mcpServers: external }));
  for (const [key, flagValue] of Object.entries(options.extraArgs ?? {})) {
    const flag = key.startsWith("-") ? key : "--" + key;
    if (flagValue === null) args.push(flag);
    else args.push(flag, flagValue);
  }
  return args;
}

export { buildArguments, resolveLaunch };
export type { CanUseTool, CanUseToolContext, ExternalMcpServer, HookCallback, HookContext, HookMatcher, HookOutput, Launch, PermissionMode, PermissionResult, QueryOptions, SettingSource };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
