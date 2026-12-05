// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/view.ts
// Responsibility:   Moduł view.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { AssistantId, AssistantProfile, GuardAutonomy, GuardDriver, GuardMode } from "../shared/profile.ts";
import { guardOf } from "../shared/profile.ts";
import type { WindowAction } from "../shared/window.ts";
import { STATUS_LABELS, interventionLine } from "./assess.ts";
import { pendingActions } from "./intervention.ts";
import type { Agreement } from "./ledger.ts";
import { AUTONOMY_LABELS, MODE_LABELS, PERIODIC, TRIGGER_LABELS, modesText, triggerText, triggersOf } from "./modes.ts";
import type { EffectiveModes, GuardTrigger, WorkingTrigger } from "./modes.ts";
import type { Assessment, GuardMessage, GuardState, Intervention } from "./store.ts";

/** To przełącznik okna: akcja z oznaczeniem pozycji obowiązującej. */
interface Toggle extends WindowAction {
  active: boolean;
}

/** To model widoku okna asystenta nadzorującego. */
interface GuardView {
  window: AssistantId;
  open: boolean;
  model: string;
  max_tokens: number;
  driver: GuardDriver;
  /** Stan działającego sterownika albo `null`, gdy sterownik nie jest podłączony. */
  running: { busy: boolean; pending: number } | null;
  mode: GuardMode;
  autonomy: GuardAutonomy;
  mode_source: EffectiveModes["source"];
  /** To sposób uruchamiania ocen modelu i odstęp oceny okresowej w minutach. */
  trigger: GuardTrigger;
  every_min: number;
  trigger_source: WorkingTrigger["source"];
  schedule_connected: boolean;
  /** To wpis harmonogramu oceny okresowej albo `null`. */
  schedule: { id: string; name: string; every_min: number } | null;
  toggles: Toggle[];
  waiting_operator: boolean;
  pending: Array<Intervention & { actions: WindowAction[] }>;
  interventions: Intervention[];
  assessments: Assessment[];
  agreements: Agreement[];
  messages: GuardMessage[];
}

interface ViewInput {
  profile: AssistantProfile;
  state: GuardState;
  modes: EffectiveModes;
  trigger: WorkingTrigger;
  agreements: Agreement[];
  running: { busy: boolean; pending: number } | null;
  limit: number;
}

/** Przełączniki sposobu uruchamiania ocen; okno uzupełnia `every_min` przy sposobie okresowym. */
function triggerToggles(profile: AssistantProfile, trigger: WorkingTrigger): Toggle[] {
  return triggersOf(profile).map((item) => ({ id: "trigger_" + item, label: TRIGGER_LABELS[item], tool: profile.tool, input: { action: "trigger", trigger: item }, fill: item === PERIODIC ? ["every_min"] : [], active: trigger.trigger === item }));
}

/** Przełączniki trybu, samodzielności i sposobu uruchamiania; odpowiadają poleceniom `mode` i `trigger`. */
function toggles(profile: AssistantProfile, modes: EffectiveModes, trigger?: WorkingTrigger): Toggle[] {
  const tool = profile.tool;
  return [
    { id: "mode_watch", label: MODE_LABELS.watch, tool, input: { action: "mode", mode: "watch" }, fill: [], active: modes.mode === "watch" },
    { id: "mode_on_demand", label: MODE_LABELS.on_demand, tool, input: { action: "mode", mode: "on_demand" }, fill: [], active: modes.mode === "on_demand" },
    { id: "autonomy_auto", label: AUTONOMY_LABELS.auto, tool, input: { action: "mode", autonomy: "auto" }, fill: [], active: modes.autonomy === "auto" },
    { id: "autonomy_consent", label: AUTONOMY_LABELS.consent, tool, input: { action: "mode", autonomy: "consent" }, fill: [], active: modes.autonomy === "consent" },
    ...(trigger === undefined ? [] : triggerToggles(profile, trigger)),
  ];
}

function guardView(input: ViewInput): GuardView {
  const { profile, state, modes, limit } = input;
  const pending = state.interventions.filter((item) => item.state === "pending");
  return {
    window: profile.id,
    open: state.window.open,
    model: profile.model,
    max_tokens: profile.maxTokens,
    driver: guardOf(profile).driver,
    running: input.running,
    mode: modes.mode,
    autonomy: modes.autonomy,
    mode_source: modes.source,
    trigger: input.trigger.trigger,
    every_min: input.trigger.every_min,
    trigger_source: input.trigger.source,
    schedule_connected: input.trigger.connected,
    schedule: state.schedule ?? null,
    toggles: toggles(profile, modes, input.trigger),
    waiting_operator: pending.length > 0,
    pending: pending.map((item) => ({ ...item, actions: pendingActions(profile, item) })),
    interventions: state.interventions.slice(-limit),
    assessments: state.assessments.slice(-limit),
    agreements: input.agreements,
    messages: state.messages.slice(-limit),
  };
}

/** To stan okna w jednym wyniku tekstowym: tryb, sterownik, interwencje czekające i ostatnia ocena. */
function statusText(input: ViewInput): string {
  const { state, modes, running } = input;
  const pending = state.interventions.filter((item) => item.state === "pending");
  const last = state.assessments.at(-1);
  const lines = [
    "okno " + (state.window.open ? "otwarte" : "zamknięte") + "; " + modesText(modes),
    "sterownik: " + (running === null ? "niepodłączony" : (running.busy ? "ocena w toku" : "bez oceny w toku") + ", oczekuje: " + running.pending),
    "interwencje: " + state.interventions.length + ", czekające na Operatora: " + pending.length + "; pozycje rejestru: " + input.agreements.length,
    triggerText(input.trigger),
  ];
  if (last !== undefined) lines.push("ostatnia ocena: " + last.id + " [" + (last.state === "done" ? (last.status === null || last.status === undefined ? "odpowiedź" : STATUS_LABELS[last.status]) : last.state) + "] " + last.summary);
  return [...lines, ...pending.map(interventionLine)].join("\n");
}

export { toggles, guardView, statusText };
export type { Toggle, GuardView, ViewInput };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
