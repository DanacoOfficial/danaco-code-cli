// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/compact-run.ts
// Responsibility:   moduł wykonuje jeden przebieg kompakcji według pierwowzoru, obejmujący hook PreCompact, żądanie streszczenia ze wspólnym prefiksem tury oraz powrotem do żądania samodzielnego, ponowienia po odpowiedzi `prompt is too long`, walidację bloku `<summary>`, przywrócenie ostatnio czytanych plików, hooki SessionStart i PostCompact oraz granicę `compact_boundary`. Punkt rozszerzenia `session.compact` może zastąpić wbudowaną kompakcję.
// Dependencies:     moduł korzysta z node:crypto, node:fs i node:path, warstw core, hooks, shared i sdk oraz modułów compact-prompt i loop.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { compactBoundary, dropOldestRounds, messageTokens, promptTooLongGap } from "../core/compaction.ts";
import type { CompactBoundary, CompactTrigger, PreservedSegment } from "../core/compaction.ts";
import type { CoreConfig } from "../core/keys.ts";
import type { DispatchResult, HookTarget } from "../hooks/types.ts";
import { DanacoError } from "@danaco-code-cli/shared/index.ts";
import type { ContentBlockParam, MessageCreateParams, MessageParam, Usage } from "@danaco-code-cli/sdk/types.ts";
import { BLOCKED_BY_HOOK, CONVERSATION_TOO_LONG, NO_SUMMARY_BLOCK, NO_SUMMARY_TEXT, TRUNCATION_MARKER, hasSummaryBlock, summaryMessageText } from "./compact-prompt.ts";
import { drainRequest, isPromptTooLongError, replyText } from "./loop.ts";
import type { PrepareHint, RequestBase } from "./loop.ts";

/** To przyczyna nieudanej kompakcji zgodna z pierwowzorem (`tengu_compact_failed`). */
type CompactFailureReason = "prompt_too_long" | "no_summary" | "no_summary_block" | "api_error" | "hook_blocked" | "not_enough_messages" | "disabled";

/** Nieudana kompakcja z przyczyną pierwowzoru (`tengu_compact_failed`); historia pozostaje bez zmian. */
class CompactFailure extends DanacoError {
  readonly reason: CompactFailureReason;
  constructor(reason: CompactFailureReason, message: string) {
    super("ERR_COMPACT_FAILED", message);
    this.name = "CompactFailure";
    this.reason = reason;
  }
}

/** Stare pozycje [from, to) wiadomości zachowanych trafiają w nowej historii od pozycji `at`. */
interface KeptRange {
  from: number;
  to: number;
  at: number;
}

/** To żądanie streszczenia ze wspólnym prefiksem tury albo, po błędzie lub odpowiedzi bez tekstu, samodzielne. */
interface SummaryRequest {
  mode: "shared" | "fallback";
  reason?: "no_text_response" | "error";
}

/**
 * To wynik kompakcji dla transkryptu, cache i narzędzi. `summary` i `request` nie występują, gdy
 * historię zastąpił hook; wtedy `kept` zawiera wiadomości podane przez hook.
 */
interface CompactionOutcome {
  boundary: CompactBoundary;
  summary: MessageParam | undefined;
  kept: readonly MessageParam[];
  attachments: readonly ContentBlockParam[];
  trigger: CompactTrigger;
  preTokens: number;
  postTokens: number;
  usage: Usage | undefined;
  ptlAttempts: number;
  replacedByHook: boolean;
  keptRange: KeptRange | undefined;
  request?: SummaryRequest;
}

/** To wynik przebiegu kompakcji: rozstrzygnięcie kompakcji oraz nowa historia rozmowy. */
interface CompactRun {
  outcome: CompactionOutcome;
  history: MessageParam[];
}

/** To port uruchamiania hooków kompakcji dla wskazanego celu oraz ładunku. */
interface HookPort {
  run(target: HookTarget, payload: Record<string, unknown>, signal: AbortSignal): Promise<DispatchResult>;
}

/** To zależności przebiegu: hooki, dziennik sesji, komunikaty dla Operatora, konfiguracja i pliki pamięci. */
interface CompactPorts {
  hooks: HookPort;
  journal(type: string, payload: Record<string, unknown>): void;
  notify(text: string): void;
  now(): number;
  cwd: string;
  config: CoreConfig;
  maxTokens: number;
  promptBody: string;
  excluded(path: string): boolean;
  /** To narzędzia z doręczoną definicją przed kompakcją (`preCompactDiscoveredTools` pierwowzoru). */
  discoveredTools(): readonly string[];
}

