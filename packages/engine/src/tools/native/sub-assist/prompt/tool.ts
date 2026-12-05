// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/prompt/tool.ts
// Responsibility:   Moduł tool.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError, defineCommandTool } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../../core/index.ts";
import { requireOperator } from "../shared/access.ts";
import { profileOf } from "../shared/profile.ts";
import { setWindowOpen } from "../shared/window.ts";
import { approveAndSend } from "./dispatch.ts";
import { findProposal } from "./store.ts";
import type { AssistState, MessageKind, Proposal, Question } from "./store.ts";
import { addVersion, runTurn, runtimeOf, stateEvent } from "./turn.ts";
import type { Runtime } from "./turn.ts";
import { isOpen, listText, proposalText, proposalView, statusText, windowView } from "./view.ts";

type Input = Record<string, unknown>;

const PROPOSAL_ID: JsonSchemaProperty = { type: "string", pattern: "^proposal-[0-9]+$", description: "Identyfikator propozycji. Domyślnie jedyna propozycja otwarta." };
const CONTENT: JsonSchemaProperty = { type: "string", minLength: 1, description: "Treść Operatora: materiał do redakcji (compose) albo nowe brzmienie propozycji (edit). Domyślnie brak (wymagany)." };
const SKIPPED_ANSWER = "(bez odpowiedzi: Operator zmienił treść ręcznie albo odrzucił propozycję)";

function text(input: Input, name: string): string {
  const value = input[name];
  return typeof value === "string" ? value.trim() : "";
}

function begin(context: ToolContext): Runtime {
  requireOperator(context);
  return runtimeOf(context);
}

/** Propozycja wskazana identyfikatorem albo jedyna otwarta. */
function chosenProposal(state: AssistState, input: Input): Proposal {
  const id = text(input, "proposal_id");
  if (id !== "") return findProposal(state, id);
  const open = state.proposals.filter(isOpen);
  const only = open[0];
  if (open.length !== 1 || only === undefined) throw new ToolError("invalid_argument", open.length === 0 ? "Nie ma propozycji otwartej." : "Otwartych propozycji jest " + open.length + "; podaj proposal_id.", "Wykaz zwraca polecenie list.");
  return only;
}

function requireIdle(runtime: Runtime, proposal: Proposal, allowed: readonly string[]): void {
  if (proposal.state === "drafting" || runtime.store.isActive(proposal.id)) throw new ToolError("proposal_busy", "Propozycja " + proposal.id + " jest w redakcji albo w trakcie wysyłki.", "Wynik nadejdzie zdarzeniem.");
  if (!allowed.includes(proposal.state)) throw new ToolError("invalid_state", "Polecenie nie dotyczy propozycji w stanie: " + proposal.state + ".", "Stan i dostępne przyciski zwraca polecenie show.");
}

function checkContent(runtime: Runtime, content: string): void {
  if (content === "") throw new ToolError("invalid_argument", "Treść jest pusta.");
  if (content.length > runtime.settings.contentMax) throw new ToolError("invalid_argument", "Treść ma " + content.length + " zn.; limit wynosi " + runtime.settings.contentMax + ".");
}

function result(runtime: Runtime, state: AssistState, proposalId: string, version?: number): ToolResult {
  const proposal = findProposal(state, proposalId);
  return { text: proposalText(state, proposal, version), data: { proposal: proposalView(state, proposal), events_path: runtime.store.eventsPath } };
}

function operatorMessage(runtime: Runtime, state: AssistState, proposalId: string, kind: MessageKind, body: string): void {
  state.messages.push({ role: "operator", kind, proposal_id: proposalId, text: body, at: runtime.store.now() });
}

async function openWindow(runtime: Runtime): Promise<void> {
  await setWindowOpen(runtime.store, true, runtime.context.call.id);
}

async function runOpen(_input: Input, context: ToolContext): Promise<ToolResult> {
  const runtime = begin(context);
  await openWindow(runtime);
  const state = runtime.store.read();
  return { text: statusText(state), data: { view: windowView(state, runtime.settings.listLimit), events_path: runtime.store.eventsPath } };
}

async function runClose(_input: Input, context: ToolContext): Promise<ToolResult> {
  const runtime = begin(context);
  await setWindowOpen(runtime.store, false, context.call.id);
  return { text: statusText(runtime.store.read()) };
}

