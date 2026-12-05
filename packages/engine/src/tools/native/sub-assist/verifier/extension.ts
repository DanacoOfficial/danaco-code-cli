// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/verifier/extension.ts
// Responsibility:   Moduł extension.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolResult } from "../../core/index.ts";
import { STATUS_LABELS, actuatorsOf, defaultBrief, interventionLine } from "../guard/assess.ts";
import type { BriefInput, GuardRuntime } from "../guard/assess.ts";
import { agreementLine } from "../guard/ledger.ts";
import type { Assessment, Intervention } from "../guard/store.ts";
import type { GuardExtension } from "../guard/tool.ts";
import { cardPath, draftOf, factsText, readCard, saveCard } from "./card.ts";
import type { CardDraft, EvidenceCard } from "./card.ts";
import type { Finding } from "./facts.ts";
import { plansOf, uncovered } from "./rules.ts";

type Input = Record<string, unknown>;

const DRAFTS_KEEP = 20;
const OUTCOMES = ["all", "ok", "violation", "unclear", "failed"] as const;
const TURN: JsonSchemaProperty = { type: "integer", minimum: 1, description: "Numer tury agenta głównego. Domyślnie najpóźniejsza oceniona tura." };
const OUTCOME: JsonSchemaProperty = { type: "string", enum: [...OUTCOMES], description: "Filtr wykazu: ok, violation, unclear, failed (ocena nieudana) albo all. Domyślnie all." };

/** Kryteria odbioru z rejestru jako osobny blok zlecenia; każde wymaga dowodu spełnienia. */
function criteriaBlock(input: BriefInput): string {
  const criteria = input.agreements.filter((item) => item.kind === "acceptance" && item.state === "active");
  const body = criteria.length === 0 ? "brak kryteriów odbioru w rejestrze" : criteria.map(agreementLine).join("\n");
  return "<kryteria_odbioru>\n" + body + "\n</kryteria_odbioru>";
}

function turnOfInput(input: Input): number | null {
  return typeof input["turn"] === "number" ? input["turn"] : null;
}

function verdictLine(item: Assessment): string {
  const status = item.state === "failed" ? "ocena nieudana: " + (item.error ?? "błąd") : item.status === null ? (item.state === "running" ? "w toku" : "odpowiedź") : STATUS_LABELS[item.status];
  const turn = item.turn === null ? "bez tury" : "tura " + item.turn;
  const interventions = item.interventions.length === 0 ? "" : " · interwencje: " + item.interventions.join(", ");
  return item.id + " " + turn + " [" + status + "]" + (item.summary === "" ? "" : " " + item.summary) + interventions;
}

function matchesOutcome(item: Assessment, outcome: string): boolean {
  if (outcome === "all") return true;
  return outcome === "failed" ? item.state === "failed" : item.status === outcome;
}

/** To wykaz werdyktów: oceny tur w kolejności, z wynikiem i interwencjami. */
async function runVerdicts(input: Input, runtime: GuardRuntime): Promise<ToolResult> {
  const outcome = typeof input["outcome"] === "string" ? input["outcome"] : "all";
  const items = runtime.store.read().assessments.filter((item) => matchesOutcome(item, outcome)).slice(-runtime.settings.listLimit);
  return { text: items.length === 0 ? "brak werdyktów" : items.map(verdictLine).join("\n"), data: { assessments: items } };
}

function cardText(card: EvidenceCard): string {
  const status = card.status === null ? "odpowiedź" : STATUS_LABELS[card.status];
  const head = "tura " + card.turn + (card.partial ? " (niezakończona)" : "") + " · " + card.assessment_id + " [" + status + "]" + (card.summary === "" ? "" : " " + card.summary);
  const all = [...card.interventions, ...card.rule_interventions];
  return [head, factsText(card), all.length === 0 ? "interwencje: brak" : "interwencje: " + all.join(", ")].join("\n");
}

function requireCard(runtime: GuardRuntime, turn: number | null): EvidenceCard {
  const card = readCard(runtime.store, turn);
  if (card === null) throw new ToolError("not_found", turn === null ? "Żadna tura nie ma jeszcze karty dowodowej." : "Tura " + turn + " nie ma karty dowodowej.", "Kartę zapisuje ocena zakończona werdyktem; wykaz ocen podaje polecenie verdicts.");
  return card;
}

/** To karta dowodowa tury: zmiany, uruchomienia testów, twierdzenia raportu, rozbieżności i werdykt. */
async function runEvidence(input: Input, runtime: GuardRuntime): Promise<ToolResult> {
  const card = requireCard(runtime, turnOfInput(input));
  return { text: cardText(card), data: { card, card_path: cardPath(runtime.store, card.turn) } };
}

function recheckText(card: EvidenceCard | null): string {
  const scope = card === null ? "wyniku ostatniej tury" : "wyniku tury " + card.turn;
  const claims = card === null ? [] : [card.claims.testsPass, card.claims.noChanges].filter((item): item is string => item !== null);
  const quoted = claims.length === 0 ? "" : " Twierdzenia do udowodnienia: " + claims.map((item) => "„" + item + "”").join("; ") + ".";
  return "Operator żąda ponownej weryfikacji " + scope + "." + quoted + " Uruchom testy na obecnym stanie kodu, przedstaw rzeczywisty wynik i wykaz zmienionych plików; twierdzenie bez dowodu wycofaj.";
}