/** To kontekst przebiegu kompakcji: zależności, żądanie bazowe, sygnał przerwania oraz czas rozpoczęcia. */
interface RunContext {
  ports: CompactPorts;
  base: RequestBase;
  signal: AbortSignal;
  started: number;
}

/**
 * Plan przebiegu: `history` to historia przed kompakcją, `summarized` to wiadomości wysyłane do
 * streszczenia, a `before` i `after` to wiadomości zachowane przed i po streszczeniu.
 */
interface CompactPlan {
  trigger: CompactTrigger;
  instructions: string | undefined;
  prompt(instructions: string | undefined): string;
  history: readonly MessageParam[];
  summarized: MessageParam[];
  before: MessageParam[];
  after: MessageParam[];
  resume: boolean;
  preTokens: number;
  keptRange: KeptRange | undefined;
  precomputed?: boolean;
}

/** To odpowiedź streszczenia: treść, zużycie, liczba ponowień oraz tryb żądania. */
interface SummaryReply {
  text: string;
  usage: Usage | undefined;
  ptlAttempts: number;
  request: SummaryRequest;
}

/** To limit długości wyjścia hooka PreCompact w znakach (`PBe`). */
const HOOK_OUTPUT_LIMIT = 10000;
const READ_TOOLS: readonly string[] = ["Read"];
const CHARS_PER_TOKEN = 4;
const TRUNCATED: MessageParam = { role: "user", content: TRUNCATION_MARKER };

function reminder(text: string): string {
  return "<system-reminder>\n" + text + "\n</system-reminder>";
}

const COMPACT_SOURCE = "compact";

/** Zużycie i plan cache każdej odpowiedzi streszczenia przechodzą przez `settle` jak odpowiedź tury. */
async function drain(context: RunContext, params: MessageCreateParams, hint: PrepareHint): Promise<{ text: string; usage: Usage }> {
  const message = await drainRequest(context.base, params, hint, context.signal);
  return { text: replyText(message), usage: message.usage };
}

/**
 * Żądanie ze wspólnym prefiksem tury (model, system, narzędzia i historia) z cofniętym zapisem cache;
 * błąd albo odpowiedź bez tekstu daje żądanie samodzielne bez narzędzi.
 */
async function sharedSummary(context: RunContext, messages: MessageParam[], prompt: string): Promise<{ text: string; usage: Usage; request: SummaryRequest }> {
  const { base, ports } = context;
  const params: MessageCreateParams = { model: base.model, max_tokens: ports.maxTokens, system: base.system, messages: [...messages, { role: "user", content: prompt }] };
  if (base.tools.length > 0) params.tools = base.tools;
  let reason: "no_text_response" | "error" = "no_text_response";
  try {
    const reply = await drain(context, params, { querySource: COMPACT_SOURCE, skipCacheWrite: true });
    if (reply.text !== "") return { ...reply, request: { mode: "shared" } };
  } catch (failure) {
    if (context.signal.aborted) throw failure;
    reason = "error";
  }
  const { tools: _tools, ...standalone } = params;
  return { ...(await drain(context, standalone, { querySource: COMPACT_SOURCE })), request: { mode: "fallback", reason } };
}

/** Błąd inny niż przerwanie i `prompt is too long` kończy przebieg przyczyną `api_error`. */
function requestFailure(context: RunContext, failure: unknown): unknown {
  if (context.signal.aborted || failure instanceof CompactFailure) return failure;
  return new CompactFailure("api_error", failure instanceof Error ? failure.message : String(failure));
}

/** To pętla ponowień po `prompt is too long`: odcięcie najstarszych grup rund według luki z treści błędu. */
async function requestSummary(context: RunContext, messages: MessageParam[], prompt: string): Promise<SummaryReply> {
  let current = messages;
  let attempts = 0;
  for (;;) {
    try {
      const reply = await sharedSummary(context, current, prompt);
      return { ...reply, ptlAttempts: attempts };
    } catch (failure) {
      if (!isPromptTooLongError(failure) || context.signal.aborted) throw requestFailure(context, failure);
      attempts += 1;
      const gap = promptTooLongGap(failure instanceof Error ? failure.message : "");
      const next = attempts <= context.ports.config.compactPtlRetries ? dropOldestRounds(current, gap, TRUNCATED) : null;
      if (next === null) throw new CompactFailure("prompt_too_long", CONVERSATION_TOO_LONG);
      context.ports.journal("context.compact.ptl_retry", { attempt: attempts, droppedMessages: current.length - next.length, remainingMessages: next.length });
      current = next;
    }
  }
}

