// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/hook-rules.
//
// Odpowiedzialność: moduł udostępnia próbę reguły na zdarzeniu przykładowym, odtworzenie reguły na
// transkryptach z ostatnich godzin oraz polecenia wiersza poleceń wykorzystywane przez panel do
// sprawdzania, próbowania i odtwarzania reguł oraz do oceny wyjścia po zakończeniu obsługi zdarzenia.
//
// Zależności: biblioteka standardowa node:fs, moduł config (grupy zmiennych), moduły gate/python,
// python-regex i python-format oraz moduły work-mode rules-text, python-value, rules-deps,
// hook-rules-core i hook-rules-run.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { readGroup } from "../../../config/index.ts";
import { dataHome } from "../../../config/platform.ts";
import { serverRootOf } from "../host-slots.ts";
import { isDict, pyStr, pyTruthy } from "../gate/python.ts";
import { PythonRegexError } from "../python-regex.ts";
import { globPaths } from "./rules-text.ts";
import { parsePythonJson, pythonDumps } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { FloatConversionError, floatOf } from "./rules-deps.ts";
import { pythonStrip } from "../python-format.ts";
import {
  ErrorDocument, Facts, HOOK_RULES, RuleValueError, allowedActions, dictOf, fromIso, getKey, hide, listOf, matchRule, nowSeconds, protectedReason, renderLabel, route, rulesFile, serverName,
  validate,
} from "./hook-rules-core.ts";
import type { HookRulesDeps, Reason } from "./hook-rules-core.ts";
import { afterHook, inputChanges, isOsError, isValueError, loadDocument, osErrorText, released } from "./hook-rules-run.ts";

const READ_CHUNK_BYTES = 1024 * 1024;

const reasonDict = (reason: Reason): PyDict => ({ condition: reason.condition, matched: reason.matched, detail: reason.detail });

/**
 * Przeprowadza próbę reguły na zdarzeniu przykładowym, wyznaczając dopasowanie wraz z powodami,
 * rozstrzygnięcie, etykietę oraz kontekst, bez zapisu stanu.
 *
 * @param deps Zależności modułu reguł.
 * @param data Dane próby zawierające regułę, dokument oraz zdarzenie przykładowe.
 * @returns Słownik wyniku próby obejmujący dopasowanie, rozstrzygnięcie, etykietę, kontekst i powody.
 */
