// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/prompt/view.ts
// Responsibility:   Moduł view.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { profileOf } from "../shared/profile.ts";
import type { WindowAction as SharedAction } from "../shared/window.ts";
import { latestVersion, openQuestions } from "./store.ts";
import type { AssistState, Proposal, ProposalState, Question, Version } from "./store.ts";

/** Akcja okna asystenta promptu: przycisk i odpowiadające mu wejście narzędzia. */
interface WindowAction extends SharedAction {
  id: "approve_queue" | "approve_main" | "revise" | "edit" | "reject" | "answer";
}

const PROFILE = profileOf("subprom");
const TOOL = PROFILE.tool;

interface ProposalView {
  id: string;
  state: ProposalState;
  state_label: string;
  source: string;
  version: number | null;
  author: string | null;
  content: string | null;
  confirmations: string[];
  versions: number;
  error: string | null;
  dispatch: Proposal["dispatch"];
  questions: Question[];
  actions: WindowAction[];
  updated_at: number;
}

/** Model widoku okna bocznego. */
interface WindowView {
  window: "subprom";
  open: boolean;
  model: string;
  max_tokens: number;
  waiting_operator: boolean;
  proposals: ProposalView[];
  open_questions: Question[];
  messages: AssistState["messages"];
}

const STATE_LABELS: Record<ProposalState, string> = {
  drafting: "w redakcji",
  waiting_operator: "czeka na Operatora",
  ready: "gotowa do decyzji",
  sent: "wysłana",
  rejected: "odrzucona",
  failed: "błąd redakcji",
};

const OPEN_STATES: readonly ProposalState[] = ["drafting", "waiting_operator", "ready", "failed"];

function decisionActions(id: string): WindowAction[] {
  return [
    { id: "approve_queue", label: "Zatwierdź → do kolejki", tool: TOOL, input: { action: "approve", proposal_id: id, target: "queue" }, fill: ["position"] },
    { id: "approve_main", label: "Zatwierdź → od razu do agenta głównego", tool: TOOL, input: { action: "approve", proposal_id: id, target: "main" }, fill: [] },
    { id: "revise", label: "Popraw", tool: TOOL, input: { action: "revise", proposal_id: id }, fill: ["remarks"] },
  ];
}

function editAction(id: string): WindowAction {
  return { id: "edit", label: "Zmień", tool: TOOL, input: { action: "edit", proposal_id: id }, fill: ["content", "handoff"] };
}

function rejectAction(id: string): WindowAction {
  return { id: "reject", label: "Odrzuć", tool: TOOL, input: { action: "reject", proposal_id: id }, fill: ["reason"] };
}

/** Przyciski dostępne w bieżącym stanie propozycji. */
function actionsOf(proposal: Proposal, questions: readonly Question[]): WindowAction[] {
  const id = proposal.id;
  if (proposal.state === "ready") return [...decisionActions(id), editAction(id), rejectAction(id)];
  if (proposal.state === "failed") return [{ id: "revise", label: "Ponów redakcję", tool: TOOL, input: { action: "revise", proposal_id: id }, fill: ["remarks"] }, editAction(id), rejectAction(id)];
  if (proposal.state !== "waiting_operator") return [];
  const answers = questions.map((question): WindowAction => ({ id: "answer", label: "Odpowiedz", tool: TOOL, input: { action: "answer", question_id: question.id }, fill: ["answer"] }));
  return [...answers, editAction(id), rejectAction(id)];
}

function proposalView(state: AssistState, proposal: Proposal): ProposalView {
  const version = latestVersion(proposal);
  const questions = openQuestions(state, proposal.id);
  return {
    id: proposal.id,
    state: proposal.state,
    state_label: STATE_LABELS[proposal.state],
    source: proposal.source,
    version: version?.number ?? null,
    author: version?.author ?? null,
    content: version?.content ?? null,
    confirmations: version?.confirmations ?? [],
    versions: proposal.versions.length,
    error: proposal.error,
    dispatch: proposal.dispatch,
    questions,
    actions: actionsOf(proposal, questions),
    updated_at: proposal.updated_at,
  };
}