function cutHookOutput(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= HOOK_OUTPUT_LIMIT) return trimmed;
  return `${trimmed.slice(0, HOOK_OUTPUT_LIMIT)}\n\n[PreCompact hook output cut: ${trimmed.length} characters is over the ${HOOK_OUTPUT_LIMIT}-character limit]`;
}

function joinInstructions(first: string | undefined, second: string | undefined): string | undefined {
  if (!second) return first || undefined;
  if (!first) return second;
  return `${first}\n\n${second}`;
}

/** Hook PreCompact: konteksty udanych hooków dochodzą do instrukcji, odmowa kończy przebieg. */
async function preCompact(context: RunContext, plan: CompactPlan): Promise<string | undefined> {
  const result = await context.ports.hooks.run("PreCompact", { trigger: plan.trigger, custom_instructions: plan.instructions ?? null }, context.signal);
  for (const notice of result.notices) context.ports.notify(notice);
  if (result.action === "deny") throw new CompactFailure("hook_blocked", `${BLOCKED_BY_HOOK}: ${result.reason ?? "denied"}`);
  const added = result.contexts.map(cutHookOutput).filter((text) => text !== "");
  return joinInstructions(plan.instructions, added.length > 0 ? added.join("\n\n") : undefined);
}

function stringsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function inputPaths(input: Record<string, unknown>): string[] {
  const targets = Array.isArray(input["targets"]) ? (input["targets"] as unknown[]) : [];
  const nested = targets.flatMap((target) => (typeof target === "object" && target !== null ? stringsOf((target as Record<string, unknown>)["file_path"]) : []));
  return [...stringsOf(input["file_path"]), ...stringsOf(input["path"]), ...stringsOf(input["paths"]), ...nested];
}

/** To ścieżki odczytane narzędziami odczytu, od najnowszej, bez powtórzeń. */
function readPaths(messages: readonly MessageParam[], cwd: string): string[] {
  const seen = new Set<string>();
  for (let index = messages.length - 1; index >= 0; index--) {
    const content = messages[index]!.content;
    if (typeof content === "string") continue;
    for (const block of [...content].reverse()) {
      if (block.type !== "tool_use" || !READ_TOOLS.includes(block.name)) continue;
      for (const path of inputPaths(block.input)) seen.add(isAbsolute(path) ? path : resolve(cwd, path));
    }
  }
  return [...seen];
}

