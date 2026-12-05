// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/coordinator/followup.ts
// Responsibility:   Moduł followup.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { actuatorsOf } from "../guard/assess.ts";
import type { GuardRuntime } from "../guard/assess.ts";
import type { InterventionPlan } from "../guard/intervention.ts";
import type { Agreement } from "../guard/ledger.ts";
import type { Assessment, Intervention } from "../guard/store.ts";
import type { Verdict } from "../guard/verdict.ts";
import { conflictsWith } from "./conflicts.ts";

/** Wcześniejsza wykonana korekta tego samego ustalenia; korekta bez ustalenia liczy się w obrębie tej samej tury. */
function earlierCorrection(plan: InterventionPlan, assessment: Assessment, history: readonly Intervention[]): Intervention | null {
  const matching = history.filter((item) => {
    if (item.type !== "correction" || item.state !== "done" || item.origin === "operator") return false;
    if (item.assessment_id === assessment.id || item.agreement_id !== plan.agreement_id) return false;
    return plan.agreement_id !== null || item.turn === assessment.turn;
  });
  return matching.at(-1) ?? null;
}

function repeatText(agreement: string | null, earlier: Intervention): string {
  const subject = agreement === null ? "Powtórne odejście od zadania" : "Powtórne naruszenie ustalenia " + agreement;
  return subject + " po korekcie " + earlier.id + ". Tura zatrzymana; dalsza praca po decyzji Operatora.";
}

/** Reguła stała będąca podstawą zatrzymania, gdy powtórzona korekta nie wskazuje pozycji rejestru. */
const REPEAT_RULE = "rule-repeat-violation";

/** Powtórzenie naruszenia po korekcie: zatrzymanie tury, o ile werdykt sam go nie nakazał. */
function repeatPlans(verdict: Verdict, assessment: Assessment, history: readonly Intervention[]): InterventionPlan[] {
  if (verdict.interventions.some((plan) => plan.type === "stop")) return [];
  const plans = new Map<string, InterventionPlan>();
  for (const plan of verdict.interventions) {
    if (plan.type !== "correction") continue;
    const earlier = earlierCorrection(plan, assessment, history);
    if (earlier !== null) plans.set(String(plan.agreement_id), { type: "stop", agreement_id: plan.agreement_id, rule_id: plan.agreement_id === null ? REPEAT_RULE : null, text: repeatText(plan.agreement_id, earlier) });
  }
  return [...plans.values()];
}

/** Pozycje wpisane przez koordynatora w tej ocenie, sprzeczne z rejestrem: sprawa do decyzji Operatora. */
function conflictPlans(assessment: Assessment, agreements: readonly Agreement[], flag: (id: string) => void = () => undefined): InterventionPlan[] {
  const added = agreements.filter((item) => item.author === "coordinator" && item.state !== "revoked" && item.created_at >= assessment.started_at);
  const plans: InterventionPlan[] = [];
  for (const item of added) {
    const conflicts = conflictsWith(item, agreements);
    if (conflicts.length > 0 && item.state === "active") flag(item.id);
    for (const conflict of conflicts) {
      plans.push({ type: "escalation", agreement_id: item.id, text: "Pozycja " + item.id + " („" + item.text + "”) jest sprzeczna z pozycją " + conflict.first + ": " + conflict.reason + ". Pozycja czeka na potwierdzenie; popraw, potwierdź albo uchyl jedną z nich (ledger_edit, ledger_confirm, ledger_revoke)." });
    }
  }
  return plans;
}

/** Po werdykcie: zatrzymanie przy powtórzeniu naruszenia; pozycja sprzeczna z rejestrem czeka na Operatora. */
async function afterVerdict(verdict: Verdict, assessment: Assessment, runtime: GuardRuntime): Promise<Intervention[]> {
  const flagged: Array<Promise<unknown>> = [];
  const flag = (id: string): void => void flagged.push(runtime.ledger.soon((book) => book.flag("coordinator", id)));
  const plans = [...repeatPlans(verdict, assessment, runtime.store.read().interventions), ...conflictPlans(assessment, runtime.ledger.read().agreements, flag)];
  await Promise.all(flagged);
  if (plans.length === 0) return [];
  const meta = { origin: "rule" as const, turn: assessment.turn, event_seq: assessment.last_seq, assessment_id: assessment.id, work_id: runtime.context.call.id };
  return runtime.interventions.submit(plans, meta, runtime.modes().autonomy, actuatorsOf(runtime));
}

export { afterVerdict, conflictPlans, repeatPlans };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
