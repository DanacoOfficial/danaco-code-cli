// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/evidence.ts
// Responsibility:   Moduł evidence.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — zapis i ocena dowodów pracy.
 *
 * Moduł tworzy, przechowuje i ocenia dowody pracy: dowód oparty na poleceniu powstaje z wykonania
 * polecenia i utrwala jego kod wyjścia, skrót wyjścia oraz odcisk stanu kodu, a dowód oparty na
 * wskazaniu odwołuje się do zapisanego przebiegu testów, werdyktu kontroli jakości albo analizy
 * kodu bez ponownego wykonania. Każdy rekord jest niezmienny i opieczętowany skrótem treści; moduł
 * wyznacza aktualność dowodów względem bieżącego odcisku kodu w ich zakresie oraz obsługuje ich
 * odwołanie.
 *
 * Zależności: warstwa rdzenia narzędzi, moduł kontroli bezpieczeństwa oraz moduły wspólny i odcisku
 * stanu kodu programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { sha256 } from "../safety/index.ts";
import { checkCommandLine, commandLineArgv, fullOutput, listRecords, loadRecord, readPolicy, recordId, requirePermission, saveRecord } from "./common.ts";
import { FingerprintCache, codeFingerprint, fingerprintDelta } from "./fingerprint.ts";

/** To nazwa rodzaju rekordów sesji przechowujących dowody pracy. */
const EVIDENCE = "evidence";
const REVOCATIONS = "revocations";
const REFERENCE_KINDS: Record<string, string> = { run: "runs", gate: "gates", an: "analyses" };

/** To stan dowodu względem bieżącego stanu projektu: aktualny, nieaktualny, niepotwierdzony, odwołany albo naruszony. */
type EvidenceStatus = "AKTUALNY" | "NIEAKTUALNY" | "NIEPOTWIERDZONY" | "ODWOŁANY" | "NARUSZONY";

/** Twierdzenie o pracy z dowodem; rekord jest niezmienny i opieczętowany skrótem treści. */
interface Evidence {
  id: string;
  at: number;
  name: string;
  claim: string;
  taskId: string | null;
  kind: "command" | "reference";
  command: string | null;
  reference: string | null;
  dir: string;
  scope: string[];
  expectExit: number;
  expectOutput: string | null;
  exitCode: number | null;
  timedOut: boolean;
  confirmed: boolean;
  outputSha: string;
  outputPath: string;
  outputChars: number;
  fingerprint: string;
  durationMs: number;
  seal: string;
}

/** To zapis odwołania dowodu: identyfikator, chwila odwołania i uzasadnienie. */
interface Revocation {
  id: string;
  at: number;
  reason: string;
}

/** Dowód wraz z oceną stanu: status, pliki zmienione od zapisu oraz znacznik, czy wykaz zmian jest znany. */
interface EvidenceState {
  evidence: Evidence;
  status: EvidenceStatus;
  /** Pliki zmienione od zapisu dowodu; puste, gdy wykaz nie jest znany. */
  changed: string[];
  changedKnown: boolean;
}

/** To opis polecenia zapisującego dowód: twierdzenie, nazwa, zadanie, polecenie, katalog, zakres ścieżek oraz oczekiwany kod i wynik. */
interface CommandSpec {
  claim: string;
  name: string | null;
  taskId: string | null;
  command: string;
  dir: string;
  scope: string[];
  expectExit: number;
  expectOutput: string | null;
  timeoutS: number | undefined;
  input: Record<string, unknown>;
  /** Przyrostek identyfikatora, gdy jedno wywołanie zapisuje kilka dowodów. */
  suffix?: number;
}

/** Wyznacza pieczęć dowodu jako skrót jego treści z pominięciem samego pola pieczęci; służy do wykrycia naruszenia rekordu. */
function sealOf(evidence: Evidence): string {
  const { seal: _seal, ...body } = evidence;
  return sha256(JSON.stringify(body));
}

function store(context: ToolContext, evidence: Evidence): Evidence {
  evidence.seal = sealOf(evidence);
  saveRecord(context, EVIDENCE, evidence.id, evidence);
  context.audit({ event: "evidence_record", evidence: evidence.id, confirmed: evidence.confirmed, task: evidence.taskId, fingerprint: evidence.fingerprint });
  return evidence;
}

function evidenceId(context: ToolContext, suffix: number | undefined): string {
  const base = recordId("ev", context);
  return suffix === undefined || suffix === 0 ? base : base + "." + String(suffix);
}

function outputMatches(pattern: string | null, output: string): boolean {
  if (pattern === null) return true;
  try {
    return new RegExp(pattern, "m").test(output);
  } catch {
    throw new ToolError("invalid_argument", "expect_output: niepoprawne wyrażenie regularne.");
  }
}

