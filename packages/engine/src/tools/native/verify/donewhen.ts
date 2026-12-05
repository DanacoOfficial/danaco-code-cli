// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/donewhen.ts
// Responsibility:   Moduł donewhen.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — ocena kryteriów ukończenia zadania.
 *
 * Moduł przetwarza deklarację kryteriów ukończenia zadania (`done_when`) na wykaz warunków i ocenia
 * je maszynowo: warunek oparty na poleceniu rozstrzyga aktualny dowód albo wykonanie polecenia,
 * warunek oparty na nazwanym dowodzie rozstrzyga stan tego dowodu, a warunek opisowy pozostaje
 * niesprawdzalny maszynowo. Z wyników wyprowadza łączny werdykt ukończenia oraz ich opisy tekstowe.
 *
 * Zależności: warstwa rdzenia narzędzi oraz moduły dowodów i pamięci podręcznej odcisków stanu kodu
 * programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import type { ToolContext } from "../core/index.ts";
import { evaluate, findEvidence, recordCommand } from "./evidence.ts";
import type { Evidence, EvidenceState } from "./evidence.ts";
import { FingerprintCache } from "./fingerprint.ts";

/** Kryterium ukończenia zadania: polecenie z oczekiwanym kodem wyjścia, odwołanie do dowodu albo kryterium opisowe. */
type Condition = { kind: "command"; command: string; expectExit: number } | { kind: "evidence"; name: string } | { kind: "manual"; text: string };

/** Wynik oceny kryterium ukończenia: kryterium, znacznik spełnienia, możliwość oceny maszynowej, szczegół oraz powiązany dowód. */
interface ConditionResult {
  condition: Condition;
  met: boolean;
  /** Fałsz dla kryterium opisowego, którego nie da się ocenić maszynowo. */
  checkable: boolean;
  detail: string;
  evidence: string | null;
}

/** Opcje oceny kryteriów ukończenia: zadanie, katalog projektu, zgoda na wykonanie poleceń oraz dane wejściowe wywołania. */
interface DoneWhenOptions {
  taskId: string | null;
  dir: string;
  /** Wykonuje polecenie kryterium, gdy brakuje aktualnego dowodu. */
  execute: boolean;
  input: Record<string, unknown>;
}

/** Ogólny werdykt oceny kryteriów ukończenia: spełnione, niespełnione albo niepełne. */
type DoneVerdict = "SPEŁNIONE" | "NIESPEŁNIONE" | "NIEPEŁNE";

function toCondition(raw: unknown): Condition {
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    const item = raw as Record<string, unknown>;
    if (typeof item["command"] === "string" && item["command"].trim() !== "")
      return { kind: "command", command: item["command"].trim(), expectExit: typeof item["expect_exit"] === "number" ? item["expect_exit"] : 0 };
    if (typeof item["evidence"] === "string" && item["evidence"] !== "") return { kind: "evidence", name: item["evidence"] };
    return { kind: "manual", text: JSON.stringify(raw) };
  }
  return { kind: "manual", text: String(raw) };
}

/** Zamienia `done_when` zadania (obiekt, tablica, tekst JSON albo opis) na wykaz kryteriów. */
function parseDoneWhen(raw: unknown): Condition[] {
  if (raw === undefined || raw === null || raw === "") return [];
  if (typeof raw === "string") {
    const text = raw.trim();
    if (text.startsWith("{") || text.startsWith("[")) {
      try {
        return parseDoneWhen(JSON.parse(text));
      } catch {
        return [{ kind: "manual", text }];
      }
    }
    return [{ kind: "manual", text }];
  }
  return Array.isArray(raw) ? raw.map(toCondition) : [toCondition(raw)];
}

/** Składa czytelny opis warunku kryterium ukończenia zależnie od jego rodzaju. */
function describeCondition(condition: Condition): string {
  if (condition.kind === "command") return "polecenie „" + condition.command + "” → kod " + String(condition.expectExit);
  if (condition.kind === "evidence") return "dowód „" + condition.name + "”";
  return "opis „" + condition.text + "”";
}

function fromState(condition: Condition, state: EvidenceState): ConditionResult {
  const met = state.status === "AKTUALNY";
  return { condition, met, checkable: true, detail: state.evidence.id + " " + state.status, evidence: state.evidence.id };
}