async function runStatus(_input: Input, context: ToolContext): Promise<ToolResult> {
  const runtime = begin(context);
  const state = runtime.store.read();
  return { text: statusText(state), data: { view: windowView(state, runtime.settings.listLimit), events_path: runtime.store.eventsPath } };
}

async function runCompose(input: Input, context: ToolContext): Promise<ToolResult> {
  const runtime = begin(context);
  const content = text(input, "content");
  checkContent(runtime, content);
  await openWindow(runtime);
  const id = await runtime.store.updateAsync((state) => {
    if (state.proposals.length >= runtime.settings.proposalsMax) throw new ToolError("limit", "Osiągnięto limit propozycji sesji: " + runtime.settings.proposalsMax + ".");
    state.counters.proposal += 1;
    const proposalId = "proposal-" + state.counters.proposal;
    const now = runtime.store.now();
    state.proposals.push({ id: proposalId, state: "drafting", source: content, versions: [], created_at: now, updated_at: now, error: null, dispatch: null, reject_reason: null });
    operatorMessage(runtime, state, proposalId, "content", content);
    return proposalId;
  });
  await runtime.store.eventAsync("operator_message", context.call.id, id, { kind: "content", text: content });
  return result(runtime, await runTurn(runtime, id, "compose"), id);
}

async function runRevise(input: Input, context: ToolContext): Promise<ToolResult> {
  const runtime = begin(context);
  const remarks = text(input, "remarks");
  const id = await runtime.store.updateAsync((state) => {
    const proposal = chosenProposal(state, input);
    requireIdle(runtime, proposal, ["ready", "failed"]);
    if (proposal.state === "ready" && remarks === "") throw new ToolError("invalid_argument", "Polecenie revise dla propozycji gotowej wymaga parametru remarks.");
    proposal.state = "drafting";
    proposal.updated_at = runtime.store.now();
    if (remarks !== "") operatorMessage(runtime, state, proposal.id, "remarks", remarks);
    return proposal.id;
  });
  if (remarks !== "") await runtime.store.eventAsync("operator_message", context.call.id, id, { kind: "remarks", text: remarks });
  return result(runtime, await runTurn(runtime, id, "revise"), id);
}

function closeQuestions(runtime: Runtime, state: AssistState, proposalId: string): void {
  for (const question of state.questions) {
    if (question.proposal_id !== proposalId || question.answer !== null) continue;
    question.answer = SKIPPED_ANSWER;
    question.answered_at = runtime.store.now();
  }
}

async function runEdit(input: Input, context: ToolContext): Promise<ToolResult> {
  const runtime = begin(context);
  const content = text(input, "content");
  checkContent(runtime, content);
  const handoff = input["handoff"] === true;
  const { state, id } = await runtime.store.updateAsync((current) => {
    const proposal = chosenProposal(current, input);
    requireIdle(runtime, proposal, ["ready", "failed", "waiting_operator"]);
    closeQuestions(runtime, current, proposal.id);
    addVersion(runtime.store, proposal, content, "operator", []);
    proposal.state = handoff ? "drafting" : "ready";
    proposal.error = null;
    proposal.updated_at = runtime.store.now();
    operatorMessage(runtime, current, proposal.id, "edit", "<prompt>\n" + content + "\n</prompt>" + (handoff ? "\nOperator oddaje tę wersję asystentowi do ponownej redakcji." : ""));
    return { state: current, id: proposal.id };
  });
  const proposal = findProposal(state, id);
  const version = proposal.versions[proposal.versions.length - 1];
  await runtime.store.eventAsync("operator_message", context.call.id, proposal.id, { kind: "edit", text: content, handoff });
  await runtime.store.eventAsync("proposal", context.call.id, proposal.id, { version: version?.number, author: "operator", content, confirmations: [], path: version?.path });
  if (handoff) return result(runtime, await runTurn(runtime, proposal.id, "revise"), proposal.id);
  stateEvent(runtime, state, proposal);
  return result(runtime, state, proposal.id);
}

async function runApprove(input: Input, context: ToolContext): Promise<ToolResult> {
  const runtime = begin(context);
  const proposal = chosenProposal(runtime.store.read(), input);
  const position = typeof input["position"] === "number" ? input["position"] : undefined;
  const state = await approveAndSend(runtime, proposal.id, input["target"] === "queue" ? "queue" : "main", position);
  return result(runtime, state, proposal.id);
}