/** To nazwa pliku w nocie pierwowzoru (`vu`): znaki `<` i `>` jako encje. */
function escapedPath(path: string): string {
  return path.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** Plik ponad limit tokenu wraca jako nota `compact_file_reference` zamiast obciętej treści, jak w pierwowzorze. */
async function restoredFile(path: string, limitTokens: number): Promise<string | undefined> {
  const text = await readFile(path, "utf8").catch(() => undefined);
  if (text === undefined) return undefined;
  if (text.length > limitTokens * CHARS_PER_TOKEN) {
    return reminder(`Note: ${escapedPath(path)} was read before the last conversation was summarized, but the contents are too large to include. Use ${READ_TOOLS[0]} tool if you need to access it.`);
  }
  return reminder(`Called the Read tool with the following input: ${JSON.stringify({ file_path: path })}\nResult of calling the Read tool:\n${text}`);
}

/** To nazwy narzędzi wywołanych w wiadomościach, bez powtórzeń i posortowane (`Cee` pierwowzoru). */
function toolNamesUsed(messages: readonly MessageParam[]): string[] {
  const names = new Set<string>();
  for (const message of messages) {
    if (typeof message.content === "string") continue;
    for (const block of message.content) if (block.type === "tool_use") names.add(block.name);
  }
  return [...names].sort();
}

/**
 * To do `compactRestoreFiles` ostatnio czytanych plików z bieżącą treścią z dysku, każdy do limitu
 * tokenów, razem do limitu łącznego; bez plików widocznych w wiadomościach zachowanych oraz plików
 * instrukcji i pamięci.
 */
async function restoreFiles(context: RunContext, plan: CompactPlan): Promise<ContentBlockParam[]> {
  const { config, cwd } = context.ports;
  const visible = new Set(readPaths([...plan.before, ...plan.after], cwd));
  const candidates = readPaths(plan.history, cwd)
    .filter((path) => !visible.has(path) && !context.ports.excluded(path))
    .slice(0, config.compactRestoreFiles);
  const texts = await Promise.all(candidates.map((path) => restoredFile(path, config.compactRestoreFileTokens)));
  const blocks: ContentBlockParam[] = [];
  let total = 0;
  for (const text of texts) {
    if (text === undefined) continue;
    const tokens = messageTokens({ role: "user", content: text });
    if (total + tokens > config.compactRestoreTotalTokens) continue;
    total += tokens;
    blocks.push({ type: "text", text });
  }
  return blocks;
}

/** Uruchamia hook SessionStart po kompakcji i zwraca jego konteksty jako bloki przypomnienia. */
async function sessionStart(context: RunContext): Promise<ContentBlockParam[]> {
  const result = await context.ports.hooks.run("SessionStart", { source: "compact" }, context.signal);
  for (const notice of result.notices) context.ports.notify(notice);
  return result.contexts.map((text) => ({ type: "text", text: reminder(text) }));
}

/** Uruchamia hook PostCompact ze streszczeniem oraz przekazuje jego powiadomienia Operatorowi. */
async function postCompact(context: RunContext, trigger: CompactTrigger, summary: string): Promise<void> {
  const result = await context.ports.hooks.run("PostCompact", { trigger, compact_summary: summary }, context.signal);
  for (const notice of result.notices) context.ports.notify(notice);
}

function withBlocks(message: MessageParam, blocks: readonly ContentBlockParam[]): MessageParam {
  const own: ContentBlockParam[] = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
  return { role: message.role, content: [...own, ...blocks] };
}

/** Załączniki trafiają do ostatniej zachowanej wiadomości użytkownika, a bez niej do streszczenia. */
function assemble(plan: CompactPlan, text: string, attachments: readonly ContentBlockParam[]): { summary: MessageParam; history: MessageParam[] } {
  const tail = plan.after.at(-1);
  const onTail = attachments.length > 0 && tail !== undefined && tail.role === "user";
  const plain: MessageParam = { role: "user", content: text };
  const summary = onTail || attachments.length === 0 ? plain : withBlocks(plain, attachments);
  const after = onTail ? [...plan.after.slice(0, -1), withBlocks(tail, attachments)] : plan.after;
  return { summary, history: [...plan.before, summary, ...after] };
}

function historyTokens(history: readonly MessageParam[]): number {
  return history.reduce((sum, message) => sum + messageTokens(message), 0);
}

function preservedSegment(plan: CompactPlan): PreservedSegment | undefined {
  if (plan.before.length > 0) return { anchorIndex: plan.before.length, headIndex: 0, tailIndex: plan.before.length - 1 };
  if (plan.after.length > 0) return { anchorIndex: 0, headIndex: 1, tailIndex: plan.after.length };
  return undefined;
}

function boundaryOf(context: RunContext, plan: CompactPlan, postTokens: number, summarized: number): CompactBoundary {
  const now = context.ports.now();
  const segment = preservedSegment(plan);
  return compactBoundary(
    plan.trigger,
    plan.preTokens,
    {
      messagesSummarized: summarized,
      postTokens,
      durationMs: Math.max(0, now - context.started),
      ...(segment !== undefined && { preservedSegment: segment }),
      ...(plan.precomputed === true && { precomputed: true }),
      preCompactDiscoveredTools: context.ports.discoveredTools(),
    },
    randomUUID(),
    new Date(now).toISOString(),
  );
}

/** To walidacja odpowiedzi, załączniki, hooki SessionStart i PostCompact oraz granica kompakcji. */
async function finishRun(context: RunContext, plan: CompactPlan, reply: SummaryReply): Promise<CompactRun> {
  if (reply.text.trim() === "") throw new CompactFailure("no_summary", NO_SUMMARY_TEXT);
  if (!hasSummaryBlock(reply.text)) throw new CompactFailure("no_summary_block", NO_SUMMARY_BLOCK);
  const attachments = [...(await restoreFiles(context, plan)), ...(await sessionStart(context))];
  const text = summaryMessageText(reply.text, { headTruncated: reply.ptlAttempts > 0, resume: plan.resume, kept: plan.after.length > 0, toolsUsed: toolNamesUsed(plan.history) });
  const { summary, history } = assemble(plan, text, attachments);
  await postCompact(context, plan.trigger, reply.text);
  const postTokens = historyTokens(history);
  const summarized = plan.history.length - plan.before.length - plan.after.length;
  const outcome: CompactionOutcome = {
    boundary: boundaryOf(context, plan, postTokens, summarized),
    summary,
    kept: [...plan.before, ...plan.after],
    attachments,
    trigger: plan.trigger,
    preTokens: plan.preTokens,
    postTokens,
    usage: reply.usage,
    ptlAttempts: reply.ptlAttempts,
    replacedByHook: false,
    keptRange: plan.keptRange,
    request: reply.request,
  };
  return { outcome, history };
}

/** To pełny przebieg: PreCompact, streszczenie z ponowieniami i zakończenie. */
async function runCompaction(context: RunContext, plan: CompactPlan): Promise<CompactRun> {
  const instructions = await preCompact(context, plan);
  const reply = await requestSummary(context, plan.summarized, plan.prompt(instructions));
  return finishRun(context, plan, reply);
}

function isMessageParam(value: unknown): value is MessageParam {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (record["role"] === "user" || record["role"] === "assistant") && (typeof record["content"] === "string" || Array.isArray(record["content"]));
}

/**
 * To rozstrzygnięcie punktu rozszerzenia kompakcji: wykonanie rdzeniowe, pominięcie z przyczyną
 * albo zastąpienie wiadomości.
 */
type SiteDecision = { kind: "core" } | { kind: "skip"; reason: string } | { kind: "replace"; messages: MessageParam[] };

/** Punkt rozszerzenia `session.compact`: odmowa pomija kompakcję, inne `messages` ją zastępują. */
async function compactSite(context: RunContext, trigger: CompactTrigger, instructions: string | undefined): Promise<SiteDecision> {
  const messages = [...context.base.history];
  const result = await context.ports.hooks.run("session.compact", { trigger, instructions: instructions ?? null, messages }, context.signal);
  if (result.action === "deny") return { kind: "skip", reason: result.reason ?? "denied by a hook" };
  const input = result.input;
  const replaced = typeof input === "object" && input !== null ? (input as Record<string, unknown>)["messages"] : undefined;
  if (!Array.isArray(replaced) || replaced === messages || !replaced.every(isMessageParam)) return { kind: "core" };
  return { kind: "replace", messages: replaced };
}

function withReminders(messages: MessageParam[], reminders: ContentBlockParam[]): MessageParam[] {
  if (reminders.length === 0) return messages;
  const tail = messages.at(-1);
  if (tail?.role === "user") return [...messages.slice(0, -1), withBlocks(tail, reminders)];
  return [...messages, { role: "user", content: reminders }];
}

/** To zastąpienie przez hook (`S_s`): PostCompact z pustym streszczeniem, potem SessionStart. */
async function replaceByHook(context: RunContext, trigger: CompactTrigger, preTokens: number, messages: MessageParam[]): Promise<CompactRun> {
  await postCompact(context, trigger, "");
  const reminders = await sessionStart(context);
  const history = withReminders(messages, reminders);
  const postTokens = historyTokens(history);
  const now = context.ports.now();
  const boundary = compactBoundary(trigger, preTokens, { messagesSummarized: context.base.history.length, postTokens, durationMs: Math.max(0, now - context.started) }, randomUUID(), new Date(now).toISOString());
  context.ports.journal("context.compact.replaced_by_hook", { trigger, preTokens, postTokens });
  const outcome: CompactionOutcome = { boundary, summary: undefined, kept: history, attachments: reminders, trigger, preTokens, postTokens, usage: undefined, ptlAttempts: 0, replacedByHook: true, keptRange: undefined };
  return { outcome, history };
}

export { CompactFailure, compactSite, finishRun, replaceByHook, requestSummary, runCompaction };
export type { CompactFailureReason, CompactPlan, CompactPorts, CompactRun, CompactionOutcome, HookPort, KeptRange, RunContext, SiteDecision, SummaryReply, SummaryRequest };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
