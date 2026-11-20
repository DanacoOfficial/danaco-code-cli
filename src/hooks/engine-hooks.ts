// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: hooki pętli Code CLI (sektor hooków Danaco Code).
// Odpowiedzialność: moduł udostępnia hooki pętli Code CLI uruchamiane na starcie sesji oraz przy
//   każdej wiadomości operatora (z tekstami dołączanymi do wiadomości), przed i po każdym wywołaniu
//   narzędzia (odmowa, pytanie, teksty dołączane do wyniku) oraz przed pytaniem o zgodę. Rejestrację
//   hooków warstwy Danaco wykonuje adapter katalogu, a wartość `off` grupy konfiguracji HOOK wyłącza
//   całą warstwę.
// Zależności: konfiguracja grup i źródło zmiennych środowiskowych, zegar systemowy, typy bloków
//   treści, klucze oraz aktualizacje uprawnień, adapter i źródło komunikatów warstwy Danaco, stan
//   hooków, dyspozytor łańcucha, rejestr handlerów oraz kontrakty celów i wyniku.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { hostname, userInfo } from "node:os";
import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import type { ContentBlockParam } from "../sdk/types.ts";
import { PERMISSION } from "../permissions/keys.ts";
import { formatWireUpdate, parseWireUpdates } from "../permissions/updates.ts";
import type { PermissionHookPort } from "../permissions/types.ts";
import { enabled } from "./danaco/control-base.ts";
import { registerDanacoHooks } from "./danaco/adapter.ts";
import type { DanacoHookRuntime, DanacoPort } from "./danaco/adapter.ts";
import { danacoMessages } from "./danaco/messages-source.ts";
import { HookState, hooksStateDirectory } from "./danaco/state.ts";
import { dispatch } from "./dispatcher.ts";
import { HOOK } from "./keys.ts";
import { HookRegistry } from "./registry.ts";
import type { DispatchResult, HookTarget } from "./types.ts";

/** Wywołanie narzędzia w pętli: identyfikator, nazwa i wejście. */
interface HookedCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** Wynik narzędzia w postaci odsyłanej modelowi. */
interface HookedOutcome {
  content: string;
  isError: boolean;
}

/** Wynik zadania w tle narzędzia natywnego doręczony po potwierdzeniu przyjęcia. */
interface HookedDelivery {
  workId: string;
  tool: string;
  text: string;
  isError: boolean;
  input?: Record<string, unknown>;
}

/** Funkcja wykonująca narzędzie w pętli. */
type ExecuteFn = (call: HookedCall, signal: AbortSignal) => Promise<HookedOutcome>;

/** Prośba o zgodę na narzędzie: nazwa, wejście i sugestie uprawnień w postaci protokołu. */
interface HookedPermissionRequest {
  tool: string;
  input: Record<string, unknown>;
  suggestions?: Record<string, unknown>[];
}

/** Zgoda albo odmowa hooka z powodem; zgoda może nieść zmienione wejście i aktualizacje w postaci protokołu. */
interface HookedPermissionDecision {
  behavior: "allow" | "deny";
  reason: string;
  updatedInput?: Record<string, unknown>;
  updatedPermissions?: unknown[];
}

/**
 * Odpowiedzi warstwy prezentacji: `confirm` pyta operatora o wywołanie, dla którego hook zażądał
 * decyzji (bez niego wywołanie jest odrzucane), a `notify` pokazuje komunikat dla operatora.
 */
interface HookCallbacks {
  confirm?(call: HookedCall, reason: string): Promise<boolean>;
  notify?(text: string): void;
  title?(text: string): void;
}

/**
 * Wynik wiadomości operatora: treść do historii albo powód zablokowania wiadomości przez hook.
 */
type PromptOutcome = { blocked: false; content: string | ContentBlockParam[] } | { blocked: true; reason: string };

