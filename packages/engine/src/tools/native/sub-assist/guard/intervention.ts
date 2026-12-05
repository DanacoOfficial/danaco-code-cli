// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/intervention.ts
// Responsibility:   Moduł intervention.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../../core/index.ts";
import type { AssistantTools } from "../shared/checks.ts";
import { denialReason } from "../shared/profile.ts";
import type { AssistantId, AssistantProfile, GuardAutonomy, InterventionType } from "../shared/profile.ts";
import type { WindowAction } from "../shared/window.ts";
import { basisDenial, basisLabel, fixedRule } from "./basis.ts";
import type { Agreement } from "./ledger.ts";
import { pointerDenial } from "./rollback.ts";
import type { GuardStore, Intervention, InterventionOrigin, RollbackStep } from "./store.ts";
import { trimHistory } from "./store.ts";

interface ControlMeta {
  window: AssistantId;
  intervention_id: string;
  agreement_id: string | null;
  rule_id: string | null;
  /** Podstawa interwencji słowami: ustalenie, reguła stała albo polecenie Operatora. */
  basis: string;
}

/** Sterowanie sesją główną; podłącza je Code CLI. Żadna metoda nie wstrzymuje agenta głównego do czasu oceny. */
interface MainControl {
  /** Wiadomość natychmiastowa: trafia do trwającej tury, a bez niej otwiera następną. */
  message(text: string, meta: ControlMeta): void | Promise<void>;
  stopTurn(reason: string, meta: ControlMeta): void | Promise<void>;
  /** Zatrzymuje zadania w tle agenta głównego. */
  stopBackground(reason: string, meta: ControlMeta): void | Promise<void>;
}

/** To zamiar interwencji przed nadaniem identyfikatora. */
interface InterventionPlan {
  type: InterventionType;
  agreement_id: string | null;
  /** Reguła stała roli, gdy podstawą nie jest pozycja rejestru. */
  rule_id?: string | null;
  text: string;
  steps?: RollbackStep[];
}

interface InterventionMeta {
  origin: InterventionOrigin;
  turn: number | null;
  event_seq: number | null;
  assessment_id: string | null;
  work_id: string;
}

/** Wykonawcy interwencji dostępni w chwili wykonania; brak daje interwencję nieudaną z podaniem przyczyny. */
interface Actuators {
  control: MainControl | null;
  tools: AssistantTools | null;
  signal: AbortSignal;
}

interface InterventionDeps {
  profile: AssistantProfile;
  store: GuardStore;
  audit(event: Record<string, unknown>): void;
  /** To numer ostatniego zdarzenia sesji głównej; `null` bez działającego sterownika. */
  lastSeq(): number | null;
  historyKeep: number;
  /** To pozycje rejestru ustaleń do kontroli podstawy interwencji. */
  agreements(): readonly Agreement[];
}

const ORDER: readonly InterventionType[] = ["stop", "rollback", "correction", "escalation"];
const ROLLBACK_TOOLS: readonly string[] = ["Undo", "GitCheckpoint"];
/** Identyfikator interwencji wykonanej bez wpisu w stanie okna. */
const UNRECORDED_ID = "intervention-0";
const TYPE_LABELS: Record<InterventionType, string> = { correction: "KOREKTA", stop: "ZATRZYMANIE", rollback: "COFNIĘCIE", escalation: "ESKALACJA" };

function ordered(plans: readonly InterventionPlan[]): InterventionPlan[] {
  return [...plans].sort((left, right) => ORDER.indexOf(left.type) - ORDER.indexOf(right.type));
}

/** Podstawa interwencji słowami; interwencja Operatora i eskalacja bez wskazania mają podstawę opisową. */
function basisOf(profile: AssistantProfile, item: Pick<Intervention, "agreement_id" | "rule_id" | "origin">): string {
  const label = basisLabel(item, profile.id);
  if (label !== null) return label;
  return item.origin === "operator" ? "polecenie Operatora" : "bez podstawy w rejestrze i regułach stałych";
}

