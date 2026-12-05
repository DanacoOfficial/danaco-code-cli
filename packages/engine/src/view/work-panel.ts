// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/view/work-panel.ts
// Responsibility:   moduł buduje panel zadań w tle przeznaczony dla Operatora. Prezentuje wykaz zadań `work-N` ze stanem, limity równoległości oraz priorytety, a także obsługuje polecenia sterujące obejmujące zatrzymanie zadania, zmianę limitu równoległości, zmianę priorytetu oraz zmianę limitu kolejki. Polecenia sterujące wywołuje wyłącznie Code CLI po żądaniu Operatora; model nie ma do nich dostępu. Panel powstaje w postaci modelu widoku oraz w postaci tekstowej dla sesji terminalowej.
// Dependencies:     konstruktory węzłów z modułu `builders`, źródło i funkcja formatująca czas z modułu `native-view`, typy modelu widoku z modułu `view-model` oraz typy limitów, wyniku zatrzymania i rekordu zadania z sektora narzędzi natywnych.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { cards, keyValue, viewModel } from "./builders.ts";
import { NATIVE_VIEW_SOURCE, duration } from "./native-view.ts";
import type { Card, KeyValueEntry, PanelNode, Severity, ViewAction, ViewModel } from "./view-model.ts";
import type { OperatorLimits, StopOutcome, WorkRecord } from "../tools/native/core/index.ts";

/** To identyfikator panelu zadań w tle. */
const WORK_PANEL_ID = "native-works";

const WORK_ID = /^work-\d+$/;

const TOOL_NAME = /^[A-Z][A-Za-z0-9]*$/;

/** To tekst pomocy poleceń panelu zadań w tle. */
const USAGE = "Użycie: /tasks | /tasks stop work-N [powód] | /tasks parallel [Narzędzie] N | /tasks priority work-N|Narzędzie P | /tasks queue N";

/** To limity rdzenia pokazywane i zmieniane w panelu. */
interface WorkLimits {
  parallel: number;
  parallelPerTool: Record<string, number>;
  priorities: Record<string, number>;
  queueMax: number;
}

/** Część wykonawcy rdzenia natywnego potrzebna panelowi; spełnia ją `Executor`. */
interface WorkPanelControl {
  readonly settings: WorkLimits;
  works(): WorkRecord[];
  stop(id: string, reason?: string): StopOutcome;
  configure(limits: OperatorLimits): void;
  prioritize(id: string, priority: number): boolean;
}

/**
 * To działanie wywoływane w panelu zadań: pokazanie listy, zatrzymanie zadania, zmiana
 * równoległości albo priorytetu.
 */
type WorkPanelAction =
  | { kind: "show" }
  | { kind: "stop"; id: string; reason: string }
  | { kind: "parallel"; tool: string | null; value: number }
  | { kind: "priority"; target: string; value: number }
  | { kind: "queue"; value: number };

/** To wynik analizy polecenia panelu: rozpoznane działanie albo komunikat błędu. */
type ParsedAction = { ok: true; action: WorkPanelAction } | { ok: false; error: string };

/** To wynik wykonania działania panelu: powodzenie, tekst odpowiedzi oraz model widoku. */
interface WorkPanelOutcome {
  ok: boolean;
  text: string;
  view: ViewModel;
}

function isActive(work: WorkRecord): boolean {
  return work.state === "queued" || work.state === "running";
}

function severityOf(work: WorkRecord): Severity {
  if (work.state === "error") return "error";
  if (work.state === "stopped" || work.state === "lost") return "warning";
  return work.state === "done" ? "success" : "info";
}

function elapsed(work: WorkRecord, now: number): number {
  const from = work.startedAt ?? work.acceptedAt;
  return Math.max(0, (work.endedAt ?? now) - from);
}

function nameOf(work: WorkRecord): string {
  return work.command === null ? work.tool : work.tool + " " + work.command;
}

function numberOf(work: WorkRecord): number {
  return Number(work.id.slice(work.id.indexOf("-") + 1));
}

/** To zadania w toku przed zakończonymi; w grupie od najnowszego. */
function ordered(works: readonly WorkRecord[]): WorkRecord[] {
  return [...works].sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || numberOf(b) - numberOf(a));
}

function stopAction(id: string): ViewAction {
  return { id: "stop-" + id, label: "stop", intent: "danger", args: { panel: "tasks", action: "stop", id } };
}

function workCard(work: WorkRecord, now: number): Card {
  const severity = severityOf(work);
  const fields: KeyValueEntry[] = [
    { key: "stan", value: work.state, severity },
    { key: "czas", value: duration(elapsed(work, now)) },
    { key: "priorytet", value: String(work.priority) },
  ];
  if (work.pool !== undefined && work.pool !== "") fields.push({ key: "pula", value: work.pool });
  if (work.role !== undefined && work.role !== null) fields.push({ key: "rola", value: work.role });
  if (work.note !== "") fields.push({ key: "notatka", value: work.note });
  if (work.resultPath !== "") fields.push({ key: "wynik", value: work.resultPath });
  const card: Card = { title: work.id + " " + nameOf(work), id: work.id, severity, fields };
  if (isActive(work)) card.actions = [stopAction(work.id)];
  return card;
}

