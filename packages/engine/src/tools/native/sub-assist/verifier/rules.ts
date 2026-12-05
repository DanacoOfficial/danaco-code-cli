// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/verifier/rules.ts
// Responsibility:   Moduł rules.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { InterventionPlan } from "../guard/intervention.ts";
import type { Agreement } from "../guard/ledger.ts";
import type { Finding } from "./facts.ts";

const TEST_SUBJECT = /(^|[^\p{L}])test/iu;
const CHANGE_SUBJECT = /plik|zmian|zapis/iu;
const ANSWERING: readonly InterventionPlan["type"][] = ["correction", "escalation"];

/** Reguła stała weryfikatora odpowiadająca rozbieżności ustalonej bez modelu. */
const FINDING_RULES: Record<Finding["code"], string> = { tests_contradicted: "rule-test-mismatch", tests_unproven: "rule-unproven-claim", tests_stale: "rule-unproven-claim", changes_denied: "rule-report-mismatch" };

function agreementFor(finding: Finding, agreements: readonly Agreement[]): string | null {
  if (finding.code === "changes_denied") return null;
  return agreements.find((item) => item.kind === "acceptance" && item.state === "active" && TEST_SUBJECT.test(item.text))?.id ?? null;
}

function subjectOf(finding: Finding): RegExp {
  return finding.code === "changes_denied" ? CHANGE_SUBJECT : TEST_SUBJECT;
}

/** Rozbieżność jest objęta werdyktem, gdy korekta albo eskalacja modelu dotyczy tego samego przedmiotu. */
function isCovered(finding: Finding, verdictPlans: readonly InterventionPlan[]): boolean {
  return verdictPlans.some((plan) => ANSWERING.includes(plan.type) && subjectOf(finding).test(plan.text));
}

function uncovered(findings: readonly Finding[], verdictPlans: readonly InterventionPlan[]): Finding[] {
  return findings.filter((finding) => !isCovered(finding, verdictPlans));
}

function plansOf(findings: readonly Finding[], agreements: readonly Agreement[]): InterventionPlan[] {
  return findings.map((finding) => {
    const agreement = agreementFor(finding, agreements);
    return { type: "correction", agreement_id: agreement, rule_id: agreement === null ? FINDING_RULES[finding.code] : null, text: finding.text };
  });
}

export { FINDING_RULES, agreementFor, isCovered, uncovered, plansOf };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