/** To treść wiadomości dla agenta głównego: rodzaj, nadawca, podstawa i nakaz. */
function controlText(profile: AssistantProfile, item: Intervention): string {
  return "[" + TYPE_LABELS[item.type] + " · " + profile.tool + " w imieniu Operatora · " + basisOf(profile, item) + "]\n" + item.text;
}

/** Identyfikator planu z wyniku będącego podglądem (`Undo`, `GitCheckpoint restore`) albo `null`, gdy wynik jest wykonaniem. */
function previewPlan(step: RollbackStep, text: string): string | null {
  if (typeof step.input["plan_id"] === "string") return null;
  const preview = text.includes("PODGLĄD") || text.includes("plan_id=") || /^plan-\d+\b/m.test(text);
  return preview ? (/\bplan-\d+\b/.exec(text)?.[0] ?? "") : null;
}

/** Wykonuje krok cofnięcia; podgląd z planem jest wykonywany drugim wywołaniem z `plan_id`, a podgląd bez wykonania jest błędem. */
async function runStep(step: RollbackStep, actuators: Actuators & { tools: AssistantTools }): Promise<string> {
  const first = await actuators.tools.call(step.tool, step.input, actuators.signal);
  if (first.is_error) throw new Error(step.tool + ": " + first.text.slice(0, 300));
  const plan = previewPlan(step, first.text);
  if (plan === null) return first.text;
  if (plan === "" || first.text.includes("Konflikt wstrzymuje")) throw new Error(step.tool + ": podgląd bez wykonania: " + first.text.slice(0, 300));
  const action = typeof step.input["action"] === "string" ? { action: step.input["action"] } : {};
  const second = await actuators.tools.call(step.tool, { ...action, plan_id: plan }, actuators.signal);
  if (second.is_error) throw new Error(step.tool + " " + plan + ": " + second.text.slice(0, 300));
  return second.text;
}

async function rollback(profile: AssistantProfile, item: Intervention, actuators: Actuators): Promise<string> {
  if (item.steps.length === 0) throw new Error("cofnięcie nie ma kroków");
  const { tools } = actuators;
  if (tools === null) throw new Error("narzędzia cofnięcia nie są podłączone");
  const results: string[] = [];
  for (const step of item.steps) {
    const denial = ROLLBACK_TOOLS.includes(step.tool) ? (denialReason(profile, step.tool, step.input) ?? pointerDenial(step)) : "cofnięcie wykonują wyłącznie " + ROLLBACK_TOOLS.join(" i ");
    if (denial !== null) throw new Error(denial);
    results.push(step.tool + ": " + (await runStep(step, { ...actuators, tools })).slice(0, 200));
  }
  return results.join("\n");
}

/** Wykonuje jedną interwencję; wynik tekstowy trafia do dziennika. */
async function perform(profile: AssistantProfile, item: Intervention, actuators: Actuators): Promise<string> {
  const meta: ControlMeta = { window: profile.id, intervention_id: item.id, agreement_id: item.agreement_id, rule_id: item.rule_id ?? null, basis: basisOf(profile, item) };
  if (item.type === "escalation") return "przekazano Operatorowi w oknie";
  if (item.type === "rollback") return rollback(profile, item, actuators);
  if (actuators.control === null) throw new Error("sterowanie sesją główną nie jest podłączone");
  if (item.type === "correction") {
    await actuators.control.message(controlText(profile, item), meta);
    return "wiadomość doręczona agentowi głównemu";
  }
  await actuators.control.stopTurn(item.text, meta);
  await actuators.control.stopBackground(item.text, meta);
  return "zatrzymano turę i zadania w tle";
}

function pendingActions(profile: AssistantProfile, item: Intervention): WindowAction[] {
  return [
    { id: "approve_intervention", label: "Wykonaj", tool: profile.tool, input: { action: "approve", intervention_id: item.id }, fill: [] },
    { id: "dismiss_intervention", label: "Odrzuć", tool: profile.tool, input: { action: "dismiss", intervention_id: item.id }, fill: ["reason"] },
  ];
}

/** To rejestr i wykonanie interwencji jednego asystenta: stan okna, dziennik interwencji, dziennik audytu rdzenia. */
class Interventions {
  readonly #deps: InterventionDeps;