/** Wykonuje polecenie dowodowe i zapisuje dowód z kodem wyjścia, skrótem wyjścia i odciskiem kodu. */
async function recordCommand(context: ToolContext, spec: CommandSpec): Promise<Evidence> {
  checkCommandLine(context, spec.command);
  outputMatches(spec.expectOutput, "");
  await requirePermission(context, "exec", spec.input, spec.command);
  const limit = readPolicy(context.env).commandTimeoutS;
  context.emit("dowód: " + spec.command.slice(0, 150));
  const outcome = await context.spawn({ argv: commandLineArgv(spec.command), cwd: spec.dir, timeoutMs: Math.min(spec.timeoutS ?? limit, limit) * 1000, env: { CI: "1", NO_COLOR: "1" } });
  const fingerprint = await codeFingerprint(context, spec.dir, spec.scope);
  const output = fullOutput(outcome, "stdout") + "\n" + fullOutput(outcome, "stderr");
  const id = evidenceId(context, spec.suffix);
  return store(context, {
    id,
    at: context.clock.now(),
    name: spec.name ?? id,
    claim: spec.claim,
    taskId: spec.taskId,
    kind: "command",
    command: spec.command,
    reference: null,
    dir: spec.dir,
    scope: spec.scope,
    expectExit: spec.expectExit,
    expectOutput: spec.expectOutput,
    exitCode: outcome.exitCode,
    timedOut: outcome.timedOut,
    confirmed: !outcome.timedOut && outcome.exitCode === spec.expectExit && outputMatches(spec.expectOutput, output),
    outputSha: sha256(output),
    outputPath: outcome.stdoutPath,
    outputChars: outcome.stdoutChars + outcome.stderrChars,
    fingerprint: fingerprint.id,
    durationMs: Math.round(outcome.durationMs),
    seal: "",
  });
}

interface ReferencedRecord {
  id: string;
  dir: string;
  status?: string;
  verdict?: string;
  exitCode?: number | null;
  outputSha?: string;
  outputPath?: string;
  fingerprint: string | { id: string };
  durationMs?: number;
}

/** Zapisuje dowód wskazujący zapisany przebieg testów, bramkę albo analizę, bez ponownego wykonania. */
function recordReference(context: ToolContext, spec: { claim: string; name: string | null; taskId: string | null; reference: string }): Evidence {
  const kind = REFERENCE_KINDS[spec.reference.split("-")[0] ?? ""];
  const source = kind === undefined ? null : loadRecord<ReferencedRecord>(context, kind, spec.reference);
  if (source === null) throw new ToolError("not_found", "Brak rekordu " + spec.reference + " w tej sesji.");
  const id = evidenceId(context, undefined);
  const outcome = source.status ?? source.verdict ?? "";
  return store(context, {
    id,
    at: context.clock.now(),
    name: spec.name ?? id,
    claim: spec.claim,
    taskId: spec.taskId,
    kind: "reference",
    command: null,
    reference: spec.reference,
    dir: source.dir,
    scope: [],
    expectExit: 0,
    expectOutput: null,
    exitCode: source.exitCode ?? null,
    timedOut: false,
    confirmed: outcome.toLowerCase() === "pass",
    outputSha: source.outputSha ?? sha256(JSON.stringify(source)),
    outputPath: source.outputPath ?? context.session.path("verify", kind ?? "", spec.reference + ".json"),
    outputChars: 0,
    fingerprint: typeof source.fingerprint === "string" ? source.fingerprint : source.fingerprint.id,
    durationMs: source.durationMs ?? 0,
    seal: "",
  });
}

/** To mapa odwołań dowodów w sesji, indeksowana identyfikatorem dowodu. */
function revocations(context: ToolContext): Map<string, Revocation> {
  return new Map(listRecords<Revocation>(context, REVOCATIONS).map((item) => [item.id, item]));
}

/**
 * Odwołuje dowód o podanym identyfikatorze, zapisując rekord odwołania z przyczyną.
 *
 * @param context Kontekst narzędzia udostępniający pamięć rekordów sesji oraz zegar i dziennik audytu.
 * @param id Identyfikator odwoływanego dowodu.
 * @param reason Przyczyna odwołania zapisywana w rekordzie odwołania.
 * @returns Odwołany dowód w postaci, w jakiej został zapisany.
 * @throws ToolError o kodzie `not_found`, gdy dowód o podanym identyfikatorze nie istnieje.
 */
function revoke(context: ToolContext, id: string, reason: string): Evidence {
  const evidence = loadRecord<Evidence>(context, EVIDENCE, id);
  if (evidence === null) throw new ToolError("not_found", "Brak dowodu " + id + ".");
  saveRecord(context, REVOCATIONS, id, { id, at: context.clock.now(), reason } satisfies Revocation);
  context.audit({ event: "evidence_revoke", evidence: id });
  return evidence;
}

