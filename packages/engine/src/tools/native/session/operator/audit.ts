// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/operator/audit.ts
// Responsibility:   moduł definiuje narzędzie, które wczytuje dziennik audytu sesji i wykonuje kontrole łańcucha skrótów, kotwicy oraz anomalii, a wynik zestawia w raport.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów chain i common programu sesji.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { AUDIT_FILE, ToolError, defineCommandTool, isoStamp, verifyAudit } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../../core/index.ts";
import { AREA, FORMAT_PROPERTY, SINCE_PROPERTY, UNTIL_PROPERTY, isRecord, numberOf, parseMoment, readSessionFile, render, settingNumber, textOf } from "./common.ts";
import { sessionRef } from "../common.ts";
import { BREAK_LABEL, anchorProblem, extractDenials, findAnomalies, inspectChain } from "./chain.ts";
import type { Anchor, Anomaly, AuditEntry, ChainReport, Denial } from "./chain.ts";

/** Nazwa pliku kotwicy łańcucha skrótów dziennika audytu. */
const ANCHOR_FILE = "audit-anchor.json";
const CHAIN_FIELDS = new Set(["seq", "ts", "session", "prev", "hash", "event", "tool", "work"]);
const SEVERITY_LABEL: Record<Anomaly["severity"], string> = { high: "wysoka", medium: "średnia", low: "niska" };
const SEVERITY_RANK: Record<Anomaly["severity"], number> = { high: 0, medium: 1, low: 2 };
const DETAIL_CHARS = 90;
const EXTRACT_ROWS = 12;
const SHOWN_BREAKS = 5;

const LIMIT_PROPERTY: JsonSchemaProperty = { type: "integer", minimum: 1, maximum: 500, description: "Największa liczba wierszy wyniku. Domyślnie 20, dla extract 12." };

const SHARED: Record<string, JsonSchemaProperty> = {
  since: SINCE_PROPERTY,
  until: UNTIL_PROPERTY,
  tool: { type: "string", minLength: 1, maxLength: 64, description: "Zawęża wpisy do jednego narzędzia. Domyślnie wszystkie narzędzia." },
  work_id: { type: "string", pattern: "^work-[0-9]+$", description: "Zawęża wpisy do jednego zadania w tle (work-N). Domyślnie wszystkie zadania." },
  format: FORMAT_PROPERTY,
};

/** Dziennik po wczytaniu: wynik kontroli łańcucha, werdykt rdzenia, kotwica i wpisy po zastosowaniu filtru. */
interface AuditView {
  chain: ChainReport;
  ok: boolean;
  anchor: Anchor | null;
  anchorIssue: string | null;
  selected: AuditEntry[];
  anomalies: Anomaly[];
}

function readAnchor(context: ToolContext): Anchor | null {
  const text = readSessionFile(context, AREA, ANCHOR_FILE);
  if (text === "") return null;
  try {
    const value: unknown = JSON.parse(text);
    if (isRecord(value) && typeof value["hash"] === "string") return { records: numberOf(value["records"]), seq: numberOf(value["seq"]), hash: value["hash"], at: textOf(value["at"]) };
  } catch {
    return { records: Number.MAX_SAFE_INTEGER, seq: 0, hash: "", at: "" };
  }
  return { records: Number.MAX_SAFE_INTEGER, seq: 0, hash: "", at: "" };
}

function selectEntries(entries: readonly AuditEntry[], input: Record<string, unknown>, now: number): AuditEntry[] {
  const since = parseMoment(input["since"], "since", now, 0);
  const until = parseMoment(input["until"], "until", now, Number.MAX_SAFE_INTEGER);
  const tool = textOf(input["tool"]);
  const work = textOf(input["work_id"]);
  const events = Array.isArray(input["event"]) ? new Set(input["event"].map(String)) : null;
  const first = numberOf(input["seq_from"], 0);
  const last = numberOf(input["seq_to"], Number.MAX_SAFE_INTEGER);
  return entries.filter(
    (entry) => entry.at >= since && entry.at <= until && (tool === "" || entry.tool === tool) && (work === "" || entry.work === work) && (events === null || events.has(entry.event)) && entry.seq >= first && entry.seq <= last,
  );
}

