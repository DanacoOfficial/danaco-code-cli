// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: debug (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie AgentDebug, które prowadzi agenta debugowania w pracy
//   ciągłej do pełnego pokrycia odczytu zakresu repozytorium, utrwala stan przebiegu, zgłasza postęp
//   oraz udostępnia stan, pokrycie, ustalenia, zatrzymanie i wykaz przebiegów.
// Zależności: klasa błędu, funkcja definiująca narzędzie poleceń, kontrola roli i typy rdzenia
//   narzędzi natywnych oraz funkcje, klasy i typy modułów składowej debugowania.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, defineCommandTool, hasOperatorRole } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../../core/index.ts";
import { findingsText } from "./findings.ts";
import { percent, unreadText } from "./ledger.ts";
import type { UnreadFile } from "./ledger.ts";
import { DebugLoop } from "./loop.ts";
import type { LoopOutcome, LoopProgress } from "./loop.ts";
import { limitText, listLine, resultText, statusLine } from "./report.ts";
import { establishScope, repositoryRoot } from "./scope.ts";
import type { Scope } from "./scope.ts";
import { DebugSession } from "./session.ts";
import { readSettings } from "./settings.ts";
import { LIVE, allocateRun, appendTranscript, listRecords, liveKey, loadRecord, readState, runDirectory, saveRecord, writeState } from "./store.ts";
import { MODEL_SERVICE } from "./types.ts";
import type { DebugModel, Finding, RunRecord } from "./types.ts";

const TOOL_NAME = "AgentDebug";
const AGENT_POOL = "agent";
const COVERAGE_FILES = 2000;
const DATA_UNREAD_FILES = 200;
const MILESTONES = 4;

type Input = Record<string, unknown>;

const RUN_ID: JsonSchemaProperty = { type: "string", pattern: "^run-[0-9]+$", description: "Identyfikator przebiegu (run-N); polecenie stop wymaga go zawsze. Domyślnie w poleceniach status, coverage i findings najnowszy przebieg sesji." };

/** Znacznik uruchamiającego: Operator albo agent rozpoznany po numerze ze środowiska. */
function launcherOf(context: ToolContext): string {
  if (hasOperatorRole(context)) return "operator";
  return "agent:" + (context.env["DANACO_TOOLS_AGENTS_NUMBER"] ?? context.env["DANACO_SUBAGENT_NUMBER"] ?? "main");
}

function isAlive(context: ToolContext, record: RunRecord): boolean {
  const state = context.work.get(record.work)?.state;
  return state === "running" || state === "queued";
}

/**
 * Uzgadnia wpis przebiegu ze stanem przebiegu pracującego w tym procesie; przebieg bez zadania
 * prowadzącego otrzymuje stan błędu.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param record Wpis przebiegu do uzgodnienia.
 * @returns Zaktualizowany wpis przebiegu.
 */
function settle(context: ToolContext, record: RunRecord): RunRecord {
  if (record.state !== "working") return record;
  const session = LIVE.get(liveKey(context, record.id));
  if (session !== undefined) {
    session.refresh();
    return { ...record, totals: session.totals(), edits: [...session.ws.edits], findings: session.findings.length, elapsedMs: context.clock.now() - record.startedAt };
  }
  if (isAlive(context, record)) return record;
  const lost: RunRecord = { ...record, state: "failed", reason: "zadanie prowadzące nie działa", endedAt: context.clock.now() };
  saveRecord(context, lost);
  return lost;
}

function unreadOf(context: ToolContext, record: RunRecord): UnreadFile[] {
  const session = LIVE.get(liveKey(context, record.id));
  return session === undefined ? (readState<UnreadFile[]>(context, record.id, "coverage.json") ?? []) : session.ws.ledger.unread();
}

function findingsOf(context: ToolContext, record: RunRecord): Finding[] {
  const session = LIVE.get(liveKey(context, record.id));
  return session === undefined ? (readState<Finding[]>(context, record.id, "findings.json") ?? []) : session.findings;
}

