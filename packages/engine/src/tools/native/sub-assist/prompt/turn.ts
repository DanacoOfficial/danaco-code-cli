// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/prompt/turn.ts
// Responsibility:   Moduł turn.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";
import { converse } from "../shared/loop.ts";
import { ModelFailure, asFailure } from "../shared/model.ts";
import { profileOf } from "../shared/profile.ts";
import type { AssistantProfile } from "../shared/profile.ts";
import { readAssistSettings } from "../shared/settings.ts";
import type { AssistSettings } from "../shared/settings.ts";
import { optionalService, storeBase, windowSink } from "../shared/window.ts";
import { sideHistory } from "./history.ts";
import { parseReply } from "./reply.ts";
import type { ParsedReply } from "./reply.ts";
import { AssistStore, findProposal, openQuestions } from "./store.ts";
import type { AssistState, Author, Proposal, Question } from "./store.ts";
import { actionsOf } from "./view.ts";

type TurnKind = "compose" | "revise" | "answer";

/** Wspólne zależności jednego wywołania narzędzia. */
interface Runtime {
  context: ToolContext;
  profile: AssistantProfile;
  store: AssistStore;
  settings: AssistSettings;
}

const PROFILE = profileOf("subprom");

async function stateEvent(runtime: Runtime, state: AssistState, proposal: Proposal): Promise<void> {
  const actions = actionsOf(proposal, openQuestions(state, proposal.id));
  await runtime.store.eventAsync("proposal_state", runtime.context.call.id, proposal.id, { state: proposal.state, error: proposal.error, actions });
}

function runtimeOf(context: ToolContext): Runtime {
  const store = new AssistStore(storeBase(context));
  store.sink = windowSink(context);
  const runtime: Runtime = { context, profile: PROFILE, store, settings: readAssistSettings(context.env) };
  const lost = store.recover();
  const state = lost.length === 0 ? null : store.read();
  for (const id of lost) if (state !== null) void stateEvent(runtime, state, findProposal(state, id)).catch(() => undefined);
  return runtime;
}

/** Dodaje wersję propozycji i zapisuje jej pełną treść w pliku katalogu okna. */
function addVersion(store: AssistStore, proposal: Proposal, content: string, author: Author, confirmations: string[]): void {
  const number = proposal.versions.length + 1;
  const path = store.file("proposals/" + proposal.id + ".v" + number + ".md", content + "\n");
  proposal.versions.push({ number, content, author, confirmations, created_at: store.now(), path });
}

function hasBlocks(text: string): boolean {
  const parsed = parseReply(text);
  return parsed.prompt !== null || parsed.questions.length > 0;
}

function addQuestions(runtime: Runtime, state: AssistState, proposal: Proposal, parsed: ParsedReply): Question[] {
  const added = parsed.questions.map((asked): Question => {
    state.counters.question += 1;
    return { id: "question-" + state.counters.question, proposal_id: proposal.id, text: asked.text, options: asked.options, answer: null, asked_at: runtime.store.now(), answered_at: null };
  });
  state.questions.push(...added);
  proposal.state = "waiting_operator";
  return added;
}

/** Zapisuje odpowiedź asystenta: pytania mają pierwszeństwo przed propozycją. */
async function applyReply(runtime: Runtime, proposalId: string, text: string): Promise<AssistState> {
  const { store, context } = runtime;
  const parsed = parseReply(text);
  let asked: Question[] = [];
  const state = await store.updateAsync((current) => {
    const proposal = findProposal(current, proposalId);
    current.messages.push({ role: "assistant", kind: "reply", proposal_id: proposalId, text, at: store.now() });
    if (parsed.questions.length > 0) asked = addQuestions(runtime, current, proposal, parsed);
    else if (parsed.prompt !== null) addVersion(store, proposal, parsed.prompt, "assistant", parsed.confirmations);
    if (parsed.questions.length === 0 && proposal.versions.length > 0) proposal.state = "ready";
    proposal.error = null;
    proposal.updated_at = store.now();
    return current;
  });
  if (parsed.remarks !== "") await store.eventAsync("assistant_message", context.call.id, proposalId, { text: parsed.remarks });
  const proposal = findProposal(state, proposalId);
  if (proposal.state === "drafting") throw new ModelFailure("format", "", runtime.profile);
  for (const question of asked) await store.eventAsync("question", context.call.id, proposalId, { question_id: question.id, text: question.text, options: question.options });
  const version = proposal.versions[proposal.versions.length - 1];
  if (asked.length === 0 && parsed.prompt !== null && version !== undefined)
    await store.eventAsync("proposal", context.call.id, proposalId, { version: version.number, author: version.author, content: version.content, confirmations: version.confirmations, path: version.path });
  await stateEvent(runtime, state, proposal);
  return state;
}

/** Zapisuje niepowodzenie tury; treść Operatora i dotychczasowe wersje pozostają w stanie. */
async function failTurn(runtime: Runtime, proposalId: string, error: unknown): Promise<ToolError> {
  const { store, context } = runtime;
  const failure = asFailure(error, context.signal.aborted, runtime.profile);
  const state = await store.updateAsync((current) => {
    const proposal = findProposal(current, proposalId);
    proposal.state = "failed";
    proposal.error = failure.message;
    proposal.updated_at = store.now();
    return current;
  });
  await store.eventAsync("error", context.call.id, proposalId, { code: failure.kind, message: failure.message });
  await stateEvent(runtime, state, findProposal(state, proposalId));
  context.audit({ event: "sub_assist_failed", assistant: runtime.profile.id, proposal: proposalId, kind: failure.kind });
  return new ToolError("assistant_" + failure.kind, failure.message, "Treść Operatora jest zachowana w " + proposalId + "; redakcję ponawia polecenie revise.");
}

/** Jedna tura redakcji w tle zadania; wynik zapisuje w stanie i ogłasza zdarzeniami okna. */
async function runTurn(runtime: Runtime, proposalId: string, kind: TurnKind): Promise<AssistState> {
  const { store, context, settings, profile } = runtime;
  store.beginTurn(proposalId);
  await store.updateAsync((state) => void (findProposal(state, proposalId).host = process.pid));
  await store.eventAsync("assistant_started", context.call.id, proposalId, { turn: kind, model: profile.model, max_tokens: profile.maxTokens });
  context.emit("asystent redaguje " + proposalId);
  try {
    const messages = sideHistory(store.read(), proposalId, settings.sideChars);
    return await applyReply(runtime, proposalId, await converse(runtime, { subjectId: proposalId, messages, complete: hasBlocks }));
  } catch (error) {
    throw await failTurn(runtime, proposalId, error);
  } finally {
    store.endTurn(proposalId);
  }
}

export { optionalService, runtimeOf, addVersion, stateEvent, runTurn };
export type { TurnKind, Runtime };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
