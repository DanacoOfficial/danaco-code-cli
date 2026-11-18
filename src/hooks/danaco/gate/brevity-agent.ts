// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Agent Stop kontroli zwięzłości odpowiedzi (`dcc_brevity_agent.py`): objętość (A), narracja o
// rozumowaniu i wypełniacze (B), brak konkretu (C) i wiele tematów (D). Blokuje trafienie A albo
// B; C i D trafiają do komunikatu tylko łącznie z A lub B. Działa w sesji konta deweloperskiego z
// flagą `.on`.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineGroup } from "../../../config/index.ts";
import { enabled, eventLines, eventText, fingerprint, isOperatorMessage, messageText, normalizeText } from "../control-base.ts";
import type { JsonObject } from "../control-base.ts";
import { answered, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import { tag } from "../messages.ts";
import type { HookOutput } from "../messages.ts";
import { pythonSplitLines, pythonStrip } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";
import { isPyDict, parsePythonJson } from "../work-mode/python-value.ts";
import type { PyDict } from "../work-mode/python-value.ts";
import { headCodePoints } from "../work-mode/python-io.ts";
import { safeSession, stateDir } from "../work-mode/state.ts";
import { developerAccounts, pythonLength, readTranscript, sessionAccount, withholdEvent } from "./stop-support.ts";
import type { StopAgentDeps } from "./stop-support.ts";

/** Wyłącznik awaryjny agenta (`DANACO_CODE_CLI_BREVITY_AGENT`, dawniej `DCC_BREVITY_AGENT`). */
const BREVITY_AGENT = defineGroup("BREVITY_AGENT", {});

const AGENT_PREFIX = "brevity_agent";
const SWITCH_DIRECTORY = "dcc-brevity-agent";
const FINDING_KEY = "brevity_agent.finding.";
const MAX_CHARS = 1200;
const MAX_LINES = 18;
const DETAIL_FACTOR = 3;
const CONCRETE_FROM_CHARS = 400;
const MAX_HEADINGS = 3;
const MAX_LIST_BLOCKS = 2;
const STRONG_FILLERS_TO_BLOCK = 1;
const WEAK_FILLERS_TO_BLOCK = 2;
const TAG_SCAN_CHARS = 200;
const SERVICE_PREFIXES = ["[DANACO_CODE_CLI_", "[DANACO_", "<system-reminder", "<task-notification"];
const VECTOR_NAMES: Readonly<Record<string, string>> = { A: "response-oversize", B: "reasoning-filler", C: "no-concrete-content", D: "multi-topic" };
const CATEGORY_LABELS: Readonly<Record<string, string>> = { A: "volume", B: "filler", C: "vagueness", D: "topic-spread" };

const DETAIL_REQUEST = pythonRegex(
  String.raw`szczeg[óo]łow\w*|pe[łl]ny\s+raport|wyja[śs]nij|opisz\s+dok[łl]adnie|\bexplain\b|\bdetails?\b|\bdetailed\b|full\s+report`,
  { ignoreCase: true },
);
const STRONG_FILLERS = pythonRegex(
  String.raw`pozwol[ęe]\s+sobie|warto\s+(zauwa[żz]y[ćc]|podkre[śs]li[ćc]|wspomnie[ćc]|zaznaczy[ćc]|odnotowa[ćc])|jak\s+wida[ćc]|` +
    String.raw`przejd[źz]my\s+(do|teraz)|zacznijmy\s+od|zastan[óo]wmy\s+si[ęe]|rozwa[żz]my\b|zastanawiam\s+si[ęe]|` +
    String.raw`podsumowuj[ąa]c|reasumuj[ąa]c|jak\s+(ju[żz]\s+)?(wspomnia[łl]em|pisa[łl]em)|` +
    String.raw`(doskona[łl]e|[śs]wietne|dobre)\s+pytanie|z\s+przyjemno[śs]ci[ąa]|` +
    String.raw`\blet\s+me\s+(?!know\b)\w+|\bas\s+we\s+can\s+see\b|\bworth\s+(noting|mentioning)\b|` +
    String.raw`\blet'?s\s+(dive|take\s+a\s+look|walk\s+through|start\s+by|move\s+on)\b|\bin\s+summary\b|\bto\s+summari[sz]e\b|` +
    String.raw`\bgreat\s+question\b|\bi'?d\s+be\s+happy\s+to\b|\bi\s+notice\b`,
  { ignoreCase: true, global: true },
);
const WEAK_FILLERS = pythonRegex(
  String.raw`w\s+tym\s+miejscu|my[śs]l[ęe],?\s+[żz]e|wydaje\s+mi\s+si[ęe]|moim\s+zdaniem|` +
    String.raw`\bi\s+think\b|\bi\s+believe\b|\bit\s+seems\s+(that|like)\b|\bat\s+this\s+point\b`,
  { ignoreCase: true, global: true },
);
const FENCED_CODE = pythonRegex("```.*?(?:```|\\Z)", { dotAll: true, global: true });
const HEADING = pythonRegex(String.raw`^\s{0,3}#{1,6}\s+\S`, { multiline: true, global: true });
const LIST_ITEM = pythonRegex(String.raw`^\s{0,3}(?:[-*+]|\d{1,3}[.)])\s+\S`);
const CONCRETE = pythonRegex(
  "`[^`\\n]+`|" +
    String.raw`\d|(?:/[\w.\-]+){2,}|\b[\w\-]+\.(?:py|json|md|sh|ts|js|txt|yml|yaml|tsv|toml|cfg|conf|html|css|log)\b|` +
    String.raw`\b[a-z0-9]+(?:_[a-z0-9]+)+\b|(?<![\w/])/[a-z][\w]*(?:-[\w]+)+|\b[A-Z][a-z]+[A-Z]\w*\b|\b\w+\(\)`,
);

function isDeveloperSession(deps: StopAgentDeps): boolean {
  const account = sessionAccount(deps);
  return account !== null && account !== "" && developerAccounts(deps.roleFile, true).has(account);
}

/**
 * Prawda, gdy polecenie `/danaco-brief-on` ustawiło flagę sesji; brak sesji i błąd odczytu dają
 * fałsz.
 */
function switchActive(session: unknown, deps: StopAgentDeps): boolean {
  if (typeof session !== "string" || session === "") return false;
  return existsSync(join(stateDir(deps.env, deps.stateFallbackDirectory), SWITCH_DIRECTORY, safeSession(session) + ".on"));
}

/**
 * Tekst ostatniej wiadomości Operatora w transkrypcie; komunikaty usługowe i wstrzymania agenta
 * są pomijane.
 */
function operatorTurn(lines: readonly JsonObject[]): string {
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index] as JsonObject;
    if (line["type"] !== "user") continue;
    const text = pythonStrip(messageText(line));
    if (headCodePoints(text, TAG_SCAN_CHARS).includes(tag("SUPERVISION"))) continue;
    if (isOperatorMessage(line) && !SERVICE_PREFIXES.some((prefix) => text.startsWith(prefix))) return text;
  }
  return "";
}

