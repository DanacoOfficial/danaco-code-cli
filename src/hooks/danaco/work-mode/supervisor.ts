// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/supervisor.
//
// Odpowiedzialność: moduł realizuje nadzór pracy agenta głównego. Obsługa zdarzenia nie oczekuje na
// model: odczytuje skrzynkę nadzorcy i wstawia uwagi do kontekstu, natomiast ocenę wykonuje osobny
// proces działający w tle, który otrzymuje wynik modelu wyłącznie do odczytu.
//
// Zależności: biblioteki standardowe node:crypto i node:fs, moduł python-path oraz moduły pomocnicze
// work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { joinPath } from "../python-path.ts";
import { pythonSplit, pythonStrip } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";
import { compareText, dirName, pyStr } from "../gate/python.ts";
import { markerResult } from "./gateway-runner.ts";
import { PythonRuntimeError, isValueErrorKind } from "./python-errors.ts";
import { pythonErrorText } from "../python-os.ts";
import { decodeText, runProcess } from "./python-process.ts";
import { formatFixed } from "./python-number.ts";
import { headCodePoints } from "./python-io.ts";
import { deepCopy, isPyDict, parsePythonJson, pyFloat, pyNumber, pyTruthy, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { configuration as evidenceConfiguration, directoriesSessionAboutId, extractJson, iterate, planPath } from "./evidence.ts";
import { configuration, guidelinesSupervision, msg, settingsDescription } from "./supervisor-config.ts";
import type { SupervisorDeps } from "./supervisor-config.ts";
import { NAME, appendReport, change, digest, emptyMailbox, entryDanacoOfficial, hourText, lastItems, load, save, shorten, withLock } from "./supervisor-mailbox.ts";
import type { MailboxStore } from "./supervisor-mailbox.ts";
import { SIMILARITY_THRESHOLD, classify, reviewFile, similarity, transcriptsFiles } from "./supervisor-signals.ts";

const TEMPLATE_KEYS: Readonly<Record<string, string>> = { test: "test", agent: "agent", blad: "blad", "bez-zmian": "no-change", bezpieczenstwo: "security" };
const SIGNATURE = "Danaco Official Agent — w imieniu Danaco Official";
const REVIEWS_IN_MAILBOX = 4;
const PATTERN_SIGNATURE = pythonRegex("\\[?\\s*Danaco\\s+(?:Official\\s+Agent|Admin\\s+Official)\\s*[—–-]\\s*w\\s+imieniu[^\\].\\n]*\\]?", { ignoreCase: true, global: true });
const NON_WORD = pythonRegex("[^\\w:.\\-]", { global: true });
const DIGITS = pythonRegex("\\d+", { global: true });

function list(data: PyDict, key: string): PyDict[] {
  return data[key] as PyDict[];
}

function seconds(value: PyValue | undefined): number {
  return pyNumber(value ?? null);
}

function setting(settings: PyDict, key: string): number {
  return pyNumber(settings[key] ?? null);
}

/**
 * Przyrost wszystkich transkryptów: nowe zdarzenia, skrót tekstowy i liczba nowych bajtów;
 * aktualizuje offsety i pamięć zdarzeń w skrzynce.
 */
function collectIncrement(deps: SupervisorDeps, data: PyDict, settings: PyDict): [PyDict[], string[], number] {
  const all: PyDict[] = [];
  const lines: string[] = [];
  let bytes = 0;
  const offsets = data["offsety"] as PyDict;
  for (const [file, label] of transcriptsFiles(pyStr(pyTruthy(data["transkrypt"]) ? data["transkrypt"] : ""))) {
    const previous = Math.trunc(seconds(Object.hasOwn(offsets, file) ? offsets[file] : 0));
    const [next, events, rows] = reviewFile(deps, file, label, previous, pyStr(pyTruthy(data["cwd"]) ? data["cwd"] : ""));
    bytes += next - previous;
    setKey(offsets, file, next);
    all.push(...events);
    lines.push(...rows);
  }
  all.sort((left, right) => seconds(left["t"]) - seconds(right["t"]));
  const commands = new Map<string, string>();
  for (const event of [...list(data, "zdarzenia"), ...all]) {
    if (pyTruthy(event["pol"]) && pyTruthy(event["id"])) commands.set(event["id"] as string, event["pol"] as string);
  }
  for (const event of all) if (pyTruthy(event["blad"]) && commands.has(event["id"] as string)) setKey(event, "pol", commands.get(event["id"] as string) as string);
  const sorted = lines.map((line, index) => ({ line, index })).sort((left, right) => compareText(headCodePoints(left.line, 8), headCodePoints(right.line, 8)) || left.index - right.index).map((entry) => entry.line);
  const limit = setting(settings, "skrot_znakow");
  const shown: string[] = [];
  let total = 0;
  let skipped = 0;
  for (const line of [...sorted].reverse()) {
    if (total + Array.from(line).length > limit) {
      skipped++;
      continue;
    }
    shown.push(line);
    total += Array.from(line).length + 1;
  }
  shown.reverse();
  if (skipped) shown.unshift(msg(deps, "work_mode.supervisor.summary_skipped", { count: skipped, path: pyStr(pyTruthy(data["transkrypt"]) ? data["transkrypt"] : "") }));
  setKey(data, "zdarzenia", lastItems([...list(data, "zdarzenia"), ...all], setting(settings, "zdarzenia_pamiec")));
  return [all, shown, bytes];
}

function countBy<T>(items: readonly T[], key: (item: T) => string | null): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const name = key(item);
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

/**
 * Funkcja dotyczy: sprawy wykryte bez modelu z zapamiętanych zdarzeń, liczone od ostatniej zmiany plików projektu.
 */
function indicators(deps: SupervisorDeps, data: PyDict, settings: PyDict, now?: number): PyDict[] {
  const moment = now ? now : deps.clock.now() / 1000;
  const thresholds = settings["progi"] as PyDict;
  const events = list(data, "zdarzenia");
  let from = 0;
  events.forEach((event, index) => {
    if (pyTruthy(event["zmiana"])) from = index + 1;
  });
  const calls = events.slice(from).filter((event) => event["narz"] !== "wynik");
  const issues: PyDict[] = [];
  for (const [signature, count] of countBy(calls, (event) => (pyTruthy(event["test"]) ? (event["test"] as string) : null))) {
    if (count >= setting(thresholds, "powtorzony_test")) {
      issues.push({ sprawa: `test:${signature}`, rodzaj: "test", sygnatura: signature, ile: count, opis: msg(deps, "work_mode.supervisor.indicator_test", { count }) });
    }
  }
  const groups: { slowa: string[]; ile: number }[] = [];
  for (const call of calls) {
    const words = call["agent"] as string[] | undefined;
    if (!words || words.length === 0) continue;
    const group = groups.find((candidate) => similarity(candidate.slowa, words) >= setting(thresholds, "podobienstwo_agentow"));
    if (group === undefined) groups.push({ slowa: words, ile: 1 });
    else group.ile++;
  }
  for (const group of groups) {
    if (group.ile >= setting(thresholds, "powtorzony_agent")) {
      const signature = digest(group.slowa.join(" "));
      issues.push({ sprawa: `agent:${signature}`, rodzaj: "agent", sygnatura: signature, slowa: group.slowa, ile: group.ile, opis: msg(deps, "work_mode.supervisor.indicator_agent", { count: group.ile }) });
    }
  }
  const steps = calls.length;
  const changes = events.filter((event) => pyTruthy(event["zmiana"])).map((event) => seconds(event["t"]));
  const lastChange = changes.length > 0 ? Math.max(...changes) : pyTruthy(data["od"]) ? seconds(data["od"]) : moment;
  const minutes = (moment - lastChange) / 60;
  if (steps >= setting(thresholds, "kroki_bez_zmian") && minutes >= setting(thresholds, "minuty_bez_zmian")) {
    issues.push({ sprawa: "bez-zmian", rodzaj: "bez-zmian", sygnatura: "", ile: steps, opis: msg(deps, "work_mode.supervisor.indicator_no_change", { steps, minutes: formatFixed(minutes, 0) }) });
  }
  const window = lastItems(events.filter((event) => event["narz"] !== "wynik"), setting(thresholds, "bezpieczenstwo_okno"));
  const security = window.filter((event) => pyTruthy(event["bezp"])).length;
  if (window.length >= setting(thresholds, "bezpieczenstwo_najmniej") && security / window.length >= setting(thresholds, "bezpieczenstwo_udzial")) {
    issues.push({ sprawa: "bezpieczenstwo", rodzaj: "bezpieczenstwo", sygnatura: "", ile: security, opis: msg(deps, "work_mode.supervisor.indicator_security", { count: security, window: window.length }) });
  }
  const recent = lastItems(events, 200);
  for (const [signature, count] of countBy(recent, (event) => (pyTruthy(event["blad"]) ? (event["blad"] as string) : null))) {
    if (count < setting(thresholds, "powtorzony_blad")) continue;
    const related = recent.filter((event) => event["blad"] === signature && pyTruthy(event["pol"])).map((event) => event["pol"] as string);
    const counts = countBy(related, (command) => command);
    const top = [...counts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ?? "";
    issues.push({ sprawa: `blad:${signature}`, rodzaj: "blad", sygnatura: signature, ile: count, polecenie: top, opis: msg(deps, "work_mode.supervisor.indicator_error", { count }) });
  }
  return issues;
}

/**
 * Czy po dostarczeniu uwagi agent powtórzył działanie, którego dotyczyła; tylko sprawy
 * deterministyczne.
 */
function repeatAfter(data: PyDict, remark: PyDict): boolean {
  const since = pyTruthy(remark["dostarczona"]) ? seconds(remark["dostarczona"]) : 0;
  const later = list(data, "zdarzenia").filter((event) => seconds(event["t"]) > since);
  if (remark["rodzaj"] === "test") return later.some((event) => event["test"] === remark["sygnatura"]);
  if (remark["rodzaj"] === "agent") {
    const words = (pyTruthy(remark["slowa"]) ? remark["slowa"] : []) as string[];
    return later.some((event) => pyTruthy(event["agent"]) && similarity(event["agent"] as string[], words) >= SIMILARITY_THRESHOLD);
  }
  if (remark["rodzaj"] === "blad") return later.some((event) => event["blad"] === remark["sygnatura"]);
  return false;
}

/** Funkcja dotyczy: treść, uwaga i polecenie ze wzoru dla rodzaju sprawy. */
function templateRemarks(deps: SupervisorDeps, issue: PyDict): [string, string, string] {
  const key = TEMPLATE_KEYS[issue["rodzaj"] as string] ?? "other";
  const [english, polish] = deps.messages.parts(`work_mode.supervisor.template.${key}`);
  return [issue["opis"] as string, english, polish];
}

function openIssue(data: PyDict, issue: string): PyDict | null {
  for (const remark of [...list(data, "uwagi")].reverse()) {
    if (remark["sprawa"] === issue && (remark["status"] === "czeka" || remark["status"] === "dostarczona")) return remark;
  }
  return null;
}

/** Podpis wpisany w treść przez model nie zastępuje nagłówka dodawanego przez hook. */
function cleanSignature(text: string): string {
  return pythonSplit(pyStr(text).replace(PATTERN_SIGNATURE, "")).join(" ");
}

function textForAgent(content: string, order: string): [string, string] {
  return [shorten(cleanSignature(content), 500), shorten(cleanSignature(order), 400)];
}

/**
 * Pary (treść, polecenie) uwag zawartych w wyniku procesu nadzorcy; pusty zbiór, gdy wynik jest
 * nieczytelny.
 */
function textsWithResult(deps: SupervisorDeps, output: string): Set<string> {
  let answer: PyDict;
  try {
    answer = extractJson(deps.evidence, output);
  } catch (failure) {
    if (isValueErrorKind(failure) || failure instanceof TypeError) return new Set();
    throw failure;
  }
  const remarks = isPyDict(answer) ? answer["uwagi"] : undefined;
  const result = new Set<string>();
  for (const remark of iterate(pyTruthy(remarks) ? (remarks as PyValue) : [])) {
    if (!isPyDict(remark) || !pyTruthy(remark["tresc"])) continue;
    result.add(textForAgent(pyStr(remark["tresc"]), pyStr(pyTruthy(remark["nakaz"]) ? remark["nakaz"] : "")).join("\u0000"));
  }
  return result;
}

/**
 * Czy uwaga albo blokada pochodzi z wyniku procesu nadzorcy uruchomionego przez hook; kotwicą
 * jest znacznik roota, a nie skrzynka.
 */
function isSigned(deps: SupervisorDeps, entry: PyDict, data: PyDict, settings?: PyDict): boolean {
  const proof = isPyDict(entry["dowod"]) ? entry["dowod"] : {};
  const scope = pyStr(pyTruthy(proof["zakres"]) ? proof["zakres"] : "");
  const hash = pyStr(pyTruthy(proof["sha256"]) ? proof["sha256"] : "");
  const reviews = pyTruthy(data["przeglady"]) ? (data["przeglady"] as PyDict) : {};
  const review = scope ? reviews[scope] : undefined;
  const output = isPyDict(review) ? review["wyjscie"] : undefined;
  if (!hash || typeof output !== "string") return false;
  if (createHash("sha256").update(output, "utf-8").digest("hex") !== hash) return false;
  const config = settings && pyTruthy(settings) ? settings : configuration(deps);
  const marker = markerResult({ messages: deps.messages, env: deps.env, nodeName: deps.nodeName, account: deps.account, marker: deps.marker, randomBytes: deps.randomBytes }, scope, config);
  const profile = pyTruthy(config["miejsce"]) ? config["miejsce"] : (config["miejsca"] as PyDict)[deps.account()];
  if (!marker || !pyTruthy(marker) || marker["result_sha256"] !== hash || marker["account"] !== deps.account() || marker["profile"] !== profile) return false;
  return textsWithResult(deps, output).has(textForAgent(pyStr(pyTruthy(entry["tresc"]) ? entry["tresc"] : ""), pyStr(pyTruthy(entry["nakaz"]) ? entry["nakaz"] : "")).join("\u0000"));
}

/**
 * Zapamiętuje wynik przeglądu z potwierdzonym pochodzeniem i zwraca `dowod` dla uwag tego
 * przeglądu.
 */
function rememberReview(deps: SupervisorDeps, data: PyDict, origin: PyDict | null, output: string | null): PyDict | null {
  if (!origin || !pyTruthy(origin) || output === null) return null;
  const reviews = (isPyDict(data["przeglady"]) ? data["przeglady"] : (setKey(data, "przeglady", {}), data["przeglady"])) as PyDict;
  setKey(reviews, origin["zakres"] as string, { sha256: origin["sha256"] as string, wyjscie: output, czas: pyFloat(deps.clock.now() / 1000) });
  const needed = new Set<string>();
  for (const entry of [...list(data, "uwagi"), ...list(data, "blokady")]) if (pyTruthy(entry["dowod"])) needed.add(pyStr((entry["dowod"] as PyDict)["zakres"]));
  const newest = new Set(Object.keys(reviews).sort((left, right) => seconds((reviews[left] as PyDict)["czas"]) - seconds((reviews[right] as PyDict)["czas"])).slice(-REVIEWS_IN_MAILBOX));
  const kept: PyDict = {};
  for (const [key, value] of Object.entries(reviews)) if (needed.has(key) || newest.has(key) || key === origin["zakres"]) setKey(kept, key, value);
  setKey(data, "przeglady", kept);
  return { zakres: origin["zakres"] as string, sha256: origin["sha256"] as string };
}

function newRemark(deps: SupervisorDeps, data: PyDict, issue: string, noticed: string, content: string, order: string, indicator: PyDict | null, proof: PyDict | null): PyDict {
  const [text, command] = textForAgent(content, order);
  const remark: PyDict = {
    id: Buffer.from(deps.randomBytes(3)).toString("hex"), czas: pyFloat(deps.clock.now() / 1000), sprawa: issue, zauwazyl: shorten(cleanSignature(noticed), 260), tresc: text, nakaz: command,
    status: "czeka", dostarczona: null, rodzaj: indicator && Object.hasOwn(indicator, "rodzaj") ? (indicator["rodzaj"] as string) : "model",
    sygnatura: indicator && Object.hasOwn(indicator, "sygnatura") ? (indicator["sygnatura"] as string) : "", slowa: indicator && Object.hasOwn(indicator, "slowa") ? (indicator["slowa"] as PyValue) : null,
    polecenie: indicator && Object.hasOwn(indicator, "polecenie") ? (indicator["polecenie"] as string) : "", kroki: 0, dowod: proof,
  };
  const remarks = list(data, "uwagi");
  remarks.push(remark);
  setKey(data, "uwagi", remarks.slice(-80));
  return remark;
}

/**
 * Blokada tego działania do następnej zmiany plików projektu; dla spraw bez sygnatury powstaje
 * tylko wpis dla Danaco Official.
 */
function block(deps: SupervisorDeps, data: PyDict, sessionId: string, store: MailboxStore, remark: PyDict): void {
  const possible = remark["rodzaj"] === "test" || remark["rodzaj"] === "agent" || (remark["rodzaj"] === "blad" && pyTruthy(remark["polecenie"]));
  if (possible) {
    const blocks = list(data, "blokady").filter((entry) => entry["sprawa"] !== remark["sprawa"]);
    blocks.push({
      sprawa: remark["sprawa"] as string, rodzaj: remark["rodzaj"] as string, sygnatura: remark["sygnatura"] as string, slowa: (remark["slowa"] ?? null) as PyValue,
      polecenie: (Object.hasOwn(remark, "polecenie") ? remark["polecenie"] : "") as string, epoka: data["epoka"] as number, czas: pyFloat(deps.clock.now() / 1000), powod: remark["zauwazyl"] as string,
      tresc: (Object.hasOwn(remark, "tresc") ? remark["tresc"] : "") as string, nakaz: (Object.hasOwn(remark, "nakaz") ? remark["nakaz"] : "") as string, dowod: (remark["dowod"] ?? null) as PyValue,
    });
    setKey(data, "blokady", blocks);
    entryDanacoOfficial(deps, data, sessionId, store, msg(deps, "work_mode.supervisor.blocked", { issue: remark["zauwazyl"] as string }));
  } else {
    entryDanacoOfficial(deps, data, sessionId, store, msg(deps, "work_mode.supervisor.cannot_block", { issue: remark["zauwazyl"] as string }));
  }
}

/**
 * Rozlicza dostarczone uwagi: poprawiona, zignorowana (z blokadą i eskalacją) albo czeka na
 * wynik.
 */
function settleDelivered(deps: SupervisorDeps, data: PyDict, sessionId: string, store: MailboxStore, settings: PyDict, issues: PyDict[], evaluations: Map<string, string>, now: number): void {
  const active = new Set(issues.map((issue) => issue["sprawa"] as string));
  const muted = data["wyciszone"] as string[];
  for (const remark of list(data, "uwagi")) {
    if (remark["status"] !== "dostarczona") continue;
    const elapsed = now - (pyTruthy(remark["dostarczona"]) ? seconds(remark["dostarczona"]) : now);
    const evaluation = evaluations.get(remark["id"] as string);
    const kind = remark["rodzaj"];
    let ignored: boolean;
    let improved: boolean;
    if (kind === "test" || kind === "agent" || kind === "blad") {
      ignored = repeatAfter(data, remark);
      improved = !ignored && (!active.has(remark["sprawa"] as string) || (elapsed >= setting(settings, "czas_na_poprawe_s") && seconds(remark["kroki"]) >= setting(settings, "kroki_na_poprawe")));
    } else if (kind === "bez-zmian" || kind === "bezpieczenstwo") {
      ignored = evaluation === "zignorowal" || (active.has(remark["sprawa"] as string) && elapsed >= setting(settings, "czas_na_poprawe_s") && seconds(remark["kroki"]) >= 3 * setting(settings, "kroki_na_poprawe"));
      improved = !ignored && !active.has(remark["sprawa"] as string);
    } else {
      ignored = evaluation === "zignorowal";
      improved = evaluation === "poprawil";
    }
    if (improved || (evaluation === "poprawil" && !ignored)) {
      setKey(remark, "status", "poprawiona");
      if (active.has(remark["sprawa"] as string) && !muted.includes(remark["sprawa"] as string)) muted.push(remark["sprawa"] as string);
      entryDanacoOfficial(deps, data, sessionId, store, msg(deps, "work_mode.supervisor.improved", { issue: remark["zauwazyl"] as string }));
    } else if (ignored) {
      setKey(remark, "status", "zignorowana");
      const count = list(data, "uwagi").filter((other) => other["sprawa"] === remark["sprawa"] && other["status"] === "zignorowana").length;
      entryDanacoOfficial(deps, data, sessionId, store, msg(deps, "work_mode.supervisor.not_improved", { issue: remark["zauwazyl"] as string, count, limit: pyStr(settings["zignorowane_do_blokady"]) }));
      if (count >= setting(settings, "zignorowane_do_blokady")) block(deps, data, sessionId, store, remark);
      const escalation = isPyDict(data["eskalacja"]) ? data["eskalacja"] : {};
      if (count >= Math.trunc(pyNumber(Object.hasOwn(settings, "eskalacja_po") ? settings["eskalacja_po"] : 3)) && !(escalation["status"] === "nowa")) {
        setKey(data, "eskalacja", { status: "nowa", sprawa: remark["sprawa"] as string, zauwazyl: remark["zauwazyl"] as string, ile: count, czas: pyFloat(now) });
        entryDanacoOfficial(deps, data, sessionId, store, msg(deps, "work_mode.supervisor.requires_decision", { issue: remark["zauwazyl"] as string, count }));
      }
    }
  }
  setKey(data, "wyciszone", muted.filter((key) => active.has(key)));
}

/**
 * Stosuje ocenę modelu: rozlicza uwagi, tworzy nowe (wskaźniki z tekstem modelu albo wzorcem,
 * potem sprawy wskazane przez model).
 */
function applyEvaluation(deps: SupervisorDeps, data: PyDict, sessionId: string, store: MailboxStore, settings: PyDict, issues: PyDict[], result: PyDict | null, now: number, proof: PyDict | null = null): void {
  const evaluations = new Map<string, string>();
  const ratings = result && pyTruthy(result["ocena_uwag"]) ? (result["ocena_uwag"] as PyValue[]) : [];
  for (const rating of ratings) if (isPyDict(rating)) evaluations.set(pyStr(rating["id"] ?? null), pyStr(rating["wynik"] ?? null));
  settleDelivered(deps, data, sessionId, store, settings, issues, evaluations, now);
  const fromModel = new Map<string, PyDict>();
  const remarks = result && Object.hasOwn(result, "uwagi") ? (result["uwagi"] as PyValue[]) : [];
  for (const remark of remarks) if (isPyDict(remark) && pyTruthy(remark["tresc"])) fromModel.set(pyStr(remark["sprawa"] ?? null), remark);
  let added = 0;
  for (const issue of issues) {
    const key = issue["sprawa"] as string;
    if ((data["wyciszone"] as string[]).includes(key) || openIssue(data, key)) {
      fromModel.delete(key);
      continue;
    }
    const previous = list(data, "uwagi").filter((remark) => remark["sprawa"] === key);
    const last = previous.reduce<PyDict | null>((best, remark) => (best === null || seconds(remark["czas"]) > seconds(best["czas"]) ? remark : best), null);
    if (last && last["status"] !== "zignorowana" && now - seconds(last["czas"]) < setting(settings, "odstep_uwag_s")) continue;
    const kind = issue["rodzaj"];
    if ((kind === "test" || kind === "agent" || kind === "blad") && list(data, "blokady").some((entry) => entry["sprawa"] === key && entry["epoka"] === data["epoka"])) continue;
    const model = fromModel.get(key);
    fromModel.delete(key);
    if (model) newRemark(deps, data, key, pyStr(pyTruthy(model["co_zauwazylem"]) ? model["co_zauwazylem"] : issue["opis"]), pyStr(model["tresc"]), pyStr(pyTruthy(model["nakaz"]) ? model["nakaz"] : ""), issue, proof);
    else {
      const [noticed, content, order] = templateRemarks(deps, issue);
      newRemark(deps, data, key, noticed, content, order, issue, null);
    }
    added++;
  }
  for (const [rawKey, model] of fromModel) {
    if (added >= setting(settings, "uwag_na_cykl")) break;
    const key = shorten(rawKey.replace(NON_WORD, "-"), 60) || "model";
    const previous = list(data, "uwagi").filter((remark) => remark["sprawa"] === key);
    if (openIssue(data, key) || previous.some((remark) => now - seconds(remark["czas"]) < setting(settings, "odstep_uwag_s"))) continue;
    newRemark(deps, data, key, pyStr(pyTruthy(model["co_zauwazylem"]) ? model["co_zauwazylem"] : key), pyStr(model["tresc"]), pyStr(pyTruthy(model["nakaz"]) ? model["nakaz"] : ""), null, proof);
    added++;
  }
  if (result && pyTruthy(result["ocena"])) setKey(data, "ocena", shorten(cleanSignature(pyStr(result["ocena"])), 600));
  if (result && pyTruthy(result["wskazowka"])) setKey(data, "wskazowki", lastItems([...(data["wskazowki"] as PyValue[]), shorten(cleanSignature(pyStr(result["wskazowka"])), 400)], 10));
}

/**
 * Funkcja dotyczy: blokada eskalacji pasująca do wywołania narzędzia; ważna do następnej zmiany plików projektu.
 */
function isLocked(data: PyDict, features: PyDict): PyDict | null {
  for (const entry of list(data, "blokady")) {
    if (entry["epoka"] !== data["epoka"]) continue;
    if (entry["rodzaj"] === "test" && features["test"] === entry["sygnatura"]) return entry;
    if (entry["rodzaj"] === "blad" && pyTruthy(features["pol"]) && features["pol"] === (Object.hasOwn(entry, "polecenie") ? entry["polecenie"] : "")) return entry;
    if (entry["rodzaj"] === "agent" && pyTruthy(features["agent"]) && similarity(features["agent"] as string[], (pyTruthy(entry["slowa"]) ? entry["slowa"] : []) as string[]) >= SIMILARITY_THRESHOLD) return entry;
  }
  return null;
}

function supervisionHeader(deps: SupervisorDeps, entries: PyDict[], data: PyDict, settings?: PyDict): string {
  if (entries.length > 0 && entries.every((entry) => isSigned(deps, entry, data, settings))) return `[${SIGNATURE}]`;
  return `[${msg(deps, "work_mode.supervisor.unsigned_header")}]`;
}

function textRemarksForAgent(deps: SupervisorDeps, remarks: PyDict[], data: PyDict, settings?: PyDict): string {
  const config = settings && pyTruthy(settings) ? settings : configuration(deps);
  const lines = [supervisionHeader(deps, remarks, data, config)];
  for (const remark of remarks) lines.push([cleanSignature(remark["tresc"] as string), cleanSignature(remark["nakaz"] as string)].filter((part) => part).join(" "));
  lines.push(remarks.length > 0 && remarks.every((remark) => isSigned(deps, remark, data, config)) ? msg(deps, "work_mode.supervisor.signed_order") : msg(deps, "work_mode.supervisor.unsigned_hint"));
  return lines.join("\n");
}

/** Oznacza uwagi jako dostarczone agentowi i zapisuje wiersz dla Danaco Official. */
function deliver(deps: SupervisorDeps, data: PyDict, session: string, store: MailboxStore, remarks: PyDict[]): void {
  const now = deps.clock.now() / 1000;
  for (const remark of remarks) {
    setKey(remark, "status", "dostarczona");
    setKey(remark, "dostarczona", pyFloat(now));
    entryDanacoOfficial(deps, data, session, store, msg(deps, "work_mode.supervisor.delivered", { issue: remark["zauwazyl"] as string, order: pyStr(pyTruthy(remark["nakaz"]) ? remark["nakaz"] : remark["tresc"]) }));
  }
}

/** Odpowiedzi na pytania zadane w trakcie tury; oznacza je jako pokazane. */
function answersWithData(deps: SupervisorDeps, data: PyDict): string {
  const rows: string[] = [];
  for (const question of list(data, "pytania")) {
    if (pyTruthy(question["odpowiedz"]) && !pyTruthy(question["pokazana"])) {
      setKey(question, "pokazana", true);
      rows.push(msg(deps, "work_mode.supervisor.answer", { name: NAME, question: shorten(question["tekst"], 80), answer: pyStr(question["odpowiedz"]) }));
    }
  }
  return rows.join("\n\n");
}

/** Niepokazane jeszcze wiersze dla Danaco Official; oznacza je jako pokazane. */
function rowsForDanacoOfficial(data: PyDict): string {
  const rows: string[] = [];
  for (const entry of list(data, "wpisy")) {
    if (!pyTruthy(entry["pokazany"])) {
      setKey(entry, "pokazany", true);
      rows.push(`${NAME}: ${pyStr(entry["tekst"])}`);
    }
  }
  return rows.join("\n");
}

/**
 * Typ dotyczy: wynik obsługi hooka: kontekst dla agenta, komunikat dla Danaco Official i ewentualna odmowa.
 */
type HookResult = { kontekst: string; komunikat: string; odmowa: string };

function adoptTranscript(data: PyDict, event: PyDict): void {
  if (pyTruthy(event["transcript_path"]) && !pyTruthy(data["transkrypt"])) {
    setKey(data, "transkrypt", pyStr(event["transcript_path"]));
    setKey(data, "cwd", pyStr(pyTruthy(event["cwd"]) ? event["cwd"] : ""));
  }
}

/**
 * Hook PreToolUse agenta głównego i podagentów: nie czeka na model, zapamiętuje zmiany plików
 * projektu i dostarcza uwagi.
 */
function atTool(deps: SupervisorDeps, event: PyDict, session: string, store: MailboxStore, agent: boolean): HookResult {
  const result: HookResult = { kontekst: "", komunikat: "", odmowa: "" };
  const name = pyStr(pyTruthy(event["tool_name"]) ? event["tool_name"] : "");
  const input = isPyDict(event["tool_input"]) ? event["tool_input"] : {};
  const features = classify(deps, name, input, pyStr(pyTruthy(event["cwd"]) ? event["cwd"] : ""));
  const early = load(store, session);
  const needed = pyTruthy(features["zmiana"]) || list(early, "blokady").length > 0 || !pyTruthy(early["transkrypt"]) || list(early, "wpisy").some((entry) => !pyTruthy(entry["pokazany"]))
    || (!agent && list(early, "uwagi").some((remark) => remark["status"] === "czeka")) || list(early, "pytania").some((question) => pyTruthy(question["odpowiedz"]) && !pyTruthy(question["pokazana"]));
  if (!needed) return result;
  change(deps, store, session, (data) => {
    adoptTranscript(data, event);
    if (pyTruthy(features["zmiana"])) {
      setKey(data, "epoka", (data["epoka"] as number) + 1);
      setKey(data, "ostatnia_zmiana", pyFloat(deps.clock.now() / 1000));
    }
    const blocked = isLocked(data, features);
    if (blocked) {
      result.odmowa = deps.route("work_mode.supervisor.action_blocked", { author: isSigned(deps, blocked, data) ? SIGNATURE : msg(deps, "work_mode.supervisor.unsigned_name"), issue: pyStr(blocked["powod"]) });
    }
    if (!agent) {
      const waiting = list(data, "uwagi").filter((remark) => remark["status"] === "czeka");
      if (waiting.length > 0 && !blocked) {
        deliver(deps, data, session, store, waiting);
        result.kontekst = textRemarksForAgent(deps, waiting, data);
      }
      result.komunikat = [rowsForDanacoOfficial(data), answersWithData(deps, data)].filter((part) => part).join("\n");
    }
  });
  return result;
}

/**
 * Funkcja dotyczy: hook UserPromptSubmit zwykłej wiadomości: uwagi czekające i wiersze dla Danaco Official, bez
 * czekania na model.
 */
function atPrompt(deps: SupervisorDeps, event: PyDict, session: string, store: MailboxStore): { kontekst: string; komunikat: string } {
  const result = { kontekst: "", komunikat: "" };
  change(deps, store, session, (data) => {
    adoptTranscript(data, event);
    const waiting = list(data, "uwagi").filter((remark) => remark["status"] === "czeka");
    if (waiting.length > 0) {
      deliver(deps, data, session, store, waiting);
      result.kontekst = textRemarksForAgent(deps, waiting, data);
    }
    result.komunikat = [rowsForDanacoOfficial(data), answersWithData(deps, data)].filter((part) => part).join("\n");
  });
  return result;
}

/**
 * Zakłada czystą skrzynkę po włączeniu nadzoru: pierwszy przegląd obejmie całość transkryptów, a
 * poprzednie blokady i uwagi znikają.
 */
function enable(deps: SupervisorDeps, store: MailboxStore, session: string, event: PyDict): void {
  withLock(deps, store, session, () => {
    const data = emptyMailbox();
    setKey(data, "transkrypt", pyStr(pyTruthy(event["transcript_path"]) ? event["transcript_path"] : ""));
    setKey(data, "cwd", pyStr(pyTruthy(event["cwd"]) ? event["cwd"] : ""));
    setKey(data, "od", pyFloat(deps.clock.now() / 1000));
    save(deps, store, session, data);
  });
}

function askQuestion(deps: SupervisorDeps, store: MailboxStore, session: string, text: string): [string, boolean] {
  const question = pythonStrip(text);
  const key = digest(question);
  return change(deps, store, session, (data): [string, boolean] => {
    for (const existing of [...list(data, "pytania")].reverse()) {
      if (existing["klucz"] === key && deps.clock.now() / 1000 - seconds(existing["czas"]) < 600) return [existing["id"] as string, false];
    }
    const created: PyDict = { id: Buffer.from(deps.randomBytes(3)).toString("hex"), klucz: key, czas: pyFloat(deps.clock.now() / 1000), tekst: headCodePoints(question, 4000), odpowiedz: null, pokazana: false };
    const questions = list(data, "pytania");
    questions.push(created);
    setKey(data, "pytania", questions.slice(-30));
    return [created["id"] as string, true];
  });
}

/** Odpowiedź nadzorcy na pytanie albo null po upływie limitu; oznacza ją jako pokazaną. */
function waitOnAnswer(deps: SupervisorDeps, store: MailboxStore, session: string, identifier: string, limitSeconds: number): string | null {
  const deadline = deps.clock.monotonicNow() / 1000 + limitSeconds;
  for (;;) {
    const data = load(store, session);
    for (const question of list(data, "pytania")) {
      if (question["id"] === identifier && pyTruthy(question["odpowiedz"])) {
        change(deps, store, session, (fresh) => {
          for (const entry of list(fresh, "pytania")) if (entry["id"] === identifier) setKey(entry, "pokazana", true);
        });
        return question["odpowiedz"] as string;
      }
    }
    if (deps.clock.monotonicNow() / 1000 > deadline) return null;
    deps.sleep(0.5);
  }
}

/** Funkcja składa odpowiedź na polecenie `/supervision-question` bez pytania: oczekujące odpowiedzi i stan nadzoru. */
function summary(deps: SupervisorDeps, store: MailboxStore, session: string, settings: PyDict): string {
  return change(deps, store, session, (data) => {
    const parts: string[] = [];
    const answers = answersWithData(deps, data);
    if (answers) parts.push(answers);
    const lines = [msg(deps, "work_mode.supervisor.summary_line", { name: NAME, settings: settingsDescription(deps, settings) }),
      msg(deps, "work_mode.supervisor.reviews", { count: data["cykl"] as number })
      + (pyTruthy(data["ocena"]) ? msg(deps, "work_mode.supervisor.reviews_last", { text: data["ocena"] as string }) : msg(deps, "work_mode.supervisor.reviews_first"))];
    for (const remark of lastItems(list(data, "uwagi"), 5)) {
      lines.push(msg(deps, "work_mode.supervisor.summary_note", { time: hourText(deps, remark["czas"]), status: remark["status"] as string, issue: remark["zauwazyl"] as string }));
    }
    for (const entry of list(data, "blokady").filter((candidate) => candidate["epoka"] === data["epoka"])) lines.push(msg(deps, "work_mode.supervisor.summary_blocked", { issue: entry["powod"] as string }));
    const pending = list(data, "pytania").filter((question) => !pyTruthy(question["odpowiedz"])).length;
    if (pending) lines.push(msg(deps, "work_mode.supervisor.summary_pending", { count: pending }));
    parts.push(lines.join("\n"));
    return parts.join("\n\n");
  });
}

/**
 * Odpowiedź nadzorcy jako słownik z polami `_pochodzenie` i `_wyjscie`; błąd procesu jest
 * wyjątkiem. `raw` przyjmuje odpowiedź bez obiektu JSON jako zwykły tekst.
 */
function callModel(deps: SupervisorDeps, prompt: string, model: string, settings: PyDict, raw = false): PyDict {
  const override = deps.env["DANACO_SUPERVISOR_PROGRAM"];
  let code: number;
  let stdout: string;
  let stderr: string;
  let origin: PyDict | null = null;
  if (override) {
    const process = runProcess([override, model], { input: Buffer.from(prompt, "utf-8"), env: deps.env, timeoutSeconds: settings["czas_przegladu_s"] as number });
    code = process.returncode;
    stdout = decodeText(process.stdoutBytes);
    stderr = decodeText(process.stderrBytes);
  } else {
    const profile = pyTruthy(settings["miejsce"]) ? settings["miejsce"] : (settings["miejsca"] as PyDict)[deps.account()];
    if (!pyTruthy(profile)) throw new PythonRuntimeError(msg(deps, "work_mode.supervisor.no_profile", { account: deps.account() }));
    const run = deps.gatewayRun(profile as string, model, prompt, pyNumber(settings["czas_przegladu_s"]), settings, { supervisorScope: true, backgroundEnvironment: { DANACO_SUPERVISOR_PROCESS: "1" } });
    code = run.returncode;
    stdout = run.stdout;
    stderr = run.stderr;
    if (run.origin) origin = { zakres: run.origin["scope"] as string, miejsce: run.origin["profile"] as string, sha256: run.origin["sha256"] as string };
  }
  if (code !== 0) throw new PythonRuntimeError(msg(deps, "work_mode.supervisor.exit", { code, output: headCodePoints(pythonStrip(stderr || stdout), 300) }));
  let answer: PyDict;
  try {
    answer = extractJson(deps.evidence, stdout);
  } catch (failure) {
    if (!isValueErrorKind(failure) || !raw) throw failure;
    let text: string;
    try {
      const envelope = parsePythonJson(stdout);
      text = isPyDict(envelope) ? pyStr(pyTruthy(envelope["result"]) ? envelope["result"] : "") : stdout;
    } catch (inner) {
      if (!isValueErrorKind(inner)) throw inner;
      text = stdout;
    }
    answer = { odpowiedz: pythonStrip(text) };
  }
  setKey(answer, "_pochodzenie", origin);
  setKey(answer, "_wyjscie", origin ? stdout : null);
  return answer;
}

/**
 * Funkcja dotyczy: ścieżka transkryptu czytelna dla konta nadzorcy: kopia w katalogu sesji, a bez niej oryginał.
 */
function transcriptPathForModel(deps: SupervisorDeps, transcript: string, sessionId: string): string {
  for (const directory of directoriesSessionAboutId(deps.evidence, headCodePoints(sessionId, 8))) {
    const copy = joinPath(directory, "transkrypt.jsonl");
    try {
      if (statSync(copy).isFile()) return copy;
    } catch {
      continue;
    }
  }
  return transcript;
}

function fileExists(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function directoryExists(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Funkcja dotyczy: prompt przeglądu dla procesu nadzorcy. */
function promptReview(deps: SupervisorDeps, data: PyDict, state: PyDict, issues: PyDict[], summaryLines: string[], sessionId: string, supervision: PyDict): string {
  const evidence = evidenceConfiguration(deps.evidence);
  const plan = planPath(deps.evidence, sessionId);
  const none = msg(deps, "work_mode.supervisor.none");
  const transcript = transcriptPathForModel(deps, pyStr(pyTruthy(data["transkrypt"]) ? data["transkrypt"] : ""), sessionId);
  const parts = msg(deps, "work_mode.supervisor.review_prompt", {
    cycle: data["cykl"] as number, session: sessionId, cwd: pyStr(pyTruthy(data["cwd"]) ? data["cwd"] : msg(deps, "work_mode.supervisor.unknown")), since: hourText(deps, data["od"]), now: hourText(deps), transcript: transcript || none,
  }).split("\n");
  const subagents = joinPath(joinPath(dirName(transcript), "transcript-files"), "subagents");
  if (directoryExists(subagents)) parts.push(msg(deps, "work_mode.supervisor.review_subagents", { path: subagents }));
  const work = isPyDict(state["praca"]) ? state["praca"] : {};
  if (pyTruthy(work["zlecenie"])) parts.push(msg(deps, "work_mode.supervisor.review_order", { order: shorten(work["zlecenie"], 1500) }));
  if (fileExists(plan)) parts.push(msg(deps, "work_mode.supervisor.review_plan", { path: plan }));
  if (pyTruthy(evidence["rejestr_decyzji"]) && fileExists(pyStr(evidence["rejestr_decyzji"]))) parts.push(msg(deps, "work_mode.supervisor.review_register", { path: pyStr(evidence["rejestr_decyzji"]) }));
  if (guidelinesSupervision(supervision)) parts.push("", msg(deps, "work_mode.supervisor.review_guidelines"), guidelinesSupervision(supervision));
  if ((data["wskazowki"] as PyValue[]).length > 0) {
    parts.push("", msg(deps, "work_mode.supervisor.review_hints"), ...(data["wskazowki"] as PyValue[]).map((hint) => `- ${pyStr(hint)}`));
  }
  parts.push("", msg(deps, "work_mode.supervisor.review_indicators"));
  if (issues.length > 0) parts.push(...issues.map((issue) => msg(deps, "work_mode.supervisor.review_indicator", { case: issue["sprawa"] as string, text: issue["opis"] as string })));
  else parts.push(msg(deps, "work_mode.supervisor.review_no_indicator"));
  const recent = lastItems(list(data, "uwagi"), 8);
  parts.push("", msg(deps, "work_mode.supervisor.review_notes"));
  if (recent.length > 0) parts.push(...recent.map((remark) => msg(deps, "work_mode.supervisor.review_note", { id: remark["id"] as string, case: remark["sprawa"] as string, status: remark["status"] as string, issue: remark["zauwazyl"] as string })));
  else parts.push("- " + none);
  if (pyTruthy(data["ocena"])) parts.push("", msg(deps, "work_mode.supervisor.review_previous"), data["ocena"] as string);
  parts.push("", msg(deps, "work_mode.supervisor.review_lines"), ...summaryLines, "", msg(deps, "work_mode.supervisor.review_json"));
  return parts.join("\n");
}

/** Prompt odpowiedzi na pytanie Danaco Official. */
function promptQuestions(deps: SupervisorDeps, data: PyDict, supervision: PyDict, question: PyDict, sessionId: string): string {
  const recent = lastItems(list(data, "uwagi"), 6);
  const transcript = transcriptPathForModel(deps, pyStr(pyTruthy(data["transkrypt"]) ? data["transkrypt"] : ""), sessionId) || msg(deps, "work_mode.supervisor.none");
  const parts = msg(deps, "work_mode.supervisor.question_prompt", { question: question["tekst"] as string, session: sessionId, transcript, settings: settingsDescription(deps, supervision) }).split("\n");
  if (pyTruthy(data["ocena"])) parts.push(msg(deps, "work_mode.supervisor.question_last_assessment", { text: data["ocena"] as string }));
  parts.push(...recent.map((remark) => msg(deps, "work_mode.supervisor.question_note", { id: remark["id"] as string, status: remark["status"] as string, issue: remark["zauwazyl"] as string })));
  for (const previous of lastItems(list(data, "pytania").filter((entry) => pyTruthy(entry["odpowiedz"])), 3)) {
    parts.push(msg(deps, "work_mode.supervisor.question_previous", { question: shorten(previous["tekst"], 200), answer: shorten(previous["odpowiedz"], 300) }));
  }
  if (guidelinesSupervision(supervision)) parts.push("", msg(deps, "work_mode.supervisor.review_guidelines"), guidelinesSupervision(supervision));
  parts.push("", msg(deps, "work_mode.supervisor.question_json"));
  return parts.join("\n");
}

/** Dostęp do stanu sesji, z którego proces nadzorcy czyta ustawienia (`state.load`). */
interface StateStore extends MailboxStore {
  load(session: string): PyDict;
}

/**
 * Funkcja dotyczy: jeden obrót pętli: odpowiedź na pytanie albo przegląd. Wynik: pytanie, przeglad, czeka, blad
 * albo koniec.
 */
function oneRotation(deps: SupervisorDeps, event: PyDict, session: string, store: StateStore, settings: PyDict, nowValue?: number): string {
  const state = store.load(session);
  const supervision = isPyDict(state["nadzor"]) && pyTruthy(state["nadzor"]) ? state["nadzor"] : {};
  if (!pyTruthy(supervision["wlaczony"])) return "koniec";
  const sessionId = pyStr(pyTruthy(event["session_id"]) ? event["session_id"] : session);
  const data = load(store, session);
  const now = nowValue ? nowValue : deps.clock.now() / 1000;
  const question = list(data, "pytania").find((candidate) => !pyTruthy(candidate["odpowiedz"]));
  if (question) {
    let text: string;
    let answer: PyDict;
    try {
      answer = callModel(deps, promptQuestions(deps, data, supervision, question, sessionId), supervision["model"] as string, settings, true);
      text = cleanSignature(pyStr(pyTruthy(answer["odpowiedz"]) ? answer["odpowiedz"] : "")) || msg(deps, "work_mode.supervisor.no_answer");
    } catch (failure) {
      text = msg(deps, "work_mode.supervisor.answer_failed", { error: shorten(failureText(failure), 160) });
      answer = {};
    }
    change(deps, store, session, (fresh) => {
      for (const entry of list(fresh, "pytania")) if (entry["id"] === question["id"]) setKey(entry, "odpowiedz", text);
      if (pyTruthy(answer["wskazowka"])) setKey(fresh, "wskazowki", lastItems([...(fresh["wskazowki"] as PyValue[]), shorten(answer["wskazowka"], 400)], 10));
      appendReport(deps, sessionId, store, msg(deps, "work_mode.supervisor.report_question", { time: hourText(deps), question: shorten(question["tekst"], 160), answer: shorten(text, 300) }));
    });
    return "pytanie";
  }
  const minutes = supervision["minuty"];
  if (pyTruthy(minutes) && pyTruthy(data["ostatni_cykl"]) && now - seconds(data["ostatni_cykl"]) < pyNumber(minutes) * 60) return "czeka";
  if (pyTruthy(data["bledy"]) && now - seconds(data["ostatni_cykl"]) < setting(settings, "ponowienie_po_bledzie_s")) return "czeka";
  let prompt = "";
  let issues: PyDict[] = [];
  const waiting = change(deps, store, session, (fresh): boolean => {
    adoptTranscript(fresh, event);
    if (!pyTruthy(fresh["od"])) setKey(fresh, "od", pyFloat(now));
    const previousOffsets = deepCopy(fresh["offsety"] as PyDict);
    const [created, summaryLines, bytes] = collectIncrement(deps, fresh, settings);
    for (const entry of created) if (pyTruthy(entry["zmiana"])) setKey(fresh, "epoka", (fresh["epoka"] as number) + 1);
    for (const remark of list(fresh, "uwagi")) {
      if (remark["status"] !== "dostarczona") continue;
      const since = pyTruthy(remark["dostarczona"]) ? seconds(remark["dostarczona"]) : 0;
      const steps = list(fresh, "zdarzenia").filter((entry) => seconds(entry["t"]) > since && entry["narz"] !== "wynik").length;
      setKey(remark, "kroki", Math.max(seconds(remark["kroki"]), steps));
    }
    if (created.length === 0 && bytes === 0 && !pyTruthy(fresh["pierwszy"])) {
      setKey(fresh, "offsety", previousOffsets);
      return true;
    }
    issues = indicators(deps, fresh, settings, now);
    setKey(fresh, "cykl", (fresh["cykl"] as number) + 1);
    prompt = promptReview(deps, fresh, state, issues, summaryLines, sessionId, supervision);
    return false;
  });
  if (waiting) return "czeka";
  let result: PyDict;
  try {
    result = callModel(deps, prompt, supervision["model"] as string, settings);
  } catch (failure) {
    change(deps, store, session, (fresh) => {
      setKey(fresh, "bledy", (fresh["bledy"] as number) + 1);
      setKey(fresh, "ostatni_cykl", pyFloat(deps.clock.now() / 1000));
      if (fresh["bledy"] === 1 || fresh["bledy"] === 5) entryDanacoOfficial(deps, fresh, sessionId, store, msg(deps, "work_mode.supervisor.review_failed", { error: shorten(failureText(failure), 140) }));
    });
    return "blad";
  }
  change(deps, store, session, (fresh) => {
    setKey(fresh, "bledy", 0);
    setKey(fresh, "pierwszy", false);
    setKey(fresh, "ostatni_cykl", pyFloat(deps.clock.now() / 1000));
    const origin = (Object.hasOwn(result, "_pochodzenie") ? result["_pochodzenie"] : null) as PyDict | null;
    const output = (Object.hasOwn(result, "_wyjscie") ? result["_wyjscie"] : null) as string | null;
    delete result["_pochodzenie"];
    delete result["_wyjscie"];
    const proof = rememberReview(deps, fresh, origin, output);
    applyEvaluation(deps, fresh, sessionId, store, settings, issues, result, deps.clock.now() / 1000, proof);
  });
  return "przeglad";
}

function failureText(failure: unknown): string {
  return pythonErrorText(failure);
}

/**
 * Proces nadzorcy w tle: działa, dopóki tryb jest włączony, a proces klienta żyje. Zwraca kod
 * wyjścia.
 */
function loop(deps: SupervisorDeps, event: PyDict, client: number | null, store: StateStore, session: string, diagnostics: (text: string) => void = () => undefined): number {
  const settings = configuration(deps);
  diagnostics(`nadzorca start klient=${client === null ? "None" : String(client)}`);
  for (;;) {
    if (client && !existsSync(`/proc/${String(client)}`)) {
      diagnostics("nadzorca konczy: klient zniknal");
      return 0;
    }
    let result: string;
    try {
      result = oneRotation(deps, event, session, store, settings);
    } catch (failure) {
      diagnostics(`nadzorca wyjatek: ${failureText(failure)}`);
      result = "blad";
    }
    if (result === "koniec") {
      diagnostics("nadzorca konczy: tryb wylaczony");
      return 0;
    }
    if (result === "czeka" || result === "blad") deps.sleep(pyNumber(result === "czeka" ? settings["odpytywanie_s"] : settings["ponowienie_po_bledzie_s"]));
  }
}

export {
  TEMPLATE_KEYS, SIGNATURE, REVIEWS_IN_MAILBOX, collectIncrement, indicators, repeatAfter, templateRemarks, openIssue, cleanSignature, textForAgent, textsWithResult, isSigned,
  rememberReview, newRemark, block, settleDelivered, applyEvaluation, isLocked, supervisionHeader, textRemarksForAgent, atTool, deliver, answersWithData, rowsForDanacoOfficial,
  atPrompt, enable, askQuestion, waitOnAnswer, summary, callModel, transcriptPathForModel, promptReview, promptQuestions, oneRotation, loop,
};
export type { HookResult, StateStore };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