/**
 * Ustawienia hooków Code CLI: środowisko i katalog roboczy oraz opcjonalnie zegar, konto procesu,
 * nazwa hosta, profil sesji, katalog konfiguracji konta (miejsce stanu hooków, domyślnie katalog
 * sesji) i porty programów z innych sektorów.
 */
interface EngineHookOptions {
  env: EnvSource;
  cwd: string;
  clock?: Clock;
  account?: string;
  hostName?: string;
  profile?: string;
  configurationDirectory?: string;
  extraPorts?: ReadonlyMap<string, DanacoPort>;
  session?: DanacoHookRuntime["session"];
  transcriptPath?: () => string | undefined;
}

/**
 * Hooki Code CLI. `bind` przypina sesję i rejestruje hooki Danaco; przed nim wszystkie metody
 * działają tak, jakby hooków nie było.
 */
/** Źródło zdarzenia `SessionStart`: nowa sesja, wznowienie albo nowa sesja po `/clear`. */
type SessionStartSource = "startup" | "resume" | "clear";

interface EngineHooks {
  registry: HookRegistry;
  /** Kolejne wiązanie innej sesji (wznowienie, `/clear`) przepina identyfikator i zdarzenie `SessionStart` bez ponownej rejestracji hooków. */
  bind(session: { id: string; dir: string }, source?: SessionStartSource): void;
  run(target: HookTarget, payload: Record<string, unknown>, signal: AbortSignal): Promise<DispatchResult>;
  prompt(text: string, signal: AbortSignal, callbacks?: HookCallbacks): Promise<PromptOutcome>;
  wrapExecute(execute: ExecuteFn, callbacks?: HookCallbacks): ExecuteFn;
  delivered(delivery: HookedDelivery, signal: AbortSignal, callbacks?: HookCallbacks): Promise<string[]>;
  permissionRequest(request: HookedPermissionRequest, signal?: AbortSignal): Promise<HookedPermissionDecision | undefined>;
  variables(): Record<string, string>;
  attachTranscript(path: string): void;
}

/** Czy wartość jest zwykłym obiektem (nie tablicą i nie wartością pustą). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Opakowuje tekst hooka znacznikiem przypomnienia systemowego, jak przy kontekście z hooków. */
function reminder(text: string): string {
  return "<system-reminder>\n" + text + "\n</system-reminder>";
}

// Dane sesji dla hooka pochodzą ze zmiennych środowiska Code CLI; numery procesów są własne, bo Code CLI
// jest procesem klienta.
function sessionDefaults(env: EnvSource): DanacoHookRuntime["session"] {
  return {
    clientPid: process.pid,
    parentPid: process.ppid,
    forkFlagParent: "",
    subagent: env["DANACO_SUBAGENT"] === "1",
    skip: env["DANACO_SESSION_SKIP"] === "1",
    ...(env["HOME"] ? { home: env["HOME"] } : {}),
    ...(env["DANACO_PARENT_SESSION"] ? { parentSession: env["DANACO_PARENT_SESSION"] } : {}),
    ...(env["DANACO_PROJECT_HOME"] ? { projectHome: env["DANACO_PROJECT_HOME"] } : {}),
    ...(env["DANACO_SESSION_ROLE"] ? { role: env["DANACO_SESSION_ROLE"] } : {}),
    ...(env["DANACO_SESSION_TITLE"] ? { startupTitle: env["DANACO_SESSION_TITLE"] } : {}),
  };
}

/** Wynik łańcucha bez hooków: brak sprzeciwu, wejście bez zmian i brak tekstów. */
function emptyResult(payload: unknown): DispatchResult {
  return { action: "allow", input: payload, views: [], contexts: [], notices: [], explicit: false };
}

