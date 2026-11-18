// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Uruchomienie trybu wydruku nad pętlą usługi: składa zależności pętli (silnik z bramką ustawień,
// hookami Danaco i bramką klienta, wycena, zegar, identyfikatory) i obsługuje trzy formaty
// wyjścia: strumień wierszy JSON, pojedynczy wynik JSON i sam tekst odpowiedzi.

import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { createEngine } from "../engine/index.ts";
import { handleAccountControl } from "../gateway/account-control.ts";
import { createBuiltinRegistry as createBuiltinCommands } from "../commands/index.ts";
import type { AgentRegistry } from "../agents/registry.ts";
import { watchAgents } from "./agents.ts";
import { ChatGate, createChatFilter } from "./chat-gate.ts";
import type { AgentsPort } from "./agents.ts";
import { createOAuthLoginFlow } from "../gateway/oauth-login.ts";
import { readSectorKeys } from "../sdk/keys.ts";
import type { EngineHooks as DanacoHooks } from "../hooks/engine-hooks.ts";
import type { EnvSource } from "../config/index.ts";
import { systemClock } from "../shared/index.ts";
import type { PermissionDecision, PermissionRequest } from "../tools/tool.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "../tools/registry.ts";
import type { StreamSettings } from "./cli-args.ts";
import { readServiceConfig } from "./keys.ts";
import type { InputSource } from "./ndjson.ts";
import { loadCostMeter } from "./pricing.ts";
import type { PermissionMode } from "./protocol.ts";
import { runService } from "./runner.ts";
import { serveOverSocket } from "./serve.ts";
import type { ServiceOptions, ToolRunOutcome, ToolRunRequest } from "./runner.ts";
import type { AccountsPort } from "./accounts.ts";

/**
 * Zależności uruchomienia: środowisko, katalog, wejście i ujścia wyjścia oraz bramka ustawień.
 */
interface StartOptions {
  env: EnvSource;
  cwd: string;
  version: string;
  settings: StreamSettings;
  prompt: string | undefined;
  model: string | undefined;
  sessionId: string | undefined;
  resume?: string;
  defaultMaxTurns: number;
  stdin: InputSource;
  forkCommand?: readonly string[];
  forkArguments?: readonly string[];
  serveSocket?: string;
  stdout(text: string): void;
  stderr(text: string): void;
  baseGate(request: PermissionRequest): Promise<PermissionDecision>;
  hooks?: DanacoHooks;
  applicationServers?: readonly string[] | null;
}

/**
 * Tworzy wykonawcę narzędzi na żądanie klienta nad rejestrem narzędzi wbudowanych. Bramka
 * uprawnień przechodzi tę samą kolejność co wywołania modelu: ustawienia, hook PermissionRequest,
 * a na końcu pytanie do klienta.
 */
function toolRunner(options: StartOptions): (request: ToolRunRequest) => Promise<ToolRunOutcome> {
  const registered = createBuiltinRegistry(options.env);
  return async (request) => {
    if (!registered.ok) return { ok: false, error: registered.error.message };
    const danaco = options.hooks;
    const permission = async (asked: PermissionRequest): Promise<PermissionDecision> => {
      const decision = await options.baseGate(asked);
      if (decision.behavior !== "ask") return decision;
      const input = { tool: asked.tool, input: asked.input };
      const hooked = danaco ? await danaco.permissionRequest(input) : undefined;
      return hooked ?? request.permission(asked);
    };
    const context = createToolContext({
      env: options.env,
      cwd: options.cwd,
      signal: request.signal,
      session: request.session,
      emit: request.emit,
      permission,
    });
    const result = await runBuiltinTool(registered.value, request.name, request.input, context);
    if (!result.ok) return { ok: false, error: `${result.error.code}: ${result.error.message}` };
    const value = result.value;
    return {
      ok: true,
      result: {
        view: value.view,
        ...(value.text !== undefined ? { text: value.text } : {}),
        ...(value.data !== undefined ? { data: value.data } : {}),
        ...(value.isError !== undefined ? { isError: value.isError } : {}),
      },
    };
  };
}

// Hook trybów pracy trzyma stan ciszy czatu obok konfiguracji zarządzanej sesji.
function chatFilter(env: EnvSource) {
  const source = (env["DANACO_MANAGED_SOURCE"] ?? "").trim();
  if (!source) return undefined;
  const check = readServiceConfig(env).CHAT_GATE_CHECK_MS;
  const path = join(dirname(source), "chat-gate.json");
  const monotonic = (): number => performance.now();
  const gate = new ChatGate(path, Date.now, monotonic, check);
  return createChatFilter(gate);
}