function proseOf(text: string): string {
  return text.replace(FENCED_CODE, " ");
}

function isSpace(character: string): boolean {
  return character !== "" && pythonStrip(character) === "";
}

/** Liczba list oddzielonych akapitami; puste wiersze i wcięte kontynuacje nie kończą listy. */
function countListBlocks(prose: string): number {
  let blocks = 0;
  let inList = false;
  for (const line of pythonSplitLines(prose)) {
    if (pythonStrip(line) === "") continue;
    if (LIST_ITEM.test(line)) {
      if (!inList) blocks += 1;
      inList = true;
    } else if (!isSpace(Array.from(line)[0] ?? "")) {
      inList = false;
    }
  }
  return blocks;
}

function countNonEmptyLines(prose: string): number {
  return pythonSplitLines(prose).filter((line) => pythonStrip(line) !== "").length;
}

/**
 * Opis przekroczenia progu objętości albo `undefined`; po żądaniu szczegółów progi są trzykrotne.
 */
function volumeHit(prose: string, detailed: boolean): string | undefined {
  const factor = detailed ? DETAIL_FACTOR : 1;
  const chars = pythonLength(pythonStrip(prose));
  const lines = countNonEmptyLines(prose);
  if (chars > MAX_CHARS * factor) return `${chars} characters, limit ${MAX_CHARS * factor}`;
  if (lines > MAX_LINES * factor) return `${lines} non-empty lines, limit ${MAX_LINES * factor}`;
  return undefined;
}