/** Zgoda hooka ze zmienionym wejściem i aktualizacjami uprawnień odczytanymi z końcowego ładunku łańcucha. */
function grantedBy(result: DispatchResult, request: HookedPermissionRequest): HookedPermissionDecision {
  const carried = isRecord(result.input) ? result.input : {};
  const input = carried["tool_input"];
  const updates = carried["updated_permissions"];
  return {
    behavior: "allow",
    reason: result.reason ?? "Granted by a hook.",
    ...(isRecord(input) && input !== request.input ? { updatedInput: input } : {}),
    ...(Array.isArray(updates) ? { updatedPermissions: updates } : {}),
  };
}

/**
 * Port hooka zgody dla bramki uprawnień: sugestie idą do hooka w postaci protokołu, a aktualizacje
 * wracają po rozbiorze; aktualizacje o błędnym zapisie unieważniają zgodę hooka.
 */
function permissionHookPort(hooks: Pick<EngineHooks, "permissionRequest">, env: EnvSource): PermissionHookPort {
  const limit = readGroup(PERMISSION, env).UPDATE_MAX_ITEMS;
  return async (request, signal, suggestions) => {
    const offered = (suggestions ?? []).map(formatWireUpdate);
    const asked = { tool: request.tool, input: isRecord(request.input) ? request.input : {}, ...(offered.length > 0 ? { suggestions: offered } : {}) };
    const hooked = await hooks.permissionRequest(asked, signal);
    if (hooked === undefined) return undefined;
    if (hooked.behavior === "deny") return { behavior: "deny", reason: hooked.reason };
    const updates = parseWireUpdates(hooked.updatedPermissions ?? [], limit);
    if (!updates.ok) return undefined;
    return {
      behavior: "allow",
      reason: hooked.reason,
      ...(hooked.updatedInput !== undefined ? { updatedInput: hooked.updatedInput } : {}),
      ...(updates.value.length > 0 ? { updatedPermissions: updates.value } : {}),
    };
  };
}