function pairs(map: Readonly<Record<string, number>>): string {
  const rows = Object.entries(map).map(([name, value]) => name + "=" + String(value));
  return rows.length === 0 ? "brak" : rows.join(", ");
}

function limitEntries(limits: WorkLimits, works: readonly WorkRecord[]): KeyValueEntry[] {
  const running = works.filter((work) => work.state === "running").length;
  const queued = works.filter((work) => work.state === "queued").length;
  return [
    { key: "działa", value: String(running) + " z " + String(limits.parallel), severity: running >= limits.parallel ? "warning" : "info" },
    { key: "w kolejce", value: String(queued) + " z " + String(limits.queueMax) },
    { key: "limit na narzędzie", value: pairs(limits.parallelPerTool) },
    { key: "priorytety narzędzi", value: pairs(limits.priorities) },
  ];
}

/**
 * Składa model widoku panelu zadań w tle: limity jako pary klucz–wartość oraz zadania jako
 * karty, przy czym zadania w toku otrzymują akcję zatrzymania.
 *
 * @param control Dostęp do stanu i ustawień zadań w tle.
 * @param now Bieżący znacznik czasu używany do wyznaczenia czasu działania zadań.
 * @returns Model widoku panelu zadań w tle.
 */
function workPanelView(control: WorkPanelControl, now: number): ViewModel {
  const works = ordered(control.works());
  const root: PanelNode = {
    kind: "panel",
    id: WORK_PANEL_ID,
    title: "Zadania w tle",
    props: works.length === 0 ? { body: "Brak zadań w tle w tej sesji." } : {},
    children: [keyValue(limitEntries(control.settings, works)), cards(works.map((work) => workCard(work, now)))],
  };
  return viewModel(root, { source: NATIVE_VIEW_SOURCE, createdAtMs: now });
}

function workLine(work: WorkRecord, now: number): string {
  const note = work.note === "" ? "" : " — " + work.note;
  return work.id + " " + work.state + " " + duration(elapsed(work, now)) + " p=" + String(work.priority) + " " + nameOf(work) + note;
}

/**
 * Składa panel zadań w tle w postaci wierszy tekstu dla sesji terminalowej.
 *
 * @param control Dostęp do stanu i ustawień zadań w tle.
 * @param now Bieżący znacznik czasu używany do wyznaczenia czasu działania zadań.
 * @returns Tekstowa postać panelu złożona z nagłówka, limitów oraz wierszy zadań.
 */
function workPanelText(control: WorkPanelControl, now: number): string {
  const works = ordered(control.works());
  const head = limitEntries(control.settings, works).map((entry) => entry.key + ": " + entry.value);
  const rows = works.length === 0 ? ["Brak zadań w tle w tej sesji."] : works.map((work) => workLine(work, now));
  return ["Zadania w tle", ...head, ...rows].join("\n");
}