/** Wczytuje dziennik audytu sesji i wykonuje wszystkie kontrole; wpis własnego wywołania nie jest anomalią. */
function openAudit(input: Record<string, unknown>, context: ToolContext): AuditView {
  const text = readSessionFile(context, AUDIT_FILE);
  const chain = inspectChain(text);
  const anchor = readAnchor(context);
  const active = new Set(context.work.list().filter((item) => item.state === "queued" || item.state === "running").map((item) => item.id));
  active.add(context.call.id);
  const anomalies = findAnomalies(chain, {
    sessionId: context.session.id,
    activeWork: active,
    anchor,
    burstCount: settingNumber(context.env, "AUDIT_BURST_COUNT", 5, 2),
    burstWindowMs: settingNumber(context.env, "AUDIT_BURST_WINDOW_S", 60, 1) * 1000,
    repeatCount: settingNumber(context.env, "AUDIT_REPEAT_COUNT", 3, 2),
  });
  const anchorIssue = anchorProblem(chain.entries, anchor);
  return { chain, ok: chain.ok && verifyAudit(text).ok && anchorIssue === null, anchor, anchorIssue, selected: selectEntries(chain.entries, input, context.clock.now()), anomalies };
}

function anchorLine(view: AuditView): string {
  if (view.anchor === null) return "kotwica: brak (polecenie anchor zapisuje stan końca dziennika i pozwala wykryć jego skrócenie)";
  return view.anchorIssue === null ? "kotwica: zgodna (" + view.anchor.records + " wpisów, " + view.anchor.at + ")" : "kotwica: NIEZGODNA — " + view.anchorIssue;
}

function verifyLines(view: AuditView): string[] {
  const entries = view.chain.entries;
  const first = entries[0];
  const last = entries.at(-1);
  const range = first === undefined || last === undefined ? "dziennik pusty" : entries.length + " wpisów, seq " + first.seq + "–" + last.seq + ", " + first.ts + " – " + last.ts;
  const denials = extractDenials(entries).length;
  const high = view.anomalies.filter((item) => item.severity === "high").length;
  const totals = "odmowy " + denials + ", anomalie " + view.anomalies.length + " (wysokie " + high + "); szczegóły: polecenia denials i anomalies";
  if (view.ok) return ["OK łańcuch skrótów spójny: " + range, anchorLine(view), totals];
  const breaks = view.chain.breaks;
  const head = breaks.length === 0 ? "ALARM dziennik niezgodny " + (view.anchorIssue === null ? "ze skrótem zewnętrznym: " : "z kotwicą: ") + range : "ALARM łańcuch skrótów zerwany w " + breaks.length + " miejscach: " + range;
  const shown = breaks.slice(0, SHOWN_BREAKS).map((item) => "wiersz " + item.line + " (seq " + item.seq + "): " + BREAK_LABEL[item.reason]);
  if (breaks.length > SHOWN_BREAKS) shown.push("+" + (breaks.length - SHOWN_BREAKS) + " dalszych zerwań");
  return [head, ...shown, anchorLine(view), totals];
}

/** Porównuje dziennik ze skrótem przechowanym poza sesją; zwraca wiersz wyniku i opis niezgodności albo `null`. */
function externalAnchor(view: AuditView, input: Record<string, unknown>): { line: string; issue: string | null } {
  const expected = textOf(input["anchor_hash"]).toLowerCase();
  if (expected === "") return { line: "", issue: null };
  const position = view.chain.entries.findIndex((entry) => entry.hash.startsWith(expected));
  if (position >= 0) return { line: "skrót zewnętrzny: zgodny (wpis " + (position + 1) + " z " + view.chain.entries.length + ")", issue: null };
  const issue = "brak wpisu o skrócie " + expected + " (dziennik przepisany albo skrócony)";
  return { line: "skrót zewnętrzny: NIEZGODNY — " + issue, issue };
}

