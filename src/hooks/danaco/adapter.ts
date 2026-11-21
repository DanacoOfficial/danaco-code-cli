// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Adapter hooków Danaco przekłada wynik programu przeniesionego z serwera (kod wyjścia, JSON,
// tekst błędu) na rozstrzygnięcie dyspozytora. Dla każdego wpisu katalogu z przeniesionym
// programem tworzy handler z limitem czasu i wzorcem narzędzia; programy bez przeniesienia są
// wykazywane osobno.

import type { EnvSource } from "../../config/index.ts";
import { profileServer } from "../../config/profile.ts";
import type { Clock } from "../../shared/index.ts";
import type { HookRegistry } from "../registry.ts";
import type { HookAction, HookContext, HookDecision, HookHandler, HookRegistration } from "../types.ts";
import { secretsHook } from "./access/secrets-hook.ts";
import { permissionApproval } from "./access/permission-approval.ts";
import { hookPrograms } from "./catalog.ts";
import type { DanacoHookEntry } from "./catalog.ts";
import { languageHook } from "./session/language-hook.ts";
import { directoryChange } from "./session/directory-change.ts";
import { singleTest } from "./quality/single-test.ts";
import { sessionHook } from "./session/session-hook/hook.ts";
import type { SessionHookDeps } from "./session/session-hook/hook.ts";
import { hostSystem } from "./session/session-hook/system.ts";
import { codeDefectsMessages } from "./quality/code-defects/messages-source.ts";
import type { HookRun } from "./hook-run.ts";
import type { HookMessages } from "./messages.ts";
import { resolveDanacoHooks } from "./resolution.ts";
import { skippedEntries } from "./skipped.ts";
import type { HookState } from "./state.ts";
import { formerToolNames, isNativeToolName } from "../../permissions/native-names.ts";

/**
 * Zależności uruchomieniowe hooków Danaco: komunikaty, środowisko, zegar, konto procesu, nazwa
 * hosta, katalog roboczy, profil sesji, katalog sesji, katalog stanu hooków, obiekt stanu i
 * opcjonalnie własny katalog komunikatów wykrywacza wad kodowania.
 */
interface DanacoHookRuntime {
  messages: HookMessages;
  env: EnvSource;
  clock: Clock;
  account: string;
  hostName: string;
  workingDirectory: string;
  profile: string;
  sessionDirectory?: string;
  stateDirectory: string;
  state: HookState;
  defectMessages?: HookMessages;
  session?: Partial<Omit<SessionHookDeps, "messages" | "env" | "clock" | "state" | "cwd">>;
}

/** Port programu hooka: przyjmuje zdarzenie i wpis rejestracji, zwraca wynik uruchomienia. */
type DanacoPort = (event: unknown, entry: DanacoHookEntry, runtime: DanacoHookRuntime) => HookRun;

/**
 * Tożsamość serwera dla hooków: w profilu `server` serwer ustalony z `DANACO_KNOWN_SERVERS`, a w
 * pozostałych przypadkach nazwa hosta, która nie wyznacza żadnej ścieżki serwera.
 */
function serverIdentity(runtime: DanacoHookRuntime): string {
  return profileServer({ env: runtime.env, hostname: runtime.hostName }) ?? runtime.hostName;
}

/** Katalog komunikatów wykrywacza używany, gdy zależności nie podają własnego. */
let defaultDefectMessages: HookMessages | undefined;