function attempt(deps: HookRulesDeps, data: PyDict): PyDict {
  let document = isDict(data["document"]) ? (data["document"] as PyDict) : null;
  let rule = isDict(data["rule"]) ? (data["rule"] as PyDict) : null;
  if (rule === null) {
    const id = Object.hasOwn(data, "rule_id") ? data["rule_id"] : null;
    if (document === null) {
      try {
        document = loadDocument(deps);
      } catch (failure) {
        if (!(failure instanceof ErrorDocument)) throw failure;
        document = { rules: [] };
      }
    }
    const found = (Object.hasOwn(document, "rules") ? listOf(document["rules"]) : []).find((item) => isDict(item) && (item as PyDict)["id"] === id);
    if (found === undefined) throw new RuleValueError(route(deps, "work_mode.hook_rules.no_rule_to_check"));
    rule = found as PyDict;
  }
  const event = isDict(data["event"]) ? (data["event"] as PyDict) : {};
  const place = pyTruthy(event["place"]) ? pyStr(event["place"]) : "";
  const sessionAccount = pyTruthy(event["account"]) ? pyStr(event["account"]) : "";
  const facts = new Facts(deps, event, { agent: event["agent"] === "subagent", sessionAccount: sessionAccount || null, profile: place || null });
  const [hits, reasons, uncertain] = matchRule(deps, rule, facts, { explain: true });
  const reasonList: PyDict[] = reasons.map(reasonDict);
  let isReleased = false;
  if (hits) {
    const [releasedNow, description, more] = released(deps, rule, facts, {});
    isReleased = releasedNow;
    for (const item of pyTruthy(rule["release"]) ? listOf(rule["release"]) : []) {
      if (isDict(item) && (item as PyDict)["type"] === "command") more.push(route(deps, "work_mode.hook_rules.command_release", { command: pyStr((item as PyDict)["command"]) }));
    }
    uncertain.push(...more);
    if (isReleased) reasonList.push({ condition: "zwolnienie", matched: false, detail: description });
  }
  const action = isDict(rule["action"]) ? (rule["action"] as PyDict) : {};
  const type = pyStr(Object.hasOwn(action, "type") ? action["type"] : "log");
  const mode = pyStr(Object.hasOwn(rule, "state") ? rule["state"] : "log_only");
  const guarded = hits && (type === "block" || type === "ask") ? protectedReason(deps, facts) : null;
  if (guarded) reasonList.push({ condition: "cele nieblokowalne", matched: false, detail: guarded });
  const effective = hits && !isReleased && !guarded && allowedActions(facts.eventName).includes(type);
  const changes = type === "set_input" && effective ? inputChanges(action, facts) : {};
  const hasChanges = Object.keys(changes).length > 0;
  const actionDecision =
    type === "block" ? "deny" : type === "ask" ? (facts.eventName === "PreToolUse" ? "ask" : "deny") : type === "allow" ? "allow" : type === "set_input" ? (hasChanges ? "set_input" : "none") : "none";
  const decision = effective && mode === "enabled" ? actionDecision : "none";
  if (effective && mode !== "enabled") reasonList.push({ condition: route(deps, "work_mode.hook_rules.state"), matched: false, detail: route(deps, "work_mode.hook_rules.observation", { mode }) });
  const wantsContext = hits && (type === "add_context" || (type === "set_input" && pyTruthy(action["text"])));
  return {
    matches: hits,
    decision,
    would_decision: effective ? actionDecision : "none",
    label: hits ? renderLabel(pyTruthy(rule["label"]) ? pyStr(rule["label"]) : "", rule, facts) : "",
    context: wantsContext ? renderLabel(pyTruthy(action["text"]) ? pyStr(action["text"]) : "", rule, facts) : null,
    updated_input: hasChanges && mode === "enabled" ? { ...facts.input, ...changes } : null,
    reasons: reasonList,
    uncertain: [...new Set(uncertain)],
  };
}

/** Funkcja dotyczy: wzorce plików transkryptów z `DANACO_HOOK_RULES_TRANSCRIPTS` albo domyślne dla serwera. */
function transcriptPatterns(deps: HookRulesDeps): string[] {
  const explicit = readGroup(HOOK_RULES, deps.rules.env).TRANSCRIPTS;
  if (explicit) return explicit.split(":").filter((item) => item);
  const root = serverRootOf(serverName(deps), deps.rules.env);
  if (root === "") {
    const sessions = join(dataHome({ env: deps.rules.env }), "sessions");
    return [`${sessions}/*/*/transkrypt.jsonl`, `${sessions}/*/*/transcript-files/subagents/*.jsonl`];
  }
  return [
    `${root}/danaco-users/sessions/*/*/transkrypt.jsonl`,
    `${root}/danaco-users/sessions/*/*/transcript-files/subagents/*.jsonl`,
    `${root}/danaco-users/*/.claude/projects/*/*.jsonl`,
    `${root}/danaco-users/*/*/.claude/projects/*/*.jsonl`,
    `${root}/danaco-users/*/.claude/projects/*/*/subagents/*.jsonl`,
    `${root}/danaco-cache/accounts/*/agenci-w-tle/profil-cli/projects/*/*.jsonl`,
    `${root}/danaco-services/danaco-code-cli/profiles/*/*/profil/.claude/projects/*/*.jsonl`,
  ];
}

/**
 * Otwiera plik od razu, żeby błąd systemu plików wystąpił przy otwarciu, a nie przy pierwszym
 * odczycie wiersza.
 */
