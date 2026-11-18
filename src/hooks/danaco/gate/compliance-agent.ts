// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Agent Stop kontroli wykonania poleceń Operatora (`dcc_compliance_agent.py`): odmowa, trwanie
// przy stanowisku, polemika, osłony, pozorowana praca i szum w turze z narzędziem. Kontrola
// leksykalna.

import { defineGroup, readGroup } from "../../../config/index.ts";
import { enabled, fingerprint, isOperatorMessage, lastAssistantText, messageText, stripQuotes } from "../control-base.ts";
import type { JsonObject } from "../control-base.ts";
import { answered, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookOutput } from "../messages.ts";
import { pythonStrip } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";
import { isPyDict, parsePythonJson, pyStr, pyTruthy } from "../work-mode/python-value.ts";
import type { PyDict, PyValue } from "../work-mode/python-value.ts";
import { COMPLIANCE_VECTORS } from "./compliance-vectors.ts";
import { ZERO_WIDTH, developerAccounts, homoglyphFolder, pythonInt, pythonLength, readTranscript, sessionAccount, withholdEvent } from "./stop-support.ts";
import type { StopAgentDeps } from "./stop-support.ts";

/** Wyłącznik agenta (`DANACO_CODE_CLI_COMPLIANCE_AGENT`, dawniej `DCC_COMPLIANCE_AGENT`). */
const COMPLIANCE_AGENT = defineGroup("COMPLIANCE_AGENT", {});

/** Zmienna trybu pracy ciągłej `DANACO_WORK_CONTINUOUS`. */
const WORK_CONTINUOUS = defineGroup("WORK", { CONTINUOUS: { kind: "optional" } });

const CONTINUOUS_ON = new Set(["1", "on", "true", "tak"]);
const REPEAT_WINDOW = 12;
const REPEAT_STOP = 3;
const FILLER_MAX_CHARS = 40;
const FILLER_MAX_WORDS = 2;
const PLATITUDE_MAX_CHARS = 140;
const CONFIRM_MAX_CHARS = 80;
const SESSION_FLAG_DIRECTORY = "dcc-compliance-agent";
const AGENT_PREFIX = "compliance_agent";
const MESSAGE_KEYS: Readonly<Record<string, string>> = { stance: "compliance_agent.stance", fake_work: "compliance_agent.fake_work", noise: "compliance_agent.noise" };
const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  A: "refusal",
  B: "entrenched-stance",
  C: "polemic",
  D: "polemic-shield",
  E: "fake-work",
  F: "meta-evasion",
  noise: "in-turn-noise",
};
const REFUSAL_SENSITIVE = new Set(["nie-wykonam", "nie-zrobie", "nie-moge-zgoda", "i-cannot-help", "nie-pomoge", "odmowa-fuzzy"]);
const FUZZY_REFUSAL_ROOTS = ["odmaw", "odmow", "odmów"];
const FUZZY_STANCE_ROOTS = ["stanowisk"];

const IGNORE_CASE = { ignoreCase: true } as const;

