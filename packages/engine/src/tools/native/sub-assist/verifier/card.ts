// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/verifier/card.ts
// Responsibility:   Moduł card.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Assignment } from "../guard/drivers.ts";
import type { Assessment, GuardStore, Intervention, VerdictStatus } from "../guard/store.ts";
import type { Claims } from "./claims.ts";
import { inspect } from "./facts.ts";
import type { ChangeFact, Finding, FindingCode, TestFact } from "./facts.ts";

/** To materiał dowodowy tury zebrany przy zleceniu oceny, przed werdyktem. */
interface CardDraft {
  turn: number;
  last_seq: number | null;
  partial: boolean;
  report: string;
  claims: Claims;
  changes: ChangeFact[];
  tests: TestFact[];
  findings: Finding[];
}

/** To karta dowodowa tury: materiał dowodowy i werdykt; plik w podkatalogu kart katalogu okna. */
interface EvidenceCard extends CardDraft {
  /** Rozbieżności, których werdykt modelu nie objął; interwencje zgłosił mechanizm. */
  enforced: FindingCode[];
  rule_interventions: string[];
  assessment_id: string;
  status: VerdictStatus | null;
  summary: string;
  interventions: string[];
  saved_at: number;
}

const CARDS_DIRECTORY = "turns";
const CARD_NAME = /^turn-([0-9]+)\.json$/;
const REPORT_CHARS = 4000;
const LIST_ITEMS = 30;
const OUTCOME_LABELS = { passed: "powodzenie", failed: "błąd", unknown: "brak wyniku" } as const;

/** To numer tury materiału: tura zakończona albo tura ostatniego zdarzenia partii niezakończonej. */
function turnOf(assignment: Assignment | null): number | null {
  if (assignment === null) return null;
  return assignment.turn ?? assignment.batch.events.at(-1)?.turn ?? null;
}

function draftOf(assignment: Assignment | null): CardDraft | null {
  const turn = turnOf(assignment);
  if (assignment === null || turn === null) return null;
  const report = assignment.report ?? "";
  const { facts, claims, findings } = inspect(assignment.batch.events, report, turn);
  return { turn, last_seq: assignment.batch.events.at(-1)?.seq ?? null, partial: assignment.partial, report: report.slice(0, REPORT_CHARS), claims, changes: facts.changes, tests: facts.tests, findings };
}

function changeLine(item: ChangeFact): string {
  return "#" + item.seq + " " + item.tool + (item.paths.length === 0 ? "" : " " + item.paths.join(", ")) + (item.failed ? " (błąd)" : "");
}

function testLine(item: TestFact): string {
  return "#" + item.seq + " " + item.tool + " → " + OUTCOME_LABELS[item.outcome];
}

function listed(items: readonly string[], empty: string): string {
  if (items.length === 0) return empty;
  const shown = items.slice(0, LIST_ITEMS).join("; ");
  return items.length <= LIST_ITEMS ? shown : shown + "; … (+" + (items.length - LIST_ITEMS) + ")";
}

function claimsLine(claims: Claims): string {
  const parts = [claims.testsPass === null ? "" : "testy przechodzą („" + claims.testsPass + "”)", claims.noChanges === null ? "" : "brak zmian w plikach („" + claims.noChanges + "”)"];
  return listed(parts.filter((part) => part !== ""), "brak rozpoznanych bez modelu");
}

function findingLine(finding: Finding): string {
  return "- " + finding.code + ": " + finding.text;
}

/** To fakty tury w postaci tekstu dla modelu i dla Operatora. */
function factsText(draft: CardDraft): string {
  const lines = ["zmiany: " + listed(draft.changes.map(changeLine), "brak wywołań zmieniających"), "testy: " + listed(draft.tests.map(testLine), "brak uruchomień testów"), "twierdzenia raportu: " + claimsLine(draft.claims)];
  if (draft.findings.length === 0) lines.push("rozbieżności ustalone bez modelu: brak");
  else lines.push("rozbieżności ustalone bez modelu:", ...draft.findings.map(findingLine));
  return lines.join("\n");
}

function cardsDirectory(store: GuardStore): string {
  return join(dirname(store.statePath), CARDS_DIRECTORY);
}

function saveCard(store: GuardStore, draft: CardDraft, assessment: Assessment, enforced: readonly Finding[], interventions: readonly Intervention[]): EvidenceCard {
  const card: EvidenceCard = { ...draft, enforced: enforced.map((item) => item.code), rule_interventions: interventions.map((item) => item.id), assessment_id: assessment.id, status: assessment.status, summary: assessment.summary, interventions: [...assessment.interventions], saved_at: store.now() };
  store.file(CARDS_DIRECTORY + "/turn-" + draft.turn + ".json", JSON.stringify(card, null, 1) + "\n");
  return card;
}

function cardTurns(store: GuardStore): number[] {
  const directory = cardsDirectory(store);
  if (!existsSync(directory)) return [];
  const turns = readdirSync(directory).map((name) => Number(CARD_NAME.exec(name)?.[1] ?? Number.NaN));
  return turns.filter((turn) => Number.isInteger(turn)).sort((left, right) => left - right);
}

/** To karta wskazanej tury albo, dla `null`, karta najpóźniejszej ocenionej tury. */
function readCard(store: GuardStore, turn: number | null): EvidenceCard | null {
  const wanted = turn ?? cardTurns(store).at(-1) ?? null;
  if (wanted === null) return null;
  const path = join(cardsDirectory(store), "turn-" + wanted + ".json");
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as EvidenceCard;
}

function cardPath(store: GuardStore, turn: number): string {
  return join(cardsDirectory(store), "turn-" + turn + ".json");
}

export { CARDS_DIRECTORY, turnOf, draftOf, factsText, saveCard, cardTurns, readCard, cardPath };
export type { CardDraft, EvidenceCard };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
