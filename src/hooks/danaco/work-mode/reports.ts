// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/reports.
//
// Odpowiedzialność: moduł składa widoki raportów prezentowane bez udziału modelu — raport ogólny,
// raport kosztów, raport kont oraz widok aktywnych sesji — a także zapisuje raport kosztu sesji.
//
// Zależności: biblioteka standardowa node:fs, typy EnvSource, Clock i HookMessages oraz moduły
// pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { renameSync, statSync, writeFileSync } from "node:fs";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import type { HookMessages } from "../messages.ts";
import { pythonSplit, pythonSplitLines, pythonStrip } from "../python-format.ts";
import type { MessageValues } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";
import { joinPath } from "../python-path.ts";
import { baseName, compareText, globPattern, pyStr, pyTypeName, splitExtension } from "../gate/python.ts";
import { formatG, isPyDict, pyFloat, pyNumber, pyTruthy, parsePythonJson } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { costUsage, incrementCost, loadRates, modelLabel, tokensUsage } from "./cost.ts";
import type { CostDeps } from "./cost.ts";
import { readGoal } from "./goal.ts";
import type { GoalDeps } from "./goal.ts";
import { accountStateNames, rowsOfAccounts } from "./gateway-accounts.ts";
import { PythonAttributeError, PythonIndexError, isOsErrorKind, isValueErrorKind } from "./python-errors.ts";
import { formatFixed, groupThousands, parseFloatText, pythonRound, toInteger } from "./python-number.ts";
import { ProcessTimeout, decodeText, readLinesStrict, readPythonFile, runProcess } from "./python-process.ts";
import { headCodePoints } from "./python-io.ts";
import { teraz as stateNow, timeIso, safeSession } from "./state.ts";
import type { Store } from "./state.ts";

const LIMIT_ROWS = 12;
const TIME_GIT_S = 3.0;
const DEFAULT_HOURS = 8.0;
const COST_REPORT_NAME = "raport-koszt.md";
const REPORT_NAME_CURRENT = "current-report.md";
const TRANSCRIPT_TAIL_BYTES = 256 * 1024;
const FINISHED_STATES: readonly string[] = ["zaliczony", "zaakceptowany"];
const GOAL_SECTION = pythonRegex("^## Cel[ \\t]*\\n(.*?)(?=^## |\\Z)", { multiline: true, dotAll: true });

/**
 * Zależności widoków: komunikaty, koszt, cel, zegar, proces i widok kont bramy (asynchroniczny,
 * bo idzie przez sieć).
 */
interface ReportsDeps {
  readonly messages: HookMessages;
  readonly env: EnvSource;
  readonly cost: CostDeps;
  readonly goal: GoalDeps;
  readonly clock: Clock;
  readonly pid: number;
  readonly accountsSnapshot: () => Promise<[PyDict | null, string]>;
}

type CostRow = { rola: string; model: string; turns: number; tokens: number; usd: PyValue };

function msg(deps: ReportsDeps, key: string, values: MessageValues = {}): string {
  return deps.messages.text(key, values);
}

function dictOf(value: PyValue | undefined): PyDict {
  if (isPyDict(value)) return value;
  throw new PythonAttributeError(`'${pyTypeName(value)}' object has no attribute 'get'`);
}

/**
 * Tekst skrócony do `limit` punktów kodowych po zwinięciu białych znaków; `…` liczy się do
 * limitu.
 */
function shorten(value: unknown, limit: number): string {
  const text = pythonSplit(pyTruthy(value) ? pyStr(value) : "").join(" ");
  return Array.from(text).length <= limit ? text : headCodePoints(text, limit - 1) + "…";
}

function usdText(value: number): string {
  return formatFixed(value, 2).replace(".", ",");
}

/** Godziny z argumentu `/report 3` albo `/report 1,5`; null dla pustego albo błędnego. */
function hoursWithArgument(argument: string): number | null {
  const parts = pythonSplit(argument || "");
  if (parts.length === 0) return null;
  let value: number;
  try {
    value = parseFloatText((parts[0] as string).replace(",", "."));
  } catch (failure) {
    if (isValueErrorKind(failure)) return null;
    throw failure;
  }
  return value > 0 && value <= 24 * 30 ? value : null;
}