function createEngineHooks(options: EngineHookOptions): EngineHooks {
  const registry = new HookRegistry();
  const clock = options.clock ?? systemClock;
  const active = enabled(HOOK, options.env);
  const hardKill = readGroup(HOOK, options.env).HARD_KILL_ON_BUDGET;
  let session: { id: string; dir: string } | undefined;
  let started = false;
  let startSource: SessionStartSource = "startup";
  const variables: Record<string, string> = {};
  let transcript: string | undefined;

  const run = async (target: HookTarget, payload: Record<string, unknown>, signal: AbortSignal): Promise<DispatchResult> => {
    if (session === undefined || !active) return emptyResult(payload);
    const source = options.transcriptPath?.() ?? transcript;
    const base = source ? { transcript_path: source } : {};
    const body = { session_id: session.id, cwd: options.cwd, hook_event_name: target, ...base, ...payload };
    const result = await dispatch(registry.handlersFor(target), body, { target, sessionId: session.id, signal, clock, hardKillOnBudget: hardKill });
    for (const [name, value] of Object.entries(result.variables ?? {})) {
      if (value === null) delete variables[name];
      else variables[name] = value;
    }
    return result;
  };

  const tell = (result: DispatchResult, callbacks: HookCallbacks | undefined): void => {
    for (const notice of result.notices) callbacks?.notify?.(notice);
    if (result.title !== undefined) callbacks?.title?.(result.title);
  };

  return {
    registry,
    bind(bound, source = "startup") {
      if (session !== undefined) {
        if (session.id === bound.id) return;
        session = bound;
        started = false;
        startSource = source;
        return;
      }
      session = bound;
      startSource = source;
      if (!active) return;
      const stateDirectory = hooksStateDirectory(options.env, options.configurationDirectory ?? bound.dir);
      const runtime: DanacoHookRuntime = {
        messages: danacoMessages(),
        env: options.env,
        clock,
        account: options.account ?? userInfo().username,
        hostName: options.hostName ?? hostname(),
        workingDirectory: options.cwd,
        profile: options.profile ?? "",
        sessionDirectory: bound.dir,
        stateDirectory,
        state: new HookState(stateDirectory),
        session: { ...sessionDefaults(options.env), ...(options.configurationDirectory ? { configurationDirectory: options.configurationDirectory } : {}), ...options.session },
      };
      registerDanacoHooks(registry, runtime, options.extraPorts);
    },
    run,
    async prompt(text, signal, callbacks) {
      const contexts: string[] = [];
      if (!started) {
        started = true;
        const start = await run("SessionStart", { source: startSource }, signal);
        tell(start, callbacks);
        contexts.push(...start.contexts);
      }
      const submitted = await run("UserPromptSubmit", { prompt: text }, signal);
      tell(submitted, callbacks);
      if (submitted.action === "deny") return { blocked: true, reason: submitted.reason ?? "The message was blocked by a hook." };
      contexts.push(...submitted.contexts);
      if (contexts.length === 0) return { blocked: false, content: text };
      return { blocked: false, content: [...contexts.map((context) => ({ type: "text" as const, text: reminder(context) })), { type: "text", text }] };
    },
    wrapExecute(execute, callbacks) {
      return async (call, signal) => {
        const base = { tool_name: call.name, tool_use_id: call.id };
        const before = await run("PreToolUse", { ...base, tool_input: call.input }, signal);
        tell(before, callbacks);
        if (before.action === "deny") return { content: before.reason ?? "The tool call was denied by a hook.", isError: true };
        if (before.action === "ask") {
          const reason = before.reason ?? "";
          const approved = callbacks?.confirm ? await callbacks.confirm(call, reason) : false;
          if (!approved) return { content: reason || "The tool call needs a decision of the operator and was not approved.", isError: true };
        }
        const mutated = isRecord(before.input) ? before.input["tool_input"] : undefined;
        const input = isRecord(mutated) ? mutated : call.input;
        const outcome = await execute(input === call.input ? call : { ...call, input }, signal);
        const after = outcome.isError
          ? await run("PostToolUseFailure", { ...base, tool_input: input, error: outcome.content, is_interrupt: signal.aborted }, signal)
          : await run("PostToolUse", { ...base, tool_input: input, tool_response: outcome.content }, signal);
        tell(after, callbacks);
        const extra = [...before.contexts, ...after.contexts];
        if (after.action === "deny" && after.reason) extra.push(after.reason);
        if (extra.length === 0) return outcome;
        return { content: [outcome.content, ...extra.map(reminder)].join("\n\n"), isError: outcome.isError };
      };
    },
    async delivered(delivery, signal, callbacks) {
      const base = { tool_name: delivery.tool, tool_use_id: delivery.workId, work_id: delivery.workId, tool_input: delivery.input ?? {} };
      const after = delivery.isError
        ? await run("PostToolUseFailure", { ...base, error: delivery.text, is_interrupt: signal.aborted }, signal)
        : await run("PostToolUse", { ...base, tool_response: delivery.text }, signal);
      tell(after, callbacks);
      return after.action === "deny" && after.reason ? [...after.contexts, after.reason] : after.contexts;
    },
    variables() {
      return { ...variables };
    },
    attachTranscript(path) {
      transcript = path;
    },
    async permissionRequest(request, signal) {
      const suggested = request.suggestions !== undefined && request.suggestions.length > 0 ? { permission_suggestions: request.suggestions } : {};
      const payload = { tool_name: request.tool, tool_input: request.input, ...suggested };
      const result = await run("PermissionRequest", payload, signal ?? new AbortController().signal);
      if (!result.explicit) return undefined;
      if (result.action === "allow") return grantedBy(result, request);
      if (result.action === "deny") return { behavior: "deny", reason: result.reason ?? "Denied by a hook." };
      return undefined;
    },
  };
}

export { createEngineHooks, permissionHookPort };
export type {
  EngineHookOptions,
  EngineHooks,
  ExecuteFn,
  HookCallbacks,
  HookedCall,
  HookedDelivery,
  HookedOutcome,
  HookedPermissionDecision,
  HookedPermissionRequest,
  PromptOutcome,
  SessionStartSource,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
