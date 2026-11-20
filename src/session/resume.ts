// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Stan wczytanej rozmowy przy wznowieniu: klasa ogona łańcucha (przerwana wiadomość albo tura), wyniki
// zastępcze wywołań bez wyniku, zgody czekające w zakończonym procesie i treść tury kontynuacji.

import type { EnvSource } from "../config/index.ts";
import type { ContentBlockParam, MessageParam, ToolResultBlockParam } from "../sdk/types.ts";
import type { Interruption, LoadedTranscript, PendingPermission, PermissionRequestState as PermissionState } from "./types.ts";

type TailKind = "reply" | "unresolved_call" | "tool_result" | "task_notification" | "compact_summary";

/** Wpis rozmowy łańcucha w kształcie transkryptu; odczyt korzysta wyłącznie z tych pól. */
interface ResumeEntry {
  type: string;
  subtype?: string;
  origin?: { kind?: string };
  isCompactSummary?: boolean;
  forkedFrom?: unknown;
  message?: { content?: unknown };
}

interface ResumeState {
  interruption: Interruption;
  tail?: TailKind;
  stale: boolean;
  ageMinutes: number;
  continued: boolean;
}

interface ResumeInput {
  entries: readonly ResumeEntry[];
  pending: readonly PendingPermission[];
  /** Znacznik czasu ostatniego wpisu rozmowy w ms; `0`, gdy nieznany. */
  lastActivity: number;
  forked: boolean;
}

interface ResumeOptions {
  now: number;
  maxAgeMs: number;
  prompt: string;
  /** Zmienna `DANACO_ENGINE_RESUME_INTERRUPTED_TURN` albo flaga `--reply-on-resume`. */
  autoResume: boolean;
}

type PermissionEntry = { type: "permission-request"; state: PermissionState } & PendingPermission;

/** Stan wznowienia udostępniany hostom: klasa ogona, pytania o zgodę do wycofania i tytuł sesji. */
interface RestoredSession {
  state: ResumeState;
  withdrawn: readonly PendingPermission[];
  title: string;
  /** Ostatni zapisany tryb uprawnień to `plan`, a sesja nie jest rozwidleniem; host przywraca tryb bez flagi trybu. */
  planMode: boolean;
  /** Host uruchamia turę kontynuacji od razu; bez tego kontynuacja dołącza do pierwszej tury. */
  autoResume: boolean;
}

interface ResumePlan {
  state: ResumeState;
  placeholders: ToolResultBlockParam[];
  withdrawn: PendingPermission[];
  /** Treść dołączana na początku tury kontynuacji; `undefined`, gdy tura nie jest kontynuowana. */
  continuation: ContentBlockParam[] | undefined;
}

const APPROVAL_EXPIRED =
  "[Tool call not completed: an approval request expired with no answer, so the action awaiting approval did not run. Nobody refused it, so this is not the user's decision; ask again if it is still needed.]";
const CALL_INTERRUPTED =
  "[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown. Check whether it took effect before relying on it or running it again.]";
const NOT_IN_COPY =
  "[Tool call result not in this copy: this session was copied from another session before that session recorded this call's result. The call may have finished there, may still be running there, or may never have run. Check whether it took effect before relying on it or running it again.]";
const MINUTE_MS = 60_000;

function blocksOf(entry: ResumeEntry): Record<string, unknown>[] {
  const content = entry.message?.content;
  return Array.isArray(content) ? content.filter((block): block is Record<string, unknown> => typeof block === "object" && block !== null) : [];
}

function isConversation(entry: ResumeEntry): boolean {
  return entry.type === "user" || entry.type === "assistant";
}

/** Wywołania ostatniego wpisu `assistant` łańcucha bez wyniku w późniejszych wpisach; `copied` dla kopii z rozwidlenia. */
function unresolvedCalls(entries: readonly ResumeEntry[]): { id: string; copied: boolean }[] {
  const index = entries.findLastIndex((entry) => entry.type === "assistant");
  if (index === -1) return [];
  const answered = new Set(entries.slice(index + 1).flatMap((entry) => blocksOf(entry).filter((block) => block["type"] === "tool_result").map((block) => String(block["tool_use_id"]))));
  const assistant = entries[index];
  const calls = blocksOf(assistant ?? { type: "assistant" }).filter((block) => block["type"] === "tool_use" && !answered.has(String(block["id"])));
  return calls.map((block) => ({ id: String(block["id"]), copied: assistant?.forkedFrom !== undefined }));
}

interface TailClass {
  interruption: Interruption;
  tail?: TailKind;
}

function userTail(entry: ResumeEntry): TailClass {
  if (entry.isCompactSummary === true) return { interruption: "none", tail: "compact_summary" };
  if (blocksOf(entry).some((block) => block["type"] === "tool_result")) return { interruption: "interrupted_turn", tail: "tool_result" };
  if (entry.origin?.kind === "task-notification") return { interruption: "interrupted_turn", tail: "task_notification" };
  return { interruption: entry.origin?.kind === "auto-continuation" ? "interrupted_turn" : "interrupted_prompt" };
}

/** Klasa ogona łańcucha: wpis `turn_duration` po ostatnim wpisie rozmowy oznacza turę zakończoną. */
function classifyTail(entries: readonly ResumeEntry[]): TailClass {
  const index = entries.findLastIndex(isConversation);
  const last = entries[index];
  if (last === undefined) return { interruption: "none" };
  if (entries.slice(index + 1).some((entry) => entry.type === "system" && entry.subtype === "turn_duration")) return { interruption: "none" };
  if (last.type === "user") return userTail(last);
  if (!blocksOf(last).some((block) => block["type"] === "tool_use")) return { interruption: "none", tail: "reply" };
  return { interruption: "interrupted_turn", tail: "unresolved_call" };
}

