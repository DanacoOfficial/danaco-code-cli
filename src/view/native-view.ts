// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: view/native-view (sektor view Danaco Code).
// Odpowiedzialność: moduł buduje modele widoku dla zdarzeń doręczenia narzędzi natywnych.
//   Obejmuje potwierdzenie przyjęcia wywołania, zadanie w toku, wskazanie czasu pracy, wynik
//   zadania, alarm przed zapisem, plan dwukrokowy, różnice treści, tablicę zadań oraz stan
//   maszyn. Węzły powstają z pól zdarzenia doręczenia oraz z pola danych wyniku; identyfikator
//   węzła korzenia odpowiada identyfikatorowi zadania `work-N`.
// Zależności: konstruktory węzłów z modułu `builders`, typy modelu widoku z modułu
//   `view-model` oraz typy zdarzeń doręczenia z sektora narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { diff, keyValue, progress, table, viewModel } from "./builders.ts";
import type { DiffHunk, DiffNode, KeyValueEntry, PanelNode, Severity, TableCell, ViewAction, ViewModel, ViewNode } from "./view-model.ts";
import type { AssistantEvent, DefinitionEvent, DeliveryEvent, EscalationEvent, NoticeEvent, OperatorEvent, Receipt, ResultEvent, StatusEvent, TimerEvent } from "../tools/native/core/index.ts";

/** Nazwa źródła widoków narzędzi natywnych. */
const NATIVE_VIEW_SOURCE = "native";

const WORK_TOOL = "Work";

const PERCENT = /(\d{1,3})\s?%/;

const HUNK_HEADER = /^@@ .* @@/;

const NUMBERED_LINE = /^([+-])\d+ /;

const TASK_STATUS_ORDER = ["in_progress", "blocked", "pending", "completed", "cancelled"];

/** Rodzaj widoku narzędzia natywnego; rozstrzyga o wyróżnieniu i układzie w interfejsie Operatora. */
type NativeViewKind =
  | "receipt"
  | "rejected"
  | "status"
  | "timer"
  | "result"
  | "alarm"
  | "rollback"
  | "plan"
  | "diff"
  | "tasks"
  | "vm"
  | "notice"
  | "operator"
  | "assistant"
  | "escalation"
  | "definition";

/** Model widoku narzędzia natywnego: rodzaj widoku oraz złożony model nadrzędny. */
interface NativeView {
  kind: NativeViewKind;
  view: ViewModel;
}

type Data = Record<string, unknown>;

interface Labelled {
  id: string | null;
  tool: string;
  command: string | null;
}

function record(value: unknown): Data | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Data) : null;
}

function label(source: Labelled): string {
  const head = source.id === null ? source.tool : source.id + " " + source.tool;
  return source.command === null ? head : head + " " + source.command;
}

/**
 * Formatuje czas trwania w postaci zwięzłej, dobierając jednostkę do wielkości wartości:
 * milisekundy poniżej jednej sekundy, sekundy poniżej jednej minuty oraz minuty z sekundami.
 *
 * @param ms Czas trwania w milisekundach.
 * @returns Zwięzły opis tekstowy czasu trwania.
 */
function duration(ms: number): string {
  if (ms < 1000) return String(Math.max(0, Math.round(ms))) + " ms";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return String(seconds) + " s";
  return String(Math.floor(seconds / 60)) + " min " + String(seconds % 60) + " s";
}

function compose(kind: NativeViewKind, root: PanelNode, at?: number): NativeView {
  return { kind, view: viewModel(root, at === undefined ? { source: NATIVE_VIEW_SOURCE } : { source: NATIVE_VIEW_SOURCE, createdAtMs: at }) };
}

function panelOf(id: string, title: string, severity: Severity, body: string, children: ViewNode[]): PanelNode {
  const node: PanelNode = { kind: "panel", id, title, severity, props: body === "" ? {} : { body } };
  if (children.length > 0) node.children = children;
  return node;
}

function stopAction(id: string): ViewAction {
  return { id: "stop-" + id, label: "stop", intent: "danger", tool: WORK_TOOL, args: { action: "stop", id } };
}

function acceptedView(receipt: Receipt, id: string): NativeView {
  const entries: KeyValueEntry[] = [
    { key: "zadanie", value: id },
    { key: "narzędzie", value: receipt.tool },
    { key: "stan", value: receipt.state, severity: "info" },
  ];
  if (receipt.command !== null) entries.splice(2, 0, { key: "polecenie", value: receipt.command });
  const root = panelOf(id, label(receipt) + " — przyjęto", "info", receipt.text, [keyValue(entries)]);
  root.actions = [stopAction(id)];
  return compose("receipt", root);
}

