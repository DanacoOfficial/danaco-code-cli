// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/shared/loop.ts
// Responsibility:   Moduł loop.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolContext } from "../../core/index.ts";
import type { AssistantTools, ToolOutcome } from "./checks.ts";
import { cutTail, readMainContext, renderMainContext } from "./context.ts";
import { cliModel } from "./gateway.ts";
import { loadInstructions } from "./instructions.ts";
import { ModelFailure, asFailure, buildRequest, checkReplyModel, requireAssistantModel } from "./model.ts";
import type { AssistantModel, ModelMessage, ModelReply, ModelRequest, ToolCall, ToolMessage, ToolSpec } from "./model.ts";
import { denialReason, grantOf } from "./profile.ts";
import type { AssistantProfile } from "./profile.ts";
import { SERVICES, toolsService } from "./settings.ts";
import type { AssistSettings } from "./settings.ts";
import { optionalService } from "./window.ts";
import type { EventType, WindowEvent } from "./window.ts";

/** Zależności jednego przebiegu pętli: kontekst wywołania, profil asystenta i zapis zdarzeń okna. */
interface LoopRuntime {
  context: ToolContext;
  profile: AssistantProfile;
  settings: AssistSettings;
  store: { eventAsync(type: EventType, workId: string, subjectId: string | null, data?: Record<string, unknown>): Promise<WindowEvent> };
}

interface LoopOptions {
  /** Przedmiot zdarzeń okna: propozycja albo ocena. */
  subjectId: string;
  messages: ModelMessage[];
  /** Czy tekst jest wynikiem końcowym; pozwala zakończyć po limicie rund mimo zgłoszonych wywołań. */
  complete(text: string): boolean;
  /** Zawężenie narzędzi w tym przebiegu; narzędzie odrzucone nie trafia do żądania i nie jest wykonywane. */
  allow?(spec: ToolSpec): boolean;
  /** Powód odmowy pojedynczego wywołania albo `null`; odmowa nie wykonuje narzędzia. */
  deny?(call: ToolCall): string | null;
  /** Wynik wykonanego wywołania. */
  onResult?(call: ToolCall, outcome: ToolOutcome): void;
}

interface Checks {
  tools: AssistantTools | null;
  specs: ToolSpec[];
  hooks: Pick<LoopOptions, "deny" | "onResult">;
}

const INPUT_PREVIEW = 1000;
const RESULT_PREVIEW = 500;

async function ask(runtime: LoopRuntime, model: AssistantModel, request: ModelRequest, subjectId: string): Promise<ModelReply> {
  const { store, context, profile } = runtime;
  requireAssistantModel(profile, request);
  let reply: ModelReply;
  try {
    reply = await model.stream(request, (text) => void store.eventAsync("assistant_chunk", context.call.id, subjectId, { text }).catch(() => undefined), context.signal);
  } catch (error) {
    throw asFailure(error, context.signal.aborted, profile);
  }
  checkReplyModel(profile, reply);
  return { text: String(reply.text ?? ""), tool_calls: Array.isArray(reply.tool_calls) ? reply.tool_calls : [], model: reply.model };
}

async function callTool(tools: AssistantTools, call: ToolCall, signal: AbortSignal): Promise<ToolOutcome> {
  try {
    return await tools.call(call.name, call.input, signal);
  } catch (error) {
    return { text: "ERR internal: " + (error instanceof Error ? error.message : String(error)), is_error: true };
  }
}

/** Powód odmowy: wykluczenie twarde i profil mają pierwszeństwo przed zestawem podłączonym przez integratora. */
function denialOf(runtime: LoopRuntime, checks: Checks, call: ToolCall): string | null {
  const reason = denialReason(runtime.profile, call.name, call.input);
  if (reason !== null) return reason;
  const refused = checks.hooks.deny?.(call) ?? null;
  if (refused !== null) return refused;
  return checks.tools !== null && checks.specs.some((spec) => spec.name === call.name) ? null : "narzędzie " + call.name + " jest spoza zestawu narzędzi dostępnych w tym przebiegu";
}

/** Wykonuje jedno wywołanie zgłoszone przez model; narzędzie spoza profilu dostaje odmowę. */
async function runCheck(runtime: LoopRuntime, checks: Checks, call: ToolCall, subjectId: string): Promise<ToolMessage> {
  const { store, context, settings, profile } = runtime;
  const denial = denialOf(runtime, checks, call);
  const allowed = denial === null;
  await store.eventAsync("tool_call", context.call.id, subjectId, { call_id: call.id, name: call.name, input: cutTail(JSON.stringify(call.input), INPUT_PREVIEW), allowed });
  context.audit({ event: allowed ? "sub_assist_tool" : "sub_assist_tool_denied", assistant: profile.id, name: call.name, call: call.id, subject: subjectId, input_keys: Object.keys(call.input).sort() });
  const outcome = checks.tools === null || !allowed ? { text: "ERR tool_denied: " + String(denial) + ".", is_error: true } : await callTool(checks.tools, call, context.signal);
  if (allowed) checks.hooks.onResult?.(call, outcome);
  const content = cutTail(outcome.text, settings.toolResultChars);
  await store.eventAsync("tool_result", context.call.id, subjectId, { call_id: call.id, name: call.name, is_error: outcome.is_error, denied: !allowed, chars: outcome.text.length, preview: content.slice(0, RESULT_PREVIEW) });
  return { role: "tool", tool_call_id: call.id, name: call.name, content, is_error: outcome.is_error };
}

function checksOf(runtime: LoopRuntime, options: LoopOptions): Checks {
  const tools = optionalService<AssistantTools>(runtime.context, toolsService(runtime.profile.id));
  const offered = (tools?.definitions() ?? []).filter((spec) => grantOf(runtime.profile, spec.name) !== null);
  return { tools, specs: offered.filter((spec) => options.allow?.(spec) ?? true), hooks: options };
}

/** Pętla narzędzi: żądanie z modelem i limitem tokenów profilu, wywołania zgłoszone przez model, kolejne żądanie z wynikami. */
async function converse(runtime: LoopRuntime, options: LoopOptions): Promise<string> {
  const { context, settings, profile } = runtime;
  const instructions = loadInstructions(profile);
  const model = optionalService<AssistantModel>(context, SERVICES.model) ?? cliModel(context, settings);
  const checks = checksOf(runtime, options);
  const messages = [...options.messages];
  for (let round = 0; ; round += 1) {
    const main = await readMainContext(context);
    const mainContext = renderMainContext(main.snapshot, main.connected, settings).text;
    const reply = await ask(runtime, model, buildRequest(profile, { instructions, mainContext, messages, tools: checks.specs }), options.subjectId);
    if (reply.tool_calls.length === 0 || (round >= settings.toolRounds && options.complete(reply.text))) return reply.text;
    if (round >= settings.toolRounds) throw new ModelFailure("tool_rounds", "", profile);
    messages.push({ role: "assistant", content: reply.text, tool_calls: reply.tool_calls });
    for (const call of reply.tool_calls) messages.push(await runCheck(runtime, checks, call, options.subjectId));
  }
}

export { converse };
export type { LoopRuntime, LoopOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
