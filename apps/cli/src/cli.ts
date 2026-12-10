// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/src/cli.ts
// Responsibility:   Punkt wejścia Danaco Code CLI: odczytuje argumenty i środowisko procesu, tworzy sesję i prowadzi rozmowę w terminalu. Obsługuje jedną wiadomość w trybie wydruku albo sesję interaktywną, a z flagami formatu wejścia i wyjścia tryb usługi z protokołem wierszy JSON.
// Dependencies:     moduły engine/index, tools/tool, tools/permission-adapter, permissions/context, engine/classifier-port, config/first-run, config/index, hooks/session-hooks, view/index, engine/keys, service/cli-args, service/start, session/launch, session/types, session/locate, terminal/boot, terminal/slash, session/resume, session/rewind, session/switch, terminal/terminal-prompt, engine/interaction, operator/host, auth/login-command, commands/index, programs/index, programs/serve-runtime, auth/access-key-command, cloud/args, cloud/io, cloud/launch, cloud/remote-control; biblioteka standardowa (node:crypto, node:fs, node:os, node:readline/promises, node:url).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { createInterface } from "node:readline/promises";
import type { Interface } from "node:readline/promises";
import type { Engine, LoopEvents, LoopResult, PermissionFn, ToolCall, ToolOutcome } from "@danaco-code-cli/engine/engine/index.ts";
import type { PermissionDecision, PermissionRequest } from "@danaco-code-cli/engine/tools/tool.ts";
import { permissionFromRuntime } from "@danaco-code-cli/engine/tools/permission-adapter.ts";
import { createPermissionRuntime } from "@danaco-code-cli/engine/permissions/context.ts";
import type { PermissionRuntime } from "@danaco-code-cli/engine/permissions/context.ts";
import { lateClassifierPort } from "@danaco-code-cli/engine/engine/classifier-port.ts";
import { ensureProductDirectories } from "@danaco-code-cli/config/first-run.ts";
import { resolvePlatformPaths } from "@danaco-code-cli/config/platform.ts";
import { resolveOperatorSettings, resolveSettings } from "@danaco-code-cli/config/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { readFileSync } from "node:fs";
import { createEngineHooks, permissionHookPort } from "@danaco-code-cli/engine/hooks/session-hooks.ts";
import type { ViewModel } from "@danaco-code-cli/engine/view/index.ts";
import { homedir, userInfo } from "node:os";
import { readEngineKeys } from "@danaco-code-cli/engine/engine/keys.ts";
import { checkStreamOptions, parseCliArguments, permissionFlags, usesServiceFlags } from "@danaco-code-cli/engine/service/cli-args.ts";
import type { CliOptions } from "@danaco-code-cli/engine/service/cli-args.ts";
import { refuseServiceLaunch, startPrintMode } from "@danaco-code-cli/engine/service/start.ts";
import { nothingToResume, sessionLaunchFrom } from "@danaco-code-cli/engine/session/launch.ts";
import type { LaunchPlan } from "@danaco-code-cli/engine/session/launch.ts";
import type { SessionLaunch } from "@danaco-code-cli/engine/session/types.ts";
import { sessionPlace } from "@danaco-code-cli/engine/session/locate.ts";
import { bootSession } from "./terminal/boot.ts";
import { runSlash } from "./terminal/slash.ts";
import type { SessionLedger, SlashOutcome } from "./terminal/slash.ts";
import { loadCostMeter } from "@danaco-code-cli/engine/service/pricing.ts";
import type { Message } from "@danaco-code-cli/sdk/types.ts";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { permissionEntry } from "@danaco-code-cli/engine/session/resume.ts";
import type { PermissionEntry } from "@danaco-code-cli/engine/session/resume.ts";
import { hostApproved } from "@danaco-code-cli/engine/session/rewind.ts";
import { createSessionSwitcher, resumedText } from "@danaco-code-cli/engine/session/switch.ts";
import { promptOrWake } from "./terminal/terminal-prompt.ts";
import { planController, terminalAsk } from "@danaco-code-cli/engine/engine/interaction.ts";
import { operatorHost } from "@danaco-code-cli/engine/operator/host.ts";
import type { SlashHost } from "./terminal/slash.ts";
import { runLogin, runLogout, runStatus } from "@danaco-code-cli/engine/auth/login-command.ts";
import { runSetupToken } from "@danaco-code-cli/engine/auth/setup-token-command.ts";
import { runDoctor } from "@danaco-code-cli/engine/doctor/doctor-command.ts";
import { runTemplatesCommand } from "@danaco-code-cli/engine/agents/templates-command.ts";
import { runTokensCommand } from "@danaco-code-cli/engine/api/tokens-command.ts";
import { runPaletteCommand } from "@danaco-code-cli/engine/skills/palette.ts";
import { createApiSession } from "@danaco-code-cli/engine/api/session.ts";
import { createClient } from "@danaco-code-cli/sdk/client.ts";
import { readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";
import { spawnSync } from "node:child_process";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import { runMcpCommand, runMcpCommandAsync, defaultMcpCliDeps } from "@danaco-code-cli/engine/programs/index.ts";
import { withMcpConfigFlags } from "@danaco-code-cli/engine/programs/mcp-keys.ts";
import { createServeRuntime } from "@danaco-code-cli/engine/programs/serve-runtime.ts";
import { runAccessKeyCommand } from "@danaco-code-cli/engine/auth/access-key-command.ts";
import { runSshMode } from "@danaco-code-cli/engine/ssh-session/mode.ts";
import { extractCloudArgs } from "@danaco-code-cli/engine/cloud/args.ts";
import { processLaunchIo } from "@danaco-code-cli/engine/cloud/io.ts";
import { cloudEntryMode } from "@danaco-code-cli/engine/cloud/launch.ts";
import { disableRemoteControl, extractRemoteControlFlags, startRemoteControlFromFlags } from "@danaco-code-cli/engine/cloud/remote-control.ts";
import { isAffirmative } from "@danaco-code-cli/i18n/answers.ts";
import { activeLanguage, t, useLanguage } from "@danaco-code-cli/i18n/catalog.ts";
import { resolveLanguage } from "@danaco-code-cli/i18n/language.ts";

const VERSION = "1.1.0";
const PRODUCT = "Danaco Code";

/** Funkcja zwraca katalog konfiguracji użytkownika, w którym leży plik ustawień z hookami i ustawieniami sesji. */
function userConfigDirectory(env: EnvSource): string {
  return resolvePlatformPaths({ env }).configHome;
}

/**
 * Opis użycia wypisywany przez `--help`; nie wymaga uwierzytelnienia ani dostępu do katalogu repozytorium. Język
 * komunikatów ustala środowisko scalone z ustawieniami, więc opis powstaje dopiero przy wypisaniu.
 */
function usage(): string {
  return t("cli.usage", { product: PRODUCT, version: VERSION });
}

/** Scala istniejącą listę katalogów pluginów z katalogami podanymi flagą `--plugin-dir`. */
function mergeDirs(existing: string | undefined, dirs: readonly string[]): string {
  return [existing, ...dirs].filter((value): value is string => value !== undefined && value !== "").join(",");
}

/** Wyodrębnia powtarzalną flagę `--plugin-dir <ścieżka>` z argumentów, by nie trafiła do innych parserów. */
function extractPluginDirs(argv: readonly string[]): { argv: string[]; pluginDirs: string[] } {
  const rest: string[] = [];
  const pluginDirs: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === "--plugin-dir") {
      const value = argv[++index];
      if (value !== undefined) pluginDirs.push(value);
    } else rest.push(argv[index] ?? "");
  }
  return { argv: rest, pluginDirs };
}