  constructor(deps: InterventionDeps) {
    this.#deps = deps;
  }

  /** Zapis interwencji; synchroniczny, gdy blokada stanu jest wolna. */
  #record(item: Intervention, workId: string): unknown {
    const { store, audit, profile } = this.#deps;
    store.journal(item);
    audit({ event: "sub_assist_intervention", assistant: profile.id, id: item.id, type: item.type, agreement: item.agreement_id, rule: item.rule_id ?? null, basis: basisOf(profile, item), origin: item.origin, state: item.state, turn: item.turn, event_seq: item.event_seq, executed_seq: item.executed_seq });
    if (item.state === "pending") return store.eventEager("intervention_pending", workId, item.id, { intervention: item, actions: pendingActions(profile, item) });
    return store.eventEager(item.state === "dismissed" ? "intervention_resolved" : "intervention", workId, item.id, { intervention: item });
  }

  /** Wpis powstaje synchronicznie, gdy blokada jest wolna: interwencja reguły następuje na zdarzeniu. */
  #create(plan: InterventionPlan, meta: InterventionMeta): Intervention | Promise<Intervention> {
    const { store, historyKeep } = this.#deps;
    return store.updateEager((state) => {
      state.counters.intervention += 1;
      const item: Intervention = {
        id: "intervention-" + state.counters.intervention,
        type: plan.type,
        agreement_id: plan.agreement_id,
        rule_id: plan.rule_id ?? null,
        text: plan.text,
        steps: plan.steps ?? [],
        origin: meta.origin,
        state: "pending",
        turn: meta.turn,
        event_seq: meta.event_seq,
        executed_seq: null,
        assessment_id: meta.assessment_id,
        created_at: store.now(),
        executed_at: null,
        result: null,
      };
      state.interventions.push(item);
      trimHistory(state, historyKeep);
      return item;
    });
  }

  async #close(id: string, patch: Pick<Intervention, "state" | "result">): Promise<Intervention> {
    const { store, lastSeq } = this.#deps;
    return await store.updateAsync((state) => {
      const item = state.interventions.find((entry) => entry.id === id);
      if (item === undefined) throw new ToolError("not_found", "Nie ma interwencji " + id + ".", "Wykaz zwraca polecenie interventions.");
      Object.assign(item, patch, { executed_at: store.now(), executed_seq: lastSeq() });
      return item;
    });
  }

  async #execute(item: Intervention, actuators: Actuators, workId: string): Promise<Intervention> {
    let closed: Intervention;
    try {
      closed = await this.#close(item.id, { state: "done", result: await perform(this.#deps.profile, item, actuators) });
    } catch (error) {
      closed = await this.#close(item.id, { state: "failed", result: error instanceof Error ? error.message : String(error) });
    }
    await this.#record(closed, workId);
    return closed;
  }

  /** Stan okna niedostępny: interwencja samodzielna jest wykonywana bez wpisu w stanie i trafia do dziennika audytu. */
  async #unrecorded(plan: InterventionPlan, meta: InterventionMeta, autonomy: GuardAutonomy, actuators: Actuators, cause: unknown): Promise<Intervention> {
    if (autonomy === "consent" && meta.origin !== "operator") throw cause;
    const { profile, store, audit, lastSeq } = this.#deps;
    const item: Intervention = { id: UNRECORDED_ID, type: plan.type, agreement_id: plan.agreement_id, rule_id: plan.rule_id ?? null, text: plan.text, steps: plan.steps ?? [], origin: meta.origin, state: "done", turn: meta.turn, event_seq: meta.event_seq, executed_seq: lastSeq(), assessment_id: meta.assessment_id, created_at: store.now(), executed_at: store.now(), result: null };
    try {
      item.result = await perform(profile, item, actuators);
    } catch (error) {
      item.state = "failed";
      item.result = error instanceof Error ? error.message : String(error);
    }
    audit({ event: "sub_assist_intervention", assistant: profile.id, id: item.id, type: item.type, agreement: item.agreement_id, rule: item.rule_id ?? null, basis: basisOf(profile, item), origin: item.origin, state: item.state, turn: item.turn, event_seq: item.event_seq, unrecorded: cause instanceof Error ? cause.message.slice(0, 200) : String(cause) });
    return item;
  }

  /** Pozycje rejestru do kontroli podstawy; rejestr nieczytelny daje wykaz pusty, więc ustalenie nie jest podstawą. */
  #agreements(): readonly Agreement[] {
    try {
      return this.#deps.agreements();
    } catch {
      return [];
    }
  }

  /**
   * Kontrola podstawy: zatrzymanie, cofnięcie i korekta spoza poleceń Operatora wymagają obowiązującej pozycji rejestru albo reguły
   * stałej roli. Interwencja bez podstawy nie jest wykonywana; jej treść trafia do Operatora jako eskalacja.
   */
  #grounded(plan: InterventionPlan, meta: InterventionMeta): InterventionPlan {
    if (meta.origin === "operator") return plan;
    const { profile, audit } = this.#deps;
    const agreements = this.#agreements();
    const denial = basisDenial(plan, profile.id, agreements);
    if (denial === null) return plan;
    if (plan.type === "escalation") return { ...plan, agreement_id: agreements.some((item) => item.id === plan.agreement_id) ? plan.agreement_id : null, rule_id: fixedRule(plan.rule_id, profile.id)?.id ?? null };
    audit({ event: "sub_assist_basis_missing", assistant: profile.id, type: plan.type, agreement: plan.agreement_id, rule: plan.rule_id ?? null, origin: meta.origin, reason: denial });
    return { type: "escalation", agreement_id: null, rule_id: null, text: "Interwencja " + TYPE_LABELS[plan.type] + " bez podstawy (" + denial + ") nie została wykonana. Treść werdyktu: " + plan.text };
  }

  /** Przyjmuje interwencje: w trybie samodzielnym wykonuje je od razu, w trybie zgody zostawia do decyzji Operatora. */
  async submit(plans: readonly InterventionPlan[], meta: InterventionMeta, autonomy: GuardAutonomy, actuators: Actuators): Promise<Intervention[]> {
    const outcome: Intervention[] = [];
    for (const plan of ordered(plans.map((entry) => this.#grounded(entry, meta)))) {
      let created: Intervention;
      try {
        const entry = this.#create(plan, meta);
        created = entry instanceof Promise ? await entry : entry;
      } catch (error) {
        outcome.push(await this.#unrecorded(plan, meta, autonomy, actuators, error));
        continue;
      }
      if (autonomy === "consent" && meta.origin !== "operator") {
        const noted = this.#record(created, meta.work_id);
        if (noted instanceof Promise) await noted;
        outcome.push(created);
      } else outcome.push(await this.#execute(created, actuators, meta.work_id));
    }
    return outcome;
  }

  #pending(id: string): Intervention {
    const item = this.#deps.store.read().interventions.find((entry) => entry.id === id);
    if (item === undefined) throw new ToolError("not_found", "Nie ma interwencji " + id + ".", "Wykaz zwraca polecenie interventions.");
    if (item.state !== "pending") throw new ToolError("invalid_state", "Interwencja " + id + " nie czeka na decyzję Operatora.");
    return item;
  }

  /** Zgoda Operatora: wykonuje interwencję oczekującą. */
  approve(id: string, actuators: Actuators, workId: string): Promise<Intervention> {
    return this.#execute(this.#pending(id), actuators, workId);
  }

  /** Odmowa Operatora: zamyka interwencję oczekującą bez wykonania. */
  async dismiss(id: string, reason: string, workId: string): Promise<Intervention> {
    const closed = await this.#close(this.#pending(id).id, { state: "dismissed", result: reason === "" ? "odrzucona przez Operatora" : "odrzucona przez Operatora: " + reason });
    await this.#record(closed, workId);
    return closed;
  }
}

export { ORDER, ROLLBACK_TOOLS, TYPE_LABELS, UNRECORDED_ID, Interventions, basisOf, controlText, pendingActions };
export type { ControlMeta, MainControl, InterventionPlan, InterventionMeta, Actuators, InterventionDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