/** To filtr wykazu dowodów: identyfikator, nazwa, zadanie oraz ograniczenie do najnowszego dowodu każdej nazwy. */
interface EvidenceFilter {
  id?: string | undefined;
  name?: string | undefined;
  taskId?: string | undefined;
  /** Zostawia najnowszy dowód każdej nazwy. */
  latestPerName?: boolean;
}

/** To dowody sesji od najnowszego, po filtrze. */
function findEvidence(context: ToolContext, filter: EvidenceFilter = {}): Evidence[] {
  if (filter.id !== undefined) {
    const single = loadRecord<Evidence>(context, EVIDENCE, filter.id);
    if (single === null) throw new ToolError("not_found", "Brak dowodu " + filter.id + ".");
    return [single];
  }
  const seen = new Set<string>();
  return listRecords<Evidence>(context, EVIDENCE).filter((item) => {
    if (filter.name !== undefined && item.name !== filter.name) return false;
    if (filter.taskId !== undefined && item.taskId !== filter.taskId) return false;
    if (filter.latestPerName !== true) return true;
    if (seen.has(item.name)) return false;
    seen.add(item.name);
    return true;
  });
}

/** Ocenia aktualność dowodów względem bieżącego odcisku kodu w ich zakresie. */
async function evaluate(context: ToolContext, items: readonly Evidence[], cache: FingerprintCache = new FingerprintCache(context)): Promise<EvidenceState[]> {
  const revoked = revocations(context);
  const states: EvidenceState[] = [];
  for (const evidence of items) {
    const state: EvidenceState = { evidence, status: "AKTUALNY", changed: [], changedKnown: true };
    if (sealOf(evidence) !== evidence.seal) state.status = "NARUSZONY";
    else if (revoked.has(evidence.id)) state.status = "ODWOŁANY";
    else if (!evidence.confirmed) state.status = "NIEPOTWIERDZONY";
    else {
      const current = await cache.get(evidence.dir, evidence.scope);
      if (current.id !== evidence.fingerprint) {
        const delta = fingerprintDelta(context, evidence.fingerprint, current.id);
        state.status = "NIEAKTUALNY";
        state.changed = delta.changed;
        state.changedKnown = delta.known;
      }
    }
    states.push(state);
  }
  return states;
}

/** Składa jednowierszowy opis dowodu: identyfikator, twierdzenie, rodzaj potwierdzenia, skrót wyniku i odcisk stanu kodu. */
function describeEvidence(evidence: Evidence): string {
  const proof = evidence.kind === "command" ? "kod " + (evidence.timedOut ? "limit czasu" : String(evidence.exitCode)) + " (oczekiwany " + String(evidence.expectExit) + ")" : "rekord " + String(evidence.reference);
  const named = evidence.name === evidence.id ? "" : " [" + evidence.name + "]";
  return evidence.id + named + " „" + evidence.claim + "” | " + proof + " | wynik " + evidence.outputSha.slice(0, 12) + " | odcisk " + evidence.fingerprint + (evidence.taskId === null ? "" : " | zadanie " + evidence.taskId);
}

/** Składa jednowierszowy opis stanu dowodu wraz z informacją o zmianach albo przyczynie braku aktualności. */
function describeState(state: EvidenceState): string {
  const evidence = state.evidence;
  const named = evidence.name === evidence.id ? "" : " [" + evidence.name + "]";
  let detail = "";
  if (state.status === "NIEAKTUALNY") {
    const files = state.changedKnown ? "zmieniono plików " + String(state.changed.length) + ": " + state.changed.slice(0, 5).join(", ") + (state.changed.length > 5 ? ", …" : "") : "kod zmieniony od zapisu";
    detail = " | " + files + (evidence.kind === "command" ? " | odśwież: EvidenceVerify action=refresh evidence_id=" + evidence.id : " | ponów źródło " + String(evidence.reference));
  } else if (state.status === "NIEPOTWIERDZONY") detail = " | " + (evidence.kind === "command" ? "kod " + String(evidence.exitCode) + ", oczekiwany " + String(evidence.expectExit) : "rekord " + String(evidence.reference) + " bez wyniku PASS") + " | wyjście: " + evidence.outputPath;
  else if (state.status === "NARUSZONY") detail = " | rekord zmieniony po zapisie";
  return evidence.id + named + " " + state.status + " „" + evidence.claim + "”" + detail;
}

export { EVIDENCE, recordCommand, recordReference, revoke, revocations, findEvidence, evaluate, describeEvidence, describeState, sealOf };
export type { Evidence, EvidenceState, EvidenceStatus, EvidenceFilter, CommandSpec, Revocation };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