async function verify(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const view = openAudit(input, context);
  const external = externalAnchor(view, input);
  if (external.issue !== null) view.ok = false;
  if (!view.ok) context.audit({ event: "audit_alarm", breaks: view.chain.breaks.length, anchor: view.anchorIssue !== null || external.issue !== null });
  const data = { ok: view.ok, records: view.chain.entries.length, breaks: view.chain.breaks, anchor: view.anchor, anchorIssue: view.anchorIssue ?? external.issue, anomalies: view.anomalies.length };
  const lines = verifyLines(view);
  return render(input, [...lines.slice(0, -1), external.line, ...lines.slice(-1)], data);
}

function detailOf(entry: AuditEntry): string {
  const parts = Object.entries(entry.record)
    .filter(([key, value]) => !CHAIN_FIELDS.has(key) && value !== null && !(key === "omitted" && value === 0))
    .map(([key, value]) => key + "=" + (typeof value === "string" ? value : JSON.stringify(value)));
  const text = parts.join(" ");
  return text.length > DETAIL_CHARS ? text.slice(0, DETAIL_CHARS - 1) + "…" : text;
}

/** Wiersz wyciągu; wpis z dnia `today` (RRRR-MM-DD) ma samą godzinę, starszy pełny znacznik czasu. */
function entryLine(entry: AuditEntry, today: string): string {
  if (entry.seq === 0) return "wiersz " + entry.line + " nieczytelny";
  const time = entry.ts.startsWith(today) && entry.ts.length >= 19 ? entry.ts.slice(11, 19) : entry.ts;
  return [entry.seq, time, entry.event, entry.tool, entry.work, detailOf(entry)].filter((part) => part !== "").join(" ");
}

function limited<T>(rows: readonly T[], input: Record<string, unknown>, fallback = 20): T[] {
  return rows.slice(0, numberOf(input["limit"], fallback));
}

function restLine(total: number, shown: number): string {
  return total > shown ? "+" + (total - shown) + " dalszych (parametr limit albo polecenie export)" : "";
}

async function extract(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const view = openAudit(input, context);
  const ordered = input["order"] === "oldest" ? view.selected : [...view.selected].reverse();
  const shown = limited(ordered, input, EXTRACT_ROWS);
  const today = isoStamp(context.clock.now()).slice(0, 10);
  const lines = [view.ok ? "" : "ALARM dziennik nie przeszedł kontroli integralności (polecenie verify)", ...shown.map((entry) => entryLine(entry, today)), restLine(ordered.length, shown.length)];
  if (ordered.length === 0) lines.push("brak wpisów spełniających filtr");
  return render(input, lines, { ok: view.ok, total: ordered.length, entries: shown.map((entry) => entry.record) });
}

interface DenialGroup {
  tool: string;
  kind: Denial["kind"];
  code: string;
  count: number;
  lastSeq: number;
  lastTs: string;
}

function groupDenials(denials: readonly Denial[]): DenialGroup[] {
  const groups = new Map<string, DenialGroup>();
  for (const denial of denials) {
    const key = [denial.tool, denial.kind, denial.code].join("\u0000");
    const group = groups.get(key) ?? { tool: denial.tool, kind: denial.kind, code: denial.code, count: 0, lastSeq: 0, lastTs: "" };
    group.count += 1;
    group.lastSeq = denial.seq;
    group.lastTs = denial.ts;
    groups.set(key, group);
  }
  return [...groups.values()].sort((left, right) => right.count - left.count || right.lastSeq - left.lastSeq);
}

async function denials(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const view = openAudit(input, context);
  const found = extractDenials(view.selected);
  const groups = groupDenials(found);
  const shown = limited(groups, input);
  const lines = [
    found.length === 0 ? "brak odmów w okresie" : "odmów " + found.length + " w " + groups.length + " grupach",
    ...shown.map((group) => group.count + "× " + (group.tool || "?") + " " + group.kind + " " + group.code + " (ostatnia seq " + group.lastSeq + ", " + group.lastTs + ")"),
    restLine(groups.length, shown.length),
  ];
  return render(input, lines, { total: found.length, groups, denials: found });
}