function rejectedView(receipt: Receipt): NativeView {
  const entries: KeyValueEntry[] = [{ key: "narzędzie", value: receipt.tool }];
  if (receipt.error !== undefined) {
    entries.push({ key: "kod", value: receipt.error.code, severity: "error" }, { key: "komunikat", value: receipt.error.message });
    if (receipt.error.hint !== "") entries.push({ key: "wskazówka", value: receipt.error.hint });
  }
  if (receipt.definitionPath !== undefined) entries.push({ key: "definicja", value: receipt.definitionPath });
  return compose("rejected", panelOf("rejected-" + receipt.tool, receipt.tool + " — odrzucono", "error", receipt.text, [keyValue(entries)]));
}

/**
 * Buduje model widoku potwierdzenia wywołania narzędzia natywnego. Dla wywołania przyjętego
 * zwraca widok przyjęcia z akcją zatrzymania; dla wywołania odrzuconego widok odmowy z kodem
 * błędu oraz wskazówką.
 *
 * @param receipt Potwierdzenie wywołania narzędzia natywnego.
 * @returns Model widoku potwierdzenia przyjęcia albo odmowy.
 */
function receiptView(receipt: Receipt): NativeView {
  return receipt.accepted && receipt.id !== null ? acceptedView(receipt, receipt.id) : rejectedView(receipt);
}

/** Postęp z notatki zadania (`40%`) albo czas pracy w sekundach, gdy notatka nie podaje udziału. */
function progressOf(elapsedMs: number, note: string): ViewNode {
  const match = PERCENT.exec(note);
  const percent = match === null ? Number.NaN : Number(match[1]);
  if (percent >= 0 && percent <= 100) return progress(percent, 100, note);
  return progress(Math.round(elapsedMs / 1000), undefined, note === "" ? "czas pracy w sekundach" : note);
}

function statusView(event: StatusEvent): NativeView {
  const state = event.state === "queued" ? "w kolejce" : "działa";
  const root = panelOf(event.id, label(event) + " — " + state + " " + duration(event.elapsedMs), "info", event.text, [progressOf(event.elapsedMs, event.note)]);
  root.actions = [stopAction(event.id)];
  return compose("status", root, event.at);
}

function timerView(event: TimerEvent): NativeView {
  const entries: KeyValueEntry[] = [
    { key: "czas pracy", value: duration(event.elapsedMs), severity: "notice" },
    { key: "następny stan za", value: duration(event.intervalMs) },
  ];
  const root = panelOf(event.id, label(event) + " — timer " + duration(event.elapsedMs), "notice", event.text, [keyValue(entries), progressOf(event.elapsedMs, "")]);
  root.actions = [stopAction(event.id)];
  return compose("timer", root, event.at);
}

function resultSeverity(event: ResultEvent): Severity {
  if (event.isError || event.state === "error") return "error";
  if (event.state === "stopped" || event.state === "lost") return "warning";
  return "success";
}

function resultEntries(event: ResultEvent): KeyValueEntry[] {
  const entries: KeyValueEntry[] = [
    { key: "stan", value: event.state, severity: resultSeverity(event) },
    { key: "czas", value: duration(event.durationMs) },
  ];
  if (event.exitCode !== undefined && event.exitCode !== null) entries.push({ key: "kod wyjścia", value: String(event.exitCode) });
  if (event.signal !== undefined && event.signal !== null) entries.push({ key: "sygnał", value: event.signal });
  entries.push({ key: "znaki", value: event.omitted > 0 ? String(event.chars) + " (pominięto " + String(event.omitted) + ")" : String(event.chars) });
  if (event.resultPath !== "") entries.push({ key: "pełny wynik", value: event.resultPath });
  if (event.foreign === true) entries.push({ key: "zlecający", value: "inna rozmowa", severity: "warning" });
  return entries;
}

function isAlarm(data: Data): boolean {
  return data["status"] === "blocked" || data["blocked"] === true;
}

/** Identyfikator planu pierwszego kroku: pole `plan_id` albo `plan` wyniku. */
function planIdOf(data: Data): string | null {
  const direct = data["plan_id"];
  if (typeof direct === "string" && direct !== "") return direct;
  const named = data["plan"];
  return typeof named === "string" && named !== "" ? named : null;
}