async function runReject(input: Input, context: ToolContext): Promise<ToolResult> {
  const runtime = begin(context);
  const reason = text(input, "reason");
  const { state, id } = await runtime.store.updateAsync((current) => {
    const proposal = chosenProposal(current, input);
    requireIdle(runtime, proposal, ["ready", "failed", "waiting_operator"]);
    closeQuestions(runtime, current, proposal.id);
    proposal.state = "rejected";
    proposal.reject_reason = reason;
    proposal.updated_at = runtime.store.now();
    operatorMessage(runtime, current, proposal.id, "decision", "Odrzucono propozycję." + (reason === "" ? "" : " Powód: " + reason));
    return { state: current, id: proposal.id };
  });
  const proposal = findProposal(state, id);
  context.audit({ event: "sub_assist_reject", assistant: "subprom", proposal: proposal.id });
  stateEvent(runtime, state, proposal);
  return result(runtime, state, proposal.id);
}

/** Pytanie wskazane identyfikatorem albo jedyne bez odpowiedzi. */
function chosenQuestion(state: AssistState, input: Input): Question {
  const id = text(input, "question_id");
  const open = state.questions.filter((question) => question.answer === null);
  const found = id === "" ? (open.length === 1 ? open[0] : undefined) : state.questions.find((question) => question.id === id);
  if (found === undefined) throw new ToolError(id === "" ? "invalid_argument" : "not_found", id === "" ? "Pytań bez odpowiedzi jest " + open.length + "; podaj question_id." : "Nie ma pytania " + id + ".", "Pytania zwraca polecenie status.");
  if (found.answer !== null) throw new ToolError("invalid_state", "Pytanie " + found.id + " ma już odpowiedź.");
  return found;
}

async function runAnswer(input: Input, context: ToolContext): Promise<ToolResult> {
  const runtime = begin(context);
  const answer = text(input, "answer");
  if (answer === "") throw new ToolError("invalid_argument", "Odpowiedź jest pusta.");
  const outcome = await runtime.store.updateAsync((state) => {
    const question = chosenQuestion(state, input);
    const proposal = findProposal(state, question.proposal_id);
    requireIdle(runtime, proposal, ["waiting_operator"]);
    question.answer = answer;
    question.answered_at = runtime.store.now();
    operatorMessage(runtime, state, proposal.id, "answer", "<pytanie>\n" + question.text + "\n</pytanie>\n<odpowiedz>\n" + answer + "\n</odpowiedz>");
    const remaining = state.questions.filter((item) => item.proposal_id === proposal.id && item.answer === null).length;
    if (remaining === 0) proposal.state = "drafting";
    proposal.updated_at = runtime.store.now();
    return { state, question: question.id, proposal: proposal.id, remaining };
  });
  await runtime.store.eventAsync("question_answered", context.call.id, outcome.proposal, { question_id: outcome.question, answer, remaining: outcome.remaining });
  if (outcome.remaining > 0) return result(runtime, outcome.state, outcome.proposal);
  return result(runtime, await runTurn(runtime, outcome.proposal, "answer"), outcome.proposal);
}

async function runList(input: Input, context: ToolContext): Promise<ToolResult> {
  const runtime = begin(context);
  const state = runtime.store.read();
  const scope = text(input, "scope") || "all";
  return { text: listText(state, scope, runtime.settings.listLimit), data: { proposals: state.proposals.map((proposal) => proposalView(state, proposal)) } };
}

async function runShow(input: Input, context: ToolContext): Promise<ToolResult> {
  const runtime = begin(context);
  const state = runtime.store.read();
  const proposal = chosenProposal(state, input);
  const version = typeof input["version"] === "number" ? input["version"] : undefined;
  if (version !== undefined && !proposal.versions.some((item) => item.number === version)) throw new ToolError("not_found", "Propozycja " + proposal.id + " nie ma wersji " + version + ".", "Wersji jest " + proposal.versions.length + ".");
  const shown = result(runtime, state, proposal.id, version);
  return { text: shown.text, data: { proposal: proposalView(state, proposal), versions: proposal.versions, source: proposal.source } };
}