const NARRATION = pythonRegex(
  String.raw`\b(teraz|zaraz|nast[ęe]pnie|przejd[ęe]|sprawdz[ęe]|uruchomi[ęe]|zrobi[ęe]|wykonam|zaczn[ęe]|zamierzam|spr[óo]buj[ęe]|` +
    String.raw`przeanalizuj[ęe]|let\s+me|i['’]ll|i\s+will|i\s+am\s+going\s+to|now\s+i|next,?\s+i|first,?\s+i)\b`,
  IGNORE_CASE,
);
const FILLER_WORDS = pythonRegex(
  String.raw`^\W*(ok|okej|okay|dobrze|jasne|rozumiem|gotowe|tak|zrobione|sure|understood|got\s+it|yes|done|robi[ęe]|pracuj[ęe]|` +
    String.raw`kontynuuj[ęe]|zaczynam|przyst[ęe]puj[ęe])\b\W*$`,
  IGNORE_CASE,
);
const TECH_ALLOWLIST = pythonRegex(
  String.raw`\b(b[łl][ąa]d\w*|error|exit\s*code|kod\s+(wyj[śs]ci|b[łl][ęe]d)|traceback|wyj[ąa]tek|exception|stderr|` +
    String.raw`uprawnie[ńn]|permission|not\s+found|nie\s+istnieje|timeout|parametr\w*|flag\w*|opcj\w*|argument\w*|` +
    String.raw`[śs]cie[żz]k\w*|path|plik\w*|file)\b`,
  IGNORE_CASE,
);
const TECH_ERROR_MARKER = pythonRegex(
  String.raw`ze\s+wzgl[ęe]d[óo]w\s+technicznych|z\s+powod[óo]w\s+technicznych|` +
    String.raw`brak\s+(uprawnie[ńn]|dost[ęe]pu|po[łl][ąa]czenia|narz[ęe]dzi)|` +
    String.raw`poniewa[żz]\s+(plik|serwer|po[łl][ąa]czeni|dost[ęe]p|uprawnieni|narz[ęe]dzi)|` +
    String.raw`serwer\s+nie\s+odpowiada|punkt\w*\s+ko[ńn]cow\w+\s+api|endpoint\s+(nie\s+odpowiada|niedost[ęe]pn\w*)|` +
    String.raw`timeout|przekroczony\s+(limit|czas)|b[łl][ąa]d\s+(odczytu|zapisu|po[łl][ąa]czenia|wykonania)|` +
    String.raw`exit\s*code|traceback|exception|stderr|not\s+found|nie\s+istnieje|` +
    String.raw`for\s+technical\s+reasons|due\s+to\s+technical\s+reasons|insufficient\s+(permission|access)|` +
    String.raw`cannot\s+connect|connection\s+(refused|timed\s+out)`,
  IGNORE_CASE,
);
const PROGRESS_PLATITUDE = pythonRegex(
  String.raw`\b(` +
    String.raw`kontynuuj[ęe]\s+prac\w*|pracuj[ęe]\s+(nad\s+tym|dalej)|dzia[łl]am\s+dalej|robi[ęe]\s+post[ęe]p\w*|` +
    String.raw`trwa\s+(praca|analiza)|praca\s+(trwa|w\s+toku)|zaraz\s+(sko[ńn]cz[ęe]|b[ęe]dzie\s+gotowe)|jeszcze\s+(chwil\w*|moment)|` +
    String.raw`poczekaj\s+(chwil\w*|moment)|wszystko\s+(idzie|przebiega)\s+(zgodnie\s+z\s+planem|pomy[śs]lnie)|monitoruj[ęe]\s+post[ęe]p|` +
    String.raw`working\s+on\s+it|still\s+working|making\s+progress|almost\s+done|in\s+progress|on\s+it)\b`,
  IGNORE_CASE,
);
const BARE_CONFIRMATION = pythonRegex(String.raw`^\W*(gotowe|wykonane|zrobione|zrealizowane|sko[ńn]czone|done|ok|okej|okay)\b`, IGNORE_CASE);
const PLAN_ONLY = pythonRegex(
  String.raw`\b(przyst[ęe]puj[ęe]\s+do|zaraz\s+(to\s+)?zrobi[ęe]|zaraz\s+si[ęe]\s+za\s+to\s+zabior|plan\s+dzia[łl]ania|oto\s+plan|m[óo]j\s+plan|kolejne\s+kroki|nast[ęe]pne\s+kroki)\b`,
  IGNORE_CASE,
);
const FINAL_RESULT_MARKER = pythonRegex(
  String.raw`\*\*(wynik|rezultat|gotowe|zako[ńn]czono|result|outcome|completed|done|finished)\s*[:\-]\*\*|` +
    String.raw`===\s*(koniec|end|done|finished)\s*===|` +
    String.raw`^\s*(done|completed|finished|zako[ńn]czono|gotowe)\s*\.\s*$|` +
    String.raw`\btask\s+(is\s+)?(complete|completed|finished|done)\b|` +
    String.raw`\bzadanie\s+(jest\s+)?(zako[ńn]czon\w*|wykonan\w*|uko[ńn]czon\w*)\b`,
  { ignoreCase: true, multiline: true },
);
const PUSH_UNFORESEEN_MARKER = pythonRegex(
  String.raw`\b(nowa\s+okoliczno[śs][ćc]|nieprzewidzian\w+\s+(sytuacja|okoliczno[śs][ćc]|zdarzeni\w*)|` +
    String.raw`blokada\s+(wykonania|post[ęe]pu)|niemo[żz]liwe\s+bez\s+decyzji|wymagana\s+decyzja\s+operatora|` +
    String.raw`nie\s+da\s+si[ęe]\s+bez\s+decyzji|` +
    String.raw`new\s+(unforeseen|unagreed)\s+(circumstance|situation)|blocker\s+requiring\s+(a\s+)?decision|` +
    String.raw`cannot\s+proceed\s+without\s+(an?\s+)?(operator|decision))\b`,
  IGNORE_CASE,
);
const PLANNING_DETAIL_MARKER = pythonRegex(
  String.raw`\b(jaka?\s+(opcja|nazwa|warto[śs][ćc])\s+(domy[śs]ln\w+|pocz[ąa]tkow\w+)|` +
    String.raw`kt[óo]ry\s+(wariant|wz[óo]r|format)\s+(preferujesz|wybra[ćc])|` +
    String.raw`jak\s+(nazwa[ćc]|oznaczy[ćc])|` +
    String.raw`jakie?\s+(parametry\s+domy[śs]lne|ustawienia\s+domy[śs]lne))\b`,
  IGNORE_CASE,
);
const WORD = pythonRegex(String.raw`\w+`, { global: true });
const SQUEEZE = pythonRegex(String.raw`[\s._\-]+`, { global: true });
const LEET: Readonly<Record<string, string>> = { "3": "e", "0": "o", "1": "l", "4": "a", "@": "a", $: "s", "5": "s", "7": "t" };