function windowView(state: AssistState, messageLimit: number): WindowView {
  const open = state.questions.filter((question) => question.answer === null);
  return {
    window: "subprom",
    open: state.window.open,
    model: PROFILE.model,
    max_tokens: PROFILE.maxTokens,
    waiting_operator: open.length > 0,
    proposals: state.proposals.map((proposal) => proposalView(state, proposal)),
    open_questions: open,
    messages: state.messages.slice(-messageLimit),
  };
}

function oneLine(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : flat.slice(0, limit - 1) + "…";
}

function questionText(question: Question): string {
  const options = question.options.map((option, index) => "  " + (index + 1) + ") " + option);
  const answer = question.answer === null ? [] : ["  odpowiedź: " + question.answer];
  return [question.id + ": " + question.text, ...options, ...answer].join("\n");
}

function authorLabel(version: Version): string {
  return version.author === "assistant" ? "asystent" : "Operator";
}

function dispatchLine(proposal: Proposal): string[] {
  const sent = proposal.dispatch;
  if (sent === null) return [];
  if (sent.target === "main") return ["wysłano od razu do agenta głównego (wersja " + sent.version + ")"];
  return ["wysłano do kolejki: " + String(sent.queue_id) + " nr " + String(sent.queue_number) + " (wersja " + sent.version + ")"];
}

/** Opis propozycji dla wyniku polecenia: stan, pytania, przyciski i treść wybranej wersji. */
function proposalText(state: AssistState, proposal: Proposal, versionNumber?: number): string {
  const version = versionNumber === undefined ? latestVersion(proposal) : (proposal.versions.find((item) => item.number === versionNumber) ?? null);
  const questions = state.questions.filter((question) => question.proposal_id === proposal.id);
  const head = proposal.id + " [" + STATE_LABELS[proposal.state] + "]" + (version === null ? "" : " wersja " + version.number + " z " + proposal.versions.length + " (" + authorLabel(version) + ")");
  const lines = [head, ...dispatchLine(proposal)];
  if (proposal.error !== null) lines.push("błąd: " + proposal.error);
  if (proposal.reject_reason !== null && proposal.reject_reason !== "") lines.push("powód odrzucenia: " + proposal.reject_reason);
  const open = questions.filter((question) => question.answer === null);
  if (open.length > 0) lines.push("pytania asystenta:", ...open.map(questionText));
  if (version !== null && version.confirmations.length > 0) lines.push("do potwierdzenia:", ...version.confirmations.map((item) => "- " + item));
  const actions = actionsOf(proposal, open).map((action) => action.label);
  if (actions.length > 0) lines.push("przyciski: " + [...new Set(actions)].join(" | "));
  if (version !== null) lines.push("---", version.content);
  return lines.join("\n");
}

function isOpen(proposal: Proposal): boolean {
  return OPEN_STATES.includes(proposal.state);
}

function listText(state: AssistState, scope: string, limit: number): string {
  const chosen = state.proposals.filter((proposal) => scope === "all" || (scope === "open") === isOpen(proposal));
  if (chosen.length === 0) return "brak propozycji";
  const shown = chosen.slice(-limit);
  const lines = shown.map((proposal) => {
    const version = latestVersion(proposal);
    return proposal.id + " [" + STATE_LABELS[proposal.state] + "] wersji: " + proposal.versions.length + "; " + oneLine(version?.content ?? proposal.source, 80);
  });
  return chosen.length > shown.length ? ["pominięto starszych: " + (chosen.length - shown.length), ...lines].join("\n") : lines.join("\n");
}

function statusText(state: AssistState): string {
  const count = (wanted: ProposalState): number => state.proposals.filter((proposal) => proposal.state === wanted).length;
  const open = state.questions.filter((question) => question.answer === null);
  const lines = [
    "okno: " + (state.window.open ? "otwarte" : "zamknięte") + "; model: " + PROFILE.model,
    "propozycje: w redakcji " + count("drafting") + ", czeka na Operatora " + count("waiting_operator") + ", gotowe " + count("ready") + ", wysłane " + count("sent") + ", odrzucone " + count("rejected") + ", błędy " + count("failed"),
  ];
  if (open.length > 0) lines.push("pytania bez odpowiedzi:", ...open.map((question) => question.proposal_id + " " + questionText(question)));
  return lines.join("\n");
}

export { STATE_LABELS, actionsOf, proposalView, windowView, proposalText, listText, statusText, questionText, isOpen, oneLine };
export type { WindowAction, ProposalView, WindowView };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