function placeholderText(call: { id: string; copied: boolean }, input: ResumeInput, asked: ReadonlySet<string>): string {
  if (asked.has(call.id)) return APPROVAL_EXPIRED;
  return input.forked && call.copied ? NOT_IN_COPY : CALL_INTERRUPTED;
}

/** Wiek ogona ponad limit; nieznany znacznik czasu przy ustawionym limicie też oznacza turę nieaktualną. */
function isStale(lastActivity: number, options: ResumeOptions): boolean {
  return options.maxAgeMs > 0 && options.now - lastActivity >= options.maxAgeMs;
}

function continuationOf(interruption: Interruption, stale: boolean, prompt: string): ContentBlockParam[] | undefined {
  if (stale || interruption === "none") return undefined;
  return interruption === "interrupted_turn" ? [{ type: "text", text: prompt }] : [];
}

function planResume(input: ResumeInput, options: ResumeOptions): ResumePlan {
  const { interruption, tail } = classifyTail(input.entries);
  const ageMinutes = Math.max(0, Math.round((options.now - input.lastActivity) / MINUTE_MS));
  const asked = new Set(input.pending.map((item) => item.toolUseId));
  const calls = interruption === "none" ? [] : unresolvedCalls(input.entries);
  const placeholders: ToolResultBlockParam[] = calls.map((call) => ({ type: "tool_result", tool_use_id: call.id, content: placeholderText(call, input, asked), is_error: true }));
  const stale = interruption !== "none" && isStale(input.lastActivity, options);
  const continuation = continuationOf(interruption, stale, options.prompt);
  return {
    state: { interruption, ...(tail === undefined ? {} : { tail }), stale, ageMinutes, continued: continuation !== undefined },
    placeholders,
    withdrawn: [...input.pending],
    continuation,
  };
}

/** Wyniki zastępcze dołączają do ostatniej wiadomości `user` albo tworzą nową po wywołaniach modelu. */
function applyPlaceholders(history: MessageParam[], placeholders: readonly ToolResultBlockParam[]): void {
  if (placeholders.length === 0) return;
  const last = history.at(-1);
  if (last === undefined || last.role !== "user") {
    history.push({ role: "user", content: [...placeholders] });
    return;
  }
  const own: ContentBlockParam[] = typeof last.content === "string" ? [{ type: "text", text: last.content }] : last.content;
  last.content = [...own, ...placeholders];
}

type ResumedEntry = { type: "system"; subtype: "session_resumed" } & ResumeState;

function sessionResumedEntry(state: ResumeState): ResumedEntry {
  return { type: "system", subtype: "session_resumed", ...state };
}

function permissionEntry(pending: PendingPermission, state: PermissionState): PermissionEntry {
  return { type: "permission-request", requestId: pending.requestId, toolUseId: pending.toolUseId, tool: pending.tool, state };
}

/** Wpisy transkryptu zapisywane przez polecenia sesji: zgody, wznowienie, tytuł i tryb uprawnień. */
type SessionRecord =
  | PermissionEntry
  | ResumedEntry
  | { type: "custom-title"; customTitle: string; source: "user" | "branch" }
  | { type: "permission-mode"; permissionMode: string };

interface ResumeHost {
  history: MessageParam[];
  record(entry: ResumedEntry | PermissionEntry): void;
}

/**
 * Wznowienie wczytanej rozmowy: wyniki zastępcze w historii, wycofanie zgód zakończonego procesu i wpis
 * `session_resumed`. Zwraca stan dla hostów i treść tury kontynuacji.
 */
function resumeConversation(
  input: ResumeInput & { title: string; permissionMode: string | undefined },
  options: ResumeOptions,
  host: ResumeHost,
): { restored: RestoredSession; continuation: ContentBlockParam[] | undefined } {
  const plan = planResume(input, options);
  applyPlaceholders(host.history, plan.placeholders);
  for (const pending of plan.withdrawn) host.record(permissionEntry(pending, "withdrawn"));
  host.record(sessionResumedEntry(plan.state));
  const planMode = input.permissionMode === "plan" && !input.forked;
  const autoResume = options.autoResume && plan.continuation !== undefined;
  return { restored: { state: plan.state, withdrawn: plan.withdrawn, title: input.title, planMode, autoResume }, continuation: plan.continuation };
}

/** Dane wznowienia z wczytanego transkryptu; `forked` dla sesji otwartej rozwidleniem. */
function resumeInput(loaded: LoadedTranscript, forked: boolean): ResumeInput & { title: string; permissionMode: string | undefined } {
  return { entries: loaded.entries, pending: loaded.pendingPermissions, lastActivity: loaded.lastActivity, forked, title: loaded.title, permissionMode: loaded.permissionMode };
}

/** Model sesji: flaga `--model`, zmienna `DANACO_ENGINE_MODEL` w środowisku albo ustawieniach, wpis `model` transkryptu, wartość domyślna. */
function sessionModel(flag: string | undefined, env: EnvSource, restored: string | undefined, configured: string): string {
  if (flag !== undefined) return flag;
  const variable = env["DANACO_ENGINE_MODEL"];
  return variable !== undefined && variable.trim() !== "" ? configured : (restored ?? configured);
}

export {
  APPROVAL_EXPIRED,
  CALL_INTERRUPTED,
  NOT_IN_COPY,
  applyPlaceholders,
  classifyTail,
  permissionEntry,
  planResume,
  resumeConversation,
  resumeInput,
  sessionModel,
};
export type { PermissionEntry, RestoredSession, ResumeEntry, ResumeState, SessionRecord };
