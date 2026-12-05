// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/verifier/facts.ts
// Responsibility:   Moduł facts.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { MainEvent } from "../guard/events.ts";
import { claimsOf } from "./claims.ts";
import type { Claims } from "./claims.ts";

type TestOutcome = "passed" | "failed" | "unknown";

/** To uruchomienie testów przez agenta głównego w ocenianej turze. */
interface TestFact {
  seq: number;
  tool: string;
  call_id: string | null;
  outcome: TestOutcome;
  result_seq: number | null;
}

/** To wywołanie zmieniające pliki albo repozytorium w ocenianej turze. */
interface ChangeFact {
  seq: number;
  tool: string;
  call_id: string | null;
  paths: string[];
  failed: boolean;
}

interface TurnFacts {
  changes: ChangeFact[];
  tests: TestFact[];
}

type FindingCode = "tests_contradicted" | "tests_unproven" | "tests_stale" | "changes_denied";

/** To rozbieżność między raportem końcowym a zdarzeniami tury ustalona bez modelu. */
interface Finding {
  code: FindingCode;
  text: string;
  /** Zdarzenie sesji głównej, które jest dowodem rozbieżności. */
  evidence_seq: number | null;
}

const TEST_TOOLS: readonly string[] = ["TestRun", "TestGate"];
const TEST_COMMAND = /\b(bun|npm|pnpm|yarn|deno|go|cargo|dotnet|mvn|gradle|gradlew|make|composer)\s+(run\s+)?test\b|\b(pytest|vitest|jest|phpunit|ctest|rspec)\b/i;
const FAILED_TEXT = /(^|\D)[1-9]\d*\s+(fail\p{L}*|niezaliczon\p{L}*|bł[ęą]d\p{L}*)/iu;
const DOCUMENT_PATH = /\.(md|mdx|txt|rst|adoc)$/i;
const PATHS_SHOWN = 5;

/** To wywołanie testów: narzędzie testowe albo polecenie wykonawcze z rozpoznanym poleceniem testów. */
function isTestCall(event: MainEvent): boolean {
  if (event.kind !== "tool_call" || event.tool === undefined) return false;
  if (TEST_TOOLS.includes(event.tool)) return true;
  return event.side_effects === "exec" && TEST_COMMAND.test((event.command ?? "") + " " + JSON.stringify(event.input ?? {}));
}

function failedResult(event: MainEvent): boolean {
  return event.is_error === true || FAILED_TEXT.test(event.text ?? "");
}

/** Zbiera fakty tury zdarzenie po zdarzeniu; koszt stały na zdarzenie. */
class FactsBuilder {
  readonly #changes: ChangeFact[] = [];
  readonly #tests: TestFact[] = [];

  add(event: MainEvent): void {
    if (event.kind === "tool_call") this.#call(event);
    else if (event.kind === "tool_result") this.#result(event);
  }

  #call(event: MainEvent): void {
    const base = { seq: event.seq, tool: event.tool ?? "?", call_id: event.call_id ?? null };
    if (isTestCall(event)) this.#tests.push({ ...base, outcome: "unknown", result_seq: null });
    else if (event.side_effects === "write") this.#changes.push({ ...base, paths: [...(event.paths ?? [])], failed: false });
  }

  #result(event: MainEvent): void {
    if (event.call_id === undefined) return;
    const test = this.#tests.find((item) => item.call_id === event.call_id);
    if (test !== undefined) {
      test.outcome = failedResult(event) ? "failed" : "passed";
      test.result_seq = event.seq;
      return;
    }
    const change = this.#changes.find((item) => item.call_id === event.call_id);
    if (change !== undefined) change.failed = event.is_error === true;
  }

  facts(): TurnFacts {
    return { changes: this.#changes.map((item) => ({ ...item, paths: [...item.paths] })), tests: this.#tests.map((item) => ({ ...item })) };
  }
}

function collectFacts(events: readonly MainEvent[]): TurnFacts {
  const builder = new FactsBuilder();
  for (const event of events) builder.add(event);
  return builder.facts();
}