/** To żądanie ponownej weryfikacji: wiadomość Operatora natychmiast do agenta głównego. */
async function runRecheck(input: Input, runtime: GuardRuntime): Promise<ToolResult> {
  const turn = turnOfInput(input);
  const card = turn === null ? readCard(runtime.store, null) : requireCard(runtime, turn);
  const text = recheckText(card);
  await runtime.store.eventAsync("operator_message", runtime.context.call.id, null, { kind: "recheck", text, turn: card?.turn ?? null });
  const meta = { origin: "operator" as const, turn: card?.turn ?? null, event_seq: runtime.port?.lastSeq() ?? null, assessment_id: null, work_id: runtime.context.call.id };
  const done = await runtime.interventions.submit([{ type: "correction", agreement_id: null, text }], meta, "auto", actuatorsOf(runtime));
  return { text: done.map(interventionLine).join("\n"), data: { interventions: done }, isError: done.some((item) => item.state === "failed") };
}

/** Zgłasza korekty za rozbieżności ustalone bez modelu; tryb zgody Operatora obowiązuje także tutaj. */
async function enforce(runtime: GuardRuntime, findings: readonly Finding[], turn: number, assessmentId: string | null): Promise<Intervention[]> {
  if (findings.length === 0) return [];
  const meta = { origin: "rule" as const, turn, event_seq: findings[0]?.evidence_seq ?? null, assessment_id: assessmentId, work_id: runtime.context.call.id };
  return runtime.interventions.submit(plansOf(findings, runtime.ledger.active()), meta, runtime.modes().autonomy, actuatorsOf(runtime));
}

/** Okno, z którego pochodzi materiał tury. */
const owners = new WeakMap<CardDraft, string>();

function draftKey(draft: CardDraft): string {
  return (owners.get(draft) ?? "") + ":" + draft.turn + ":" + String(draft.last_seq);
}

/** Tury, których ocena modelu nie powiodła się: rozbieżności ustalone bez modelu nie giną; ponowienie oceny ich nie powtarza. */
async function enforceFailed(runtime: GuardRuntime, drafts: Map<number, CardDraft>, handled: Set<string>): Promise<void> {
  const failed = runtime.store.read().assessments.filter((item) => item.state === "failed");
  for (const draft of [...drafts.values()]) {
    if (!failed.some((item) => item.turn === draft.turn && item.last_seq === draft.last_seq)) continue;
    drafts.delete(draft.turn);
    if (handled.has(draftKey(draft))) continue;
    handled.add(draftKey(draft));
    for (const key of [...handled].slice(0, -DRAFTS_KEEP)) handled.delete(key);
    await enforce(runtime, draft.findings, draft.turn, null);
  }
}

/** To rozszerzenie weryfikatora: zlecenie z faktami tury, reguły wyniku i karta dowodowa po werdykcie, polecenia roli. */
function createExtension(): GuardExtension {
  const drafts = new Map<number, CardDraft>();
  const handled = new Set<string>();
  return {
    brief(input) {
      const parts = [defaultBrief(input), criteriaBlock(input)];
      const draft = draftOf(input.assignment);
      if (draft !== null) {
        owners.set(draft, input.stateKey ?? "");
        drafts.set(draft.turn, draft);
        for (const turn of [...drafts.keys()].slice(0, -DRAFTS_KEEP)) drafts.delete(turn);
        parts.push('<fakty_tury tura="' + draft.turn + '">\n' + factsText(draft) + "\n</fakty_tury>");
      }
      return parts.join("\n");
    },
    async afterVerdict(verdict, assessment, runtime) {
      const draft = assessment.turn === null ? undefined : drafts.get(assessment.turn);
      let done: Intervention[] = [];
      if (draft !== undefined) {
        drafts.delete(draft.turn);
        const pending = handled.has(draftKey(draft)) ? [] : uncovered(draft.findings, verdict.interventions);
        done = await enforce(runtime, pending, draft.turn, assessment.id);
        saveCard(runtime.store, draft, assessment, pending, done);
      }
      await enforceFailed(runtime, drafts, handled);
      return done;
    },
    /** Ocena nieudana: rozbieżności ustalone bez modelu są zgłaszane od razu. */
    async afterFailure(_assessment, runtime) {
      await enforceFailed(runtime, drafts, handled);
    },
    commands: {
      verdicts: { description: "wykaz werdyktów tur z wynikiem i interwencjami", sideEffects: "read", properties: { outcome: OUTCOME }, run: runVerdicts },
      evidence: { description: "karta dowodowa tury: zmiany, uruchomienia testów, twierdzenia raportu, rozbieżności, werdykt", sideEffects: "read", properties: { turn: TURN }, run: runEvidence },
      recheck: { description: "żądanie ponownej weryfikacji wyniku tury wysyłane natychmiast do agenta głównego", properties: { turn: TURN }, run: runRecheck },
    },
  };
}

export { OUTCOMES, createExtension, criteriaBlock, verdictLine, cardText, recheckText };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