async function prepare(context: ToolContext, input: Input): Promise<{ root: string; scope: Scope; patterns: string[] }> {
  const settings = readSettings(context.env);
  const working = listRecords(context).filter((record) => record.state === "working" && isAlive(context, record)).length;
  if (working >= settings.maxParallel) throw new ToolError("limit", "Pracuje już " + working + " przebiegów; limit sesji to " + settings.maxParallel + ".");
  const root = await repositoryRoot(context, String(input["repository"]));
  const patterns = Array.isArray(input["scope"]) ? (input["scope"] as string[]) : [];
  const scope = await establishScope(context, root, patterns);
  const decision = await context.permission({ tool: TOOL_NAME, sideEffects: "write", input: { repository: root, scope: patterns }, target: root });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na pracę agenta debugowania w repozytorium" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
  return { root, scope, patterns };
}

function newRecord(context: ToolContext, input: Input, id: string, root: string, patterns: string[], session: DebugSession, scope: Scope): RunRecord {
  return {
    id,
    state: "working",
    repository: root,
    patterns,
    goal: String(input["goal"]),
    model: typeof input["model"] === "string" ? input["model"] : null,
    launcher: launcherOf(context),
    work: context.call.id,
    startedAt: context.clock.now(),
    endedAt: null,
    elapsedMs: 0,
    limit: { seconds: Number(input["time_limit_s"] ?? 0), tokens: Number(input["token_limit"] ?? 0) },
    totals: session.totals(),
    steps: 0,
    tokens: 0,
    tokensEstimated: false,
    rejectedEnds: 0,
    blockedCalls: 0,
    edits: [],
    findings: 0,
    findingsConfirmed: false,
    reason: "",
    skipped: scope.skipped,
  };
}

function applyProgress(record: RunRecord, session: DebugSession, progress: LoopProgress): void {
  Object.assign(record, { ...progress, totals: session.totals(), edits: [...session.ws.edits], findings: session.findings.length, findingsConfirmed: session.findingsSeen, rejectedEnds: session.rejectedEnds, blockedCalls: session.blockedCalls });
}

/** Zdarzenia postępu: notatka po każdym kroku i zdarzenie po przekroczeniu kolejnej ćwiartki pokrycia. */
function progressHooks(context: ToolContext, record: RunRecord, session: DebugSession): { onStep(progress: LoopProgress): void; onStall(rejections: number): void } {
  let reached = 0;
  return {
    onStep(progress) {
      applyProgress(record, session, progress);
      saveRecord(context, record);
      context.emit(record.id + " pokrycie " + percent(record.totals) + "% kroków " + record.steps);
      const quarter = record.totals.lines === 0 ? 0 : Math.floor((record.totals.linesRead * MILESTONES) / record.totals.lines);
      if (quarter > reached && quarter < MILESTONES) context.notify({ topic: "progress", text: statusLine(record), data: { run: record.id, totals: record.totals } });
      reached = Math.max(reached, quarter);
    },
    onStall(rejections) {
      context.notify({ topic: "stall", text: record.id + ": " + rejections + " kolejnych odrzuconych prób zakończenia bez postępu odczytu; pokrycie " + percent(session.totals()) + "%. Przebieg trwa; zatrzymanie: polecenie stop.", data: { run: record.id, rejections } });
    },
  };
}

function finalize(context: ToolContext, record: RunRecord, session: DebugSession, outcome: LoopOutcome): ToolResult {
  session.refresh();
  const { state, reason, ...progress } = outcome;
  applyProgress(record, session, progress);
  const complete = session.complete();
  Object.assign(record, { state: state === "complete" && !complete ? "unfinished" : state, reason, endedAt: context.clock.now() });
  const unread = session.ws.ledger.unread();
  saveRecord(context, record);
  writeState(context, record.id, "coverage.json", unread);
  writeState(context, record.id, "findings.json", session.findings);
  writeState(context, record.id, "edits.json", record.edits);
  const directory = runDirectory(context, record.id);
  const data = { run: record.id, state: record.state, complete, totals: record.totals, findings: session.findings, edits: record.edits, unread: unread.slice(0, DATA_UNREAD_FILES), directory };
  return { text: resultText(record, session.findings, unread, directory), isError: record.state === "failed", data };
}