function countOf(value: unknown): string | null {
  if (Array.isArray(value)) return String(value.length);
  return typeof value === "number" ? String(value) : null;
}

function planEntries(plan: string, data: Data): KeyValueEntry[] {
  const entries: KeyValueEntry[] = [{ key: "plan", value: plan, severity: "notice" }];
  const rows: [string, unknown][] = [
    ["pliki", data["files"] ?? data["targets"]],
    ["zamiany", data["replaced"]],
    ["dodane wiersze", data["added"]],
    ["usunięte wiersze", data["removed"]],
    ["operacje", data["operations"]],
    ["konflikty", data["conflicts"]],
  ];
  for (const [key, value] of rows) {
    const count = countOf(value);
    if (count !== null) entries.push({ key, value: count });
  }
  return entries;
}

/** Drugi krok planu: to samo narzędzie z identyfikatorem planu; narzędzie z poleceniami wymaga `action=apply`. */
function applyAction(event: ResultEvent, plan: string): ViewAction {
  const args: Record<string, unknown> = event.command === null ? { plan_id: plan } : { action: "apply", plan_id: plan };
  return { id: "apply-" + plan, label: "apply", intent: "danger", tool: event.tool, args };
}

function alarmEntries(data: Data): KeyValueEntry[] {
  const entries: KeyValueEntry[] = [{ key: "zapis", value: "wstrzymany", severity: "error" }];
  const plan = planIdOf(data);
  if (plan !== null) entries.push({ key: "plan", value: plan });
  const unconfirmed = data["unconfirmed"];
  if (Array.isArray(unconfirmed)) entries.push({ key: "niepotwierdzone", value: unconfirmed.map(String).join(", ") });
  const operation = data["operation"];
  if (typeof operation === "string") entries.push({ key: "operacja", value: operation });
  return entries;
}

function unifiedLine(line: string): { kind: "add" | "del" | "ctx"; text: string } {
  if (line.startsWith("+")) return { kind: "add", text: line.slice(1) };
  if (line.startsWith("-")) return { kind: "del", text: line.slice(1) };
  return { kind: "ctx", text: line.startsWith(" ") ? line.slice(1) : line };
}

interface DiffFile {
  path: string | undefined;
  hunks: DiffHunk[];
}

function pathOfHeader(line: string): string | undefined {
  const raw = line.slice(4).split("\t")[0]?.trim() ?? "";
  if (raw === "" || raw === "/dev/null") return undefined;
  return raw.startsWith("a/") || raw.startsWith("b/") ? raw.slice(2) : raw;
}

/** Jeden wiersz różnicy zunifikowanej: nagłówek pliku otwiera plik, `@@` otwiera fragment, reszta trafia do fragmentu. */
function feedUnified(files: DiffFile[], line: string): void {
  const current = files[files.length - 1];
  const open = current?.hunks[current.hunks.length - 1];
  if (line.startsWith("--- ")) {
    files.push({ path: pathOfHeader(line), hunks: [] });
  } else if (line.startsWith("+++ ") && current !== undefined && current.hunks.length === 0) {
    current.path = pathOfHeader(line) ?? current.path;
  } else if (HUNK_HEADER.test(line)) {
    if (current === undefined) files.push({ path: undefined, hunks: [{ header: line, lines: [] }] });
    else current.hunks.push({ header: line, lines: [] });
  } else if (open !== undefined && !line.startsWith("diff ") && !line.startsWith("index ") && !line.startsWith("\\")) {
    open.lines.push(unifiedLine(line));
  }
}

function unifiedDiff(text: string): DiffNode[] {
  const files: DiffFile[] = [];
  for (const line of text.split("\n")) feedUnified(files, line);
  return files.filter((file) => file.hunks.length > 0).map((file) => diff(file.hunks, file.path));
}

/** Próbka różnicy narzędzi zapisu: wiersze `-12 treść` i `+12 treść`. */
function numberedDiff(text: string): DiffNode[] {
  const lines = text.split("\n").filter((line) => NUMBERED_LINE.test(line));
  if (lines.length === 0) return [];
  return [diff([{ lines: lines.map(unifiedLine) }])];
}

function diffNodes(text: string, data: Data | null): DiffNode[] {
  const unified = text.includes("@@") ? unifiedDiff(text) : [];
  if (unified.length > 0) return unified;
  const written = data !== null && (typeof data["operation"] === "string" || data["status"] === "preview" || data["status"] === "applied");
  return written ? numberedDiff(text) : [];
}

