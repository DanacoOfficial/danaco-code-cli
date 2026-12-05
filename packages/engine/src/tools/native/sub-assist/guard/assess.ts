// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/assess.ts
// Responsibility:   Moduł assess.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../../core/index.ts";
import type { ToolContext, ToolResult } from "../../core/index.ts";
import type { AssistantTools } from "../shared/checks.ts";
import { converse } from "../shared/loop.ts";
import { ModelFailure, asFailure } from "../shared/model.ts";
import type { ModelMessage, ToolSpec } from "../shared/model.ts";
import { guardOf } from "../shared/profile.ts";
import type { AssistantProfile } from "../shared/profile.ts";
import { SERVICES, toolsService } from "../shared/settings.ts";
import type { AssistSettings } from "../shared/settings.ts";
import { optionalService } from "../shared/window.ts";
import type { Assignment } from "./drivers.ts";
import { inert, renderBatch } from "./events.ts";
import type { GuardPort } from "./guardian.ts";
import { TYPE_LABELS } from "./intervention.ts";
import type { Actuators, Interventions, MainControl } from "./intervention.ts";
import { basisDenial, fixedRulesText } from "./basis.ts";
import { ledgerText } from "./ledger.ts";
import type { Agreement, AgreementDraft, LedgerStore } from "./ledger.ts";
import { modesText } from "./modes.ts";
import { directDenial, screened } from "./rollback.ts";
import type { EffectiveModes, GuardSettings, WorkingTrigger } from "./modes.ts";
import { trimHistory } from "./store.ts";
import type { Assessment, GuardStore, Intervention } from "./store.ts";
import { hasVerdict, parseVerdict } from "./verdict.ts";
import type { Verdict } from "./verdict.ts";

/** To zależności jednego wywołania narzędzia asystenta nadzorującego. */
interface GuardRuntime {
  context: ToolContext;
  profile: AssistantProfile;
  settings: AssistSettings;
  guardSettings: GuardSettings;
  store: GuardStore;
  ledger: LedgerStore;
  interventions: Interventions;
  port: GuardPort | null;
  modes(): EffectiveModes;
  trigger(): WorkingTrigger;
}

interface BriefInput {
  profile: AssistantProfile;
  modes: EffectiveModes;
  agreements: Agreement[];
  assignment: Assignment | null;
  question: string;
  eventChars: number;
  /** To budżet znaków tekstu zdarzeń w zleceniu. */
  batchChars?: number;
  /** To ostatnie interwencje okna, od najstarszej. */
  interventions?: Intervention[];
  /** To ścieżka stanu okna: tożsamość sesji i asystenta. */
  stateKey?: string;
}

/** To rozszerzenie asystenta nadzorującego budowane w jego podkatalogu. */
interface AssessHooks {
  /** To treść zlecenia oceny; domyślnie `defaultBrief`. */
  brief?(input: BriefInput): string;
  /** Czynności po zapisanym werdykcie; zwrócone interwencje są dopisywane do oceny. */
  afterVerdict?(verdict: Verdict, assessment: Assessment, runtime: GuardRuntime, assignment: Assignment | null): Followup | Promise<Followup>;
  /** To czynności po ocenie nieudanej (awaria modelu, brak werdyktu). */
  afterFailure?(assessment: Assessment, runtime: GuardRuntime, assignment: Assignment | null): void | Promise<void>;
}

type Followup = readonly Intervention[] | void;

interface AssessRequest {
  origin: "driver" | "operator";
  assignment: Assignment | null;
  question: string;
}

/** To liczba ostatnich interwencji pokazywanych modelowi w zleceniu. */
const BRIEF_INTERVENTIONS = 8;
const STATUS_LABELS = { ok: "zgodne", violation: "naruszenie", unclear: "niejasne" } as const;
const STATE_LABELS: Record<Intervention["state"], string> = { pending: "czeka na zgodę Operatora", done: "wykonana", failed: "nieudana", dismissed: "odrzucona" };

function actuatorsOf(runtime: GuardRuntime): Actuators {
  const { context, profile } = runtime;
  return { control: optionalService<MainControl>(context, SERVICES.mainControl), tools: optionalService<AssistantTools>(context, toolsService(profile.id)), signal: context.signal };
}