/** Dopisuje katalogi z flagi `--plugin-dir` do `DANACO_CODE_CLI_PLUGINS_DIRS`; bez katalogów zwraca środowisko bez zmian. */
function withPluginDirs(env: EnvSource, dirs: readonly string[]): EnvSource {
  return dirs.length > 0 ? { ...env, DANACO_CODE_CLI_PLUGINS_DIRS: mergeDirs(env["DANACO_CODE_CLI_PLUGINS_DIRS"], dirs) } : env;
}

/**
 * Uruchamia serwer MCP po standardowym wejściu i wyjściu nad rejestrem narzędzi Code CLI. Standardowe wyjście
 * niesie wyłącznie ramki protokołu, dlatego podsumowanie i błędy trafiają na wyjście błędów. Sygnały
 * przerwania anulują trwające żądania; po zamknięciu wejścia funkcja czeka na opróżnienie wyjścia.
 */
async function mcpServe(argv: string[], effectiveEnv: EnvSource, cwd: string): Promise<number> {
  const controller = new AbortController();
  const onSignal = (): void => controller.abort();
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  process.stdin.setEncoding("utf8");
  const built = createServeRuntime({
    env: effectiveEnv,
    cwd,
    version: VERSION,
    input: process.stdin as AsyncIterable<string>,
    write: (line) => void process.stdout.write(line + "\n"),
    signal: controller.signal,
  });
  if (!built.ok) {
    process.stderr.write(`${built.error}\n`);
    return 1;
  }
  try {
    const result = await runMcpCommandAsync(argv, defaultMcpCliDeps(effectiveEnv, cwd), built.value.runtime);
    await new Promise<void>((resolve) => process.stdout.write("", () => resolve()));
    for (const line of result.lines) process.stderr.write(line + "\n");
    return result.code;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    built.value.dispose();
  }
}

/** Obsługuje polecenie wiersza `templates`; zwraca kod wyjścia albo `undefined`, gdy to nie ono. */
function templatesMode(argv: string[], env: EnvSource): number | undefined {
  if (argv[0] !== "templates") return undefined;
  const effectiveEnv = resolveSettings(env, readSettingsFile, process.cwd(), userConfigDirectory(env));
  return runTemplatesCommand(argv.slice(1), { env: effectiveEnv, out: (line) => process.stdout.write(line + "\n"), err: (line) => process.stderr.write(line + "\n") });
}

