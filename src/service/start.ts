// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: service/start (sektor service Danaco Code).
// Odpowiedzialność: moduł uruchamia tryb wydruku nad pętlą usługi. Składa zależności pętli — sesję
//   Code CLI z kontrolą ustawień, hookami produktu i kontrolą klienta, wycenę, zegar oraz generatory
//   identyfikatorów — i obsługuje trzy formaty wyjścia: strumień wierszy JSON, pojedynczy wynik JSON
//   oraz sam tekst odpowiedzi.
// Zależności: moduły sektorów Code CLI, bramy, poleceń, agentów, hooków, uprawnień, narzędzi, sesji
//   oraz moduły składowe sektora service wymienione w instrukcjach importu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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
import type { PermissionRuntime } from "../permissions/context.ts";
import type { ClassifierModelPort } from "../permissions/types.ts";
import { parseExternalMode } from "../permissions/modes.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "../tools/registry.ts";
import { resolveDeliveryConfig } from "../tools/delivery/config.ts";
import { createLocalFileTransport } from "../tools/delivery/transport.ts";
import { createTriggerHost } from "../tools/trigger/host.ts";
import { clientFileTransport } from "./delivery.ts";
import type { StreamSettings } from "./cli-args.ts";
import { readServiceConfig } from "./keys.ts";
import type { InputSource } from "./ndjson.ts";
import { startupFailureResult } from "./results.ts";
import type { SessionLaunch } from "../session/types.ts";
import { loadCostMeter } from "./pricing.ts";
import type { PermissionMode } from "./protocol.ts";
import { runService } from "./runner.ts";
import { serveOverSocket } from "./serve.ts";
import type { ServiceOptions, ToolRunOutcome, ToolRunRequest } from "./runner.ts";
import type { AccountsPort } from "./accounts.ts";
import { operatorHost } from "../operator/host.ts";
import type { OperatorHost } from "../operator/host.ts";
import { createSessionSwitcher } from "../session/switch.ts";

/**
 * Zależności uruchomienia: środowisko, katalog, wejście i ujścia wyjścia oraz kontrola ustawień.
 */
interface StartOptions {
  env: EnvSource;
  cwd: string;
  version: string;
  settings: StreamSettings;
  prompt: string | undefined;
  model: string | undefined;
  sessionId: string | undefined;
  launch: SessionLaunch;
  defaultMaxTurns: number;
  stdin: InputSource;
  forkCommand?: readonly string[];
  forkArguments?: readonly string[];
  serveSocket?: string;
  stdout(text: string): void;
  stderr(text: string): void;
  permissions: PermissionRuntime;
  onClassifierPort?: (port: ClassifierModelPort) => void;
  hooks?: DanacoHooks;
  applicationServers?: readonly string[] | null;
}

/**
 * Tworzy wykonawcę narzędzi na żądanie klienta nad rejestrem narzędzi wbudowanych. Zgodę wydaje ta
 * sama kontrola co dla wywołań modelu: sektor uprawnień z hookiem PermissionRequest, a potem klient.
 */