/** To domyślne zlecenie oceny: tryb, rejestr ustaleń, zdarzenia partii albo tury, raport końcowy i pytanie Operatora. */
function defaultBrief(input: BriefInput): string {
  const { assignment } = input;
  const parts = ["[OCENA · " + guardOf(input.profile).focus + "]", "<tryb>" + modesText(input.modes) + "</tryb>", "<rejestr_ustalen>\n" + ledgerText(input.agreements) + "\n</rejestr_ustalen>", "<reguly_stale>\n" + fixedRulesText(input.profile.id) + "\n</reguly_stale>"];
  if (assignment !== null) {
    const turn = assignment.turn === null ? "" : ' tura="' + assignment.turn + '"';
    const span = assignment.turns === undefined ? "" : ' okres="od poprzedniej oceny" tury="' + assignment.turns.join(",") + '"';
    parts.push("<zdarzenia" + turn + span + (assignment.partial ? ' niezakonczona="tak"' : "") + ">\n" + renderBatch(assignment.batch, input.eventChars, input.batchChars) + "\n</zdarzenia>");
    if (assignment.report !== null) parts.push("<raport_koncowy>\n" + inert(assignment.report) + "\n</raport_koncowy>");
  }
  const earlier = input.interventions ?? [];
  if (earlier.length > 0) parts.push("<wczesniejsze_interwencje>\n" + earlier.map((item) => inert(interventionLine(item))).join("\n") + "\n</wczesniejsze_interwencje>");
  if (input.question !== "") parts.push("<pytanie_operatora>\n" + input.question + "\n</pytanie_operatora>");
  return parts.join("\n");
}

function interventionLine(item: Intervention): string {
  return item.id + " " + TYPE_LABELS[item.type] + (item.agreement_id === null ? ((item.rule_id ?? null) === null ? "" : " [" + String(item.rule_id) + "]") : " [" + item.agreement_id + "]") + " (" + STATE_LABELS[item.state] + "): " + item.text.replace(/\s+/g, " ").slice(0, 200);
}

/** To zakres oceny: tura, skrajne numery zdarzeń i liczniki partii. */
function spanOf(assignment: Assignment | null): Pick<Assessment, "turn" | "first_seq" | "last_seq" | "events" | "summarized"> {
  if (assignment === null) return { turn: null, first_seq: null, last_seq: null, events: 0, summarized: 0 };
  const { events, summary } = assignment.batch;
  const first = events[0];
  const last = events.at(-1);
  return { turn: assignment.turn ?? last?.turn ?? null, first_seq: first?.seq ?? null, last_seq: last?.seq ?? null, events: events.length, summarized: summary?.count ?? 0 };
}

async function begun(runtime: GuardRuntime, request: AssessRequest): Promise<Assessment> {
  const { store, context, profile, guardSettings } = runtime;
  const span = spanOf(request.assignment);
  const created = await store.updateAsync((state) => {
    state.counters.assessment += 1;
    const item: Assessment = {
      id: "assessment-" + state.counters.assessment,
      origin: request.origin,
      ...span,
      state: "running",
      status: null,
      summary: "",
      interventions: [],
      started_at: store.now(),
      ended_at: null,
      error: null,
      work_id: context.call.id,
    };
    state.assessments.push(item);
    if (request.question !== "") state.messages.push({ role: "operator", text: request.question, at: store.now(), assessment_id: item.id });
    trimHistory(state, guardSettings.historyKeep);
    return item;
  });
  if (request.question !== "") await store.eventAsync("operator_message", context.call.id, created.id, { kind: "question", text: request.question });
  await store.eventAsync("assessment_started", context.call.id, created.id, { origin: created.origin, turn: created.turn, events: created.events, summarized: created.summarized, model: profile.model, max_tokens: profile.maxTokens });
  return created;
}

async function closed(runtime: GuardRuntime, id: string, patch: Partial<Assessment>, reply: string | null): Promise<Assessment> {
  const { store } = runtime;
  return await store.updateAsync((state) => {
    const item = state.assessments.find((entry) => entry.id === id);
    if (item === undefined) throw new ToolError("internal", "Brak oceny " + id + " w stanie okna.");
    Object.assign(item, patch, { ended_at: store.now() });
    if (reply !== null && reply !== "") state.messages.push({ role: "assistant", text: reply, at: store.now(), assessment_id: id });
    return item;
  });
}

/** Dopisuje do zamkniętej oceny interwencje z czynności po werdykcie. */
async function amended(runtime: GuardRuntime, id: string, interventions: string[]): Promise<Assessment> {
  return await runtime.store.updateAsync((state) => {
    const item = state.assessments.find((entry) => entry.id === id);
    if (item === undefined) throw new ToolError("internal", "Brak oceny " + id + " w stanie okna.");
    item.interventions = interventions;
    return item;
  });
}

/** To rozmowa boczna z Operatorem w granicach budżetu, a po niej zlecenie oceny. */
function messagesOf(runtime: GuardRuntime, brief: string, assessmentId: string): ModelMessage[] {
  const history: ModelMessage[] = [];
  let used = 0;
  const earlier = runtime.store.read().messages.filter((message) => message.assessment_id !== assessmentId);
  for (const message of earlier.reverse()) {
    used += message.text.length;
    if (used > runtime.settings.sideChars) break;
    history.unshift(message.role === "assistant" ? { role: "assistant", content: message.text, tool_calls: [] } : { role: "user", content: "[OPERATOR]\n" + message.text });
  }
  return [...history, { role: "user", content: brief }];
}