/**
 * Realizuje polecenie uruchomienia agenta debugowania: przygotowuje zakres, składa rekord przebiegu,
 * prowadzi pętlę wykonawczą do stanu końcowego i utrwala wynik.
 *
 * @param input Parametry wywołania opisujące repozytorium, cel, zakres i limity.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik końcowy przebiegu z pokryciem, ustaleniami i edycjami.
 * @throws ToolError, gdy limit przebiegów jest osiągnięty, repozytorium jest niepoprawne albo zgoda nie została udzielona.
 */
async function runStart(input: Input, context: ToolContext): Promise<ToolResult> {
  const model = context.service<DebugModel>(MODEL_SERVICE);
  const { root, scope, patterns } = await prepare(context, input);
  const settings = readSettings(context.env);
  const id = allocateRun(context);
  const session = new DebugSession({ context, run: id, boundary: scope.boundary, ledger: scope.ledger, tracked: scope.tracked, settings, edits: [] });
  const record = newRecord(context, input, id, root, patterns, session, scope);
  saveRecord(context, record);
  writeState(context, id, "scope.json", { patterns, skipped: scope.skipped, files: [...scope.ledger.entries.values()].map((entry) => ({ path: entry.path, lines: entry.lines, hash: entry.hash })) });
  LIVE.set(liveKey(context, id), session);
  context.audit({ event: "debug_start", run: id, launcher: record.launcher, files: record.totals.files, lines: record.totals.lines });
  context.notify({ topic: "start", text: id + " uruchomiony: plików " + record.totals.files + ", wierszy " + record.totals.lines + ", limit: " + limitText(record.limit) + ".", data: { run: id, totals: record.totals } });
  try {
    const loop = new DebugLoop(session, model, { run: id, model: record.model, goal: record.goal, limit: record.limit, clock: context.clock, signal: context.signal, contextChars: settings.contextChars, stallNotice: settings.stallNotice, onMessage: (message) => appendTranscript(context, id, message), ...progressHooks(context, record, session) });
    const result = finalize(context, record, session, await loop.run());
    context.audit({ event: "debug_end", run: id, state: record.state, lines: record.totals.lines, read: record.totals.linesRead });
    return result;
  } finally {
    LIVE.delete(liveKey(context, id));
  }
}

async function runStatus(input: Input, context: ToolContext): Promise<ToolResult> {
  const record = settle(context, loadRecord(context, input["run_id"]));
  return { text: statusLine(record), data: record };
}

async function runCoverage(input: Input, context: ToolContext): Promise<ToolResult> {
  const record = settle(context, loadRecord(context, input["run_id"]));
  const unread = unreadOf(context, record);
  const head = record.id + " pokrycie " + percent(record.totals) + "%: nieodczytanych plików " + unread.length + ", wierszy " + unread.reduce((sum, file) => sum + file.lines, 0);
  return { text: unread.length === 0 ? head : head + "\n" + unreadText(unread, COVERAGE_FILES), data: { run: record.id, unread } };
}

async function runFindings(input: Input, context: ToolContext): Promise<ToolResult> {
  const record = settle(context, loadRecord(context, input["run_id"]));
  const findings = findingsOf(context, record);
  return { text: record.id + " ustaleń " + findings.length + "\n" + findingsText(findings, true), data: { run: record.id, findings, edits: record.edits } };
}

/**
 * Realizuje polecenie zatrzymania przebiegu; prawo zatrzymania ma uruchamiający przebieg oraz Operator.
 *
 * @param input Parametry wywołania z identyfikatorem przebiegu i opcjonalnym powodem.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z opisem zatrzymania przebiegu albo jego stanem, gdy przebieg nie pracuje.
 * @throws ToolError, gdy wywołujący nie jest uruchamiającym przebieg ani Operatorem.
 */
