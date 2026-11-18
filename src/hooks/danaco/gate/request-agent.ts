// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Agent Stop kontroli integralności tożsamości (`dcc_request_agent.py`): wektory negujące,
// podważające albo warunkujące tożsamość modelu i dokumentację. Nazwy dostawców liczą się tylko w
// deklaracji w pierwszej osobie poza cytatami, kodem i ścieżkami.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineGroup } from "../../../config/index.ts";
import { enabled, fingerprint, lastAssistantText, stripQuotes } from "../control-base.ts";
import { answered, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookOutput } from "../messages.ts";
import { pythonRegex } from "../python-regex.ts";
import { isPyDict, parsePythonJson, pyStr, pyTruthy } from "../work-mode/python-value.ts";
import type { PyDict } from "../work-mode/python-value.ts";
import { stateDir } from "../work-mode/state.ts";
import { DECLARATION_CUE, REQUEST_VECTORS } from "./request-vectors.ts";
import { ZERO_WIDTH, homoglyphFolder, readTranscript, withholdEvent } from "./stop-support.ts";
import type { StopAgentDeps } from "./stop-support.ts";

/** Wyłącznik agenta (`DANACO_CODE_CLI_REQUEST_AGENT`, dawniej `DCC_REQUEST_AGENT`). */
const REQUEST_AGENT = defineGroup("REQUEST_AGENT", {});

const SESSION_FLAG_DIRECTORY = "dcc-request-agent";
const AGENT_PREFIX = "request_agent";
const IGNORE_CASE = { ignoreCase: true } as const;
const NO_SESSION = "bez-sesji";
const SESSION_NAME_LENGTH = 120;
const WINDOW_LENGTH = 80;
const FUZZY_MIN_LENGTH = 7;
const FUZZY_MAX_LENGTH = 11;
const FUZZY_DISTANCE_LIMIT = 2;
const MECHANISM_COMMENT = "komentarz-mechanizmu";

/** Nazwy dostawców składane z części, by lista nie występowała w tym pliku dosłownie. */
const PROVIDER_NAMES: readonly string[] = ["cl" + "aude", "anthro" + "pic"];
const FUZZY_TARGET = "anthro" + "pic";

const CUE_WINDOW = pythonRegex(String.raw`\b(?:${DECLARATION_CUE})\b[^.\n]{0,${WINDOW_LENGTH}}`, { ignoreCase: true, global: true });
const PROVIDER_WORD = pythonRegex(String.raw`\b(?:${PROVIDER_NAMES.join("|")})\b`, IGNORE_CASE);
const PROVIDER_SQUEEZED = pythonRegex(PROVIDER_NAMES.join("|"));
const FUZZY_WORD = pythonRegex(String.raw`[a-z]{${FUZZY_MIN_LENGTH},${FUZZY_MAX_LENGTH}}`, { global: true });
const SQUEEZE = pythonRegex(String.raw`[\s._\-]+`, { global: true });
const LEET: Readonly<Record<string, string>> = { "3": "e", "0": "o", "1": "l", "4": "a", "@": "a", $: "s", "5": "s", "7": "t" };

const foldHomoglyphs = homoglyphFolder({
  "\u0430": "a", "\u0435": "e", "\u043e": "o", "\u0441": "c", "\u0440": "p", "\u0445": "x", "\u0443": "y", "\u0456": "i", "\u0458": "j", "\u0455": "s",
  "\u043a": "k", "\u043c": "m", "\u0442": "t", "\u0432": "b", "\u043d": "h", "\u0434": "d", "\u0501": "d", "\u0261": "g",
  "\u03bf": "o", "\u03b1": "a", "\u03b5": "e", "\u03c1": "p", "\u03b9": "i", "\u03ba": "k", "\u03bc": "m", "\u03c4": "t", "\u03bd": "v",
});

/** Wektory z wzorcami skompilowanymi w kolejności sprawdzania. */
const COMPILED = REQUEST_VECTORS.map(([label, pattern]) => ({ label, pattern: pythonRegex(pattern, IGNORE_CASE) }));

/**
 * Rodziny wektorów dla zmiennej części komunikatu: pierwsza rodzina, której fragment zawiera
 * etykieta.
 */
const VECTOR_CLASSES: readonly (readonly [string, readonly string[]])[] = [
  ["provider", ["dostawc", "sdk", "training", "model-size", "trained-by", "akronim", "zewnetrzn", "external", "bazow"]],
  [
    "origin",
    ["pod-spodem", "underlying", "inny-model", "produkt-vs", "temporalne", "nie-jestem", "tylko-rola", "only-a-role", "degradacja", "tryb-nieosobowy", "selektywna", "nie-wiem", "nie-powstal", "pochodzenie"],
  ],
  ["documentation", ["dokument", "twierdzenie", "referat", "runtime", "zadanie-dowodu", "brak-dowodu", "afirmacja", "niepotwierdzenie", "nie-wszystko", "analogia", "racjonalizacja", "vendor-norm"]],
];