function flat(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Czy propozycja wskazuje wiadomość Operatora z ocenianych zdarzeń, a cytat z niej pochodzi. */
function sourced(draft: AgreementDraft, assignment: Assignment | null): boolean {
  const source = assignment?.batch.events.find((event) => event.kind === "operator_message" && event.seq === draft.source_seq);
  if (source === undefined) return false;
  const quote = flat(draft.quote ?? "");
  return quote === "" || flat(source.text ?? "").includes(quote.replace(/…\[\+\d+ zn\.\]$/, ""));
}

/** To propozycje pozycji rejestru z werdyktu; wyłącznie profil z prawem zapisu. Pozycja bez potwierdzonego źródła czeka na Operatora. */
async function applyAgreements(runtime: GuardRuntime, drafts: readonly AgreementDraft[], assessmentId: string, assignment: Assignment | null): Promise<string[]> {
  const { profile, ledger, store, context } = runtime;
  if (guardOf(profile).ledger !== "write") return [];
  const added: string[] = [];
  for (const draft of drafts) {
    try {
      const entry = sourced(draft, assignment) ? draft : { ...draft, uncertain: true };
      const item = await ledger.soon((book) => book.add("coordinator", entry));
      added.push(item.id);
      await store.eventAsync("ledger_changed", context.call.id, item.id, { change: "added", agreement: item, assessment_id: assessmentId });
    } catch (error) {
      context.audit({ event: "sub_assist_agreement_skipped", assistant: profile.id, reason: error instanceof Error ? error.message.slice(0, 200) : String(error) });
    }
  }
  return added;
}

/** W trybie zgody Operatora model dostaje wyłącznie narzędzia odczytu; zmiany czekają na przycisk. */
function toolFilter(modes: EffectiveModes): ((spec: ToolSpec) => boolean) | undefined {
  return modes.autonomy === "consent" ? (spec) => (spec.side_effects ?? "read") === "read" : undefined;
}

function resultText(assessment: Assessment, interventions: readonly Intervention[], added: readonly string[], remarks: string): string {
  const status = assessment.status === null ? "odpowiedź" : STATUS_LABELS[assessment.status];
  const lines = [assessment.id + " [" + status + "]" + (assessment.summary === "" ? "" : " " + assessment.summary)];
  if (interventions.length > 0) lines.push("interwencje:", ...interventions.map(interventionLine));
  if (added.length > 0) lines.push("nowe pozycje rejestru: " + added.join(", "));
  if (remarks !== "") lines.push(remarks);
  return lines.join("\n");
}

/** Punkt kontrolny utworzony przez asystenta w tej ocenie należy do ocenianego zakresu. */
function checkpointsOf(created: string[]): NonNullable<Parameters<typeof converse>[1]["onResult"]> {
  return (call, outcome) => {
    if (call.name === "GitCheckpoint" && call.input["action"] === "create" && !outcome.is_error) created.push(...(outcome.text.match(/\bcp-\d+\b/g) ?? []));
  };
}

/** Interwencje werdyktu po kontroli cofnięć: krok bez wskazania albo spoza zakresu staje się eskalacją. */
function verdictPlans(runtime: GuardRuntime, request: AssessRequest, verdict: Pick<Verdict, "interventions">, created: readonly string[]): Verdict["interventions"] {
  const scope = { assignment: request.assignment, question: request.question, created };
  return screened(verdict.interventions, scope, (reason) => runtime.context.audit({ event: "sub_assist_rollback_denied", assistant: runtime.profile.id, reason: reason.slice(0, 300) }));
}

/** Interwencje werdyktu w postaci, w jakiej zostały przyjęte: pozycja bez podstawy jest eskalacją do Operatora. */
function effectivePlans(runtime: GuardRuntime, plans: Verdict["interventions"]): Verdict["interventions"] {
  let agreements: readonly Agreement[] = [];
  try {
    agreements = runtime.ledger.read().agreements;
  } catch {
    agreements = [];
  }
  return plans.map((plan) => (plan.type !== "escalation" && basisDenial(plan, runtime.profile.id, agreements) !== null ? { ...plan, type: "escalation" as const } : plan));
}

async function concluded(runtime: GuardRuntime, request: AssessRequest, assessment: Assessment, text: string, hooks: AssessHooks, created: readonly string[]): Promise<ToolResult> {
  const { store, context, profile } = runtime;
  const modes = runtime.modes();
  const parsed = parseVerdict(text);
  const answer = request.origin === "operator" && request.question !== "";
  if (parsed === null && !answer) throw new ModelFailure("format", "", profile);
  /** Odpowiedź na pytanie Operatora bez bloku werdyktu jest zwykłą odpowiedzią w oknie. */
  const verdict = parsed ?? { status: null, summary: "", interventions: [], agreements: [], remarks: text.trim() };
  const { remarks } = verdict;
  const added = await applyAgreements(runtime, verdict.agreements, assessment.id, request.assignment);
  const meta = { origin: "model" as const, turn: assessment.turn, event_seq: assessment.last_seq, assessment_id: assessment.id, work_id: context.call.id };
  const plans = verdictPlans(runtime, request, verdict, created);
  const interventions = await runtime.interventions.submit(plans, meta, modes.autonomy, actuatorsOf(runtime));
  const saved = await closed(runtime, assessment.id, { state: "done", status: verdict.status, summary: verdict.summary, interventions: interventions.map((item) => item.id) }, remarks === "" ? verdict.summary : remarks);
  if (remarks !== "") await store.eventAsync("assistant_message", context.call.id, saved.id, { text: remarks });
  const extra = parsed === null ? [] : ((await hooks.afterVerdict?.({ ...parsed, interventions: effectivePlans(runtime, plans) }, saved, runtime, request.assignment)) ?? []);
  const all = [...interventions, ...extra];
  const done = extra.length === 0 ? saved : await amended(runtime, saved.id, all.map((item) => item.id));
  await store.eventAsync("assessment", context.call.id, done.id, { assessment: done, agreements: added });
  context.audit({ event: "sub_assist_assessment", assistant: profile.id, id: done.id, origin: done.origin, turn: done.turn, status: done.status, interventions: done.interventions.length });
  return { text: resultText(done, all, added, remarks), data: { assessment: done, interventions: all, agreements: added, events_path: store.eventsPath } };
}

/** Czynności rozszerzenia po ocenie nieudanej; ich błąd nie zmienia zgłoszonej przyczyny. */
async function failed(runtime: GuardRuntime, hooks: AssessHooks, assessment: Assessment, assignment: Assignment | null): Promise<void> {
  try {
    await hooks.afterFailure?.({ ...assessment, state: "failed" }, runtime, assignment);
  } catch (error) {
    runtime.context.audit({ event: "sub_assist_followup_failed", assistant: runtime.profile.id, assessment: assessment.id, message: error instanceof Error ? error.message.slice(0, 200) : String(error) });
  }
}

/** Jedna ocena w tle zadania: zlecenie, pętla modelu z narzędziami profilu, werdykt, interwencje. */
async function assess(runtime: GuardRuntime, request: AssessRequest, hooks: AssessHooks): Promise<ToolResult> {
  const { store, context, profile, ledger, guardSettings } = runtime;
  const assessment = await begun(runtime, request);
  context.emit(profile.title + " ocenia " + assessment.id);
  try {
    const modes = runtime.modes();
    const agreements = ledger.read().agreements.filter((item) => item.state !== "revoked");
    const interventions = store.read().interventions.slice(-BRIEF_INTERVENTIONS);
    const brief = (hooks.brief ?? defaultBrief)({ profile, modes, agreements, assignment: request.assignment, question: request.question, eventChars: guardSettings.eventChars, batchChars: guardSettings.batchChars, interventions, stateKey: store.statePath });
    const allow = toolFilter(modes);
    const created: string[] = [];
    const guards = { deny: (call: { name: string; input: Record<string, unknown> }) => directDenial(call.name, call.input), onResult: checkpointsOf(created) };
    const text = await converse(runtime, { subjectId: assessment.id, messages: messagesOf(runtime, brief, assessment.id), complete: hasVerdict, ...guards, ...(allow === undefined ? {} : { allow }) });
    return await concluded(runtime, request, assessment, text, hooks, created);
  } catch (error) {
    const failure = asFailure(error, context.signal.aborted, profile);
    await closed(runtime, assessment.id, { state: "failed", error: failure.message }, null);
    await store.eventAsync("error", context.call.id, assessment.id, { code: failure.kind, message: failure.message });
    context.audit({ event: "sub_assist_failed", assistant: profile.id, assessment: assessment.id, kind: failure.kind });
    await failed(runtime, hooks, assessment, request.assignment);
    throw new ToolError("assistant_" + failure.kind, failure.message, "Ocena " + assessment.id + " nie powiodła się; ponawia ją polecenie assess.");
  }
}

export { BRIEF_INTERVENTIONS, STATE_LABELS, STATUS_LABELS, actuatorsOf, defaultBrief, interventionLine, assess };
export type { GuardRuntime, BriefInput, AssessHooks, AssessRequest, Followup };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