function toolRunner(options: StartOptions): (request: ToolRunRequest) => Promise<ToolRunOutcome> {
  const registered = createBuiltinRegistry(options.env);
  return async (request) => {
    if (!registered.ok) return { ok: false, error: registered.error.message };
    const context = createToolContext({
      env: options.env,
      cwd: options.cwd,
      signal: request.signal,
      session: request.session,
      emit: request.emit,
      permission: request.permission,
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

/**
 * Buduje filtr wyjścia realizujący ciszę czatu, gdy skonfigurowano źródło zarządzane sesji.
 *
 * Stan ciszy czatu jest utrzymywany obok konfiguracji zarządzanej sesji; brak źródła zarządzanego
 * skutkuje wartością niezdefiniowaną.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Filtr wyjścia realizujący ciszę czatu albo wartość niezdefiniowana.
 */
function chatFilter(env: EnvSource) {
  const source = (env["DANACO_MANAGED_SOURCE"] ?? "").trim();
  if (!source) return undefined;
  const check = readServiceConfig(env).CHAT_GATE_CHECK_MS;
  const path = join(dirname(source), "chat-gate.json");
  const monotonic = (): number => performance.now();
  const gate = new ChatGate(path, Date.now, monotonic, check);
  return createChatFilter(gate);
}

/**
 * Buduje wykonawcę rozwidlenia uruchamiającego pytanie poboczne w osobnym procesie Code CLI.
 *
 * Rozwidlenie w osobnym procesie zapobiega naruszeniu głównej rozmowy. Pusta komenda skutkuje
 * wartością niezdefiniowaną.
 *
 * @param command Komenda procesu rozwidlenia wraz z prefiksem argumentów.
 * @param env Źródło zmiennych środowiskowych przekazywane procesowi.
 * @param cwd Katalog roboczy procesu rozwidlenia.
 * @returns Wykonawca rozwidlenia albo wartość niezdefiniowana.
 */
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
    const [stdout, stderrText, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    const stderr = stderrText.trim().slice(-300);
    return code === 0 ? { stdout } : { stdout, failure: `exit ${code}: ${stderr}` };
  };
}

/**
 * Odczytuje całą treść źródła wejścia jako łańcuch znaków.
 *
 * @param source Źródło wejścia dostarczające fragmenty tekstu albo bajtów.
 * @returns Obietnica pełnej treści wejścia.
 */
async function readText(source: InputSource): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of source) text += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
  return text + decoder.decode();
}

/** Wiersz strumienia z jedną wiadomością użytkownika; bez treści w argumentach treścią jest wejście procesu. */
async function* promptInput(prompt: string | undefined, stdin: InputSource): AsyncGenerator<string> {
  const message = { role: "user", content: prompt ?? (await readText(stdin)) };
  const row = { type: "user", message, parent_tool_use_id: null };
  yield JSON.stringify(row) + "\n";
}

/** Ujście wierszy, które zachowuje tylko ostatni wiersz wyniku albo tekst odpowiedzi. */
interface ResultCapture {
  sink(text: string): void;
  last(): Record<string, unknown> | undefined;
}

/**
 * Tworzy ujście wierszy zachowujące wyłącznie ostatni wiersz wyniku.
 *
 * @returns Ujście wierszy z dostępem do ostatniego wiersza wyniku.
 */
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
  const stdinInput = settings.inputFormat === "stream-json" ? options.stdin : promptInput(options.prompt, options.stdin);
  const mode: PermissionMode = parseExternalMode(options.permissions.mode()) ?? "default";
  for (const note of options.permissions.notes) options.stderr(`[permissions] ${note}\n`);
  const filter = chatFilter(options.env);
  const forkRunner = createForkRunner(options.forkCommand ?? [], options.env, options.cwd);
  // Stan logowania OAuth jest przechowywany w pamięci jednej instancji, dlatego instancja jest
  // tworzona raz na proces usługi.
  const oauth = createOAuthLoginFlow(options.env, readSectorKeys(options.env));
  let agents: AgentsPort | undefined;
  let operator: OperatorHost | undefined;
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
    permissions: options.permissions,
    includePartialMessages: settings.includePartialMessages,
    replayUserMessages: settings.replayUserMessages,
    maxTurns: settings.maxTurns ?? options.defaultMaxTurns,
    limits: meter.limits,
    cost: meter.cost,
    newUuid: randomUUID,
    runTool: toolRunner(options),
    announceAtStart: settings.inputFormat === "stream-json",
    commands: createBuiltinCommands(),
    sessions: createSessionSwitcher(options.env, options.cwd),
    applicationServers: options.applicationServers ?? null,
    ...(options.forkArguments ? { forkArguments: options.forkArguments } : {}),
    ...(forkRunner ? { forkRunner } : {}),
    ...(filter ? { outputFilter: filter } : {}),
    createEngine: async (hooks, launch = options.launch) => {
      const danaco = options.hooks;
      const permission = hooks.permission;
      // Usługa startuje bez konta, bo klient okienkowy loguje użytkownika po starcie. Tura bez
      // konta kończy się wynikiem błędu, a proces działa dalej.
      // Katalog sesji jest znany dopiero po jej utworzeniu; wcześniejsze dostarczenie pliku używa katalogu roboczego.
      let sessionDirectory = options.cwd;
      const delivery =
        hooks.uploader === undefined
          ? undefined
          : {
              transport: clientFileTransport({
                uploader: hooks.uploader,
                env: options.env,
                local: () => createLocalFileTransport(resolveDeliveryConfig(options.env, options.cwd, sessionDirectory).outboxDirectory),
              }),
            };
      const trigger = hooks.trigger === undefined ? undefined : createTriggerHost(options.env, { dispatcher: hooks.trigger });
      const shared = {
        ...(delivery === undefined ? {} : { delivery }),
        ...(hooks.lifecycle === undefined ? {} : { lifecycle: hooks.lifecycle }),
        ...(trigger === undefined ? {} : { trigger }),
        launch,
        entrypoint: "service" as const,
        env: options.env,
        cwd: options.cwd,
        permission,
        emit: hooks.emit,
        allowNoAuth: true,
        querySource: "sdk",
        ...(hooks.ask === undefined ? {} : { ask: hooks.ask }),
        ...(hooks.plan === undefined ? {} : { plan: hooks.plan }),
        ...(options.onClassifierPort ? { onClassifierPort: options.onClassifierPort } : {}),
      };
      const base = danaco ? { ...shared, hooks: danaco } : shared;
      const engine = await createEngine(
        options.model === undefined ? base : { ...base, model: options.model },
      );
      sessionDirectory = engine.session.dir;
      const registry = { registry: engine.accounts, group: engine.group };
      const context = oauth ? { ...registry, oauth } : registry;
      const accountControl: AccountsPort = (request) => handleAccountControl(request, context);
      // Pole `agents` sesji jest dostępne tylko po podłączeniu rejestru agentów; w przeciwnym
      // razie lista pozostaje pusta.
      const agentRegistry = (engine as { agents?: AgentRegistry }).agents;
      const limit = readServiceConfig(options.env).AGENT_RUN_LIMIT;
      if (agentRegistry) agents = watchAgents(agentRegistry, Date.now, limit);
      // Żądania sterujące klienta są atestowanym kanałem Operatora tej sesji.
      operator = operatorHost({ env: options.env, cwd: options.cwd, session: engine.session, permission, emit: hooks.emit }, "service-control");
      operator.session.connect({ voiceClient: true });
      return Object.assign(engine, { accountControl });
    },
    ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
    operator: () => operator,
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

/**
 * Obsługuje odmowę otwarcia sesji przed startem pętli usługi.
 *
 * Komunikat jest kierowany na wyjście błędów; w formacie strumieniowym dodatkowo zapisywany jest
 * wiersz wyniku o błędzie uruchomienia.
 *
 * @param message Komunikat odmowy.
 * @param settings Ustawienia trybu strumieniowego.
 * @param stdout Funkcja zapisu na wyjście standardowe.
 * @param stderr Funkcja zapisu na wyjście błędów.
 * @returns Kod wyjścia o wartości jeden.
 */
function refuseServiceLaunch(message: string, settings: StreamSettings, stdout: (text: string) => void, stderr: (text: string) => void): number {
  stderr(`${message}\n`);
  if (settings.outputFormat === "stream-json") stdout(`${JSON.stringify(startupFailureResult(message, randomUUID(), randomUUID()))}\n`);
  return 1;
}

export { refuseServiceLaunch, startPrintMode };
export type { StartOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