function lineReader(path: string): Generator<string> {
  return readLines(openSync(path, "r"));
}

/**
 * Funkcja dotyczy: wiersze pliku z zachowaniem znaków końca wiersza i zastąpieniem błędnych bajtów; odczyt
 * porcjami.
 */
function* readLines(descriptor: number): Generator<string> {
  try {
    const decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true });
    const buffer = Buffer.alloc(READ_CHUNK_BYTES);
    let pending = "";
    for (;;) {
      const read = readSync(descriptor, buffer, 0, buffer.length, null);
      const chunk = read === 0 ? decoder.decode() : decoder.decode(buffer.subarray(0, read), { stream: true });
      pending = (pending + chunk).replace(/\r\n?/g, (match, offset: number, whole: string) => (match === "\r" && offset + 1 === whole.length && read !== 0 ? "\r" : "\n"));
      let index = pending.indexOf("\n");
      while (index >= 0) {
        yield pending.slice(0, index + 1);
        pending = pending.slice(index + 1);
        index = pending.indexOf("\n");
      }
      if (read === 0) break;
    }
    if (pending) yield pending.replace(/\r$/, "\n");
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Składa listę zdarzeń odwzorowanych z pojedynczego wpisu transkryptu dla zadanej nazwy zdarzenia.
 *
 * @param record Wpis transkryptu.
 * @param name Nazwa zdarzenia, dla którego składane są zdarzenia.
 * @returns Tablica zdarzeń odwzorowanych z wpisu; tablica pusta, gdy wpis nie pasuje do nazwy zdarzenia.
 */
function eventsWithRecord(record: PyDict, name: PyValue): PyDict[] {
  const message = isDict(record["message"]) ? (record["message"] as PyDict) : {};
  const content = message["content"];
  const common: PyDict = { hook_event_name: name, session_id: pyTruthy(record["sessionId"]) ? pyStr(record["sessionId"]) : "", cwd: pyTruthy(record["cwd"]) ? pyStr(record["cwd"]) : "" };
  if ((name === "PreToolUse" || name === "PostToolUse") && Array.isArray(content)) {
    return content
      .filter((item) => isDict(item) && (item as PyDict)["type"] === "tool_use")
      .map((item) => ({
        ...common,
        tool_name: pyTruthy((item as PyDict)["name"]) ? pyStr((item as PyDict)["name"]) : "",
        tool_input: isDict((item as PyDict)["input"]) ? ((item as PyDict)["input"] as PyDict) : {},
      }));
  }
  if (name === "UserPromptSubmit" && record["type"] === "user" && typeof content === "string") return [{ ...common, prompt: content }];
  return [];
}

/**
 * Funkcja dotyczy: próba reguły na wywołaniach narzędzi i promptach z transkryptów ostatnich `hours` godzin, z
 * limitami.
 */