function taskSeverity(status: string): Severity {
  if (status === "completed") return "success";
  if (status === "blocked") return "warning";
  if (status === "cancelled") return "notice";
  return "info";
}

function isTaskItem(value: unknown): value is Data {
  const item = record(value);
  return item !== null && typeof item["id"] === "string" && typeof item["status"] === "string";
}

function taskItems(tool: string, data: Data): Data[] | null {
  const items = data["items"];
  if (!tool.startsWith("Task") || !Array.isArray(items) || items.length === 0) return null;
  return items.every(isTaskItem) ? items : null;
}

function cellText(value: unknown): TableCell {
  if (typeof value === "string" || typeof value === "number") return value;
  return null;
}

function taskRow(item: Data): TableCell[] {
  const status = String(item["status"]);
  const share = typeof item["progress"] === "number" ? String(item["progress"]) + "%" : null;
  return ["#" + String(item["id"]), { text: status, severity: taskSeverity(status) }, cellText(item["priority"]), cellText(item["subject"]), cellText(item["owner"]), share];
}

function statusRank(item: Data): number {
  const rank = TASK_STATUS_ORDER.indexOf(String(item["status"]));
  return rank < 0 ? TASK_STATUS_ORDER.length : rank;
}

/** Tablica zadań: liczniki statusów i wiersze uporządkowane od zadań w toku do zamkniętych. */
function taskNodes(items: Data[]): ViewNode[] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(String(item["status"]), (counts.get(String(item["status"])) ?? 0) + 1);
  const ordered = [...items].sort((a, b) => statusRank(a) - statusRank(b));
  const columns = [
    { key: "id", label: "zadanie" },
    { key: "status", label: "status" },
    { key: "priority", label: "priorytet" },
    { key: "subject", label: "temat" },
    { key: "assignee", label: "przypisanie" },
    { key: "progress", label: "postęp", align: "right" as const },
  ];
  const summary = keyValue([...counts].map(([status, count]) => ({ key: status, value: String(count), severity: taskSeverity(status) })));
  return [summary, table(columns, ordered.map(taskRow))];
}

function isMachine(data: Data): boolean {
  return typeof data["pool"] === "string" && typeof data["vm_session"] === "string";
}

function machineEntries(data: Data): KeyValueEntry[] {
  const entries: KeyValueEntry[] = [
    { key: "pula", value: String(data["pool"]) },
    { key: "sesja maszyny", value: String(data["vm_session"]) },
  ];
  const state = data["state"];
  if (typeof state === "string") entries.push({ key: "stan maszyny", value: state, severity: state === "running" ? "success" : "notice" });
  if (data["slot"] !== undefined) entries.push({ key: "slot", value: String(data["slot"]) });
  if (data["resumed"] === true) entries.push({ key: "wznowiona", value: "tak" });
  if (typeof data["etag"] === "string") entries.push({ key: "etag", value: data["etag"] });
  return entries;
}

interface ResultShape {
  kind: NativeViewKind;
  title: string;
  severity: Severity;
  nodes: ViewNode[];
  actions: ViewAction[];
}

function guardedShape(event: ResultEvent, data: Data): ResultShape | null {
  if (isAlarm(data)) return { kind: "alarm", title: "ALARM przed zapisem — " + label(event), severity: "error", nodes: [keyValue(alarmEntries(data))], actions: [] };
  if (data["status"] === "rolled_back") {
    const entries: KeyValueEntry[] = [{ key: "zapis", value: "wycofany samoczynnie", severity: "warning" }];
    if (typeof data["operation"] === "string") entries.push({ key: "operacja", value: data["operation"] });
    return { kind: "rollback", title: "Samoczynne wycofanie — " + label(event), severity: "warning", nodes: [keyValue(entries)], actions: [] };
  }
  const plan = event.isError ? null : planIdOf(data);
  if (plan === null) return null;
  return { kind: "plan", title: "Plan " + plan + " (krok 1 z 2) — " + label(event), severity: "notice", nodes: [keyValue(planEntries(plan, data))], actions: [applyAction(event, plan)] };
}

function dataShape(event: ResultEvent, data: Data): ResultShape | null {
  const guarded = guardedShape(event, data);
  if (guarded !== null) return guarded;
  const tasks = taskItems(event.tool, data);
  if (tasks !== null) return { kind: "tasks", title: "Tablica zadań — " + label(event), severity: resultSeverity(event), nodes: taskNodes(tasks), actions: [] };
  if (isMachine(data)) return { kind: "vm", title: "Maszyna " + String(data["pool"]) + "/" + String(data["vm_session"]) + " — " + label(event), severity: resultSeverity(event), nodes: [keyValue(machineEntries(data))], actions: [] };
  return null;
}