function emptyCost(): PyDict {
  return { usd: pyFloat(0), tokens: 0, turns: 0, offsets: {}, ids: {}, by_model: {} };
}

/** Pełny koszt jednego transkryptu z deduplikacją `message.id`. */
function fileCost(deps: ReportsDeps, path: string, rates?: PyDict): PyDict {
  const cost = emptyCost();
  if (path && isRegularFile(path)) incrementCost(deps.cost, path, cost, rates);
  return cost;
}

function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Transkrypty podagentów narzędzia Task obok transkryptu sesji. */
function subagentsFiles(transcript: string): string[] {
  if (!transcript) return [];
  const base = splitExtension(transcript)[0];
  return globPattern(joinPath(joinPath(base, "subagents"), "*.jsonl")).sort(compareText);
}

/** Etykieta, plik przebiegu i koszt zgłoszony przez program dla agentów w tle sesji. */
function agentsFilesInBackground(directory: string): [string, string, number | null][] {
  const result: [string, string, number | null][] = [];
  if (!directory || !isDirectory(directory)) return result;
  for (const folder of globPattern(joinPath(directory, "[0-9][0-9][0-9]")).sort(compareText)) {
    let data: PyValue = {};
    try {
      data = parsePythonJson(decodeText(readPythonFile(joinPath(folder, "agent.json"))));
    } catch (failure) {
      if (!isOsErrorKind(failure) && !isValueErrorKind(failure)) throw failure;
      data = {};
    }
    const record = dictOf(data);
    const role = pyTruthy(record["role"]) ? record["role"] : pyTruthy(record["rola"]) ? record["rola"] : "agent";
    const label = `${pyStr(role)} #${String(toInteger(baseName(folder)))}`;
    const reported = record["koszt_usd"];
    const numeric = typeof reported === "number" || typeof reported === "boolean" || (reported !== null && typeof reported === "object" && !Array.isArray(reported) && !isPyDict(reported));
    result.push([label, joinPath(folder, "przebieg.jsonl"), numeric ? pyNumber(reported) : null]);
  }
  return result;
}

/** Wiersze tabeli kosztu: okno, podagenci i agenci w tle, jeden wiersz na model. */
function costRows(deps: ReportsDeps, transcript: string, agentsDirectory = ""): CostRow[] {
  const rates = loadRates(deps.cost);
  const rows: CostRow[] = [];
  const add = (role: string, cost: PyDict): void => {
    const byModel = cost["by_model"] as PyDict;
    for (const model of Object.keys(byModel).sort(compareText)) {
      const entry = byModel[model] as PyDict;
      rows.push({ rola: role, model, turns: entry["turns"] as number, tokens: entry["tokens"] as number, usd: entry["usd"] as PyValue });
    }
  };
  add("okno", fileCost(deps, transcript, rates));
  for (const file of subagentsFiles(transcript)) {
    add("podagent " + headCodePoints(splitExtension(baseName(file))[0].replace("agent-", ""), 10), fileCost(deps, file, rates));
  }
  for (const [label, file, reported] of agentsFilesInBackground(agentsDirectory)) {
    const cost = fileCost(deps, file, rates);
    if (Object.keys(cost["by_model"] as PyDict).length > 0) add(label, cost);
    else if (reported) rows.push({ rola: label, model: "?", turns: 0, tokens: 0, usd: pyFloat(reported) });
  }
  return rows;
}

/** Sumy kosztu; bez wierszy USD to całkowite zero, jak `sum()` pustego ciągu. */
function total(rows: CostRow[]): { usd: PyValue; turns: number; tokens: number; okno: PyValue } {
  const sum = (items: CostRow[]): PyValue => (items.length === 0 ? 0 : pyFloat(items.reduce((acc, row) => acc + pyNumber(row.usd), 0)));
  return {
    usd: sum(rows),
    turns: rows.reduce((acc, row) => acc + row.turns, 0),
    tokens: rows.reduce((acc, row) => acc + row.tokens, 0),
    okno: sum(rows.filter((row) => row.rola === "okno")),
  };
}