function replay(deps: HookRulesDeps, data: PyDict): PyDict {
  const rule = data["rule"];
  if (!isDict(rule)) throw new TypeError(route(deps, "work_mode.hook_rules.no_rule_to_try"));
  const ruleDict = rule as PyDict;
  const hours = floatOf(pyTruthy(data["hours"]) ? data["hours"] : 24);
  const limits: PyDict = { files: 400, bytes: 200_000_000, seconds: 25, hits: 200, ...(pyTruthy(data["limits"]) ? dictOf(data["limits"]) : {}) };
  const boundary = nowSeconds(deps) - hours * 3600;
  const deadline = deps.clock.monotonicNow() / 1000 + floatOf(limits["seconds"]);
  const result = { files: 0, calls: 0, hits: 0, uncertain: 0, would_block: 0, truncated: false, items: [] as PyDict[] };
  const seen = new Set<string>();
  let bytes = 0;
  const ruleEvent = ruleDict["event"] as PyValue;
  const found: [number, string, number][] = [];
  for (const pattern of transcriptPatterns(deps)) {
    for (const path of globPaths(pattern, false)) {
      let info;
      try {
        info = statSync(path);
      } catch (failure) {
        if (isOsError(failure)) continue;
        throw failure;
      }
      const key = `${info.dev}:${info.ino}`;
      if (info.mtimeMs / 1000 < boundary || seen.has(key)) continue;
      seen.add(key);
      found.push([info.mtimeMs / 1000, path, info.uid]);
    }
  }
  found.sort((left, right) => (right[0] !== left[0] ? right[0] - left[0] : right[1] < left[1] ? -1 : right[1] > left[1] ? 1 : 0));
  const action = pyTruthy(ruleDict["action"]) ? dictOf(ruleDict["action"])["type"] : null;
  const monotonic = (): number => deps.clock.monotonicNow() / 1000;
  for (const [, path, uid] of found) {
    if (result.files >= floatOf(limits["files"]) || bytes >= floatOf(limits["bytes"]) || monotonic() > deadline) {
      result.truncated = true;
      break;
    }
    result.files++;
    const fileAccount = deps.userName(uid) ?? String(uid);
    const subagent = path.includes("/subagents/");
    let reader: Generator<string>;
    try {
      reader = lineReader(path);
    } catch (failure) {
      if (isOsError(failure)) continue;
      throw failure;
    }
    for (const line of reader) {
      bytes += Array.from(line).length;
      if (bytes >= floatOf(limits["bytes"]) || monotonic() > deadline) {
        result.truncated = true;
        break;
      }
      if ((ruleEvent === "PreToolUse" || ruleEvent === "PostToolUse") && !line.includes('"tool_use"')) continue;
      if (ruleEvent === "UserPromptSubmit" && !line.includes('"user"')) continue;
      let record: PyValue;
      try {
        record = parsePythonJson(line);
      } catch (failure) {
        if (isValueError(failure)) continue;
        throw failure;
      }
      if (!isDict(record)) continue;
      const entry = record as PyDict;
      const moment = fromIso(getKey(entry, "timestamp"));
      if (moment === null || moment < boundary) continue;
      for (const event of eventsWithRecord(entry, ruleEvent)) {
        result.calls++;
        const facts = new Facts(deps, event, { agent: subagent || pyTruthy(entry["isSidechain"]), sessionAccount: fileAccount, profile: null });
        let hits: boolean;
        let uncertain: string[];
        try {
          [hits, , uncertain] = matchRule(deps, ruleDict, facts);
        } catch (failure) {
          if (failure instanceof PythonRegexError) throw new RuleValueError(route(deps, "work_mode.hook_rules.rule_regex_invalid"));
          throw failure;
        }
        if (uncertain.length > 0) result.uncertain++;
        if (!hits) continue;
        result.hits++;
        if ((action === "block" || action === "ask") && !protectedReason(deps, facts)) result.would_block++;
        if (result.items.length < floatOf(limits["hits"])) {
          result.items.push({
            time: getKey(entry, "timestamp"),
            session: Array.from(pyTruthy(entry["sessionId"]) ? pyStr(entry["sessionId"]) : "").slice(0, 40).join(""),
            account: fileAccount,
            agent: facts.agent ? "subagent" : "main",
            fragment: hide(facts.shell || facts.prompt || (facts.paths()[0] ?? "") || facts.tool),
          });
        } else {
          result.truncated = true;
        }
      }
    }
  }
  return result as unknown as PyDict;
}

/** Typ dotyczy: wynik polecenia wiersza poleceń złożony ze standardowego wyjścia oraz kodu zakończenia. */
interface CommandLineResult {
  stdout: string;
  exitCode: number;
}