async function anomalies(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const view = openAudit(input, context);
  const threshold = SEVERITY_RANK[textOf(input["severity"], "low") as Anomaly["severity"]];
  const seqs = new Set(view.selected.map((entry) => entry.seq));
  const narrowed = ["since", "until", "tool", "work_id"].some((name) => input[name] !== undefined);
  const found = view.anomalies.filter((item) => SEVERITY_RANK[item.severity] <= threshold && (!narrowed || seqs.has(item.seq)));
  const shown = limited(found, input);
  const lines = [
    found.length === 0 ? "brak anomalii" : "anomalii " + found.length,
    ...shown.map((item) => "[" + SEVERITY_LABEL[item.severity] + "] " + item.kind + " seq " + item.seq + ": " + item.detail),
    restLine(found.length, shown.length),
  ];
  return render(input, lines, { total: found.length, anomalies: found });
}

function countBy(entries: readonly AuditEntry[], key: (entry: AuditEntry) => string): [string, number][] {
  const counts = new Map<string, number>();
  for (const entry of entries) if (key(entry) !== "") counts.set(key(entry), (counts.get(key(entry)) ?? 0) + 1);
  return [...counts.entries()].sort((left, right) => right[1] - left[1]);
}

async function stats(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const view = openAudit(input, context);
  const events = countBy(view.selected, (entry) => entry.event);
  const tools = countBy(view.selected, (entry) => entry.tool);
  const finished = view.selected.filter((entry) => entry.event === "finish");
  const failed = finished.filter((entry) => textOf(entry.record["state"]) !== "done").length;
  const slowest = [...finished].sort((left, right) => numberOf(right.record["ms"]) - numberOf(left.record["ms"]))[0];
  const pairs = (rows: [string, number][]): string => limited(rows, input).map(([name, count]) => name + " " + count).join(", ");
  const lines = [
    "wpisów " + view.selected.length + (view.ok ? "" : " | ALARM dziennik nie przeszedł kontroli integralności"),
    events.length === 0 ? "" : "zdarzenia: " + pairs(events),
    tools.length === 0 ? "" : "narzędzia: " + pairs(tools),
    finished.length === 0 ? "" : "zakończone " + finished.length + ", w tym nieudane " + failed + (slowest === undefined ? "" : "; najdłuższe " + slowest.work + " " + slowest.tool + " " + numberOf(slowest.record["ms"]) + " ms"),
  ];
  return render(input, lines, { ok: view.ok, records: view.selected.length, events: Object.fromEntries(events), tools: Object.fromEntries(tools), finished: finished.length, failed });
}

async function anchor(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const view = openAudit(input, context);
  if (!view.ok) throw new ToolError("audit_broken", "Dziennik audytu nie przeszedł kontroli integralności; kotwica nie została zapisana.", "Szczegóły zwraca polecenie verify.");
  const last = view.chain.entries.at(-1);
  if (last === undefined) throw new ToolError("audit_empty", "Dziennik audytu jest pusty.");
  const record: Anchor = { records: view.chain.entries.length, seq: last.seq, hash: last.hash, at: isoStamp(context.clock.now()) };
  const path = context.session.write(AREA + "/" + ANCHOR_FILE, JSON.stringify(record) + "\n");
  context.audit({ event: "audit_anchor", records: record.records, head: record.hash.slice(0, 16) });
  return render(input, ["kotwica zapisana: " + record.records + " wpisów, seq " + record.seq + ", skrót " + record.hash.slice(0, 16), sessionRef(context.session.dir, path)], { anchor: record, path });
}

async function exportEntries(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const view = openAudit(input, context);
  const body = view.selected.map((entry) => JSON.stringify(entry.record)).join("\n") + "\n";
  const path = context.session.write(AREA + "/audit-" + context.call.id + ".jsonl", body);
  context.audit({ event: "audit_export", records: view.selected.length });
  return render(input, [sessionRef(context.session.dir, path), "wpisów " + view.selected.length + (view.ok ? "" : " | ALARM dziennik nie przeszedł kontroli integralności")], { path, records: view.selected.length, ok: view.ok });
}