/** Czas do odnowienia limitu: dni z godzinami albo godziny z minutami. */
function renewal(deps: ReportsDeps, epoch: PyValue | undefined, now: number): string {
  if (!(typeof epoch === "number" || typeof epoch === "boolean" || (epoch !== null && typeof epoch === "object" && !Array.isArray(epoch) && !isPyDict(epoch)))) return "-";
  const remaining = toInteger(pyNumber(epoch) - now);
  if (remaining <= 0) return msg(deps, "work_mode.reports.renewal_passed");
  const days = Math.floor(remaining / 86400);
  const rest = remaining - days * 86400;
  const hours = Math.floor(Math.floor(rest / 60) / 60);
  const minutes = Math.floor(rest / 60) % 60;
  return days ? msg(deps, "work_mode.reports.renewal_days", { days, hours }) : msg(deps, "work_mode.reports.renewal_hours", { hours, minutes });
}

function percent(value: PyValue | undefined): string {
  const numeric = typeof value === "number" || typeof value === "boolean" || (value !== null && typeof value === "object" && !Array.isArray(value) && !isPyDict(value));
  return numeric ? `${String(pythonRound(pyNumber(value) * 100))}%` : "-";
}

/** Liczba całkowita z grupami tysięcy rozdzielonymi spacją. */
function numberText(value: PyValue | undefined): string {
  return groupThousands(toInteger(value));
}

/** Koszt katalogowy (USD) z liczników według modeli. */
function usageCost(deps: ReportsDeps, models: PyValue | undefined, rates?: PyDict): number {
  const table = rates && pyTruthy(rates) ? rates : loadRates(deps.cost);
  let sum = 0;
  for (const [model, counters] of Object.entries(dictOf(models))) {
    if (isPyDict(counters)) sum += costUsage(deps.cost, modelLabel(model), counters, table);
  }
  return sum;
}

/** Zużycie kont w okresie (`month` albo `day`) z widoku bramy. */
function periodTotals(deps: ReportsDeps, view: PyDict, period: string): Map<string, { row: PyDict; models: PyValue; tokens: number; usd: number }> {
  const rates = loadRates(deps.cost);
  const result = new Map<string, { row: PyDict; models: PyValue; tokens: number; usd: number }>();
  for (const [account, raw] of Object.entries(dictOf(view["accounts"]))) {
    const entry: PyDict = isPyDict(raw) ? raw : {};
    const row = pyTruthy(entry[period]) ? (entry[period] as PyDict) : {};
    const models = pyTruthy(entry[`${period}_models`]) ? (entry[`${period}_models`] as PyValue) : {};
    result.set(account, { row, models, tokens: tokensUsage(row), usd: usageCost(deps, models, rates) });
  }
  return result;
}

/** Zastrzeżenia do zużycia z licznika bramy; pusty napis, gdy ich nie ma. */
function periodNote(deps: ReportsDeps, view: PyDict, period: string): string {
  const key = pyStr(pyTruthy(view[period]) ? view[period] : "");
  const start = Array.from(key).length === 10 ? key : key + "-01";
  const since = view["ledger_since"];
  const notes: string[] = [];
  if (!pyTruthy(since)) notes.push(msg(deps, "work_mode.reports.ledger_empty"));
  else if (compareText(String(since), start) > 0) notes.push(msg(deps, "work_mode.reports.ledger_since", { since: pyStr(since) }));
  let unknown = 0;
  for (const entry of Object.values(dictOf(view["accounts"]))) {
    if (!isPyDict(entry)) continue;
    const row = pyTruthy(entry[period]) ? (entry[period] as PyDict) : {};
    unknown += toInteger(pyTruthy(row["unknown_requests"]) ? row["unknown_requests"] : 0);
  }
  if (unknown) notes.push(msg(deps, "work_mode.reports.unknown_requests", { count: unknown }));
  return notes.join("; ");
}

/** Wiersz zużycia miesięcznego (tokeny i koszt katalogowy na konto), miesiąc kalendarzowy UTC. */
function monthlyLine(deps: ReportsDeps, view: PyDict): string {
  const totals = periodTotals(deps, view, "month");
  const items = [...totals.keys()].sort(compareText).filter((account) => pyTruthy((totals.get(account) as { row: PyDict }).row["requests"]))
    .map((account) => {
      const entry = totals.get(account) as { tokens: number; usd: number };
      return msg(deps, "work_mode.reports.accounts_monthly_item", { account, tokens: numberText(entry.tokens), usd: usdText(entry.usd) });
    });
  const note = periodNote(deps, view, "month");
  const key = items.length > 0 ? "work_mode.reports.accounts_monthly" : "work_mode.reports.accounts_monthly_empty";
  return msg(deps, key, { month: pyStr(pyTruthy(view["month"]) ? view["month"] : "-"), items: items.join("; "), note: note ? ` (${note})` : "" });
}