/** Programy hooków przeniesionych z serwera i wbudowanych w Code CLI, według nazwy z katalogu. */
const PORTS: ReadonlyMap<string, DanacoPort> = new Map<string, DanacoPort>([
  [
    "dcc_session_hook",
    (event, entry, runtime) =>
      sessionHook(entry.argument ?? "", event, {
        nodeName: serverIdentity(runtime),
        system: hostSystem,
        ...runtime.session,
        messages: runtime.messages,
        env: runtime.env,
        clock: runtime.clock,
        state: runtime.state,
        cwd: runtime.workingDirectory,
      }),
  ],
  [
    "dcc_lang_policy_hook",
    (event, _entry, runtime) => {
      defaultDefectMessages ??= codeDefectsMessages();
      return languageHook(event, {
        messages: runtime.messages,
        env: runtime.env,
        stateDirectory: runtime.stateDirectory,
        defectReminder: (runtime.defectMessages ?? defaultDefectMessages).notice("code_defects.reminder", {}, false),
      });
    },
  ],
  ["dcc_secrets_policy_hook", (event, _entry, runtime) => secretsHook(event, runtime.messages, runtime.env)],
  [
    "dcc_permission_autogrant_hook",
    (event, _entry, runtime) =>
      permissionApproval(event, {
        messages: runtime.messages,
        env: runtime.env,
        profile: runtime.profile,
        state: runtime.state,
        clock: runtime.clock,
      }),
  ],
  [
    "dcc_session_cwd_change_hook",
    (event, _entry, runtime) =>
      directoryChange(event, {
        messages: runtime.messages,
        clock: runtime.clock,
        ...(runtime.sessionDirectory !== undefined ? { sessionDirectory: runtime.sessionDirectory } : {}),
      }),
  ],
  [
    "dcc_rules_single_test_hook",
    (event, entry, runtime) =>
      singleTest(event, entry.argument ?? "", {
        messages: runtime.messages,
        env: runtime.env,
        clock: runtime.clock,
        account: runtime.account,
        workingDirectory: runtime.workingDirectory,
        hostName: runtime.hostName,
      }),
  ],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Zwraca tekst, gdy wartość jest niepustym napisem; inaczej `undefined`. */
function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * Zwraca rozstrzygnięcie z nazwy decyzji uprawnienia (`allow`, `ask`, `deny`) albo `undefined`.
 */
function actionOf(value: unknown): HookAction | undefined {
  return value === "allow" || value === "ask" || value === "deny" ? value : undefined;
}

/**
 * Zwraca rozstrzygnięcie i powód z wyniku hooka. Kod wyjścia 2 blokuje z tekstem błędów jako
 * powodem; rozstrzygnięcie uprawnienia, rozstrzygnięcie zdarzenia zgody oraz `decision: "block"`
 * mają pierwszeństwo w tej kolejności.
 */
function verdictOf(run: HookRun): { action?: HookAction; reason?: string } {
  const output = run.output;
  if (run.exitCode === 2) return { action: "deny", reason: run.stderr ?? "" };
  if (output === undefined) return {};
  const specific = output.hookSpecificOutput;
  const permission = actionOf(specific?.permissionDecision);
  if (permission !== undefined) {
    const reason = textOf(specific?.permissionDecisionReason);
    return reason === undefined ? { action: permission } : { action: permission, reason };
  }
  const granted = isRecord(specific?.["decision"]) ? actionOf(specific["decision"]["behavior"]) : undefined;
  if (granted !== undefined) {
    const message = isRecord(specific?.["decision"]) ? textOf(specific["decision"]["message"]) : undefined;
    return message === undefined ? { action: granted } : { action: granted, reason: message };
  }
  if (output["decision"] === "block") {
    const reason = textOf(output.reason);
    return reason === undefined ? { action: "deny" } : { action: "deny", reason };
  }
  return {};
}

/**
 * Przekłada wynik hooka na rozstrzygnięcie dyspozytora. Treść `additionalContext` trafia do
 * kontekstu modelu, `systemMessage` i tekst błędów przy kodzie 0 do komunikatów dla operatora.
 * Wynik bez żadnej treści daje `undefined`.
 */
function decisionFromRun(run: HookRun): HookDecision | undefined {
  const decision: HookDecision = { ...verdictOf(run) };
  const output = run.output;
  const context = textOf(output?.hookSpecificOutput?.additionalContext) ?? textOf(output?.additionalContext);
  if (context !== undefined) decision.context = context;
  const notice = textOf(output?.systemMessage) ?? (run.exitCode === 0 ? textOf(run.stderr) : undefined);
  if (notice !== undefined) decision.notice = notice;
  if (run.variables !== undefined) decision.variables = run.variables;
  const title = textOf(output?.hookSpecificOutput?.["sessionTitle"]);
  if (title !== undefined) decision.title = title;
  return Object.keys(decision).length === 0 ? undefined : decision;
}

/**
 * Czy wzorzec narzędzia z katalogu obejmuje narzędzie: wzorzec pusty, `*` i brak wzorca obejmują
 * wszystkie, a w pozostałych przypadkach wyrażenie regularne musi pasować do nazwy narzędzia albo do
 * nazwy, pod którą narzędzie natywne występuje na serwerze MCP Danaco (tabela zmian nazw).
 */
function matcherCovers(matcher: string | null, tool: unknown): boolean {
  if (matcher === null || matcher === "" || matcher === "*") return true;
  if (typeof tool !== "string") return false;
  const pattern = new RegExp(matcher);
  return pattern.test(tool) || (isNativeToolName(tool) && formerToolNames(tool).some((name) => pattern.test(name)));
}

/** Dopisuje nazwę zdarzenia do ładunku, gdy ładunek jest obiektem bez tej nazwy. */
function withEventName(payload: unknown, event: string): unknown {
  if (!isRecord(payload) || typeof payload["hook_event_name"] === "string") return payload;
  return { ...payload, hook_event_name: event };
}

function grantPayload(payload: unknown, run: HookRun): Record<string, unknown> | undefined {
  const decision = run.output?.hookSpecificOutput?.["decision"];
  if (!isRecord(payload) || !isRecord(decision) || decision["behavior"] !== "allow") return undefined;
  const input = decision["updatedInput"];
  const updates = decision["updatedPermissions"];
  if (!isRecord(input) && !Array.isArray(updates)) return undefined;
  return {
    ...payload,
    ...(isRecord(input) ? { tool_input: input } : {}),
    ...(Array.isArray(updates) ? { updated_permissions: updates } : {}),
  };
}

function handlerFor(entry: DanacoHookEntry, port: DanacoPort, runtime: DanacoHookRuntime): HookHandler {
  const argument = entry.argument === undefined ? "" : ":" + entry.argument;
  return {
    name: entry.program + argument,
    isCore: true,
    budgetMs: entry.timeoutMs,
    run(payload: unknown, context: HookContext): HookDecision | undefined {
      const tool = isRecord(payload) ? payload["tool_name"] : undefined;
      if (!matcherCovers(entry.matcher, tool)) return undefined;
      const result = port(withEventName(payload, context.target), entry, runtime);
      const decision = decisionFromRun(result);
      const granted = context.target === "PermissionRequest" ? grantPayload(payload, result) : undefined;
      return decision !== undefined && granted !== undefined ? { ...decision, mutatedInput: granted } : decision;
    },
  };
}

/**
 * Zwraca rejestracje handlerów dla wpisów katalogu z przeniesionym programem i dla hooków
 * wbudowanych w Code CLI, po rozwinięciu aliasów, usunięciu powtórzeń i pominięciu programów
 * wskazanych przez operatora. Porty dodatkowe (na przykład guardy i tryby pracy z innych sektorów)
 * uzupełniają porty tego modułu.
 */
function danacoHookRegistrations(
  runtime: DanacoHookRuntime,
  extraPorts: ReadonlyMap<string, DanacoPort> = new Map(),
): HookRegistration[] {
  const registrations: HookRegistration[] = [];
  const skipped = skippedEntries(runtime.env);
  const entries = resolveDanacoHooks(skipped);
  for (const entry of entries) {
    const port = extraPorts.get(entry.program) ?? PORTS.get(entry.program);
    if (port !== undefined) registrations.push({ target: entry.event, handler: handlerFor(entry, port, runtime) });
  }
  return registrations;
}

function registerDanacoHooks(
  registry: HookRegistry,
  runtime: DanacoHookRuntime,
  extraPorts: ReadonlyMap<string, DanacoPort> = new Map(),
): () => void {
  const forgets = danacoHookRegistrations(runtime, extraPorts).map((item) =>
    registry.register(item.target, item.handler),
  );
  return () => {
    for (const forget of forgets) forget();
  };
}

function portedPrograms(): string[] {
  return hookPrograms().filter((program) => PORTS.has(program));
}

function unportedPrograms(): string[] {
  return hookPrograms().filter((program) => !PORTS.has(program));
}

export {
  decisionFromRun,
  matcherCovers,
  danacoHookRegistrations,
  registerDanacoHooks,
  portedPrograms,
  unportedPrograms,
};
export type { DanacoHookRuntime, DanacoPort };
