// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/evidencetools.ts
// Responsibility:   Moduł evidencetools.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — narzędzia dowodów pracy.
 *
 * Moduł definiuje narzędzia `EvidenceRecord` i `EvidenceVerify` Code CLI. Pierwsze zapisuje
 * twierdzenie o wykonanej pracy wraz z dowodem — z wykonania polecenia albo ze wskazania zapisanego
 * przebiegu testów, werdyktu kontroli jakości lub analizy kodu — oraz udostępnia wykaz i odwołanie
 * dowodów. Drugie ocenia aktualność dowodów względem bieżącego stanu kodu i spełnienie kryteriów
 * ukończenia zadania oraz pozwala ponownie wykonać polecenia dowodów nieaktualnych i niepotwierdzonych.
 *
 * Zależności: warstwa rdzenia narzędzi oraz moduły wspólny, kryteriów ukończenia i dowodów programu,
 * a także usługa listy zadań sesji udostępniana pod nazwą `tasks`.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { readFileSync } from "node:fs";
import { ToolError, cleanOutput, defineCommandTool } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../core/index.ts";
import { PATH_PROPERTY, POOL, headLines, optionalNumber, optionalString, projectDir, strings } from "./common.ts";
import { describeResult, doneVerdict, evaluateDoneWhen, parseDoneWhen } from "./donewhen.ts";
import type { ConditionResult, DoneVerdict } from "./donewhen.ts";
import { describeEvidence, describeState, evaluate, findEvidence, recordCommand, recordReference, revocations, revoke } from "./evidence.ts";
import type { Evidence, EvidenceState } from "./evidence.ts";

/** Wąski interfejs programu `tasks` podłączany przez integratora pod nazwą usługi `tasks`. */
interface TasksApi {
  get(taskId: string): TaskView | undefined | null | Promise<TaskView | undefined | null>;
}

/** Widok zadania udostępniany przez usługę listy zadań: identyfikator, temat, status i kryteria ukończenia. */
interface TaskView {
  id: string;
  subject?: string;
  status?: string;
  done_when?: unknown;
}