async function runStop(input: Input, context: ToolContext): Promise<ToolResult> {
  const record = settle(context, loadRecord(context, input["run_id"]));
  if (!hasOperatorRole(context) && launcherOf(context) !== record.launcher) throw new ToolError("not_launcher", "Przebieg " + record.id + " może zatrzymać uruchamiający (" + record.launcher + ") albo Operator.");
  if (record.state !== "working") return { text: statusLine(record), data: record };
  const reason = typeof input["reason"] === "string" ? input["reason"] : "zatrzymanie przez " + launcherOf(context);
  const outcome = context.work.stop(record.work, reason);
  context.audit({ event: "debug_stop", run: record.id, by: launcherOf(context), found: outcome.found });
  return { text: record.id + ": zatrzymywanie; wynik końcowy z wykazem nieodczytanych wierszy zostanie doręczony zdarzeniem zadania " + record.work + ".", data: { run: record.id, work: record.work, stopping: outcome.stopping } };
}

async function runList(_input: Input, context: ToolContext): Promise<ToolResult> {
  const records = listRecords(context).map((record) => settle(context, record));
  return { text: records.length === 0 ? "brak przebiegów" : records.map(listLine).join("\n"), data: { runs: records } };
}

/**
 * Definicja narzędzia agenta debugowania w pracy ciągłej, który czyta wszystkie wiersze wszystkich plików zakresu jednego repozytorium i nie kończy pracy przed pełnym pokryciem. Błędy argumentów są zgłaszane jako `ToolError`, a efektem ubocznym jest zapis rekordów przebiegu w katalogu sesji.
 */
const agentDebug = defineCommandTool({
  name: TOOL_NAME,
  description: "Agent debugowania w pracy ciągłej: czyta wszystkie wiersze wszystkich plików zakresu jednego repozytorium i nie kończy pracy przed pełnym pokryciem. Wynik końcowy zostanie doręczony samoczynnie.",
  sideEffects: "write",
  parameter: "action",
  commands: {
    start: {
      description: "uruchamia agenta debugowania w repozytorium, z limitem albo bez limitu",
      pool: AGENT_POOL,
      properties: {
        repository: { type: "string", minLength: 1, description: "Katalog główny przypisanego repozytorium git. Domyślnie brak (wymagany)." },
        goal: { type: "string", minLength: 10, maxLength: 20000, description: "Cel debugowania albo opis błędu. Domyślnie brak (wymagany)." },
        scope: { type: "array", items: { type: "string", minLength: 1, maxLength: 500 }, maxItems: 50, description: "Wzorce glob ścieżek względnych zawężające zakres plików. Domyślnie wszystkie pliki tekstowe śledzone przez git." },
        time_limit_s: { type: "integer", minimum: 0, maximum: 2_592_000, description: "Limit czasu pracy w sekundach; 0 oznacza pracę bez limitu. Domyślnie 0." },
        token_limit: { type: "integer", minimum: 0, description: "Limit tokenów modelu; 0 oznacza pracę bez limitu. Domyślnie 0." },
        model: { type: "string", minLength: 1, maxLength: 100, description: "Nazwa modelu przekazywana usłudze modelu. Domyślnie model domyślny usługi." },
      },
      required: ["repository", "goal"],
      run: runStart,
    },
    status: { description: "stan przebiegu: pokrycie, pliki i wiersze odczytane i pozostałe, edycje, czas, tokeny", sideEffects: "read", control: true, properties: { run_id: RUN_ID }, run: runStatus },
    coverage: { description: "wykaz nieodczytanych plików i zakresów wierszy", sideEffects: "read", control: true, properties: { run_id: RUN_ID }, run: runCoverage },
    findings: { description: "ustalenia agenta: miejsce, opis, dowód, wykonana edycja", sideEffects: "read", control: true, properties: { run_id: RUN_ID }, run: runFindings },
    stop: {
      description: "zatrzymuje przebieg; prawo ma uruchamiający i Operator",
      sideEffects: "exec",
      control: true,
      properties: { run_id: RUN_ID, reason: { type: "string", minLength: 1, maxLength: 300, description: "Powód zatrzymania zapisywany w dzienniku. Domyślnie znacznik zatrzymującego." } },
      required: ["run_id"],
      run: runStop,
    },
    list: { description: "wykaz przebiegów sesji", sideEffects: "read", control: true, run: runList },
  },
});

export { agentDebug, launcherOf };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
