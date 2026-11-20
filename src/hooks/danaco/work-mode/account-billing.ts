// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/account-billing.
//
// Odpowiedzialność: moduł składa widoki poleceń kont i rozliczeń przeznaczone dla Danaco Official.
// Dane pochodzą z widoku kont bramy, z transkryptów sesji oraz z cennika; polecenia bez wsparcia w
// bramie wypisują brakujące dane i nie zmieniają stanu.
//
// Zależności: typ Clock, moduł shared/python-json, typ HookMessages oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { Clock } from "../../../shared/clock.ts";
import { compareCodePoints } from "../../../shared/python-json.ts";
import type { HookMessages } from "../messages.ts";
import type { MessageValues } from "../python-format.ts";
import { tailBytes, splitLines } from "./command-queue.ts";
import { isValueError, parseJsonBytes, pyStrOf } from "./python-string-ops.ts";
import { isOsError } from "./python-io.ts";
import { formatFixed, pythonRound, toInteger } from "./python-number.ts";
import { isPyDict, isPyNumber, pyNumber, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

const DETAIL_TURNS = 10;
const DETAIL_TAIL_BYTES = 2 * 1024 * 1024;
const COUNTER_FIELDS = ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"] as const;
const SHOWN = [
  "account-list", "account-info", "account-usage", "account-cost", "account-balance", "account-refresh", "billing", "billing-month", "billing-day",
  "billing-session", "billing-model", "billing-account", "billing-export", "billing-detail", "billing-summary",
] as const;
const MISSING = [
  "account-set", "account-reset", "account-rotate", "account-pin", "account-release", "danaco-account-switch-on", "danaco-account-switch-off",
  "account-recover", "account-protect", "billing-forecast", "billing-alert-on", "billing-alert-off", "billing-limit-on", "billing-limit-off", "billing-reset",
] as const;
const ALL: readonly string[] = [...SHOWN, ...MISSING];

/** Widok kont bramy API i nazwy stanów kont. */
interface BillingGateway {
  accountsSnapshot(): Promise<[PyDict | null, string]>;
  currentAccount(): string;
  rowsOfAccounts(view: PyDict): PyDict[];
  readonly stateNames: Readonly<Record<string, string>>;
}

interface PeriodTotal {
  row: PyDict;
  models: PyValue;
  tokens: number;
  usd: number;
}

/** Raporty kosztu i widoków kont (moduł reports). */
interface BillingReports {
  numberText(value: number): string;
  accountsView(now: number): Promise<string>;
  periodTotals(view: PyDict, period: string): ReadonlyMap<string, PeriodTotal>;
  periodNote(view: PyDict, period: string): string;
  percent(value: unknown): string;
  renewal(value: unknown, now: number): string;
  monthlyLine(view: PyDict): string;
  costText(transcript: string, agentsDirectory: string, now: number): Promise<string>;
  costRows(transcript: string, agentsDirectory: string): readonly { rola: string; model: string; turns: number; tokens: number; usd: PyValue }[];
  total(rows: readonly { rola: string; model: string; turns: number; tokens: number; usd: PyValue }[]): { usd: number; okno: number; turns: number; tokens: number };
  writeCostReport(sessionId: string, transcript: string, agentsDirectory: string, reason: string): Promise<string>;
}

/** Cennik i przeliczenia użycia modeli (moduł cost). */
interface BillingCost {
  rates(): PyDict;
  tokensUsage(usage: PyValue): number;
  costUsage(label: string, usage: PyValue, rates: PyDict): number;
  label(model: PyValue | undefined): string;
}

interface BillingDeps {
  readonly messages: HookMessages;
  readonly clock: Clock;
  readonly gateway: BillingGateway;
  readonly reports: BillingReports;
  readonly cost: BillingCost;
}

function msg(deps: BillingDeps, key: string, values: MessageValues = {}): string {
  return deps.messages.text(key, values);
}

/** Kwota w dolarach z przecinkiem dziesiętnym. */
function usd(value: number): string {
  return formatFixed(value, 2).replace(".", ",");
}

/** Liczba całkowita z liczby JSON; wartości nieliczbowe i logiczne dają zero. */
function int(value: PyValue | undefined): number {
  return isPyNumber(value) && typeof value !== "boolean" ? toInteger(pyNumber(value)) : 0;
}

function share(value: number, total: number): string {
  return `${formatFixed(total ? (value / total) * 100 : 0.0, 0)}%`;
}

function remaining(utilization: unknown): string {
  return !isPyNumber(utilization) ? "-" : `${Math.max(0, pythonRound((1 - pyNumber(utilization)) * 100))}%`;
}

async function view(deps: BillingDeps): Promise<[PyDict | null, string]> {
  const [snapshot, error] = await deps.gateway.accountsSnapshot();
  return snapshot !== null ? [snapshot, ""] : [null, msg(deps, "work_mode.account_billing.gateway_unreadable", { reason: error })];
}

interface SumRow {
  sessions: number;
  requests: number;
  errors: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

/** Sumy liczników po kluczach (konto, model) w kolejności pierwszego wystąpienia. */
function sumBy(records: PyDict[], keys: readonly string[]): Map<string, { key: string[]; row: SumRow }> {
  const result = new Map<string, { key: string[]; row: SumRow }>();
  for (const record of records) {
    const key = keys.map((name) => (pyTruthy(record[name]) ? pyStrOf(record[name]) : "-"));
    const id = JSON.stringify(key);
    if (!result.has(id)) {
      result.set(id, { key, row: { sessions: 0, requests: 0, errors: 0, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
    }
    const row = (result.get(id) as { row: SumRow }).row;
    row.sessions += 1;
    for (const counter of ["requests", "errors", ...COUNTER_FIELDS] as const) row[counter] += int(record[counter]);
  }
  return result;
}

function compareKeys(left: readonly string[], right: readonly string[]): number {
  for (let index = 0; index < left.length; index++) {
    const order = compareCodePoints(left[index] as string, right[index] as string);
    if (order !== 0) return order;
  }
  return 0;
}

function sessionRecords(snapshot: PyDict): PyDict[] {
  const sessions = snapshot["sessions"];
  return isPyDict(sessions) ? Object.values(sessions).filter((record): record is PyDict => isPyDict(record)) : [];
}

function display(value: PyValue | undefined): string {
  return pyTruthy(value) ? pyStrOf(value) : "-";
}

async function accountList(now: number, deps: BillingDeps): Promise<string> {
  return msg(deps, "work_mode.account_billing.profile_line", { account: deps.gateway.currentAccount() }) + "\n" + (await deps.reports.accountsView(now));
}

async function accountInfo(now: number, deps: BillingDeps): Promise<string> {
  const [snapshot, missing] = await view(deps);
  const profile = msg(deps, "work_mode.account_billing.profile_line", { account: deps.gateway.currentAccount() });
  if (snapshot === null) return profile + "\n" + missing;
  const records = sessionRecords(snapshot);
  if (records.length === 0) return profile + "\n" + msg(deps, "work_mode.account_billing.session_unknown");
  const states = new Map<string, PyDict>();
  for (const row of deps.gateway.rowsOfAccounts(snapshot)) states.set(pyStrOf(row["konto"]), row);
  const months = deps.reports.periodTotals(snapshot, "month");
  const note = deps.reports.periodNote(snapshot, "month");
  const lines = [profile];
  for (const account of [...new Set(records.map((record) => display(record["account"])))].sort(compareCodePoints)) {
    lines.push(msg(deps, "work_mode.account_billing.info_title", { account }));
    const state = states.get(account);
    if (state === undefined) lines.push(msg(deps, "work_mode.account_billing.info_no_measure"));
    else {
      const stateKey = pyStrOf(state["stan"]);
      const name = (Object.hasOwn(deps.gateway.stateNames, stateKey) ? (deps.gateway.stateNames[stateKey] as string) : stateKey) + (pyTruthy(state["szczegol"]) ? ` (${pyStrOf(state["szczegol"])})` : "");
      lines.push(msg(deps, "work_mode.account_billing.info_state", { state: name }));
      lines.push(msg(deps, "work_mode.account_billing.info_windows", { usage_7d: deps.reports.percent(state["util_7d"]), renewal: deps.reports.renewal(state["odnowienie"], now) }));
      if (state["http"] !== null && state["http"] !== undefined) lines.push(msg(deps, "work_mode.account_billing.info_http", { http: pyStrOf(state["http"]) }));
    }
    const own = records.filter((record) => display(record["account"]) === account);
    lines.push(msg(deps, "work_mode.account_billing.info_session", {
      models: [...new Set(own.map((record) => display(record["model"])))].sort(compareCodePoints).join(", "),
      requests: own.reduce((sum, record) => sum + int(record["requests"]), 0),
      errors: own.reduce((sum, record) => sum + int(record["errors"]), 0),
    }));
    const month = months.get(account) ?? { tokens: 0, usd: 0.0 };
    lines.push(msg(deps, "work_mode.account_billing.info_month", {
      month: display(snapshot["month"]), note: note ? ` (${note})` : "", tokens: deps.reports.numberText(month.tokens), usd: usd(month.usd),
    }));
  }
  return lines.join("\n");
}

function periodTable(snapshot: PyDict, period: string, deps: BillingDeps): string[] {
  const totals = deps.reports.periodTotals(snapshot, period);
  const lines = [msg(deps, "work_mode.account_billing.usage_period_header", { period: display(snapshot[period]) }), msg(deps, "work_mode.account_billing.usage_period_columns")];
  const number = (value: number): string => deps.reports.numberText(value);
  for (const [account, total] of [...totals].sort((left, right) => compareCodePoints(left[0], right[0]))) {
    const row = total.row;
    lines.push(`${account} | ${int(row["requests"])} | ${number(int(row["input_tokens"]))} | ${number(int(row["output_tokens"]))} | ${number(int(row["cache_read_input_tokens"]))} | ${number(int(row["cache_creation_input_tokens"]))}`);
  }
  return lines;
}

async function accountUsage(now: number, deps: BillingDeps): Promise<string> {
  const [snapshot, missing] = await view(deps);
  if (snapshot === null) return missing;
  const records = sessionRecords(snapshot);
  const lines: string[] = [];
  const number = (value: number): string => deps.reports.numberText(value);
  if (records.length > 0) {
    lines.push(msg(deps, "work_mode.account_billing.usage_scope"), msg(deps, "work_mode.account_billing.usage_columns"));
    const total = { requests: 0, errors: 0, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    for (const { key, row } of [...sumBy(records, ["account", "model"]).values()].sort((left, right) => compareKeys(left.key, right.key))) {
      lines.push(`${key[0]} | ${key[1]} | ${row.requests} | ${row.errors} | ${number(row.input_tokens)} | ${number(row.output_tokens)} | ${number(row.cache_read_input_tokens)} | ${number(row.cache_creation_input_tokens)}`);
      for (const field of Object.keys(total) as (keyof typeof total)[]) total[field] += row[field];
    }
    lines.push(msg(deps, "work_mode.account_billing.usage_total", {
      requests: total.requests, errors: total.errors, input: number(total.input_tokens), output: number(total.output_tokens),
      cache_read: number(total.cache_read_input_tokens), cache_write: number(total.cache_creation_input_tokens),
    }));
  } else lines.push(msg(deps, "work_mode.account_billing.session_unknown"));
  for (const row of deps.gateway.rowsOfAccounts(snapshot)) {
    lines.push(msg(deps, "work_mode.account_billing.usage_week", { account: pyStrOf(row["konto"]), usage_7d: deps.reports.percent(row["util_7d"]), renewal: deps.reports.renewal(row["odnowienie"], now) }));
  }
  lines.push(...periodTable(snapshot, "month", deps), ...periodTable(snapshot, "day", deps));
  const note = deps.reports.periodNote(snapshot, "month");
  if (note) lines.push(msg(deps, "work_mode.account_billing.cost_note", { note }));
  return lines.join("\n");
}

type CostRowCells = (string | number)[];

/** Tabela kosztu katalogowego z licznika bramy; `by` to account, account-model albo model. */
function costTable(snapshot: PyDict, period: string, by: string, deps: BillingDeps): string {
  const totals = [...deps.reports.periodTotals(snapshot, period)].sort((left, right) => compareCodePoints(left[0], right[0]));
  const rates = deps.cost.rates();
  let rows: CostRowCells[];
  let columns: string;
  if (by === "account") {
    rows = totals.filter(([, total]) => pyTruthy(total.row["requests"])).map(([account, total]) => [account, total.tokens, total.usd]);
    columns = "work_mode.account_billing.cost_by_account_columns";
  } else if (by === "account-model") {
    rows = [];
    for (const [account, total] of totals) {
      const models = isPyDict(total.models) ? Object.entries(total.models).sort((left, right) => compareCodePoints(left[0], right[0])) : [];
      for (const [model, counters] of models) rows.push([account, model, deps.cost.tokensUsage(counters), deps.cost.costUsage(deps.cost.label(model), counters, rates)]);
    }
    columns = "work_mode.account_billing.cost_by_account_model_columns";
  } else {
    const merged = new Map<string, Record<string, number>>();
    for (const [, total] of totals) {
      for (const [model, counters] of isPyDict(total.models) ? Object.entries(total.models) : []) {
        if (!merged.has(model)) merged.set(model, Object.fromEntries(COUNTER_FIELDS.map((field) => [field, 0])));
        const target = merged.get(model) as Record<string, number>;
        for (const field of COUNTER_FIELDS) target[field] = (target[field] as number) + int((counters as PyDict)[field]);
      }
    }
    rows = [...merged].sort((left, right) => compareCodePoints(left[0], right[0])).map(([model, counters]) => [model, deps.cost.tokensUsage(counters), deps.cost.costUsage(deps.cost.label(model), counters, rates)]);
    columns = "work_mode.account_billing.cost_by_model_columns";
  }
  const lines = [msg(deps, "work_mode.account_billing.period_cost_header", { period: display(snapshot[period]) }), msg(deps, columns)];
  if (rows.length === 0) lines.push(msg(deps, "work_mode.account_billing.cost_empty"));
  else {
    lines.push(...rows.map((row) => [...row.slice(0, -2), deps.reports.numberText(row[row.length - 2] as number), usd(row[row.length - 1] as number)].join(" | ")));
    const tokens = rows.reduce((sum, row) => sum + (row[row.length - 2] as number), 0);
    const total = rows.reduce((sum, row) => sum + (row[row.length - 1] as number), 0);
    lines.push(msg(deps, by === "account-model" ? "work_mode.account_billing.cost_total_model" : "work_mode.account_billing.cost_total", { tokens: deps.reports.numberText(tokens), usd: usd(total) }));
  }
  const note = deps.reports.periodNote(snapshot, period);
  if (note) lines.push(msg(deps, "work_mode.account_billing.cost_note", { note }));
  return lines.join("\n");
}

async function costView(period: string, by: string, deps: BillingDeps): Promise<string> {
  const [snapshot, missing] = await view(deps);
  return snapshot === null ? missing : costTable(snapshot, period, by, deps);
}

async function accountBalance(now: number, deps: BillingDeps): Promise<string> {
  const [snapshot, missing] = await view(deps);
  if (snapshot === null) return missing + "\n" + msg(deps, "work_mode.account_billing.balance_no_tokens");
  const lines = [msg(deps, "work_mode.account_billing.balance_header"), msg(deps, "work_mode.account_billing.balance_columns")];
  for (const row of deps.gateway.rowsOfAccounts(snapshot)) {
    const state = pyStrOf(row["stan"]);
    lines.push(`${pyStrOf(row["konto"])} | ${Object.hasOwn(deps.gateway.stateNames, state) ? deps.gateway.stateNames[state] : state} | ${remaining(row["util_7d"])} | ${deps.reports.renewal(row["odnowienie"], now)}`);
  }
  lines.push(deps.reports.monthlyLine(snapshot), msg(deps, "work_mode.account_billing.balance_no_tokens"));
  return lines.join("\n");
}

async function accountRefresh(now: number, deps: BillingDeps): Promise<string> {
  return (await deps.reports.accountsView(now)) + "\n" + msg(deps, "work_mode.account_billing.refresh_note");
}

interface Group {
  turns: number;
  tokens: number;
  usd: number;
}

function grouped(rows: ReturnType<BillingReports["costRows"]>, key: (row: ReturnType<BillingReports["costRows"]>[number]) => string): Map<string, Group> {
  const result = new Map<string, Group>();
  for (const row of rows) {
    const name = key(row);
    if (!result.has(name)) result.set(name, { turns: 0, tokens: 0, usd: 0.0 });
    const target = result.get(name) as Group;
    target.turns += row.turns;
    target.tokens += row.tokens;
    target.usd += pyNumber(row.usd);
  }
  return result;
}

function table(headerKey: string, groups: Map<string, Group>, deps: BillingDeps): string[] {
  let total = 0;
  for (const group of groups.values()) total += group.usd;
  const lines = [msg(deps, headerKey)];
  for (const [name, group] of [...groups].sort((left, right) => -left[1].usd - -right[1].usd)) {
    lines.push(`${name} | ${group.turns} | ${group.tokens} | ${usd(group.usd)} | ${share(group.usd, total)}`);
  }
  return lines;
}

async function billing(transcript: string, agentsDirectory: string, now: number, deps: BillingDeps): Promise<string> {
  return msg(deps, "work_mode.account_billing.billing_header") + "\n" + (await deps.reports.costText(transcript, agentsDirectory, now));
}

function billingSession(transcript: string, agentsDirectory: string, deps: BillingDeps): string {
  const rows = deps.reports.costRows(transcript, agentsDirectory);
  if (rows.length === 0) return msg(deps, "work_mode.reports.cost_empty");
  const role = (row: { rola: string }): string => {
    if (row.rola === "okno") return msg(deps, "work_mode.account_billing.session_role_window");
    return row.rola.startsWith("podagent") ? msg(deps, "work_mode.account_billing.session_role_subagents") : msg(deps, "work_mode.account_billing.session_role_background");
  };
  return table("work_mode.account_billing.session_columns", grouped(rows, role), deps).join("\n");
}

function billingModel(transcript: string, agentsDirectory: string, deps: BillingDeps): string {
  const rows = deps.reports.costRows(transcript, agentsDirectory);
  if (rows.length === 0) return msg(deps, "work_mode.reports.cost_empty");
  return table("work_mode.account_billing.model_columns", grouped(rows, (row) => row.model), deps).join("\n");
}

function billingSummary(transcript: string, agentsDirectory: string, deps: BillingDeps): string {
  const rows = deps.reports.costRows(transcript, agentsDirectory);
  if (rows.length === 0) return msg(deps, "work_mode.reports.cost_empty");
  const total = deps.reports.total(rows);
  return msg(deps, "work_mode.account_billing.summary", {
    usd: usd(total.usd), window: usd(total.okno), agents: usd(total.usd - total.okno), turns: total.turns, tokens: total.tokens,
    average: usd(total.turns ? total.usd / total.turns : 0.0), models: [...new Set(rows.map((row) => row.model))].sort(compareCodePoints).join(", "),
  });
}

interface Turn {
  time: string;
  model: string;
  tokens: number;
  usd: number;
  output: number;
}

/**
 * Ostatnie odpowiedzi modelu z końca transkryptu; odpowiedź zapisana wielokrotnie liczy się raz,
 * z największą liczbą tokenów wyjścia.
 */
function lastTurns(transcript: string, deps: BillingDeps, limit = DETAIL_TURNS): Turn[] {
  let rows: Buffer[];
  try {
    const tail = tailBytes(transcript, DETAIL_TAIL_BYTES);
    rows = splitLines(tail.data);
    if (tail.start > 0) rows = rows.slice(1);
  } catch (failure) {
    if (isOsError(failure)) return [];
    throw failure;
  }
  const rates = deps.cost.rates();
  const turns = new Map<string, Turn>();
  for (const raw of rows) {
    if (!raw.includes('"assistant"')) continue;
    let entry: PyValue;
    try {
      entry = parseJsonBytes(raw);
    } catch (failure) {
      if (isValueError(failure)) continue;
      throw failure;
    }
    const message = isPyDict(entry) && entry["type"] === "assistant" ? entry["message"] : null;
    const usage = isPyDict(message) ? message["usage"] : null;
    const label = isPyDict(usage) && isPyDict(message) ? deps.cost.label(message["model"]) : "";
    if (!label) continue;
    const messageDict = message as PyDict;
    const identifier = pyTruthy(messageDict["id"]) ? pyStrOf(messageDict["id"]) : pyTruthy((entry as PyDict)["uuid"]) ? pyStrOf((entry as PyDict)["uuid"]) : String(turns.size);
    const known = turns.get(identifier);
    if (known !== undefined && int((usage as PyDict)["output_tokens"]) <= known.output) continue;
    const timestamp = pyTruthy((entry as PyDict)["timestamp"]) ? pyStrOf((entry as PyDict)["timestamp"]) : "";
    turns.set(identifier, {
      time: Array.from(timestamp.replaceAll("T", " ")).slice(0, 19).join(""), model: label, tokens: deps.cost.tokensUsage(usage as PyDict),
      usd: deps.cost.costUsage(label, usage as PyDict, rates), output: int((usage as PyDict)["output_tokens"]),
    });
  }
  return [...turns.values()].slice(-limit);
}

function billingDetail(transcript: string, deps: BillingDeps): string {
  const turns = lastTurns(transcript, deps);
  const lines = [msg(deps, "work_mode.account_billing.detail_header"), msg(deps, "work_mode.account_billing.detail_columns")];
  lines.push(...turns.map((turn) => `${turn.time || "-"} | ${turn.model} | ${turn.tokens} | ${usd(turn.usd)}`));
  if (turns.length === 0) lines.push(msg(deps, "work_mode.account_billing.detail_empty"));
  return lines.join("\n");
}

async function billingExport(sessionId: string, transcript: string, agentsDirectory: string, deps: BillingDeps): Promise<string> {
  const path = await deps.reports.writeCostReport(sessionId, transcript, agentsDirectory, "billing-export");
  return path ? msg(deps, "work_mode.account_billing.export_done", { path }) : msg(deps, "work_mode.account_billing.export_failed");
}

/** Komunikat o braku funkcji dla polecenia z listy MISSING; stan nie zmienia się. */
function missing(command: string, deps: BillingDeps): string {
  return msg(deps, "work_mode.account_billing.missing", { command, need: msg(deps, `work_mode.account_billing.need.${command.replaceAll("-", "_")}`) });
}

/** Treść widoku polecenia dla Danaco Official. */
async function render(command: string, sessionId: string, transcript: string, agentsDirectory: string, now: number | undefined, deps: BillingDeps): Promise<string> {
  const moment = now ?? deps.clock.now() / 1000;
  if ((MISSING as readonly string[]).includes(command)) return missing(command, deps);
  switch (command) {
    case "account-list": return accountList(moment, deps);
    case "account-info": return accountInfo(moment, deps);
    case "account-usage": return accountUsage(moment, deps);
    case "account-cost": return costView("month", "account", deps);
    case "billing-account": return costView("month", "account-model", deps);
    case "billing-month": return costView("month", "model", deps);
    case "billing-day": return costView("day", "account", deps);
    case "account-balance": return accountBalance(moment, deps);
    case "account-refresh": return accountRefresh(moment, deps);
    case "billing": return billing(transcript, agentsDirectory, moment, deps);
    case "billing-session": return billingSession(transcript, agentsDirectory, deps);
    case "billing-model": return billingModel(transcript, agentsDirectory, deps);
    case "billing-export": return billingExport(sessionId, transcript, agentsDirectory, deps);
    case "billing-detail": return billingDetail(transcript, deps);
    case "billing-summary": return billingSummary(transcript, agentsDirectory, deps);
    default: {
      const failure = new Error(command);
      failure.name = "KeyError";
      throw failure;
    }
  }
}

export { DETAIL_TURNS, SHOWN, MISSING, ALL, usd, int, share, remaining, accountList, accountInfo, accountUsage, accountBalance, accountRefresh, costTable, costView, billing, billingSession, billingModel, billingSummary, lastTurns, billingDetail, billingExport, missing, render };
export type { BillingGateway, BillingReports, BillingCost, BillingDeps, PeriodTotal, Turn };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