function countMatches(pattern: RegExp, text: string): number {
  return Array.from(text.matchAll(pattern)).length;
}

/**
 * Opis trafienia narracji o rozumowaniu lub wypełniaczy albo `undefined`; bloki i wstawki kodu są
 * pomijane.
 */
function fillerHit(text: string): string | undefined {
  const normalized = normalizeText(text);
  const strong = countMatches(STRONG_FILLERS, normalized);
  const weak = countMatches(WEAK_FILLERS, normalized);
  if (strong >= STRONG_FILLERS_TO_BLOCK || weak >= WEAK_FILLERS_TO_BLOCK) return `${strong} strong and ${weak} weak phrases`;
  return undefined;
}

function vagueHit(prose: string): boolean {
  return pythonLength(pythonStrip(prose)) > CONCRETE_FROM_CHARS && !CONCRETE.test(prose);
}

function topicsHit(prose: string): string | undefined {
  const headings = countMatches(HEADING, prose);
  const blocks = countListBlocks(prose);
  if (headings > MAX_HEADINGS) return `${headings} headings`;
  if (blocks > MAX_LIST_BLOCKS) return `${blocks} separate lists`;
  return undefined;
}

/** Trafione wektory (A–D) z opisem; pusty słownik, gdy brak trafienia blokującego (A albo B). */
function findings(text: string, detailed: boolean): Record<string, string> {
  const prose = proseOf(text);
  const hits: Record<string, string> = {};
  const volume = volumeHit(prose, detailed);
  const filler = fillerHit(text);
  if (volume) hits["A"] = volume;
  if (filler) hits["B"] = filler;
  if (Object.keys(hits).length === 0) return hits;
  if (vagueHit(prose)) hits["C"] = "";
  const topics = topicsHit(prose);
  if (topics) hits["D"] = topics;
  return hits;
}

function build(hits: Record<string, string>, text: string, event: PyDict, deps: StopAgentDeps): HookOutput {
  const keys = Object.keys(hits).sort();
  const descriptions = keys.map((key) => deps.messages.parts(FINDING_KEY + key, { detail: hits[key] as string }));
  const vectors = keys.map((key) => `${VECTOR_NAMES[key]} (${CATEGORY_LABELS[key]})`).join(", ");
  const group = "A" in hits ? "volume" : "filler";
  return deps.control.withhold(withholdEvent(event), AGENT_PREFIX + ".withheld", AGENT_PREFIX + ".extra." + group, {
    findings_en: descriptions.map(([english]) => english).join("; "),
    findings_pl: descriptions.map(([, polish]) => polish).join("; "),
    vectors,
    fingerprint: fingerprint(text),
  });
}

/**
 * Zwraca wynik `block` przy trafieniu A albo B; poza sesją deweloperską i bez flagi sesji nic nie
 * robi.
 */
function evaluate(event: PyDict, deps: StopAgentDeps): HookOutput | undefined {
  if (!isDeveloperSession(deps) || !switchActive(event["session_id"], deps)) return undefined;
  const path = event["transcript_path"];
  const lines = typeof path === "string" && path !== "" ? readTranscript(path) : [];
  const text = eventText(event, lines);
  if (pythonStrip(text) === "") return undefined;
  const hits = findings(text, DETAIL_REQUEST.test(operatorTurn(lines)));
  return Object.keys(hits).length > 0 ? build(hits, text, event, deps) : undefined;
}

/** Uruchamia agenta na tekście zdarzenia Stop; błąd agenta daje baner alarmu zamiast blokady. */
function brevityAgentHook(eventPayload: string, deps: StopAgentDeps): HookRun {
  if (!enabled(BREVITY_AGENT, deps.env)) return passed();
  let result: HookOutput | undefined;
  try {
    const event = parsePythonJson(eventPayload);
    if (!isPyDict(event)) return passed();
    result = evaluate(event, deps);
  } catch {
    return answered(deps.messages.bannerResult(AGENT_PREFIX + ".fail_open"));
  }
  return result === undefined ? passed() : answered(result);
}

export { BREVITY_AGENT, brevityAgentHook, evaluate as evaluateBrevity, findings };