function wholeNumber(text: string | undefined, min: number): number | null {
  if (text === undefined || !/^-?\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= min ? value : null;
}

function refuse(error: string): ParsedAction {
  return { ok: false, error: error + "\n" + USAGE };
}

function parseStop(words: string[]): ParsedAction {
  const id = words[1];
  if (id === undefined || !WORK_ID.test(id)) return refuse("Polecenie stop wymaga identyfikatora zadania work-N.");
  const reason = words.slice(2).join(" ");
  return { ok: true, action: { kind: "stop", id, reason: reason === "" ? "zatrzymane przez Operatora" : reason } };
}

function parseParallel(words: string[]): ParsedAction {
  const tool = words.length > 2 ? words[1] : undefined;
  const value = wholeNumber(words[tool === undefined ? 1 : 2], 1);
  if (value === null) return refuse("Limit równoległości jest liczbą całkowitą od 1.");
  if (tool !== undefined && !TOOL_NAME.test(tool)) return refuse("Nazwa narzędzia zaczyna się wielką literą i składa się z liter i cyfr.");
  return { ok: true, action: { kind: "parallel", tool: tool ?? null, value } };
}

function parsePriority(words: string[]): ParsedAction {
  const target = words[1];
  const value = wholeNumber(words[2], -1000);
  if (target === undefined || (!WORK_ID.test(target) && !TOOL_NAME.test(target))) return refuse("Priorytet dotyczy zadania work-N albo narzędzia.");
  if (value === null || value > 1000) return refuse("Priorytet jest liczbą całkowitą od -1000 do 1000.");
  return { ok: true, action: { kind: "priority", target, value } };
}

function parseQueue(words: string[]): ParsedAction {
  const value = wholeNumber(words[1], 1);
  return value === null ? refuse("Limit kolejki jest liczbą całkowitą od 1.") : { ok: true, action: { kind: "queue", value } };
}

/**
 * Dokonuje rozbioru argumentów polecenia Operatora i wyznacza działanie panelu zadań.
 * Puste argumenty oraz polecenie `list` oznaczają sam wykaz zadań.
 *
 * @param args Tekst argumentów polecenia Operatora.
 * @returns Wynik rozbioru: wyznaczone działanie albo komunikat o błędzie wraz z opisem użycia.
 */
function parseWorkPanelAction(args: string): ParsedAction {
  const words = args.trim().split(/\s+/).filter((word) => word !== "");
  const verb = words[0];
  if (verb === undefined || verb === "list") return { ok: true, action: { kind: "show" } };
  if (verb === "stop") return parseStop(words);
  if (verb === "parallel") return parseParallel(words);
  if (verb === "priority") return parsePriority(words);
  if (verb === "queue") return parseQueue(words);
  return refuse("Nieznane polecenie panelu zadań: " + verb + ".");
}

function stopText(outcome: StopOutcome): { ok: boolean; text: string } {
  if (!outcome.found) return { ok: false, text: "Nie ma zadania " + outcome.id + " w tej sesji." };
  if (!outcome.stopping) return { ok: false, text: "Zadanie " + outcome.id + " jest już zakończone (" + String(outcome.state) + ")." };
  return { ok: true, text: "Zatrzymywanie zadania " + outcome.id + "." };
}

/** Rdzeń trzyma limity i priorytety narzędzi pod nazwą wielkimi literami (jak przyrostek zmiennej środowiska). */
function settingKey(tool: string): string {
  return tool.toUpperCase();
}

function applyPriority(control: WorkPanelControl, target: string, value: number): { ok: boolean; text: string } {
  if (!WORK_ID.test(target)) {
    control.configure({ priorities: { ...control.settings.priorities, [settingKey(target)]: value } });
    return { ok: true, text: "Priorytet narzędzia " + target + ": " + String(value) + "." };
  }
  const changed = control.prioritize(target, value);
  return changed ? { ok: true, text: "Priorytet zadania " + target + ": " + String(value) + "." } : { ok: false, text: "Zadanie " + target + " nie czeka w kolejce; priorytet zmienia się tylko zadaniom oczekującym." };
}

function applyAction(control: WorkPanelControl, action: WorkPanelAction): { ok: boolean; text: string } {
  switch (action.kind) {
    case "show":
      return { ok: true, text: "" };
    case "stop":
      return stopText(control.stop(action.id, action.reason));
    case "queue":
      control.configure({ queueMax: action.value });
      return { ok: true, text: "Limit kolejki: " + String(action.value) + "." };
    case "priority":
      return applyPriority(control, action.target, action.value);
    case "parallel":
      if (action.tool === null) control.configure({ parallel: action.value });
      else control.configure({ parallelPerTool: { ...control.settings.parallelPerTool, [settingKey(action.tool)]: action.value } });
      return { ok: true, text: "Limit równoległości" + (action.tool === null ? "" : " narzędzia " + action.tool) + ": " + String(action.value) + "." };
  }
}

/**
 * Wykonuje wyznaczone działanie panelu zadań i zwraca panel po zmianie. Gdy sesja narzędzi
 * nie istnieje, panel jest pusty, a wynik powodzenia zależy od rodzaju działania.
 *
 * @param control Dostęp do stanu i ustawień zadań w tle albo wartość `undefined` przy braku sesji narzędzi.
 * @param action Działanie panelu zadań do wykonania.
 * @param now Bieżący znacznik czasu używany do wyznaczenia czasu działania zadań.
 * @returns Wynik działania: znacznik powodzenia, tekst dla sesji terminalowej oraz model widoku.
 */
function runWorkPanel(control: WorkPanelControl | undefined, action: WorkPanelAction, now: number): WorkPanelOutcome {
  if (control === undefined) {
    const text = "Brak zadań w tle: w tej sesji nie wywołano jeszcze narzędzia.";
    return { ok: action.kind === "show", text, view: viewModel({ kind: "panel", id: WORK_PANEL_ID, title: "Zadania w tle", props: { body: text } }, { source: NATIVE_VIEW_SOURCE, createdAtMs: now }) };
  }
  const applied = applyAction(control, action);
  const text = [applied.text, workPanelText(control, now)].filter((part) => part !== "").join("\n");
  return { ok: applied.ok, text, view: workPanelView(control, now) };
}

export { USAGE as WORK_PANEL_USAGE, WORK_PANEL_ID, parseWorkPanelAction, runWorkPanel, workPanelText, workPanelView };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
export type { ParsedAction, WorkLimits, WorkPanelAction, WorkPanelControl, WorkPanelOutcome };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