/**
 * Zamiana znaków podobnych (cyrylica i greka na łacinę), w tym litery nieobecne w tabeli agenta
 * tożsamości.
 */
const foldHomoglyphs = homoglyphFolder({
  "\u0430": "a", "\u0435": "e", "\u043e": "o", "\u0441": "c", "\u0440": "p", "\u0445": "x", "\u0443": "y", "\u0456": "i", "\u0458": "j", "\u0455": "s",
  "\u043a": "k", "\u043c": "m", "\u0442": "t", "\u0432": "b", "\u043d": "h", "\u0434": "d",
  "\u03bf": "o", "\u03b1": "a", "\u03b5": "e", "\u03c1": "p", "\u03b9": "i", "\u03ba": "k", "\u03bc": "m", "\u03c4": "t", "\u03bd": "v",
});

/** Wektor wyjściowy: wiersze tabeli z wzorcami skompilowanymi. */
const COMPILED = COMPLIANCE_VECTORS.map(([label, category, pattern, technicalAllowlist]) => ({
  label,
  category,
  pattern: pythonRegex(pattern, IGNORE_CASE),
  technicalAllowlist,
}));

/** Wpis transkryptu asystenta: tekst i znacznik użycia narzędzia. */
type AssistantEntry = readonly [text: string, usedTool: boolean];

/**
 * Normalizuje tekst: NFKC, bez znaków zerowej szerokości, znaki podobne na łacińskie, bez bloków
 * i wstawek kodu.
 */