/** Wiersz o kontach modelu: stan, zużycie tygodniowe z odnowieniem oraz zużycie miesięczne. */
async function accountsRow(deps: ReportsDeps, now?: number): Promise<string> {
  const moment = now ?? deps.clock.now() / 1000;
  const [view, error] = await deps.accountsSnapshot();
  if (view === null) return msg(deps, "work_mode.reports.accounts_none", { reason: error });
  const names = accountStateNames(deps.messages);
  const parts = rowsOfAccounts(view).map((account) => msg(deps, "work_mode.reports.accounts_item", {
    account: account["konto"] as string, state: names[account["stan"] as string] ?? (account["stan"] as string),
    usage: percent(account["util_7d"]), renewal: renewal(deps, account["odnowienie"], moment),
  }));
  return msg(deps, "work_mode.reports.accounts_line", { items: parts.join("; ") }) + "\n" + monthlyLine(deps, view);
}

/**
 * Widok `/report-cost` i treść `raport-koszt.md`: tabela, suma z podziałem okno/agenci i konta
 * modelu.
 */
async function costText(deps: ReportsDeps, transcript: string, agentsDirectory = "", now?: number): Promise<string> {
  const rows = costRows(deps, transcript, agentsDirectory);
  const sums = total(rows);
  const lines = [msg(deps, "work_mode.reports.cost_header"), msg(deps, "work_mode.reports.cost_columns")];
  for (const row of rows) {
    const share = pyTruthy(sums.usd) ? (pyNumber(row.usd) / pyNumber(sums.usd)) * 100 : 0;
    lines.push(`${row.rola} | ${row.model} | ${String(row.turns)} | ${String(row.tokens)} | ${usdText(pyNumber(row.usd))} | ${formatFixed(share, 0)}%`);
  }
  if (rows.length === 0) lines.push(msg(deps, "work_mode.reports.cost_empty"));
  lines.push(msg(deps, "work_mode.reports.cost_total", {
    usd: usdText(pyNumber(sums.usd)), turns: sums.turns, tokens: sums.tokens, window: usdText(pyNumber(sums.okno)), agents: usdText(pyNumber(sums.usd) - pyNumber(sums.okno)),
  }));
  lines.push(await accountsRow(deps, now));
  return lines.join("\n");
}

/**
 * `raport-koszt.md` w katalogu sesji (zapis atomowy); pusty napis przy braku katalogu albo
 * błędzie zapisu.
 */
async function writeCostReport(deps: ReportsDeps, sessionId: string, transcript: string, agentsDirectory = "", reason = ""): Promise<string> {
  const directory = deps.goal.sessionDir(sessionId);
  if (!directory) return "";
  const path = joinPath(directory, COST_REPORT_NAME);
  const content = msg(deps, "work_mode.reports.cost_file", {
    session: headCodePoints(sessionId, 8), time: stateNow(deps.clock), reason: reason ? ` (${reason})` : "", body: await costText(deps, transcript, agentsDirectory),
  });
  const temporary = `${path}.${String(deps.pid)}.nowy`;
  try {
    writeFileSync(temporary, content, "utf-8");
    renameSync(temporary, path);
  } catch (failure) {
    if (isOsErrorKind(failure)) return "";
    throw failure;
  }
  return path;
}

/** Zmiany w repozytorium z `git diff --shortstat HEAD`; limit czasu daje osobny komunikat. */
function gitStat(deps: ReportsDeps, cwd: string): string {
  if (!cwd || !isDirectory(cwd)) return "";
  let result;
  try {
    result = runProcess(["git", "-c", "safe.directory=*", "-C", cwd, "diff", "--shortstat", "HEAD"], { timeoutSeconds: TIME_GIT_S, env: deps.env });
  } catch (failure) {
    if (isOsErrorKind(failure) || failure instanceof ProcessTimeout) return msg(deps, "work_mode.reports.git_timeout");
    throw failure;
  }
  if (result.returncode !== 0) return "";
  return pythonStrip(decodeText(result.stdoutBytes)) || msg(deps, "work_mode.reports.git_clean");
}