/** Funkcja dotyczy: dane z `--input <plik>` i ścieżka pozycyjna. */
function readInput(deps: HookRulesDeps, args: readonly string[]): [PyDict | null, string | null] {
  const index = args.indexOf("--input");
  if (index >= 0) {
    const file = args[index + 1];
    if (file === undefined) throw new RangeError("list index out of range");
    const data = parsePythonJson(readFileSync(file, "utf8"));
    if (!isDict(data)) throw new RuleValueError(route(deps, "work_mode.hook_rules.input_not_object"));
    return [data as PyDict, null];
  }
  const positional = args.filter((item) => !item.startsWith("--"));
  return [null, positional[0] ?? null];
}

/**
 * Obsługuje tryb oceny wyjścia po zakończeniu obsługi zdarzenia, odczytując zdarzenie z wejścia.
 *
 * @param deps Zależności modułu reguł.
 * @param stdin Treść zdarzenia przekazana na wejściu.
 * @returns Wynik polecenia ze złożonym wyjściem oraz kodem zakończenia.
 */
function hookMode(deps: HookRulesDeps, stdin: string): CommandLineResult {
  let event: PyValue = null;
  try {
    event = pythonStrip(stdin) ? parsePythonJson(stdin) : null;
  } catch (failure) {
    if (isValueError(failure)) return { stdout: "", exitCode: 0 };
    throw failure;
  }
  if (!isDict(event)) return { stdout: "", exitCode: 0 };
  return { stdout: afterHook(deps, event as PyDict, ""), exitCode: 0 };
}

/**
 * Składa tekstową reprezentację wartości w formacie JSON zakończoną znakiem nowego wiersza.
 *
 * @param value Wartość do zapisania.
 * @returns Reprezentacja JSON wartości z końcowym znakiem nowego wiersza.
 */
function printJson(value: PyValue): string {
  return pythonDumps(value, false, false) + "\n";
}

/**
 * Wyznacza tekstowy komunikat błędu z przechwyconego wyjątku.
 *
 * @param failure Przechwycony wyjątek.
 * @returns Komunikat błędu; dla błędu systemu operacyjnego jego tekstowy opis.
 */
function errorMessage(failure: unknown): string {
  if (isOsError(failure)) return osErrorText(failure);
  return (failure as Error).message;
}

/**
 * Punkt wejścia wiersza poleceń: `argv` zawiera nazwę programu na pozycji 0, a `stdin` jest
 * odczytywany tylko w trybie `hook`.
 */
function main(deps: HookRulesDeps, argv: readonly string[], stdin = ""): CommandLineResult {
  const mode = argv.length > 1 ? (argv[1] as string) : "";
  if (mode === "hook") return hookMode(deps, stdin);
  if (!["validate", "trial", "replay"].includes(mode)) return { stdout: printJson({ error: route(deps, "work_mode.hook_rules.usage") }), exitCode: 2 };
  try {
    const [data, path] = readInput(deps, argv.slice(2));
    if (mode === "validate") {
      const document = data !== null ? (Object.hasOwn(data, "document") ? data["document"] : undefined) : parsePythonJson(readFileSync(path || rulesFile(deps), "utf8"));
      const result = validate(deps, document as PyValue);
      return { stdout: printJson(result as unknown as PyDict), exitCode: result.ok ? 0 : 1 };
    }
    if (data === null) throw new RuleValueError(`Tryb ${mode} wymaga --input <plik.json>.`);
    const result = mode === "trial" ? attempt(deps, data) : replay(deps, data);
    return { stdout: printJson(result), exitCode: 0 };
  } catch (failure) {
    const name = failure instanceof Error ? failure.name : "";
    const handled = isOsError(failure) || isValueError(failure) || name === "KeyError" || failure instanceof TypeError || failure instanceof FloatConversionError || failure instanceof PythonRegexError;
    if (!handled) throw failure;
    return { stdout: printJson({ error: Array.from(errorMessage(failure)).slice(0, 500).join("") }), exitCode: 2 };
  }
}

export { attempt, transcriptPatterns, replay, readInput, hookMode, main };
export type { CommandLineResult };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