const TASK_PROPERTY: JsonSchemaProperty = { type: "string", minLength: 1, maxLength: 64, description: "Identyfikator zadania z listy zadań sesji. Domyślnie brak." };
const NAME_PROPERTY: JsonSchemaProperty = { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$", description: "Nazwa dowodu, do której odwołuje się done_when {evidence}; nowszy dowód tej nazwy zastępuje starszy. Domyślnie identyfikator dowodu." };
/** Nazwa dowodu jako filtr odczytu i kontroli; nie nadaje nazwy. */
const NAME_FILTER: JsonSchemaProperty = { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$", description: "Zawęża dowody do nazwy nadanej przy zapisie. Domyślnie wszystkie dowody." };
const EVIDENCE_ID_PROPERTY: JsonSchemaProperty = { type: "string", pattern: "^ev-[0-9]+(\\.[0-9]+)?$", description: "Identyfikator dowodu. Domyślnie brak." };
const TIMEOUT_PROPERTY: JsonSchemaProperty = { type: "integer", minimum: 1, maximum: 86_400, description: "Limit czasu polecenia dowodowego w sekundach, najwyżej limit Operatora. Domyślnie limit Operatora (600)." };

function outputTail(evidence: Evidence): string {
  if (evidence.kind !== "command") return "";
  try {
    const stderr = readFileSync(evidence.outputPath.replace(/\.stdout$/, ".stderr"), "utf8");
    const text = cleanOutput(readFileSync(evidence.outputPath, "utf8") + "\n" + stderr);
    return headLines(text.split("\n").filter((line) => line.trim() !== "").slice(-8).join("\n"), 8);
  } catch {
    return "";
  }
}

function recordResult(evidence: Evidence): ToolResult {
  const lines = [describeEvidence(evidence).replace(evidence.id, evidence.id + (evidence.confirmed ? " POTWIERDZONY" : " NIEPOTWIERDZONY"))];
  if (!evidence.confirmed) {
    const tail = outputTail(evidence);
    if (tail !== "") lines.push(tail);
    lines.push("wyjście: " + evidence.outputPath);
  }
  return { text: lines.join("\n"), isError: !evidence.confirmed, data: { evidence_id: evidence.id, confirmed: evidence.confirmed, exit_code: evidence.exitCode, output_sha256: evidence.outputSha, fingerprint: evidence.fingerprint, output_path: evidence.outputPath }, exitCode: evidence.exitCode };
}

async function record(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const command = optionalString(input["command"]);
  const reference = optionalString(input["reference"]);
  if ((command === undefined) === (reference === undefined)) throw new ToolError("invalid_argument", "Podaj dokładnie jedno z: command albo reference.");
  const claim = String(input["claim"]);
  const name = optionalString(input["name"]) ?? null;
  const taskId = optionalString(input["taskId"]) ?? null;
  if (reference !== undefined) return recordResult(recordReference(context, { claim, name, taskId, reference }));
  const evidence = await recordCommand(context, {
    claim,
    name,
    taskId,
    command: command as string,
    dir: projectDir(context, input["path"]),
    scope: strings(input["paths"]),
    expectExit: optionalNumber(input["expect_exit"]) ?? 0,
    expectOutput: optionalString(input["expect_output"]) ?? null,
    timeoutS: optionalNumber(input["timeout_s"]),
    input,
  });
  return recordResult(evidence);
}

async function list(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const found = findEvidence(context, { name: optionalString(input["name"]), taskId: optionalString(input["taskId"]) }).slice(0, optionalNumber(input["limit"]) ?? 20);
  if (found.length === 0) return { text: "brak dowodów spełniających filtr", data: { evidence: [] } };
  const revoked = revocations(context);
  const lines = found.map((item) => describeEvidence(item) + (revoked.has(item.id) ? " | ODWOŁANY: " + String(revoked.get(item.id)?.reason) : item.confirmed ? "" : " | NIEPOTWIERDZONY"));
  return { text: lines.join("\n"), data: { evidence: found.map((item) => item.id) } };
}

async function revokeEvidence(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const evidence = revoke(context, String(input["evidence_id"]), String(input["reason"]));
  return { text: evidence.id + " ODWOŁANY „" + evidence.claim + "”: " + String(input["reason"]), data: { evidence_id: evidence.id, revoked: true } };
}

/** Definicja narzędzia `EvidenceRecord` z poleceniami zapisu dowodu, wykazu dowodów oraz odwołania dowodu. */
const evidenceRecord = defineCommandTool({
  name: "EvidenceRecord",
  title: "Zapis dowodu",
  description:
    "Zapisuje twierdzenie o wykonanej pracy razem z dowodem: narzędzie samo wykonuje polecenie dowodowe i utrwala kod wyjścia, skrót SHA-256 wyjścia oraz odcisk stanu kodu, albo wskazuje zapisany przebieg TestRun, bramkę TestGate lub analizę CodeAnalyze. Dowód niepotwierdzony jest zapisywany jako błąd. Polecenia zmieniające pliki i czekające na proces są odrzucane.",
  sideEffects: "exec",
  pool: POOL,
  defaultCommand: "record",
  commands: {
    record: {
      description: "wykonuje polecenie dowodowe albo wskazuje rekord i zapisuje dowód",
      properties: {
        claim: { type: "string", minLength: 3, maxLength: 300, description: "Twierdzenie, które dowód potwierdza. Domyślnie brak (wymagany)." },
        command: { type: "string", minLength: 1, maxLength: 4000, description: "Wiersz poleceń bash wykonywany jako dowód. Domyślnie brak (wymagany, gdy brak reference)." },
        reference: { type: "string", pattern: "^(run|gate|an)-[0-9]+$", description: "Zapisany rekord jako dowód: run-N (TestRun), gate-N (TestGate), an-N (CodeAnalyze). Domyślnie brak." },
        expect_exit: { type: "integer", minimum: 0, maximum: 255, description: "Oczekiwany kod wyjścia polecenia. Domyślnie 0." },
        expect_output: { type: "string", minLength: 1, maxLength: 500, description: "Wyrażenie regularne, które musi wystąpić w wyjściu polecenia. Domyślnie brak." },
        taskId: TASK_PROPERTY,
        name: NAME_PROPERTY,
        path: PATH_PROPERTY,
        paths: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 200, description: "Pliki i katalogi, których stan obejmuje odcisk dowodu; zmiana poza nimi nie unieważnia dowodu. Domyślnie cały projekt." },
        timeout_s: TIMEOUT_PROPERTY,
      },
      required: ["claim"],
      run: record,
    },
    list: {
      description: "wykaz dowodów sesji od najnowszego",
      sideEffects: "read",
      control: true,
      properties: { taskId: TASK_PROPERTY, name: NAME_PROPERTY, limit: { type: "integer", minimum: 1, maximum: 200, description: "Liczba dowodów. Domyślnie 20." } },
      run: list,
    },
    revoke: {
      description: "odwołuje dowód z podaniem przyczyny; rekord pozostaje w sesji",
      sideEffects: "write",
      properties: { evidence_id: EVIDENCE_ID_PROPERTY, reason: { type: "string", minLength: 3, maxLength: 300, description: "Przyczyna odwołania. Domyślnie brak (wymagany)." } },
      required: ["evidence_id", "reason"],
      run: revokeEvidence,
    },
  },
});

interface TaskLookup {
  task: TaskView | null;
  note: string;
}

async function lookupTask(context: ToolContext, taskId: string): Promise<TaskLookup> {
  let api: TasksApi;
  try {
    api = context.service<TasksApi>("tasks");
  } catch {
    return { task: null, note: "usługa tasks niepodłączona: kryteria podaj parametrem done_when" };
  }
  const task = (await api.get(taskId)) ?? null;
  if (task === null) throw new ToolError("not_found", "Brak zadania " + taskId + ".");
  return { task, note: "" };
}

function tally(states: readonly EvidenceState[]): string {
  const count = (status: string): number => states.filter((state) => state.status === status).length;
  const parts = ["aktualne " + String(count("AKTUALNY")), "nieaktualne " + String(count("NIEAKTUALNY")), "niepotwierdzone " + String(count("NIEPOTWIERDZONY"))];
  if (count("ODWOŁANY") > 0) parts.push("odwołane " + String(count("ODWOŁANY")));
  if (count("NARUSZONY") > 0) parts.push("NARUSZONE " + String(count("NARUSZONY")));
  return "dowody: " + parts.join(", ");
}

interface CheckOutcome {
  verdict: DoneVerdict | null;
  results: ConditionResult[];
  note: string;
}

async function checkDoneWhen(input: Record<string, unknown>, context: ToolContext, taskId: string | undefined): Promise<CheckOutcome> {
  let raw = input["done_when"];
  let note = "";
  if (raw === undefined && taskId !== undefined) {
    const lookup = await lookupTask(context, taskId);
    raw = lookup.task?.done_when;
    note = lookup.note !== "" ? lookup.note : raw === undefined || raw === null || raw === "" ? "zadanie nie ma done_when" : "";
  }
  if (raw === undefined || raw === null || raw === "") return { verdict: null, results: [], note };
  const results = await evaluateDoneWhen(context, parseDoneWhen(raw), { taskId: taskId ?? null, dir: projectDir(context, input["path"]), execute: input["execute"] !== false, input });
  return { verdict: doneVerdict(results), results, note };
}

async function check(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const taskId = optionalString(input["taskId"]);
  const done = await checkDoneWhen(input, context, taskId);
  const used = new Set(done.results.map((item) => item.evidence).filter((id) => id !== null));
  const chosen = findEvidence(context, { id: optionalString(input["evidence_id"]), name: optionalString(input["name"]), taskId, latestPerName: true });
  const states = await evaluate(context, chosen);
  const stale = states.filter((state) => state.status !== "AKTUALNY");
  const lines: string[] = [];
  if (done.verdict !== null) {
    const met = done.results.filter((item) => item.met).length;
    lines.push((taskId === undefined ? "done_when" : "zadanie " + taskId) + ": " + done.verdict + " " + String(met) + "/" + String(done.results.length) + " | " + tally(states));
    for (const item of done.results) lines.push(describeResult(item));
  } else lines.push(tally(states) + (states.length === 0 ? " (brak dowodów spełniających filtr)" : ""));
  for (const state of [...stale, ...states.filter((item) => item.status === "AKTUALNY")]) if (!used.has(state.evidence.id) || state.status !== "AKTUALNY") lines.push(describeState(state));
  if (done.note !== "") lines.push("uwaga: " + done.note);
  const failed = done.verdict !== null ? done.verdict !== "SPEŁNIONE" : stale.length > 0 || states.length === 0;
  return {
    text: lines.join("\n"),
    isError: failed,
    exitCode: null,
    data: { verdict: done.verdict, done_when: done.results.map((item) => ({ met: item.met, checkable: item.checkable, evidence: item.evidence })), evidence: states.map((state) => ({ id: state.evidence.id, status: state.status, changed: state.changed })) },
  };
}

async function refresh(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const chosen = findEvidence(context, { id: optionalString(input["evidence_id"]), name: optionalString(input["name"]), taskId: optionalString(input["taskId"]), latestPerName: true });
  const states = await evaluate(context, chosen);
  const stale = states.filter((state) => state.status === "NIEAKTUALNY" || state.status === "NIEPOTWIERDZONY");
  const lines: string[] = [];
  const fresh: Evidence[] = [];
  let index = 0;
  for (const state of stale) {
    const old = state.evidence;
    if (old.kind !== "command" || old.command === null) {
      lines.push(old.id + " pominięty: dowód wskazuje rekord " + String(old.reference) + "; ponów źródło i zapisz dowód");
      continue;
    }
    const next = await recordCommand(context, { claim: old.claim, name: old.name === old.id ? null : old.name, taskId: old.taskId, command: old.command, dir: old.dir, scope: old.scope, expectExit: old.expectExit, expectOutput: old.expectOutput, timeoutS: optionalNumber(input["timeout_s"]), input, suffix: index });
    index += 1;
    fresh.push(next);
    lines.push(old.id + " → " + next.id + (next.confirmed ? " POTWIERDZONY" : " NIEPOTWIERDZONY: kod " + String(next.exitCode) + " | wyjście: " + next.outputPath) + " „" + next.claim + "”");
  }
  const unconfirmed = fresh.filter((item) => !item.confirmed).length;
  lines.unshift("odświeżono " + String(fresh.length) + " z " + String(stale.length) + " nieaktualnych (sprawdzono " + String(states.length) + "), niepotwierdzone " + String(unconfirmed));
  return { text: lines.join("\n"), isError: unconfirmed > 0 || fresh.length < stale.length, data: { refreshed: fresh.map((item) => item.id), unconfirmed } };
}

/** Definicja narzędzia `EvidenceVerify` z poleceniami oceny aktualności dowodów i kryteriów ukończenia oraz odświeżenia dowodów. */
const evidenceVerify = defineCommandTool({
  name: "EvidenceVerify",
  title: "Weryfikacja dowodów",
  description:
    "Sprawdza, czy dowody zapisane przez EvidenceRecord są aktualne dla bieżącego stanu kodu (porównanie odcisku, wykaz plików zmienionych od zapisu, kontrola pieczęci rekordu) oraz czy kryteria done_when zadania są spełnione: {command, expect_exit} przez aktualny dowód albo wykonanie polecenia, {evidence} przez aktualny dowód o podanej nazwie.",
  sideEffects: "exec",
  pool: POOL,
  defaultCommand: "check",
  shared: { taskId: TASK_PROPERTY, evidence_id: EVIDENCE_ID_PROPERTY, name: NAME_FILTER },
  commands: {
    check: {
      description: "ocenia aktualność dowodów i spełnienie done_when",
      properties: {
        done_when: { type: ["object", "array", "string"], description: "Kryteria do oceny: {command, expect_exit}, {evidence} albo ich tablica. Domyślnie done_when zadania wskazanego przez taskId." },
        execute: { type: "boolean", description: "Wykonuje polecenie kryterium, gdy brakuje aktualnego dowodu, i zapisuje nowy dowód. Domyślnie true." },
        path: PATH_PROPERTY,
      },
      run: check,
    },
    refresh: {
      description: "wykonuje ponownie polecenia dowodów nieaktualnych i niepotwierdzonych, zapisując nowe dowody",
      properties: { timeout_s: TIMEOUT_PROPERTY },
      run: refresh,
    },
  },
});

export { evidenceRecord, evidenceVerify };
export type { TasksApi, TaskView };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