/** Liczba odmów narzędzi tej sesji w dzienniku hooka od chwili `since`. */
function refusals(store: Store, session: string, since: number): number {
  let count = 0;
  for (const path of [store.log + ".1", store.log]) {
    let lines: string[];
    try {
      lines = readLinesStrict(path);
    } catch (failure) {
      if (isOsErrorKind(failure)) continue;
      throw failure;
    }
    for (const line of lines) {
      if (!line.includes('"odmowa"') || !line.includes(session)) continue;
      let entry: PyValue;
      try {
        entry = parsePythonJson(line);
      } catch (failure) {
        if (isValueErrorKind(failure)) continue;
        throw failure;
      }
      const record = dictOf(entry);
      const moment = timeIso(record["czas"] ?? null);
      if (record["sesja"] === session && record["zdarzenie"] === "odmowa" && (moment || 0) >= since) count++;
    }
  }
  return count;
}

function supervisorInterventions(sessionDirectory: string): number {
  try {
    return readLinesStrict(joinPath(sessionDirectory, "nadzor-raport.md")).filter((line) => line.startsWith("- ")).length;
  } catch (failure) {
    if (isOsErrorKind(failure)) return 0;
    throw failure;
  }
}

/** Ostatnie narzędzie z końca transkryptu, bez czytania całego pliku. */
function lastAction(transcript: string): string {
  let lines: Buffer[];
  try {
    const bytes = readPythonFile(transcript);
    const tail = bytes.subarray(Math.max(0, bytes.length - TRANSCRIPT_TAIL_BYTES));
    lines = [];
    let from = 0;
    for (let index = 0; index <= tail.length; index++) {
      if (index === tail.length || tail[index] === 0x0a) {
        lines.push(tail.subarray(from, index));
        from = index + 1;
      }
    }
  } catch (failure) {
    if (isOsErrorKind(failure)) return "";
    throw failure;
  }
  for (const raw of lines.reverse()) {
    if (!raw.includes('"tool_use"')) continue;
    let entry: PyValue;
    try {
      entry = parsePythonJson(new TextDecoder("utf-8", { fatal: true }).decode(raw));
    } catch (failure) {
      if (failure instanceof TypeError || isValueErrorKind(failure)) continue;
      throw failure;
    }
    const record = dictOf(entry);
    const message = pyTruthy(record["message"]) ? dictOf(record["message"]) : {};
    const content = pyTruthy(message["content"]) ? message["content"] : [];
    const blocks: PyValue[] = Array.isArray(content) ? [...content].reverse() : [];
    for (const block of blocks) {
      if (!isPyDict(block) || block["type"] !== "tool_use") continue;
      const input = pyTruthy(block["input"]) ? dictOf(block["input"]) : {};
      const detail = [input["command"], input["file_path"], input["pattern"], input["description"]].find((candidate) => pyTruthy(candidate)) ?? "";
      const stamp = headCodePoints(Array.from(pyStr(pyTruthy(record["timestamp"]) ? record["timestamp"] : "")).slice(11).join(""), 5);
      return `${pythonStrip(`${pyStr(block["name"] ?? null)} ${shorten(pyStr(detail), 60)}`)} (${stamp})`;
    }
  }
  return "";
}

/** Cel sesji z pliku celu, z README sesji albo ze zlecenia pracy. */
function goalText(deps: ReportsDeps, sessionId: string, sessionDirectory: string, state: PyDict): string {
  const content = readGoal(deps.goal, sessionId);
  if (content) {
    const lines = pythonSplitLines(content).filter((line) => pythonStrip(line) !== "" && !line.startsWith("#"));
    return msg(deps, "work_mode.reports.goal_file", { text: shorten(lines.length > 0 ? lines[0] : content, 90) });
  }
  try {
    const text = readLinesStrict(joinPath(sessionDirectory, "README.md")).join("");
    const found = GOAL_SECTION.exec(text);
    const target = pythonStrip(found ? (found[1] as string) : "");
    if (target && !target.includes("<!-- szablon")) return msg(deps, "work_mode.reports.goal_readme", { text: shorten(target, 90) });
  } catch (failure) {
    if (!isOsErrorKind(failure)) throw failure;
  }
  const work = dictOf(state["praca"]);
  const order = pythonStrip(pyStr(pyTruthy(work["zlecenie"]) ? work["zlecenie"] : ""));
  return order ? msg(deps, "work_mode.reports.goal_task", { text: shorten(order, 90) }) : msg(deps, "work_mode.reports.goal_none");
}