/** Wynik zadania: rodzaj z pola `data` (alarm, wycofanie, plan, tablica zadań, maszyna), w drugiej kolejności różnice z treści. */
function resultView(event: ResultEvent): NativeView {
  const data = record(event.data);
  const shape = data === null ? null : dataShape(event, data);
  const diffs = diffNodes(event.text, data);
  const kind = shape?.kind ?? (diffs.length > 0 ? "diff" : "result");
  const title = shape?.title ?? label(event) + " — " + event.state + ", " + duration(event.durationMs);
  const root = panelOf(event.id, title, shape?.severity ?? resultSeverity(event), event.text, [keyValue(resultEntries(event)), ...(shape?.nodes ?? []), ...diffs]);
  if (shape !== null && shape.actions.length > 0) root.actions = shape.actions;
  return compose(kind, root, event.at);
}

function noticeView(event: NoticeEvent): NativeView {
  const entries: KeyValueEntry[] = [{ key: "temat", value: event.topic === "" ? "notice" : event.topic, severity: "notice" }];
  if (event.noticePath !== "") entries.push({ key: "pełna treść", value: event.noticePath });
  if (event.omitted > 0) entries.push({ key: "pominięto znaków", value: String(event.omitted) });
  return compose("notice", panelOf(event.id, label(event) + " — powiadomienie", "notice", event.text, [keyValue(entries)]), event.at);
}

function operatorView(event: OperatorEvent): NativeView {
  const entries: KeyValueEntry[] = [{ key: "nadawca", value: event.tool }];
  if (event.messagePath !== "") entries.push({ key: "pełna treść", value: event.messagePath });
  return compose("operator", panelOf(event.id, "Operator " + event.id, "notice", event.text, [keyValue(entries)]), event.at);
}

/** Wiadomość asystenta bocznego dla agenta; nadawcą jest asystent, nie Operator. */
function assistantView(event: AssistantEvent): NativeView {
  const entries: KeyValueEntry[] = [{ key: "nadawca", value: event.actor }];
  if (event.messagePath !== "") entries.push({ key: "pełna treść", value: event.messagePath });
  return compose("assistant", panelOf(event.id, "Asystent " + event.actor + " " + event.id, "notice", event.text, [keyValue(entries)]), event.at);
}

/** Eskalacja do Operatora; widok trafia wyłącznie do Operatora. */
function escalationView(event: EscalationEvent): NativeView {
  const entries: KeyValueEntry[] = [
    { key: "nadawca", value: event.tool },
    { key: "temat", value: event.topic, severity: "warning" },
  ];
  return compose("escalation", panelOf(event.id, "Eskalacja do Operatora " + event.id, "warning", event.text, [keyValue(entries)]), event.at);
}

function definitionView(event: DefinitionEvent): NativeView {
  const entries: KeyValueEntry[] = [
    { key: "narzędzie", value: event.tool },
    { key: "plugin", value: event.plugin },
    { key: "powód", value: event.reason },
    { key: "skill", value: event.skill ? "tak" : "nie" },
    { key: "pełna definicja", value: event.definitionPath },
  ];
  return compose("definition", panelOf(event.id, event.tool + " — definicja narzędzia", "info", "", [keyValue(entries)]), event.at);
}

/**
 * Buduje model widoku zdarzenia doręczenia narzędzia natywnego, wybierając postać widoku
 * według rodzaju zdarzenia. Dla zdarzenia wyniku dodatkowym kryterium rozróżnienia jest
 * zawartość pola danych.
 *
 * @param event Zdarzenie doręczenia narzędzia natywnego.
 * @returns Model widoku odpowiadający rodzajowi zdarzenia doręczenia.
 */
function deliveryView(event: DeliveryEvent): NativeView {
  switch (event.type) {
    case "result":
      return resultView(event);
    case "timer":
      return timerView(event);
    case "status":
      return statusView(event);
    case "notice":
      return noticeView(event);
    case "operator":
      return operatorView(event);
    case "assistant":
      return assistantView(event);
    case "escalation":
      return escalationView(event);
    case "definition":
      return definitionView(event);
  }
}

export { NATIVE_VIEW_SOURCE, deliveryView, duration, receiptView };
export type { NativeView, NativeViewKind };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
