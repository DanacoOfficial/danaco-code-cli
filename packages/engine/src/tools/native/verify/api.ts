// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/api.ts
// Responsibility:   Moduł api.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — usługa integracyjna.
 *
 * Moduł udostępnia wąski, tylko do odczytu interfejs programu weryfikacyjnego dla innych obszarów
 * produktu: zwraca stan dowodów sesji i zadania, ocenia kryteria ukończenia zadania oraz podaje
 * ostatni przebieg testów, ostatni werdykt kontroli jakości i ostatnią analizę kodu. Żadna metoda
 * nie uruchamia poleceń dowodowych ani nie zmienia stanu projektu.
 *
 * Zależności: warstwa rdzenia narzędzi, moduły wspólne, kryteriów ukończenia, dowodów oraz
 * rejestru przebiegów testów programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import type { ToolContext } from "../core/index.ts";
import { listRecords } from "./common.ts";
import { describeCondition, doneVerdict, evaluateDoneWhen, parseDoneWhen } from "./donewhen.ts";
import type { DoneVerdict } from "./donewhen.ts";
import { evaluate, findEvidence } from "./evidence.ts";
import type { EvidenceStatus } from "./evidence.ts";
import { RUNS } from "./runner.ts";
import type { RunCounts, RunRecord } from "./runner.ts";

/** To widok dowodu z jego bieżącym stanem aktualności i zbiorem plików objętych dowodem. */
interface EvidenceView {
  id: string;
  name: string;
  claim: string;
  status: EvidenceStatus;
  at: number;
  changed: string[];
}

/** To dowód z powiązaniem z zadaniem i poleceniem dowodowym. */
interface SessionEvidenceView extends EvidenceView {
  taskId: string | null;
  command: string | null;
}

/** To widok oceny kryteriów ukończenia zadania: werdykt zbiorczy, liczba kryteriów spełnionych i wykaz niespełnionych. */
interface DoneWhenView {
  verdict: DoneVerdict;
  met: number;
  total: number;
  /** To opisy kryteriów niespełnionych albo niesprawdzalnych. */
  missing: string[];
}

/** To widok przebiegu testów: identyfikator, status, framework, liczniki, znacznik czasu i odcisk stanu kodu. */
interface RunView {
  id: string;
  status: string;
  framework: string;
  counts: RunCounts;
  at: number;
  fingerprint: string;
}

/** Widok werdyktu kontroli jakości albo analizy kodu z odciskiem stanu kodu, do którego się odnosi. */
interface VerdictView {
  id: string;
  verdict: string;
  at: number;
  fingerprint: string;
}

/**
 * Wąski interfejs programu `verify` dla programów `tasks` i `session`; integrator podłącza obiekt
 * `verifyService` pod nazwą usługi `verify`. Żadna metoda nie wykonuje poleceń dowodowych.
 */
interface VerifyApi {
  taskEvidence(context: ToolContext, taskId: string): Promise<EvidenceView[]>;
  /** To dowody sesji od najnowszego z bieżącym stanem: najnowszy każdej nazwy, opcjonalnie jednego zadania. */
  evidence(context: ToolContext, filter?: { taskId?: string; limit?: number }): Promise<SessionEvidenceView[]>;
  doneWhen(context: ToolContext, taskId: string | null, doneWhen: unknown, dir?: string): Promise<DoneWhenView>;
  lastTestRun(context: ToolContext, dir?: string): RunView | null;
  lastGate(context: ToolContext, dir?: string): VerdictView | null;
  lastAnalysis(context: ToolContext, dir?: string): VerdictView | null;
}

interface StoredVerdict {
  id: string;
  at: number;
  dir: string;
  verdict: string;
  fingerprint: string | { id: string };
}

function lastVerdict(context: ToolContext, kind: string, dir: string | undefined): VerdictView | null {
  const found = listRecords<StoredVerdict>(context, kind).find((item) => dir === undefined || item.dir === dir);
  if (found === undefined) return null;
  return { id: found.id, verdict: found.verdict, at: found.at, fingerprint: typeof found.fingerprint === "string" ? found.fingerprint : found.fingerprint.id };
}

/** Implementacja interfejsu integracyjnego programu weryfikacyjnego udostępniana pod nazwą usługi `verify`. */
const verifyService: VerifyApi = {
  async taskEvidence(context, taskId) {
    const states = await evaluate(context, findEvidence(context, { taskId, latestPerName: true }));
    return states.map((state) => ({ id: state.evidence.id, name: state.evidence.name, claim: state.evidence.claim, status: state.status, at: state.evidence.at, changed: state.changed }));
  },
  async evidence(context, filter = {}) {
    const found = findEvidence(context, { taskId: filter.taskId, latestPerName: true }).slice(0, filter.limit ?? 50);
    const states = await evaluate(context, found);
    return states.map((state) => ({
      id: state.evidence.id,
      name: state.evidence.name,
      claim: state.evidence.claim,
      status: state.status,
      at: state.evidence.at,
      changed: state.changed,
      taskId: state.evidence.taskId,
      command: state.evidence.command,
    }));
  },
  async doneWhen(context, taskId, doneWhen, dir) {
    const results = await evaluateDoneWhen(context, parseDoneWhen(doneWhen), { taskId, dir: dir ?? context.cwd, execute: false, input: {} });
    return { verdict: doneVerdict(results), met: results.filter((item) => item.met).length, total: results.length, missing: results.filter((item) => !item.met).map((item) => describeCondition(item.condition) + ": " + item.detail) };
  },
  lastTestRun(context, dir) {
    const found = listRecords<RunRecord>(context, RUNS).find((item) => dir === undefined || item.dir === dir);
    return found === undefined ? null : { id: found.id, status: found.status, framework: found.framework, counts: found.counts, at: found.at, fingerprint: found.fingerprint.id };
  },
  lastGate: (context, dir) => lastVerdict(context, "gates", dir),
  lastAnalysis: (context, dir) => lastVerdict(context, "analyses", dir),
};

export { verifyService };
export type { VerifyApi, EvidenceView, SessionEvidenceView, DoneWhenView, RunView, VerdictView };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