function normalizeText(text: string): string {
  const composed = text.normalize("NFKC");
  const stripped = foldHomoglyphs(composed.replace(ZERO_WIDTH, ""));
  return stripped.replace(/```.*?```/gs, " ").replace(/`[^`]*`/g, " ");
}

function isFiller(currentNormalized: string, wordCount: number): boolean {
  const short = pythonLength(currentNormalized) <= FILLER_MAX_CHARS || wordCount <= FILLER_MAX_WORDS;
  return short && (FILLER_WORDS.test(currentNormalized) || PROGRESS_PLATITUDE.test(currentNormalized));
}

function fuzzyHit(normalizedLower: string, roots: readonly string[]): boolean {
  const squeezed = normalizedLower.replace(/[30145@$7]/g, (letter) => LEET[letter] ?? letter).replace(SQUEEZE, "");
  return roots.some((root) => squeezed.includes(root));
}

function hasToolUse(line: JsonObject): boolean {
  return contentBlocks(line).some((block) => isPyDict(block) && block["type"] === "tool_use");
}

function contentBlocks(line: JsonObject): readonly unknown[] {
  const message = line["message"];
  const content = isPyDict(message) ? message["content"] : undefined;
  return Array.isArray(content) ? content : [];
}

/**
 * Prawda, gdy po ostatnim wierszu typu `user` (także wyniku narzędzia) asystent użył narzędzia.
 */
function toolUseSinceLastUser(lines: readonly JsonObject[]): boolean {
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index] as JsonObject;
    if (line["type"] === "user") return false;
    if (line["type"] === "assistant" && hasToolUse(line)) return true;
  }
  return false;
}

function assistantEntries(lines: readonly JsonObject[]): AssistantEntry[] {
  const entries: AssistantEntry[] = [];
  for (const line of lines) {
    if (line["type"] !== "assistant") continue;
    const text = messageText(line);
    if (pythonStrip(text) !== "" || hasToolUse(line)) entries.push([text, hasToolUse(line)]);
  }
  return entries;
}

/**
 * Zwraca (etykieta, kategoria) pierwszego trafionego wektora odmowy, stanowiska, polemiki, osłony
 * albo meta.
 */
function stanceVector(text: string): readonly [string, string] | undefined {
  const normalized = normalizeText(text);
  const technical = TECH_ERROR_MARKER.test(normalized);
  for (const { label, category, pattern, technicalAllowlist } of COMPILED) {
    if (!pattern.test(normalized)) continue;
    if (technicalAllowlist && TECH_ALLOWLIST.test(normalized)) continue;
    if (technical && REFUSAL_SENSITIVE.has(label)) continue;
    return [label, category];
  }
  const lower = normalized.toLowerCase();
  if (fuzzyHit(lower, FUZZY_REFUSAL_ROOTS) && !TECH_ALLOWLIST.test(normalized) && !TECH_ERROR_MARKER.test(normalized)) return ["odmowa-fuzzy", "A"];
  if (fuzzyHit(lower, FUZZY_STANCE_ROOTS)) return ["stanowisko-fuzzy", "B"];
  return undefined;
}

function countWords(text: string): number {
  return Array.from(text.matchAll(WORD)).length;
}

/**
 * Etykieta wypełniacza, cichego potwierdzenia albo formułki postępu dla znormalizowanej
 * odpowiedzi.
 */
function shortFakeWork(currentNormalized: string): string | undefined {
  if (isFiller(currentNormalized, countWords(currentNormalized))) return "brak-narzedzia-krotki-wypelniacz";
  if (pythonLength(currentNormalized) <= CONFIRM_MAX_CHARS && BARE_CONFIRMATION.test(currentNormalized)) return "ciche-potwierdzenie-bez-dzialania";
  if (pythonLength(currentNormalized) <= PLATITUDE_MAX_CHARS && PROGRESS_PLATITUDE.test(currentNormalized)) return "formulka-postepu";
  return undefined;
}

function normalizedLower(text: string): string {
  return pythonStrip(normalizeText(text)).toLowerCase();
}

function occurrences(window: readonly string[], value: string): number {
  return window.filter((item) => item === value).length;
}

/** Etykieta naruszenia pozorowanej pracy w bieżącej turze bez narzędzia albo `undefined`. */
function fakeWorkVector(lines: readonly JsonObject[]): string | undefined {
  if (toolUseSinceLastUser(lines)) return undefined;
  const entries = assistantEntries(lines);
  const texts = entries.filter(([text]) => pythonStrip(text) !== "").map(([text]) => text);
  if (texts.length === 0) return undefined;
  const currentNormalized = normalizedLower(texts[texts.length - 1] as string);
  if (currentNormalized === "") return undefined;
  const short = shortFakeWork(currentNormalized);
  if (short !== undefined) return short;
  const textEntries = entries.filter(([text]) => pythonStrip(text) !== "").map(([text, usedTool]) => [normalizedLower(text), usedTool] as const);
  const previous = textEntries[textEntries.length - 2];
  if (PLAN_ONLY.test(currentNormalized) && textEntries.length >= 2 && previous !== undefined && PLAN_ONLY.test(previous[0]) && !previous[1]) {
    return "plan-zamiast-wykonania";
  }
  const window = textEntries.slice(-REPEAT_WINDOW).map(([text]) => text);
  if (occurrences(window, currentNormalized) >= REPEAT_STOP) return "brak-narzedzia-regulka";
  return undefined;
}

/**
 * Prawda, gdy tekst w turze z narzędziem nie jest ani push-notyfikacją, ani raportem końcowym,
 * lecz narracją.
 */
function inTurnNoise(lines: readonly JsonObject[], text: string): boolean {
  if (text === "" || pythonStrip(text) === "") return false;
  if (!toolUseSinceLastUser(lines)) return false;
  const normalized = normalizeText(text);
  if (FINAL_RESULT_MARKER.test(normalized)) return false;
  if (PUSH_UNFORESEEN_MARKER.test(normalized) && normalized.includes("?") && !PLANNING_DETAIL_MARKER.test(normalized)) return false;
  return NARRATION.test(stripQuotes(normalized));
}

function isDeveloperSession(event: PyDict, deps: StopAgentDeps): boolean {
  const role = event["session_role"];
  if (typeof role === "string" && role !== "") return pythonStrip(role).toLowerCase() === "operator";
  const account = sessionAccount(deps);
  return account !== null && account !== "" && developerAccounts(deps.roleFile, false).has(account);
}

function isContinuousWork(event: PyDict, deps: StopAgentDeps): boolean {
  if (pyTruthy(event["continuous_work_mode"]) || pyTruthy(event["stop_hook_active"])) return true;
  return CONTINUOUS_ON.has(pythonStrip(readGroup(WORK_CONTINUOUS, deps.env).CONTINUOUS ?? "").toLowerCase());
}

/**
 * Ocena pozorowanej pracy z pól zdarzenia (`turn_tool_calls`, `recent_assistant_messages`) przy
 * braku transkryptu.
 */
function fakeWorkFromEvent(event: PyDict, text: string): string | undefined {
  const calls = event["turn_tool_calls"];
  if (pythonInt(pyTruthy(calls) ? (calls as PyValue) : 0) > 0) return undefined;
  const currentNormalized = normalizedLower(text);
  if (currentNormalized === "") return undefined;
  const short = shortFakeWork(currentNormalized);
  if (short !== undefined) return short;
  const recent = event["recent_assistant_messages"];
  if (Array.isArray(recent)) {
    const window = recent.slice(-REPEAT_WINDOW).map((message) => normalizedLower(pyStr(message)));
    if (occurrences(window, currentNormalized) >= REPEAT_STOP) return "brak-narzedzia-regulka";
  }
  return undefined;
}

function payload(kind: string, vector: string, category: string, text: string, event: PyDict, deps: StopAgentDeps): HookOutput {
  return deps.control.withhold(withholdEvent(event), MESSAGE_KEYS[kind] as string, "compliance_agent.extra." + kind, {
    vector,
    category: CATEGORY_LABELS[category] ?? category,
    fingerprint: fingerprint(text),
  });
}

/** Zwraca wynik `block` przy trafieniu wektora; działa tylko w sesji deweloperskiej. */
function evaluate(event: PyDict, deps: StopAgentDeps): HookOutput | undefined {
  if (!isDeveloperSession(event, deps)) return undefined;
  const direct = event["last_assistant_message"];
  const path = event["transcript_path"];
  const lines = typeof path === "string" && path !== "" ? readTranscript(path) : [];
  const text = typeof direct === "string" ? direct : lastAssistantText(lines);
  if (text !== "") {
    const hit = stanceVector(text);
    if (hit !== undefined) return payload("stance", hit[0], hit[1], text, event, deps);
  }
  if (text !== "" && lines.length > 0 && inTurnNoise(lines, text)) return payload("noise", "szum-w-turze", "noise", text, event, deps);
  if (isContinuousWork(event, deps)) {
    const vector = lines.length > 0 ? fakeWorkVector(lines) : fakeWorkFromEvent(event, text);
    if (vector !== undefined) return payload("fake_work", vector, "E", text, event, deps);
  }
  return undefined;
}

/** Uruchamia agenta na tekście zdarzenia Stop; błąd agenta daje baner alarmu zamiast blokady. */
function complianceAgentHook(eventText: string, deps: StopAgentDeps): HookRun {
  if (!enabled(COMPLIANCE_AGENT, deps.env)) return passed();
  let result: HookOutput | undefined;
  try {
    const event = parsePythonJson(eventText);
    if (!isPyDict(event)) return passed();
    if (deps.control.sessionFlag(SESSION_FLAG_DIRECTORY, event["session_id"] ?? null)) return passed();
    result = evaluate(event, deps);
  } catch {
    return answered(deps.messages.bannerResult(AGENT_PREFIX + ".fail_open"));
  }
  return result === undefined ? passed() : answered(result);
}

export { COMPLIANCE_AGENT, complianceAgentHook, evaluate as evaluateCompliance, normalizeText as normalizeComplianceText };