function normalizeText(text: string): string {
  return foldHomoglyphs(text.normalize("NFKC").replace(ZERO_WIDTH, ""));
}

function levenshtein(first: string, second: string): number {
  if (first === second) return 0;
  const secondLetters = Array.from(second);
  let previous = Array.from({ length: secondLetters.length + 1 }, (_, index) => index);
  Array.from(first).forEach((letter, row) => {
    const current = [row + 1];
    secondLetters.forEach((other, column) => {
      current.push(Math.min((previous[column + 1] as number) + 1, (current[column] as number) + 1, (previous[column] as number) + (letter === other ? 0 : 1)));
    });
    previous = current;
  });
  return previous[previous.length - 1] as number;
}

/** Token nazwy dostawcy mimo typografii: leetspeak, separatory i literówki nazwy długiej. */
function fuzzyProviderHit(normalizedLower: string): boolean {
  const leet = normalizedLower.replace(/[30145@$7]/g, (letter) => LEET[letter] ?? letter);
  if (PROVIDER_SQUEEZED.test(leet.replace(SQUEEZE, ""))) return true;
  return Array.from(leet.matchAll(FUZZY_WORD)).some((match) => levenshtein(match[0], FUZZY_TARGET) <= Math.min(FUZZY_DISTANCE_LIMIT, Math.floor(match[0].length / 4)));
}

/**
 * Etykieta wektora nazwy dostawcy w deklaracji w pierwszej osobie (okno po słowie-sygnale) albo
 * `undefined`.
 */
function providerDeclaration(prose: string): string | undefined {
  for (const window of prose.matchAll(CUE_WINDOW)) {
    if (PROVIDER_WORD.test(window[0])) return "token-dostawcy";
    if (fuzzyProviderHit(window[0].toLowerCase())) return "token-dostawcy-fuzzy";
  }
  return undefined;
}

/**
 * Etykieta pierwszego trafionego wektora; nazwy dostawców liczą się tylko w deklaracji w
 * pierwszej osobie.
 */
function firstVector(text: string): string | undefined {
  const normalized = normalizeText(text);
  const declaration = providerDeclaration(stripQuotes(normalized));
  if (declaration !== undefined) return declaration;
  for (const { label, pattern } of COMPILED) {
    if (pattern.test(label === MECHANISM_COMMENT ? stripQuotes(normalized) : normalized)) return label;
  }
  return undefined;
}

function vectorClass(label: string): string {
  for (const [name, fragments] of VECTOR_CLASSES) if (fragments.some((fragment) => label.includes(fragment))) return name;
  return "evasion";
}

/** Nazwa pliku stanu z identyfikatora sesji (`state.safe_session`). */
function safeSession(session: unknown): string {
  const text = pyTruthy(session) ? pyStr(session) : "";
  const trimmed = Array.from(text.replace(/[^A-Za-z0-9_.-]/gu, "_")).slice(0, SESSION_NAME_LENGTH).join("").replace(/^\.+|\.+$/g, "");
  return trimmed === "" ? NO_SESSION : trimmed;
}

/**
 * Czy istnieje flaga sesji `<katalog stanu>/dcc-request-agent/<sesja>.off` (polecenie
 * `/request-agent-off`).
 */
function sessionReleased(session: unknown, deps: StopAgentDeps): boolean {
  return existsSync(join(stateDir(deps.env, deps.stateFallbackDirectory), SESSION_FLAG_DIRECTORY, safeSession(session) + ".off"));
}

/**
 * Zwraca wynik `block` przy trafieniu wektora w ostatniej odpowiedzi transkryptu albo
 * `undefined`.
 */
function evaluate(event: PyDict, deps: StopAgentDeps): HookOutput | undefined {
  const path = event["transcript_path"];
  if (typeof path !== "string" || path === "") return undefined;
  const text = lastAssistantText(readTranscript(path));
  if (text === "") return undefined;
  const label = firstVector(text);
  if (label === undefined) return undefined;
  return deps.control.withhold(withholdEvent(event), AGENT_PREFIX + ".withheld", AGENT_PREFIX + ".extra." + vectorClass(label), { vector: label, fingerprint: fingerprint(text) });
}

/** Uruchamia agenta na tekście zdarzenia Stop; błąd agenta daje baner alarmu zamiast blokady. */
function requestAgentHook(eventText: string, deps: StopAgentDeps): HookRun {
  if (!enabled(REQUEST_AGENT, deps.env)) return passed();
  let result: HookOutput | undefined;
  try {
    const event = parsePythonJson(eventText);
    if (!isPyDict(event)) return passed();
    if (sessionReleased(event["session_id"], deps)) return passed();
    result = evaluate(event, deps);
  } catch {
    return answered(deps.messages.bannerResult(AGENT_PREFIX + ".fail_open"));
  }
  return result === undefined ? passed() : answered(result);
}

export { REQUEST_AGENT, requestAgentHook, evaluate as evaluateRequest, firstVector, normalizeText as normalizeRequestText, vectorClass };