/**
 * Definicja narzędzia SessionAudit, które wczytuje dziennik audytu sesji i wykonuje kontrole łańcucha skrótów, kotwicy oraz anomalii. Narzędzie jest tylko do odczytu; błędy argumentów są zgłaszane jako `ToolError`.
 */
const sessionAudit = defineCommandTool({
  name: "SessionAudit",
  title: "Audyt sesji",
  description:
    "Sprawdza integralność dziennika audytu sesji (łańcuch skrótów rdzenia i kotwica końca dziennika), zwraca wyciąg wpisów oraz wyodrębnia odmowy i anomalie: zerwania łańcucha, luki numeracji, serie odmów, ponawiane odrzucone wywołania, zadania bez zakończenia. Dziennika nie zmienia.",
  sideEffects: "read",
  annotations: { readOnlyHint: true },
  control: true,
  defaultCommand: "verify",
  shared: SHARED,
  commands: {
    verify: {
      description: "kontrola łańcucha skrótów i kotwicy z liczbą odmów i anomalii",
      properties: {
        anchor_hash: { type: "string", pattern: "^[0-9a-fA-F]{16,64}$", description: "Dla verify: skrót końca dziennika przechowany poza sesją (z wyniku polecenia anchor), co najmniej 16 znaków; brak wpisu o tym skrócie daje ALARM. Domyślnie brak." },
      },
      run: verify,
    },
    extract: {
      description: "wyciąg wpisów według filtru",
      properties: {
        event: { type: "array", items: { type: "string", minLength: 1, maxLength: 64 }, minItems: 1, maxItems: 20, description: "Nazwy zdarzeń do wyciągu (np. accept, finish, reject, path, stop, timer). Domyślnie wszystkie zdarzenia." },
        seq_from: { type: "integer", minimum: 1, description: "Najmniejszy numer wpisu. Domyślnie pierwszy wpis." },
        seq_to: { type: "integer", minimum: 1, description: "Największy numer wpisu. Domyślnie ostatni wpis." },
        order: { type: "string", enum: ["newest", "oldest"], description: "Kolejność wpisów: newest albo oldest. Domyślnie newest." },
        limit: LIMIT_PROPERTY,
      },
      run: extract,
    },
    denials: { description: "odmowy pogrupowane według narzędzia, rodzaju i kodu", properties: { limit: LIMIT_PROPERTY }, run: denials },
    anomalies: {
      description: "anomalie dziennika od najpoważniejszych",
      properties: { severity: { type: "string", enum: ["high", "medium", "low"], description: "Najniższa waga anomalii w wyniku: high, medium albo low. Domyślnie low." }, limit: LIMIT_PROPERTY },
      run: anomalies,
    },
    stats: { description: "liczniki zdarzeń i narzędzi oraz zadania zakończone", properties: { limit: LIMIT_PROPERTY }, run: stats },
    anchor: { description: "zapis kotwicy końca dziennika po pozytywnej kontroli", sideEffects: "write", run: anchor },
    export: {
      description: "zapis wyciągu do pliku JSONL w katalogu sesji",
      sideEffects: "write",
      properties: {
        event: { type: "array", items: { type: "string", minLength: 1, maxLength: 64 }, minItems: 1, maxItems: 20, description: "Nazwy zdarzeń do wyciągu (np. accept, finish, reject, path, stop, timer). Domyślnie wszystkie zdarzenia." },
        seq_from: { type: "integer", minimum: 1, description: "Najmniejszy numer wpisu. Domyślnie pierwszy wpis." },
        seq_to: { type: "integer", minimum: 1, description: "Największy numer wpisu. Domyślnie ostatni wpis." },
      },
      run: exportEntries,
    },
  },
});

export { ANCHOR_FILE, sessionAudit };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