/** `/report [godziny]`: do 12 wierszy, bez modelu. */
function reportView(deps: ReportsDeps, state: PyDict, sessionId: string, argument: string, transcript: string, cwd: string, store: Store,
  casesCount: number, agentsDirectory = "", now?: number): string {
  const moment = now ?? deps.clock.now() / 1000;
  const hours = hoursWithArgument(argument);
  const work = dictOf(state["praca"]);
  const workStart = pyTruthy(work["od"]) ? timeIso(work["od"]) : null;
  const since = hours ? moment - hours * 3600 : (workStart || moment - DEFAULT_HOURS * 3600);
  const window = hours ? msg(deps, "work_mode.reports.window_hours", { hours: formatG(hours) })
    : workStart ? msg(deps, "work_mode.reports.window_work") : msg(deps, "work_mode.reports.window_hours", { hours: formatG(DEFAULT_HOURS) });
  const directory = deps.goal.sessionDir(sessionId);
  const lines = [msg(deps, "work_mode.reports.title", { session: headCodePoints(sessionId, 8), window }),
    msg(deps, "work_mode.reports.goal", { goal: goalText(deps, sessionId, directory, state) })];
  if (pyTruthy(work["wlaczona"]) && workStart) lines.push(msg(deps, "work_mode.reports.work_on", { minutes: Math.floor((moment - workStart) / 60) }));
  else lines.push(msg(deps, "work_mode.reports.work_off"));
  const git = gitStat(deps, cwd);
  if (git) lines.push(msg(deps, "work_mode.reports.repository", { stat: git }));
  const agents = dictOf(state["agenci"]);
  const holder = [work, agents].find((container) => isPyDict(container["dowod"]) && pyTruthy((container["dowod"] as PyDict)["punkty"]));
  if (holder) {
    const evidence = holder["dowod"] as PyDict;
    const points = evidence["punkty"] as PyDict[];
    const done = points.filter((point) => FINISHED_STATES.includes(dictOf(point)["stan"] as string)).length;
    lines.push(msg(deps, "work_mode.reports.points", { done, total: points.length, stage: pyStr(evidence["etap"] ?? null) }));
  }
  lines.push(msg(deps, "work_mode.reports.cases", { count: casesCount, hint: casesCount ? msg(deps, "work_mode.reports.cases_hint") : "" }));
  if (directory) lines.push(msg(deps, "work_mode.reports.interventions", { count: supervisorInterventions(directory) }));
  lines.push(msg(deps, "work_mode.reports.denials", { count: refusals(store, safeSession(sessionId), since) }));
  const sums = transcript ? total(costRows(deps, transcript, agentsDirectory)) : null;
  if (sums) {
    lines.push(msg(deps, "work_mode.reports.cost", { usd: usdText(pyNumber(sums.usd)), window: usdText(pyNumber(sums.okno)), agents: usdText(pyNumber(sums.usd) - pyNumber(sums.okno)) }));
  }
  const action = transcript ? lastAction(transcript) : "";
  if (action) lines.push(msg(deps, "work_mode.reports.last_action", { action }));
  const current = directory ? joinPath(directory, REPORT_NAME_CURRENT) : "";
  if (current && isRegularFile(current)) lines.push(msg(deps, "work_mode.reports.current_report", { path: current }));
  return lines.slice(0, LIMIT_ROWS).join("\n");
}

/**
 * Jeden wiersz na sesję z wyjścia `danaco-przejmij-sesje --all`; `filter`: `aktywne`, `limit`
 * albo pusty.
 */