/** Obsługuje polecenie wiersza `tokens` (liczenie tokenów punktem count_tokens); zwraca kod wyjścia albo `undefined`, gdy to nie ono. */
async function tokensMode(argv: string[], env: EnvSource): Promise<number | undefined> {
  if (argv[0] !== "tokens") return undefined;
  const effectiveEnv = resolveSettings(env, readSettingsFile, process.cwd(), userConfigDirectory(env));
  let clientPromise: ReturnType<typeof createClient> | undefined;
  const client = (): ReturnType<typeof createClient> => {
    clientPromise ??= (async () => {
      const api = await createApiSession({ env: effectiveEnv, home: effectiveEnv["HOME"] ?? homedir() });
      return createClient({ keys: readSectorKeys(effectiveEnv), auth: { kind: "accounts", source: api.authSource, url: api.url }, fetch: api.fetch });
    })();
    return clientPromise;
  };
  return runTokensCommand(argv.slice(1), {
    count: async (model, text) => (await (await client()).messages.countTokens({ model, messages: [{ role: "user", content: text }] })).input_tokens,
    readFile: (path) => readFileSync(path, "utf8"),
    readStdin: () => Bun.stdin.text(),
    gitShow: (ref, file) => {
      if (ref.startsWith("-")) throw new Error("invalid revision");
      const result = spawnSync("git", ["show", ref + ":./" + file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      if (result.status !== 0) throw new Error((result.stderr || "git show failed").trim());
      return result.stdout;
    },
    out: (line) => process.stdout.write(line + "\n"),
    err: (line) => process.stderr.write(line + "\n"),
  });
}

/** Obsługuje polecenie wiersza `doctor`; zwraca kod wyjścia albo `undefined`, gdy to nie ono. */
async function doctorMode(argv: string[], env: EnvSource): Promise<number | undefined> {
  if (argv[0] !== "doctor") return undefined;
  const cwd = process.cwd();
  const effectiveEnv = resolveSettings(env, readSettingsFile, cwd, userConfigDirectory(env));
  return runDoctor(argv.slice(1), { env: effectiveEnv, cwd, version: VERSION, out: (line) => process.stdout.write(line + "\n") });
}

/** Obsługuje polecenie wiersza `mcp <podkomenda>`; zwraca kod wyjścia albo `undefined`, gdy to nie ono. */
async function mcpMode(argv: string[], env: EnvSource): Promise<number | undefined> {
  if (argv[0] !== "mcp") return undefined;
  const cwd = process.cwd();
  const effectiveEnv = resolveSettings(env, readSettingsFile, cwd, userConfigDirectory(env));
  if (argv[1] === "serve") return mcpServe(argv.slice(1), effectiveEnv, cwd);
  const result = runMcpCommand(argv.slice(1), defaultMcpCliDeps(effectiveEnv, cwd));
  for (const line of result.lines) process.stdout.write(line + "\n");
  return result.code;
}

/**
 * Obsługuje nieinteraktywne polecenie `access-key <podkomenda>` (zapis klucza dostępu konta Danaco do
 * magazynu kluczy); zwraca kod wyjścia albo `undefined`, gdy to nie ono.
 */
async function accessKeyMode(argv: string[], env: EnvSource): Promise<number | undefined> {
  if (argv[0] !== "access-key") return undefined;
  return runAccessKeyCommand(argv.slice(1), {
    env,
    readStdin: () => new Response(Bun.stdin.stream()).text(),
    stdinIsTerminal: process.stdin.isTTY === true,
    out: (line) => process.stdout.write(line + "\n"),
    err: (line) => process.stderr.write(line + "\n"),
  });
}

/**
 * Obsługuje polecenia `login`, `logout`, `status` i `setup-token` (logowanie użytkownika Danaco); zwraca kod
 * wyjścia albo `undefined`, gdy pierwszy argument nie jest żadnym z nich.
 */
async function authMode(argv: string[], env: EnvSource): Promise<number | undefined> {
  const command = argv[0];
  if (command !== "login" && command !== "logout" && command !== "status" && command !== "setup-token") return undefined;
  const deps = { env, out: (line: string) => process.stdout.write(line + "\n"), err: (line: string) => process.stderr.write(line + "\n") };
  const rest = argv.slice(1);
  if (command === "login") return runLogin(rest, deps);
  if (command === "logout") return runLogout(rest, deps);
  if (command === "status") return runStatus(rest, deps);
  return runSetupToken(rest, deps);
}

/** Interfejs opisuje odczytane argumenty: tryb, treść wiadomości dla trybu wydruku, model, nieznane flagi i pełny zestaw flag. */
interface CliArguments {
  version: boolean;
  help: boolean;
  print: string | undefined;
  model: string | undefined;
  unknown: string[];
  options: CliOptions;
}

/**
 * Odczytuje argumenty trybu terminala parserem wspólnym z trybem usługi: flagi nie trafiają do treści wiadomości,
 * argumenty niebędące flagami składają treść wiadomości trybu wydruku, a flagi nieznane trafiają do osobnego wykazu.
 */
function parseArguments(argv: string[]): CliArguments {
  const options = parseCliArguments(argv);
  return {
    version: options.version,
    help: options.help,
    print: options.print ? (options.prompt ?? "") : undefined,
    model: options.model,
    unknown: options.unknown,
    options,
  };
}

/** Komunikat odmowy dla flag, których Code CLI nie zna. */
function unknownOptionsMessage(unknown: readonly string[]): string {
  return t("cli.unknown_options", { count: unknown.length, options: unknown.join(", ") }) + "\n";
}

/**
 * Przenosi flagi sesji terminala do zmiennych grupy ENGINE czytanych przy starcie sesji: limit tur, prompt systemowy
 * podany flagą `--system-prompt` oraz tekst z `--append-system-prompt` dołączany po prompcie systemowym.
 */
function withSessionFlags(env: EnvSource, options: CliOptions): EnvSource {
  const base = options.systemPrompt ?? readEngineKeys(env).systemPrompt;
  const prompt = options.appendSystemPrompt !== undefined && options.appendSystemPrompt !== "" ? `${base}\n\n${options.appendSystemPrompt}` : options.systemPrompt;
  return {
    ...withMcpConfigFlags(env, options.mcpConfig, options.strictMcpConfig),
    ...(options.maxTurns !== undefined ? { DANACO_CODE_CLI_ENGINE_MAX_TURNS: options.maxTurns } : {}),
    ...(prompt !== undefined ? { DANACO_CODE_CLI_ENGINE_SYSTEM_PROMPT: prompt } : {}),
  };
}

/** Kolory terminala; puste napisy, gdy wyjście nie jest terminalem. */
function palette(tty: boolean): { dim: string; red: string; reset: string } {
  return tty ? { dim: "\x1b[2m", red: "\x1b[31m", reset: "\x1b[0m" } : { dim: "", red: "", reset: "" };
}

/** Funkcja zwraca krótki opis wejścia narzędzia w jednym wierszu: pierwsze pole tekstowe albo JSON. */
function describeInput(input: Record<string, unknown>): string {
  const first = Object.values(input).find((value) => typeof value === "string");
  const text = typeof first === "string" ? first : JSON.stringify(input);
  const line = text.split("\n")[0] ?? "";
  return line.length > 100 ? line.slice(0, 100) + "…" : line;
}

/** Funkcja zwraca pierwszy wiersz wyniku narzędzia, przycięty do szerokości wiersza. */
function describeOutcome(outcome: ToolOutcome): string {
  const line = outcome.content.split("\n").find((part) => part.trim() !== "") ?? "";
  return line.length > 100 ? line.slice(0, 100) + "…" : line;
}

/** Funkcja buduje zdarzenia pętli wypisywane w terminalu: tekst modelu i wywołania narzędzi. */
function terminalEvents(write: (text: string) => void, tty: boolean, onMessage?: (message: Message) => void): LoopEvents {
  const color = palette(tty);
  return {
    text: (delta) => write(delta),
    message: (message) => onMessage?.(message),
    toolStart: (call: ToolCall) => write(`\n${color.dim}● ${call.name}(${describeInput(call.input)})${color.reset}\n`),
    toolEnd: (_call: ToolCall, outcome: ToolOutcome) =>
      write(`${outcome.isError ? color.red : color.dim}  ⎿ ${describeOutcome(outcome)}${color.reset}\n`),
    compacted: (outcome) => write(`\n${color.dim}${t("cli.compacted", { trigger: outcome.trigger, before: String(outcome.preTokens), after: String(outcome.postTokens) })}${color.reset}\n`),
    stopped: (reason: string) => process.stderr.write(`\n${color.dim}${t("cli.output_stopped", { reason })}${color.reset}\n`),
  };
}

/** Funkcja buduje podsumowanie przebiegu wypisywane po odpowiedzi: powód zakończenia, tury i tokeny. */
function summary(result: LoopResult): string {
  const usage = result.last?.usage;
  const tokens = usage ? t("cli.run_tokens", { input: String(usage.input_tokens), output: String(usage.output_tokens), cache: String(usage.cache_read_input_tokens ?? 0) }) : "";
  return t("cli.run_summary", { end: result.end, turns: String(result.turns), tokens });
}

/**
 * Zwraca odbiorcę widoków sesji, który wypisuje przyciemniony tekst komunikatów hooków (banery
 * dla Danaco Official), pamięci (zapisane wpisy, instrukcje ponad limitem) i wyboru stylu odpowiedzi
 * (nieznana nazwa stylu z powrotem do stylu domyślnego) na wyjście błędów, bo
 * standardowe wyjście niesie odpowiedź modelu; pozostałe widoki, na przykład postęp narzędzi, są pomijane.
 */
function hookNotices(tty: boolean): (view: ViewModel) => void {
  const color = palette(tty);
  return (view) => {
    const source = view.meta?.source;
    if ((source !== "hooks" && source !== "memory" && source !== "output-style") || view.root.kind !== "markdown") return;
    process.stderr.write(`${color.dim}${view.root.props.text}${color.reset}\n`);
  };
}

/** Interfejs opisuje zapis pytań o zgodę w transkrypcie sesji i identyfikator wywołania narzędzia w toku. */
interface PermissionLog {
  record(entry: PermissionEntry): void;
  toolUseId(): string;
}

/** Odpowiedź twierdząca na pytanie tak/nie w terminalu według języka komunikatów; „y” obowiązuje w każdym języku. */
function isYes(answer: string): boolean {
  return isAffirmative(activeLanguage(), answer);
}

/** Pytanie i odpowiedź trafiają do transkryptu: pytanie bez odpowiedzi wycofuje wznowienie sesji. */
async function askOperator(request: PermissionRequest, reason: string | undefined, ask: (question: string) => Promise<string>, log: PermissionLog | undefined): Promise<boolean> {
  const pending = { requestId: randomUUID(), toolUseId: log?.toolUseId() ?? "", tool: request.tool };
  log?.record(permissionEntry(pending, "asked"));
  const target = request.target ? t("permission.target", { target: request.target }) : "";
  const why = reason ? t("permission.reason", { reason }) : "";
  const answer = await ask(t("permission.allow_tool", { tool: request.tool, target, reason: why }));
  log?.record(permissionEntry(pending, "answered"));
  return isYes(answer);
}

/**
 * Kontrola uprawnień sesji terminala: decyzję wydaje sektor uprawnień razem z hookiem zgody, pytanie
 * rozstrzyga operator odpowiedzią tak/nie, a bez terminala (tryb wydruku) sektor odmawia sam. Plan
 * przywrócenia zlecony poleceniem `/rewind` ma zgodę udzieloną tym poleceniem.
 */
function terminalPermission(runtime: PermissionRuntime, ask: ((question: string) => Promise<string>) | undefined, log?: PermissionLog): PermissionFn {
  const gate = permissionFromRuntime(runtime);
  return async (request: PermissionRequest): Promise<PermissionDecision> => {
    if (hostApproved(request)) return { behavior: "allow", reason: "Approved by the operator command." };
    const decision = await gate(request);
    if (decision.behavior !== "ask") return decision;
    if (!ask) return { behavior: "deny", reason: "No operator is available to approve this call in print mode." };
    const approved = await askOperator(request, decision.reason, ask, log);
    runtime.context.autoMode.recordOperatorDecision(approved);
    return approved
      ? { behavior: "allow", reason: "Approved by the operator." }
      : { behavior: "deny", reason: "Declined by the operator." };
  };
}

/** Kompakcja na żądanie Operatora jako tura terminala z przerwaniem klawiszem; wiersz granicy wypisuje zdarzenie `compacted`. */
function compactRun(engine: Engine, instructions: string, events: LoopEvents): (signal: AbortSignal) => Promise<undefined> {
  const request = instructions === "" ? {} : { instructions };
  return async (signal) => void (await engine.compact(request, events, signal));
}

/** Wysyła jedną wiadomość, wypisuje odpowiedź i zwraca kod wyjścia; przerwana tura wznowionej sesji przyjmuje wiadomość jako swój dalszy ciąg. */
async function printMode(engine: Engine, text: string, tty: boolean): Promise<number> {
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort());
  const events = terminalEvents((chunk) => process.stdout.write(chunk), tty);
  const result = await engine.send(text, events, controller.signal);
  process.stdout.write("\n");
  process.stderr.write(summary(result) + "\n");
  return result.end === "completed" ? 0 : 1;
}

/** Funkcja wycenia odpowiedź modelu w dolarach na podstawie modelu i zużycia tokenów. */
type CostFn = (model: string, usage: Message["usage"]) => number;

/** Otwiera sesję w miejsce bieżącej i zwraca jej obiekt. */
type SessionOpener = (launch: SessionLaunch) => Promise<Engine>;

/**
 * Po otwarciu sesji: tryb planu wznowionej sesji wraca bez flagi `--permission-mode`, tryb trafia do
 * transkryptu, a wywołanie narzędzia w toku wskazuje pytania o zgodę.
 */
function attachSession(engine: Engine, runtime: PermissionRuntime, pinned: boolean, calls: { current: string }): void {
  if (engine.restored?.planMode === true && !pinned) runtime.setMode("plan");
  engine.record({ type: "permission-mode", permissionMode: runtime.mode() });
  engine.signals.on("tool_call", (signal) => void (calls.current = signal.call.id));
  engine.signals.on("tool_result", () => void (calls.current = ""));
}

function sessionLine(engine: Engine): void {
  const color = palette(true);
  process.stdout.write(`${color.dim}${t("cli.session_line", { id: engine.session.id })}${color.reset}\n`);
}

/**
 * Sesja interaktywna do `/exit` albo końca wejścia; zdarzenia zadań w tle zaczynają turę same. Przerwana
 * tura wznowionej sesji biegnie po banerze tylko na żądanie (`--reply-on-resume`,
 * `DANACO_CODE_CLI_ENGINE_RESUME_INTERRUPTED_TURN`); `/resume`, `/branch` i `/clear` wymieniają sesję.
 */
async function interactiveMode(start: Engine, reader: Interface, host: SlashHost, login: () => Promise<string>, open: SessionOpener, cost: CostFn): Promise<number> {
  const color = palette(true);
  let engine = start;
  const ledger: SessionLedger = host.ledger ?? { costUsd: 0, turns: 0 };
  host.ledger = ledger;
  process.stdout.write(t("cli.banner", { product: PRODUCT, version: VERSION, model: engine.model, tools: String(engine.toolNames.length) }) + "\n");
  sessionLine(engine);
  if (engine.restored !== undefined) process.stdout.write(`${color.dim}${resumedText(engine.session.id, engine.restored.title)}${color.reset}\n`);
  process.stdout.write(`${color.dim}${t("cli.banner_hint")}${color.reset}\n`);
  const events = terminalEvents((chunk) => process.stdout.write(chunk), true, (message) => {
    ledger.costUsd += cost(message.model, message.usage);
  });
  /** Jedna tura z przerwaniem klawiszem; zwraca `false`, gdy tura nie powstała albo skończyła się błędem. */
  const turn = async (run: (signal: AbortSignal) => Promise<LoopResult | undefined>): Promise<boolean> => {
    const controller = new AbortController();
    const onInterrupt = (): void => controller.abort();
    reader.once("SIGINT", onInterrupt);
    try {
      const result = await run(controller.signal);
      if (result !== undefined) ledger.turns += result.turns;
      if (result !== undefined) process.stdout.write(`\n${color.dim}${summary(result)}${color.reset}\n`);
      // Wskaźnik pierwowzoru do autokompakcji pojawia się od poziomu ostrzeżenia.
      const indicator = engine.context().indicator;
      if (indicator !== undefined) process.stdout.write(`${color.dim}${indicator}${color.reset}\n`);
      return result !== undefined;
    } catch (failure) {
      process.stdout.write(`\n${color.red}${failure instanceof Error ? failure.message : String(failure)}${color.reset}\n`);
      return false;
    } finally {
      reader.off("SIGINT", onInterrupt);
    }
  };
  const continueInterrupted = async (): Promise<void> => {
    if (engine.restored?.autoResume === true) await turn((signal) => engine.continueInterrupted(events, signal));
  };
  const switchTo = async (launch: SessionLaunch, text: string, title?: string): Promise<void> => {
    const next = await open(launch).catch((failure: unknown) => (failure instanceof Error ? failure : new Error(String(failure))));
    if (next instanceof Error) return void process.stdout.write(`${color.red}${next.message}${color.reset}\n`);
    engine = next;
    host.engine = next;
    if (title !== undefined) next.record({ type: "custom-title", customTitle: title, source: "branch" });
    process.stdout.write(`${text}\n`);
    sessionLine(next);
    await continueInterrupted();
  };
  await continueInterrupted();
  let typed = "";
  // Po nieudanej turze ze zdarzeń wybudzenie czeka na wiersz Operatora, aby nie powtarzać jej bez końca.
  let wakes = true;
  for (;;) {
    const asked = await promptOrWake(reader, wakes ? engine.wake : undefined, "\n> ", typed);
    typed = "";
    if (asked.kind === "end") return 0;
    if (asked.kind === "wake") {
      typed = asked.typed;
      wakes = await turn((signal) => engine.resume(events, signal));
      continue;
    }
    wakes = true;
    const line = await terminalLine(asked.text.trim(), host, login);
    if (line.kind === "quit") return 0;
    if (line.kind === "switch") await switchTo({ kind: "resume", target: { sessionId: line.sessionId }, fork: false, persist: true }, line.text, line.title);
    if (line.kind === "clear") await switchTo(engine.clearLaunch(), line.text);
    if (line.kind === "prefill") typed = line.prefill;
    if (line.kind === "compact") {
      process.stdout.write(`${color.dim}${t("cli.compacting")}${color.reset}\n`);
      await turn(compactRun(engine, line.instructions, events));
    }
    if (line.kind === "message") await turn((signal) => engine.send(line.text, events, signal, { follow: false }));
  }
}

type TerminalLine = { kind: "quit" } | { kind: "skip" } | { kind: "message"; text: string } | Extract<SlashOutcome, { kind: "switch" | "clear" | "prefill" | "compact" }>;

/** Funkcja rozstrzyga wiersz Operatora: polecenie terminala, polecenie ukośnikowe z wynikiem na ekranie albo wiadomość dla modelu. */
async function terminalLine(text: string, host: SlashHost, login: () => Promise<string>): Promise<TerminalLine> {
  if (text === "") return { kind: "skip" };
  if (text === "/exit" || text === "/quit") return { kind: "quit" };
  if (text === "/login") {
    const note = await login().catch((failure: unknown) => (failure instanceof Error ? failure.message : String(failure)));
    process.stdout.write(`${note}\n`);
    return { kind: "skip" };
  }
  const slash = await runSlash(host, text).catch((failure: unknown) => ({ kind: "text" as const, text: failure instanceof Error ? failure.message : String(failure) }));
  if (slash === undefined) return { kind: "message", text };
  if (slash.kind === "prompt") return { kind: "message", text: slash.text };
  if (slash.kind === "quit" || slash.kind === "switch" || slash.kind === "clear" || slash.kind === "compact") return slash;
  if (slash.kind === "text" || slash.kind === "prefill") process.stdout.write(`${slash.text}\n`);
  return slash.kind === "prefill" ? slash : { kind: "skip" };
}

/** Odczytuje całe standardowe wejście jako tekst UTF-8 (treść wiadomości przekazana potokiem). */
async function readPipedInput(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** Zwraca treść pliku ustawień albo `undefined`, gdy plik nie istnieje lub nie da się go odczytać. */
function readSettingsFile(path: string): string | undefined {
  try {
    return readFileSync(path, "utf-8");
  } catch {
    return undefined;
  }
}

/**
 * Uruchamia tryb wydruku nad pętlą usługi, gdy argumenty podają format wejścia albo wyjścia lub
 * inne flagi trybu strumieniowego; zwraca `undefined`, gdy wywołanie zostaje w trybie terminala.
 */
async function serviceMode(
  argv: string[],
  env: EnvSource,
  applicationServers: string[] | null = null,
): Promise<number | undefined> {
  const options = parseCliArguments(argv);
  if (options.version || options.help || !usesServiceFlags(options)) return undefined;
  const checked = checkStreamOptions(options);
  if (!checked.ok) {
    process.stderr.write(`${checked.error}\n`);
    return 1;
  }
  const cwd = process.cwd();
  const effectiveEnv = withMcpConfigFlags(resolveSettings(env, readSettingsFile, cwd, userConfigDirectory(env)), options.mcpConfig, options.strictMcpConfig);
  const plan = planLaunch(options, effectiveEnv, cwd, false, options.print);
  if (plan.kind !== "open") {
    const message = plan.kind === "refuse" ? plan.message : nothingToResume();
    return refuseServiceLaunch(message, checked.settings, (text) => process.stdout.write(text), (text) => process.stderr.write(text));
  }
  const hooks = createEngineHooks({ env: effectiveEnv, cwd });
  const classifier = lateClassifierPort();
  const permissions = createPermissionRuntime(effectiveEnv, {
    cwd,
    home: homedir(),
    trustedEnv: resolveOperatorSettings(env, readSettingsFile, userConfigDirectory(env)),
    ...permissionFlags(options),
    promptAvailable: checked.settings.inputFormat === "stream-json",
    hook: permissionHookPort(hooks, effectiveEnv),
    classifierPort: classifier.port,
  });
  return startPrintMode({
    env: effectiveEnv,
    cwd,
    version: VERSION,
    settings: checked.settings,
    prompt: options.prompt,
    model: options.model,
    sessionId: options.sessionId,
    launch: plan.launch,
    defaultMaxTurns: readEngineKeys(effectiveEnv).maxTurns,
    stdin: process.stdin,
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    permissions,
    onClassifierPort: classifier.bind,
    hooks,
    applicationServers,
    argv,
    ...sideQuestionFork(argv, options),
    ...(options.attachServe && options.socket ? { serveSocket: options.socket } : {}),
  });
}

/**
 * Pytanie poboczne, zadawane poleceniem ukośnikowym, biegnie w osobnym procesie Code CLI z flagami bieżącego wywołania; treść wiadomości
 * podana w argumentach zastąpiłaby pytanie z wejścia, dlatego wtedy proces dostaje wyłącznie flagi rozwidlenia.
 */
function sideQuestionFork(argv: readonly string[], options: CliOptions): { forkCommand: string[]; forkArguments: readonly string[] } {
  return { forkCommand: [process.execPath, fileURLToPath(import.meta.url)], forkArguments: options.prompt === undefined ? argv : [] };
}

/** Flagi sesji: sesja terminala rozstrzyga brak sesji i wybór z wykazu inaczej niż tryb wydruku i usługi. */
function planLaunch(options: CliOptions, env: EnvSource, cwd: string, terminal: boolean, print: boolean): LaunchPlan {
  return sessionLaunchFrom(options, { terminal, print, cwd, place: sessionPlace(readEngineKeys(env)) });
}

/** Wykaz sesji katalogu roboczego z pytaniem o numer; brak wyboru kończy program kodem 0. */
async function pickSession(plan: Extract<LaunchPlan, { kind: "pick" }>, ask: (question: string) => Promise<string>): Promise<SessionLaunch | number> {
  process.stdout.write(t("session.pick_title") + "\n");
  plan.sessions.forEach((session, index) => {
    const when = new Date(session.lastActivity || session.modified).toISOString();
    process.stdout.write(`${String(index + 1).padStart(3)}. ${session.sessionId}  ${when}  ${session.title ?? ""}\n`);
  });
  const answer = (await ask(t("session.pick_question", { last: String(plan.sessions.length) }) + "\n> ")).trim();
  const chosen = /^\d+$/.test(answer) ? plan.sessions[Number(answer) - 1] : undefined;
  if (chosen !== undefined) return plan.open(chosen.sessionId);
  process.stdout.write(t("session.pick_none") + "\n");
  return 0;
}

/** Sposób otwarcia sesji z flag; odmowa albo rezygnacja z wyboru daje kod wyjścia bez tworzenia sesji. */
async function resolveLaunch(argv: string[], env: EnvSource, cwd: string, ask: ((question: string) => Promise<string>) | undefined): Promise<SessionLaunch | number> {
  const plan = planLaunch(parseCliArguments(argv), env, cwd, ask !== undefined, ask === undefined);
  if (plan.kind === "open") return plan.launch;
  if (plan.kind === "pick" && ask !== undefined) return pickSession(plan, ask);
  process.stderr.write(`${plan.kind === "refuse" ? plan.message : nothingToResume()}\n`);
  return 1;
}

/**
 * Obsługuje flagę `--ssh`: cała sesja (rozmowa z modelem, narzędzia, pliki i programy) działa na hoście użytkownika,
 * a to urządzenie tylko ją prowadzi; zwraca kod wyjścia albo `undefined`, gdy wywołanie nie zawiera flagi.
 */
async function sshMode(argv: string[], env: EnvSource): Promise<number | undefined> {
  if (!argv.some((value) => value === "--ssh" || value.startsWith("--ssh="))) return undefined;
  const cwd = process.cwd();
  const effectiveEnv = resolveSettings(env, readSettingsFile, cwd, homedir());
  return runSshMode(argv, {
    env: effectiveEnv,
    home: homedir(),
    version: VERSION,
    stdin: process.stdin,
    interactive: process.stdin.isTTY === true,
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
  });
}

/** Uruchamia CLI: wersja, tryb wydruku, tryb MCP albo sesja interaktywna; zwraca kod wyjścia. */
async function main(rawArgv: string[], baseEnv: EnvSource): Promise<number> {
  const { argv: pluginArgv, pluginDirs } = extractPluginDirs(rawArgv);
  const env = withPluginDirs(baseEnv, pluginDirs);
  useLanguage(resolveLanguage(resolveSettings(env, readSettingsFile, process.cwd(), userConfigDirectory(env))));
  if (!pluginArgv.some((value) => ["--version", "-v", "--help", "-h"].includes(value))) ensureProductDirectories({ env });
  const authCommand = await authMode(pluginArgv, env);
  if (authCommand !== undefined) return authCommand;
  const doctor = await doctorMode(pluginArgv, env);
  if (doctor !== undefined) return doctor;
  const templates = templatesMode(pluginArgv, env);
  if (templates !== undefined) return templates;
  if (pluginArgv[0] === "palette") return runPaletteCommand(pluginArgv.slice(1), { out: (line) => process.stdout.write(line + "\n"), err: (line) => process.stderr.write(line + "\n") });
  const tokens = await tokensMode(pluginArgv, env);
  if (tokens !== undefined) return tokens;
  const accessKey = await accessKeyMode(pluginArgv, env);
  if (accessKey !== undefined) return accessKey;
  const mcp = await mcpMode(pluginArgv, env);
  if (mcp !== undefined) return mcp;
  const ssh = await sshMode(pluginArgv, env);
  if (ssh !== undefined) return ssh;
  const { argv: remoteFreeArgv, flags: remoteFlags } = extractRemoteControlFlags(pluginArgv);
  const { argv: cloudFreeArgv, cloud } = extractCloudArgs(remoteFreeArgv);
  const entry = await cloudEntryMode(cloudFreeArgv, cloud, () => resolveSettings(env, readSettingsFile, process.cwd(), homedir()), VERSION, processLaunchIo());
  if (entry.kind === "exit") return entry.code;
  const argv = entry.argv;
  const service = await serviceMode(argv, env);
  if (service !== undefined) return service;
  const args = parseArguments(argv);
  if (args.version) {
    process.stdout.write(`${PRODUCT} ${VERSION}\n`);
    return 0;
  }
  if (args.help) {
    process.stdout.write(usage());
    return 0;
  }
  if (args.unknown.length > 0) {
    process.stderr.write(unknownOptionsMessage(args.unknown));
    return 2;
  }
  const maxTurns = args.options.maxTurns;
  if (maxTurns !== undefined && !/^[1-9]\d*$/.test(maxTurns)) {
    process.stderr.write(t("cli.max_turns_invalid", { value: maxTurns }) + "\n");
    return 2;
  }
  const cwd = process.cwd();
  const effectiveEnv = withSessionFlags(resolveSettings(env, readSettingsFile, cwd, userConfigDirectory(env)), args.options);
  const interactive = args.print === undefined && process.stdin.isTTY === true;
  const reader = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;
  const ask = reader ? (question: string) => reader.question(question) : undefined;
  let booted: Awaited<ReturnType<typeof bootSession>> | undefined;
  try {
    if (interactive) await startRemoteControlFromFlags(remoteFlags, processLaunchIo());
    const launch = await resolveLaunch(argv, effectiveEnv, cwd, ask);
    if (typeof launch === "number") return launch;
    const hooks = createEngineHooks({ env: effectiveEnv, cwd });
    const classifier = lateClassifierPort();
    const runtime = createPermissionRuntime(effectiveEnv, {
      cwd,
      home: homedir(),
      trustedEnv: resolveOperatorSettings(env, readSettingsFile, userConfigDirectory(env)),
      ...permissionFlags(args.options),
      promptAvailable: ask !== undefined,
      hook: permissionHookPort(hooks, effectiveEnv),
      classifierPort: classifier.port,
    });
    for (const note of runtime.notes) process.stderr.write(`[permissions] ${note}\n`);
    const calls = { current: "" };
    const permission = terminalPermission(runtime, ask, { record: (entry) => booted?.engine.record(entry), toolUseId: () => calls.current });
    // Pytania AskUserQuestion i zatwierdzenie planu wymagają Operatora przy terminalu; tryb wydruku ich nie oferuje.
    const interaction = ask === undefined
      ? {}
      : {
          ask: terminalAsk(ask),
          plan: planController(runtime, (text) => ask(text).then(isYes), (mode) => booted?.engine.record({ type: "permission-mode", permissionMode: mode })),
        };
    const options = { env: effectiveEnv, cwd, permission, hooks, emit: hookNotices(process.stderr.isTTY === true), onClassifierPort: classifier.bind, ...interaction };
    const pinned = args.options.permissionMode !== undefined || args.options.dangerouslySkipPermissions;
    booted = await bootSession({
      ...options,
      ...(args.model === undefined ? {} : { model: args.model }),
      launch,
      entrypoint: reader ? "terminal" : "print",
      onSignal: () => void (booted?.shutdown() ?? Promise.resolve()).finally(() => process.exit(130)),
    });
    const engine = booted.engine;
    attachSession(engine, runtime, pinned, calls);
    if (reader) {
      const terminalOperator = (session: Engine["session"]) => operatorHost({ env: effectiveEnv, cwd, session, permission, emit: options.emit }, "terminal");
      const confirm = (question: string): Promise<boolean> => reader.question(`${question.trimEnd()}\n> `).then(isYes);
      const sessions = createSessionSwitcher(effectiveEnv, cwd);
      const slashHost: SlashHost = { engine, registry: createBuiltinRegistry(), version: VERSION, cwd, permissions: runtime, operator: terminalOperator(engine.session), confirm, sessions };
      const open: SessionOpener = async (next) => {
        const previous = booted;
        booted = await bootSession({
          ...options,
          ...(args.model === undefined ? {} : { model: args.model }),
          launch: next,
          entrypoint: "terminal",
          onSignal: () => void (booted?.shutdown() ?? Promise.resolve()).finally(() => process.exit(130)),
        });
        await previous?.shutdown("session switched");
        attachSession(booted.engine, runtime, pinned, calls);
        slashHost.operator = terminalOperator(booted.engine.session);
        return booted.engine;
      };
      const login = async (): Promise<string> => {
        const errors: string[] = [];
        const code = await runLogin([], { env: effectiveEnv, out: (line) => process.stdout.write(line + "\n"), err: (line) => errors.push(line) });
        return code === 0 ? "" : errors.join("\n");
      };
      const meter = await loadCostMeter(effectiveEnv);
      return await interactiveMode(engine, reader, slashHost, login, open, meter.cost);
    }
    const text = args.print || (await readPipedInput());
    if (text.trim() === "") {
      process.stderr.write(t("cli.no_message") + "\n");
      return 2;
    }
    return await printMode(engine, text, process.stdout.isTTY === true);
  } catch (failure) {
    process.stderr.write(`${failure instanceof Error ? failure.message : String(failure)}\n`);
    return 1;
  } finally {
    reader?.close();
    await disableRemoteControl();
    await booted?.shutdown("session closed");
  }
}

process.exit(await main(process.argv.slice(2), processEnvironment()));

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