async function runEvents(input: Input, context: ToolContext): Promise<ToolResult> {
  const runtime = begin(context);
  const after = typeof input["after"] === "number" ? input["after"] : 0;
  const events = runtime.store.events(after);
  const lines = events.filter((event) => event.type !== "assistant_chunk").map((event) => event.seq + " " + event.type + (event.subject_id === null ? "" : " " + event.subject_id));
  return { text: lines.length === 0 ? "brak nowych zdarzeń" : lines.join("\n"), data: { events, events_path: runtime.store.eventsPath } };
}

const subpromAssist = defineCommandTool({
  name: profileOf("subprom").tool,
  description: "Asystent redakcji promptów Operatora w oknie bocznym: z treści Operatora tworzy propozycję promptu dla agenta głównego, a wysyła ją wyłącznie po zatwierdzeniu przez Operatora. Polecenia wymagają roli Operatora.",
  sideEffects: "write",
  control: true,
  defaultCommand: "status",
  commands: {
    status: { description: "stan okna, propozycji i pytań", sideEffects: "read", run: runStatus },
    open: { description: "otwiera okno boczne", run: runOpen },
    close: { description: "zamyka okno boczne; stan pozostaje", run: runClose },
    compose: { description: "przekazuje treść do redakcji i tworzy propozycję", sideEffects: "network", properties: { content: CONTENT }, required: ["content"], run: runCompose },
    revise: {
      description: "przycisk Popraw: nowa wersja propozycji według uwag albo ponowienie redakcji po błędzie",
      sideEffects: "network",
      properties: { proposal_id: PROPOSAL_ID, remarks: { type: "string", minLength: 1, description: "Uwagi Operatora do propozycji. Domyślnie brak (wymagany dla propozycji gotowej)." } },
      run: runRevise,
    },
    edit: {
      description: "przycisk Zmień: Operator podaje własne brzmienie propozycji jako nową wersję",
      properties: { proposal_id: PROPOSAL_ID, content: CONTENT, handoff: { type: "boolean", description: "Wartość true oddaje nową wersję asystentowi do ponownej redakcji. Domyślnie false." } },
      required: ["content"],
      run: runEdit,
    },
    approve: {
      description: "przycisk Zatwierdź: zatwierdza propozycję i wysyła ją do kolejki albo od razu do agenta głównego",
      properties: {
        proposal_id: PROPOSAL_ID,
        target: { type: "string", enum: ["queue", "main"], description: "Cel wysyłki: queue (kolejka promptów) albo main (od razu do agenta głównego). Domyślnie brak (wymagany)." },
        position: { type: "integer", minimum: 1, description: "Pozycja docelowa w kolejce, tylko dla target queue. Domyślnie koniec kolejki." },
      },
      required: ["target"],
      run: runApprove,
    },
    reject: { description: "przycisk Odrzuć: zamyka propozycję bez wysyłki", properties: { proposal_id: PROPOSAL_ID, reason: { type: "string", description: "Powód odrzucenia. Domyślnie brak." } }, run: runReject },
    answer: {
      description: "odpowiada na pytanie asystenta i wznawia redakcję po ostatniej odpowiedzi",
      sideEffects: "network",
      properties: {
        question_id: { type: "string", pattern: "^question-[0-9]+$", description: "Identyfikator pytania. Domyślnie jedyne pytanie bez odpowiedzi." },
        answer: { type: "string", minLength: 1, description: "Odpowiedź Operatora. Domyślnie brak (wymagany)." },
      },
      required: ["answer"],
      run: runAnswer,
    },
    list: { description: "wykaz propozycji", sideEffects: "read", properties: { scope: { type: "string", enum: ["all", "open", "closed"], description: "Zakres wykazu: all, open (otwarte) albo closed (wysłane i odrzucone). Domyślnie all." } }, run: runList },
    show: { description: "podgląd propozycji z wersjami", sideEffects: "read", properties: { proposal_id: PROPOSAL_ID, version: { type: "integer", minimum: 1, description: "Numer wersji do pokazania. Domyślnie ostatnia." } }, run: runShow },
    events: { description: "zdarzenia okna bocznego od wskazanego numeru", sideEffects: "read", properties: { after: { type: "integer", minimum: 0, description: "Numer ostatniego znanego zdarzenia. Domyślnie 0." } }, run: runEvents },
  },
});

export { subpromAssist };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