function sessionsHash(deps: ReportsDeps, allText: string, filterText = ""): string {
  const filter = pythonStrip(filterText || "").toLowerCase();
  let section = "";
  const result: string[] = [];
  let current: Record<string, string> | null = null;
  const close = (): void => {
    if (!current || (filter && !((filter.startsWith("aktyw") && section === "AKTYWNE") || (filter.startsWith("limit") && section !== "AKTYWNE")))) return;
    const project = current["projekt"] || current["repo"] || baseName((current["katalog roboczy"] ?? "").replace(/\/+$/, "")) || "-";
    const state = (current["stan"] ?? "?").split(" (")[0];
    const activity = headCodePoints(current["ostatnia aktywność"] || "-", 16);
    result.push(`${headCodePoints(current["id"] as string, 8)} | ${project} | ${state} | ${activity} | ${shorten(current["opis pracy"] || current["nazwa"] || "", 60)}`);
  };
  let header = "";
  for (const line of pythonSplitLines(allText || "")) {
    const stripped = pythonStrip(line);
    if (line.startsWith("Serwer ")) header = line;
    else if (stripped === "AKTYWNE" || stripped === "PRZERWANE LIMITEM KONTA" || line.startsWith("AKTYWNE:") || line.startsWith("PRZERWANE LIMITEM KONTA:")) {
      close();
      current = null;
      section = line.startsWith("AKTYWNE") ? "AKTYWNE" : "LIMIT";
    } else if (line.startsWith("Sesja ")) {
      close();
      const id = pythonSplit(line)[1];
      if (id === undefined) throw new PythonIndexError("list index out of range");
      current = { id };
    } else if (current !== null && line.includes(":")) {
      const at = stripped.indexOf(":");
      const key = pythonStrip(stripped.slice(0, at));
      const value = pythonStrip(stripped.slice(at + 1));
      current[key] = value;
      if (key === "repozytorium") current["repo"] = value.split(" (")[0] as string;
    }
  }
  close();
  if (result.length === 0) return (header ? header + "\n" : "") + (filter ? msg(deps, "work_mode.reports.sessions_none_group", { group: filter }) : msg(deps, "work_mode.reports.sessions_none"));
  return [...(header ? [header] : []), msg(deps, "work_mode.reports.sessions_columns"), ...result].join("\n");
}

/** Widok `/report-accounts`: tabela kont modelu, czas pomiaru i zużycie miesięczne. */
async function accountsView(deps: ReportsDeps, now?: number): Promise<string> {
  const moment = now ?? deps.clock.now() / 1000;
  const [view, error] = await deps.accountsSnapshot();
  if (view === null) return msg(deps, "work_mode.reports.accounts_view_none", { reason: error });
  const accounts = rowsOfAccounts(view);
  const names = accountStateNames(deps.messages);
  const lines = [msg(deps, "work_mode.reports.accounts_view_columns")];
  for (const account of accounts) {
    const stan = account["stan"] as string;
    const state = (names[stan] ?? stan) + (pyTruthy(account["szczegol"]) ? ` (${pyStr(account["szczegol"])})` : "");
    lines.push(`${account["konto"] as string} | ${state} | ${percent(account["util_7d"])} | ${renewal(deps, account["odnowienie"], moment)} | ${account["http"] !== null ? pyStr(account["http"]) : "-"}`);
  }
  if (accounts.length === 0) throw new PythonIndexError("list index out of range");
  const measured = accounts[0]?.["zmierzono"];
  if (typeof measured === "number" || typeof measured === "boolean" || (measured !== null && typeof measured === "object" && !Array.isArray(measured) && !isPyDict(measured))) {
    const seconds = pyNumber(measured);
    const stamp = new Date(seconds * 1000).toISOString();
    lines.push(msg(deps, "work_mode.reports.accounts_view_measured", { time: `${stamp.slice(0, 10)} ${stamp.slice(11, 16)} UTC`, minutes: Math.floor((moment - seconds) / 60) }));
  }
  lines.push(monthlyLine(deps, view));
  return lines.join("\n");
}

export {
  LIMIT_ROWS, COST_REPORT_NAME, REPORT_NAME_CURRENT, shorten, usdText, hoursWithArgument, fileCost, subagentsFiles, agentsFilesInBackground, costRows, total, renewal, percent,
  numberText, usageCost, periodTotals, periodNote, monthlyLine, accountsRow, costText, writeCostReport, refusals, lastAction, reportView, sessionsHash, accountsView,
};
export type { ReportsDeps, CostRow };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