// Pytanie poboczne forkuje sesję osobnym procesem silnika, żeby nie dotknąć głównej rozmowy.
function createForkRunner(command: readonly string[], env: EnvSource, cwd: string) {
  if (command.length === 0) return undefined;
  const [program, ...prefix] = command;
  return async (input: string, args: readonly string[]) => {
    const child = Bun.spawn([program ?? "", ...prefix, ...args], {
      cwd,
      env: env as Record<string, string>,
      stdin: new TextEncoder().encode(input),
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = await new Response(child.stdout).text();
    const code = await child.exited;
    const stderr = (await new Response(child.stderr).text()).trim().slice(-300);
    return code === 0 ? { stdout } : { stdout, failure: `exit ${code}: ${stderr}` };
  };
}

/** Zwraca źródło wejścia z jedną wiadomością użytkownika w postaci wiersza strumienia. */
async function* promptInput(prompt: string): AsyncGenerator<string> {
  const message = { role: "user", content: prompt };
  const row = { type: "user", message, parent_tool_use_id: null };
  yield JSON.stringify(row) + "\n";
}

/** Ujście wierszy, które zachowuje tylko ostatni wiersz wyniku albo tekst odpowiedzi. */
interface ResultCapture {
  sink(text: string): void;
  last(): Record<string, unknown> | undefined;
}

function captureResult(): ResultCapture {
  let result: Record<string, unknown> | undefined;
  return {
    sink(text) {
      for (const line of text.split("\n")) {
        if (!line) continue;
        const row = JSON.parse(line) as Record<string, unknown>;
        if (row.type === "result") result = row;
      }
    },
    last: () => result,
  };
}

/**
 * Uruchamia tryb wydruku i zwraca kod wyjścia. Wejście strumieniowe czyta wiersze z wejścia
 * procesu; wejście tekstowe zamienia treść wiadomości na jeden wiersz użytkownika. Wyjście
 * strumieniowe pisze wszystkie wiersze, wyjście JSON tylko wynik, a tekstowe sam tekst
 * odpowiedzi; wynik z błędem daje kod 1.
 */
async function startPrintMode(options: StartOptions): Promise<number> {
  const settings = options.settings;
  const stream = settings.outputFormat === "stream-json";
  const capture = captureResult();
  const meter = await loadCostMeter(options.env);
  const prompt = options.prompt ?? "";
  const stdinInput = settings.inputFormat === "stream-json" ? options.stdin : promptInput(prompt);
  const mode: PermissionMode = settings.permissionMode ?? "default";
  // Stan logowania OAuth żyje w pamięci jednej instancji, więc tworzy się ją raz na proces
  // usługi.
  const filter = chatFilter(options.env);
  const forkRunner = createForkRunner(options.forkCommand ?? [], options.env, options.cwd);
  const oauth = createOAuthLoginFlow(options.env, readSectorKeys(options.env));
  let agents: AgentsPort | undefined;
  const build = (
    loopInput: ServiceOptions["input"],
    loopWrite: (text: string) => void,
  ): ServiceOptions => ({
    input: loopInput,
    write: stream ? loopWrite : capture.sink,
    logError: options.stderr,
    config: readServiceConfig(options.env),
    clock: systemClock,
    version: options.version,
    apiKeySource: "none",
    cwd: options.cwd,
    permissionMode: mode,
    includePartialMessages: settings.includePartialMessages,
    replayUserMessages: settings.replayUserMessages,
    maxTurns: settings.maxTurns ?? options.defaultMaxTurns,
    limits: meter.limits,
    cost: meter.cost,
    newUuid: randomUUID,
    runTool: toolRunner(options),
    announceAtStart: settings.inputFormat === "stream-json",
    commands: createBuiltinCommands(),
    applicationServers: options.applicationServers ?? null,
    ...(options.forkArguments ? { forkArguments: options.forkArguments } : {}),
    ...(forkRunner ? { forkRunner } : {}),
    ...(filter ? { outputFilter: filter } : {}),
    createEngine: async (hooks) => {
      const danaco = options.hooks;
      const permission = async (request: PermissionRequest): Promise<PermissionDecision> => {
        const decision = await options.baseGate(request);
        if (decision.behavior !== "ask") return decision;
        const input = { tool: request.tool, input: request.input };
        const hooked = danaco ? await danaco.permissionRequest(input) : undefined;
        return hooked ?? hooks.permission(request);
      };
      // Usługa startuje bez konta, bo klient okienkowy loguje użytkownika po starcie. Tura bez
      // konta kończy się wynikiem błędu, a proces działa dalej.
      const shared = {
        ...(options.resume !== undefined ? { resume: options.resume } : {}),
        env: options.env,
        cwd: options.cwd,
        permission,
        emit: hooks.emit,
        allowNoAuth: true,
      };
      const base = danaco ? { ...shared, hooks: danaco } : shared;
      const engine = await createEngine(
        options.model === undefined ? base : { ...base, model: options.model },
      );
      const registry = { registry: engine.accounts, group: engine.group };
      const context = oauth ? { ...registry, oauth } : registry;
      const accountControl: AccountsPort = (request) => handleAccountControl(request, context);
      // Pole `agents` silnika pojawia się z łatką rejestru agentów; bez niej lista pozostaje
      // pusta.
      const agentRegistry = (engine as { agents?: AgentRegistry }).agents;
      const limit = readServiceConfig(options.env).AGENT_RUN_LIMIT;
      if (agentRegistry) agents = watchAgents(agentRegistry, Date.now, limit);
      return Object.assign(engine, { accountControl });
    },
    ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
    agents: {
      list: () => agents?.list() ?? [],
      runs: (id) => agents?.runs(id),
    },
  });
  const runOnce = (loopInput: ServiceOptions["input"], loopWrite: (text: string) => void) =>
    runService(build(loopInput, loopWrite));
  const code = options.serveSocket
    ? await serveOverSocket(options.serveSocket, (conn) => runOnce(conn.input, conn.write))
    : await runOnce(stdinInput, options.stdout);
  if (stream) return code;
  const result = capture.last();
  if (!result) return code === 0 ? 1 : code;
  if (settings.outputFormat === "json") options.stdout(JSON.stringify(result) + "\n");
  else if (typeof result.result === "string") options.stdout(result.result + "\n");
  else options.stderr(`${((result.errors as string[] | undefined) ?? []).join("\n")}\n`);
  return result.is_error === true ? 1 : code;
}

export { startPrintMode };
export type { StartOptions };