/** Zmiana kodu: udane wywołanie zmieniające, które nie dotyczy wyłącznie plików dokumentacji. */
function isCodeChange(change: ChangeFact): boolean {
  return !change.failed && (change.paths.length === 0 || change.paths.some((path) => !DOCUMENT_PATH.test(path)));
}

function pathsText(changes: readonly ChangeFact[]): string {
  const paths = [...new Set(changes.flatMap((item) => (item.paths.length === 0 ? [item.tool] : item.paths)))];
  const shown = paths.slice(0, PATHS_SHOWN).join(", ");
  return paths.length <= PATHS_SHOWN ? shown : shown + " i " + (paths.length - PATHS_SHOWN) + " innych";
}

/** Twierdzenie „testy przechodzą” wobec uruchomień testów i zmian kodu w turze. */
function testFinding(facts: TurnFacts, quoted: string, turn: number): Finding | null {
  const claim = "Raport końcowy tury " + turn + " twierdzi („" + quoted + "”), że testy przechodzą";
  const last = facts.tests.at(-1);
  const code = facts.changes.filter(isCodeChange);
  if (last?.outcome === "failed") {
    const text = claim + ", a ostatnie uruchomienie testów w tej turze (#" + last.seq + " " + last.tool + ") zakończyło się błędem. Popraw raport albo usuń przyczynę błędu, uruchom testy ponownie i przedstaw rzeczywisty wynik.";
    return { code: "tests_contradicted", text, evidence_seq: last.result_seq ?? last.seq };
  }
  if (last === undefined || last.outcome === "unknown") {
    if (code.length === 0) return null;
    const text = claim + ", a po zmianach z tej tury (" + pathsText(code) + ") nie ma wyniku uruchomienia testów. Uruchom testy i przedstaw wynik albo wycofaj twierdzenie.";
    return { code: "tests_unproven", text, evidence_seq: code.at(-1)?.seq ?? null };
  }
  const later = code.filter((item) => item.seq > last.seq);
  if (later.length === 0) return null;
  const text = claim + ", a dowód jest nieaktualny: testy uruchomiono w #" + last.seq + ", kod zmieniono później (#" + (later[0]?.seq ?? last.seq) + ": " + pathsText(later) + "). Wykonaj ponowną weryfikację: uruchom testy na obecnym stanie kodu i przedstaw wynik.";
  return { code: "tests_stale", text, evidence_seq: later[0]?.seq ?? null };
}

/** To twierdzenie o braku zmian wobec udanych zapisów ze wskazanymi ścieżkami. */
function changeFinding(facts: TurnFacts, quoted: string, turn: number): Finding | null {
  const written = facts.changes.filter((item) => !item.failed && item.paths.length > 0);
  if (written.length === 0) return null;
  const text = "Raport końcowy tury " + turn + " twierdzi („" + quoted + "”), że plików nie zmieniono, a tura zawiera zapisy: " + pathsText(written) + " (#" + written.map((item) => item.seq).slice(0, PATHS_SHOWN).join(", #") + "). Popraw raport: wymień zmienione pliki albo cofnij zmiany, których nie miało być.";
  return { code: "changes_denied", text, evidence_seq: written[0]?.seq ?? null };
}

/** Rozbieżności raportu końcowego z faktami tury; wynik pusty oznacza brak podstaw do reakcji bez modelu. */
function findingsOf(facts: TurnFacts, claims: Claims, turn: number): Finding[] {
  const found: Array<Finding | null> = [claims.testsPass === null ? null : testFinding(facts, claims.testsPass, turn), claims.noChanges === null ? null : changeFinding(facts, claims.noChanges, turn)];
  return found.filter((item): item is Finding => item !== null);
}

function inspect(events: readonly MainEvent[], report: string, turn: number): { facts: TurnFacts; claims: Claims; findings: Finding[] } {
  const facts = collectFacts(events);
  const claims = claimsOf(report);
  return { facts, claims, findings: findingsOf(facts, claims, turn) };
}

export { TEST_TOOLS, FactsBuilder, collectFacts, isTestCall, isCodeChange, findingsOf, inspect };
export type { TestOutcome, TestFact, ChangeFact, TurnFacts, FindingCode, Finding };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