function commandCandidate(context: ToolContext, condition: { command: string; expectExit: number }, taskId: string | null): Evidence | undefined {
  return findEvidence(context).find(
    (item) => item.kind === "command" && item.command === condition.command && item.expectExit === condition.expectExit && (item.taskId === null || taskId === null || item.taskId === taskId),
  );
}

async function evaluateCommand(context: ToolContext, condition: Extract<Condition, { kind: "command" }>, options: DoneWhenOptions, index: number, cache: FingerprintCache): Promise<ConditionResult> {
  const known = commandCandidate(context, condition, options.taskId);
  if (known !== undefined) {
    const [state] = await evaluate(context, [known], cache);
    if (state !== undefined && (state.status === "AKTUALNY" || !options.execute)) return fromState(condition, state);
  }
  if (!options.execute) return { condition, met: false, checkable: true, detail: "brak aktualnego dowodu", evidence: null };
  const evidence = await recordCommand(context, {
    claim: "done_when: " + condition.command,
    name: null,
    taskId: options.taskId,
    command: condition.command,
    dir: options.dir,
    scope: [],
    expectExit: condition.expectExit,
    expectOutput: null,
    timeoutS: undefined,
    input: options.input,
    suffix: index + 1,
  });
  const detail = evidence.id + (evidence.confirmed ? " AKTUALNY (wykonano)" : " NIEPOTWIERDZONY: kod " + String(evidence.exitCode) + " | wyjście: " + evidence.outputPath);
  return { condition, met: evidence.confirmed, checkable: true, detail, evidence: evidence.id };
}

async function evaluateNamed(context: ToolContext, name: string, condition: Condition, cache: FingerprintCache): Promise<ConditionResult> {
  const found = /^ev-[0-9]+(\.[0-9]+)?$/.test(name) ? findEvidence(context).find((item) => item.id === name) : findEvidence(context, { name })[0];
  if (found === undefined) return { condition, met: false, checkable: true, detail: "brak dowodu o tej nazwie (EvidenceRecord name=" + name + ")", evidence: null };
  const [state] = await evaluate(context, [found], cache);
  return fromState(condition, state as EvidenceState);
}

/** Ocenia kryteria `done_when` maszynowo: po aktualnych dowodach albo przez wykonanie polecenia. */
async function evaluateDoneWhen(context: ToolContext, conditions: readonly Condition[], options: DoneWhenOptions): Promise<ConditionResult[]> {
  const cache = new FingerprintCache(context);
  const results: ConditionResult[] = [];
  for (const [index, condition] of conditions.entries()) {
    if (condition.kind === "command") results.push(await evaluateCommand(context, condition, options, index, cache));
    else if (condition.kind === "evidence") results.push(await evaluateNamed(context, condition.name, condition, cache));
    else results.push({ condition, met: false, checkable: false, detail: "kryterium opisowe: wymaga postaci {command, expect_exit} albo {evidence}", evidence: null });
  }
  return results;
}

/**
 * Wyprowadza łączny werdykt ukończenia z wyników poszczególnych warunków.
 *
 * @param results Wyniki oceny warunków kryterium ukończenia.
 * @returns Werdykt `NIESPEŁNIONE`, gdy którykolwiek sprawdzalny warunek nie jest spełniony;
 *   `NIEPEŁNE`, gdy wykaz jest pusty albo zawiera warunek niesprawdzalny maszynowo; w pozostałych
 *   przypadkach `SPEŁNIONE`.
 */
function doneVerdict(results: readonly ConditionResult[]): DoneVerdict {
  if (results.some((item) => item.checkable && !item.met)) return "NIESPEŁNIONE";
  return results.length === 0 || results.some((item) => !item.checkable) ? "NIEPEŁNE" : "SPEŁNIONE";
}

/** Składa jednowierszowy opis wyniku warunku ze znacznikiem stanu oraz opisem i szczegółem warunku. */
function describeResult(result: ConditionResult): string {
  const mark = result.met ? "OK" : result.checkable ? "BRAK" : "NIESPRAWDZALNE";
  return mark + " " + describeCondition(result.condition) + ": " + result.detail;
}

export { parseDoneWhen, evaluateDoneWhen, doneVerdict, describeResult, describeCondition };
export type { Condition, ConditionResult, DoneWhenOptions, DoneVerdict };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
