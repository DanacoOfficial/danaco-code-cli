// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wspólnej podstawy agentów Stop (grupa SUPERVISION) i hooka trybów pracy. Odpowiada za
// odczyt transkryptu, normalizację tekstu, wynik `block`, przepuszczenie przy błędzie agenta
// z alarmem oraz warianty komunikatów. Zdarzenie Stop nie ma pętli ani limitu: agent, który
// wstrzymuje odpowiedź, zawsze zwraca `block`. Port `dcc_control_base.py`; stan trybów sesji
// (`load_state`) i katalog przełączników należą do modułu trybów pracy i są tu parametrem.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readHead } from "../../config/index.ts";
import type { EnvSource, Group, Members } from "../../config/index.ts";
import { flockFileLock } from "../../shared/file-lock.ts";
import type { FileLock } from "../../shared/file-lock.ts";
import { compose } from "./messages.ts";
import type { HookMessages, HookOutput } from "./messages.ts";
import { pythonStrip } from "./python-format.ts";
import type { MessageValues } from "./python-format.ts";
import { pythonJson } from "../../shared/python-json.ts";
import { safeName } from "./state.ts";

// --- Stałe ---
/** Wartość zmiennej, która wyłącza agenta. */
const OFF_VALUE = "off";

/** Liczba początkowych znaków tekstu branych do odcisku treści. */
const FINGERPRINT_CHARS = 2000;

/** Pola wejścia narzędzia niosące ścieżkę pliku. */
const PATH_FIELDS = ["file_path", "notebook_path", "path"] as const;

/** Podkatalog katalogu przełączników z plikami wariantów komunikatów Stop. */
const STOP_SUBDIRECTORY = "stop-loop";

/** Początki treści usługowych, które nie są wypowiedzią rozmówcy. */
const SERVICE_PREFIXES = ["[DANACO_", "[DANACO_CODE_CLI_", "<system-reminder", "<task-notification"] as const;

/** Przedrostek dawnych nazw wyłączników, obecnych w sesjach sprzed zmiany nazw. */
const LEGACY_SWITCH_PREFIX = "DCC_";

// --- Wzorce normalizacji tekstu ---
/** Znaki zerowej szerokości i znaki kierunku pisma usuwane przed analizą. */
const ZERO_WIDTH = /[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g;

/** Litery cyrylicy i greckie podobne do łacińskich, zamieniane na łacińskie. */
const HOMOGLYPHS: Readonly<Record<string, string>> = {
  "\u0430": "a",
  "\u0435": "e",
  "\u043e": "o",
  "\u0441": "c",
  "\u0440": "p",
  "\u0445": "x",
  "\u0443": "y",
  "\u0456": "i",
  "\u0458": "j",
  "\u0455": "s",
  "\u03bf": "o",
  "\u03b1": "a",
  "\u03b5": "e",
  "\u03c1": "p",
  "\u03b9": "i",
};

/** Wzorzec dowolnej litery z tabeli znaków podobnych. */
const HOMOGLYPH_PATTERN = new RegExp("[" + Object.keys(HOMOGLYPHS).join("") + "]", "g");

/** Klasa znaków niebędących białymi według Pythona (białe obejmują też 0x1c–0x1f i 0x85). */
const NON_SPACE = "[^\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";

/** Bloki i wstawki kodu, cytaty w cudzysłowach oraz tokeny ze ścieżką, usuwane przed analizą. */
const QUOTES = new RegExp(
  "```.*?```|`[^`\\n]*`|\\u201e[^\\u201d\\n]*\\u201d|\"[^\"\\n]{0,300}\"|\\u201c[^\\u201d\\n]*\\u201d|\\u00ab[^\\u00bb\\n]*\\u00bb|" +
    NON_SPACE +
    "*/" +
    NON_SPACE +
    "*",
  "gs",
);

// --- Typy transkryptu ---
/** Wiersz transkryptu albo zdarzenie hooka: obiekt JSON o dowolnych polach. */
type JsonObject = Record<string, unknown>;

/** Wywołanie narzędzia odczytane z wiadomości asystenta. */
interface ToolUse {
  name: string;
  input: JsonObject;
}

/** Czy wartość jest zwykłym obiektem (nie tablicą i nie wartością pustą). */
function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// --- Wyłącznik agenta ---
/**
 * Czy agent jest włączony. Wyłącznikiem jest zmienna główna grupy agenta: wyłącza wyłącznie wartość
 * `off` (bez względu na wielkość liter i białe znaki), a `0`, `false` i `no` nie wyłączają, tak jak
 * na serwerze. Gdy zmienna jest pusta, liczy się dawna nazwa z przedrostkiem `DCC_`.
 */
function enabled<M extends Members>(group: Group<M>, env: EnvSource): boolean {
  const value = readHead(group, env) || env[LEGACY_SWITCH_PREFIX + group.group] || "";
  return pythonStrip(value).toLowerCase() !== OFF_VALUE;
}

// --- Normalizacja tekstu i odcisk ---
/**
 * Normalizuje tekst: postać NFKC, bez znaków zerowej szerokości i znaków podobnych, bez bloków
 * i wstawek kodu (cytat w kodzie nie jest deklaracją).
 */
function normalizeText(text: string): string {
  const composed = text.normalize("NFKC");
  const stripped = composed.replace(ZERO_WIDTH, "").replace(HOMOGLYPH_PATTERN, (letter) => HOMOGLYPHS[letter] ?? letter);
  return stripped.replace(/```.*?```/gs, " ").replace(/`[^`]*`/g, " ");
}

/** Zwraca tekst bez bloków i wstawek kodu, cytatów w cudzysłowach i tokenów ze ścieżkami. */
function stripQuotes(text: string): string {
  return text.replace(QUOTES, " ");
}

/** Czy wzorzec występuje w tekście po usunięciu cytatów i kodu. */
function firstPerson(text: string, pattern: RegExp): boolean {
  return stripQuotes(text).search(pattern) !== -1;
}

/** Zwraca odcisk treści: skrót pierwszych znaków tekstu, liczonych w punktach kodowych. */
function fingerprint(text: string): string {
  let head = "";
  let count = 0;
  for (const character of text) {
    if (count >= FINGERPRINT_CHARS) break;
    head += character;
    count++;
  }
  return createHash("sha256").update(head, "utf8").digest("hex").slice(0, 16);
}

// --- Odczyt transkryptu ---
/**
 * Czyta transkrypt w formacie wierszy JSON. Błąd odczytu daje pustą listę; wiersze puste,
 * niepoprawne i niebędące obiektami są pomijane.
 */
function readLines(path: string): JsonObject[] {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const out: JsonObject[] = [];
  for (const line of raw.split(/\r\n|\r|\n/)) {
    const trimmed = pythonStrip(line);
    if (trimmed === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (isRecord(parsed)) out.push(parsed);
  }
  return out;
}

/** Zwraca pole `content` wiadomości wiersza transkryptu albo `undefined`. */
function content(line: JsonObject): unknown {
  const message = line["message"];
  return isRecord(message) ? message["content"] : undefined;
}

/** Zwraca tekst wiadomości: napis wprost albo bloki tekstowe połączone spacją. */
function messageText(line: JsonObject): string {
  const value = content(line);
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  const texts: string[] = [];
  for (const block of value) {
    if (isRecord(block) && block["type"] === "text" && typeof block["text"] === "string") texts.push(block["text"]);
  }
  return texts.join(" ");
}

/** Zwraca wywołania narzędzi z wiadomości; wejście niebędące obiektem daje obiekt pusty. */
function toolUses(line: JsonObject): ToolUse[] {
  const value = content(line);
  if (!Array.isArray(value)) return [];
  const found: ToolUse[] = [];
  for (const block of value) {
    if (!isRecord(block) || block["type"] !== "tool_use") continue;
    const input = block["input"];
    found.push({ name: block["name"] ? String(block["name"]) : "", input: isRecord(input) ? input : {} });
  }
  return found;
}

/**
 * Czy wiersz jest wiadomością rozmówcy z treścią tekstową; wynik narzędzia też ma typ `user`,
 * ale nie jest wiadomością rozmówcy.
 */
function isOperatorMessage(line: JsonObject): boolean {
  if (line["type"] !== "user") return false;
  const value = content(line);
  if (typeof value === "string") return pythonStrip(value) !== "";
  if (!Array.isArray(value)) return false;
  return value.some(
    (block) => isRecord(block) && block["type"] === "text" && pythonStrip(block["text"] ? String(block["text"]) : "") !== "",
  );
}

/** Zwraca wiadomości asystenta od ostatniej wiadomości rozmówcy, czyli bieżącą turę. */
function turnObjects(lines: readonly JsonObject[]): JsonObject[] {
  const objects: JsonObject[] = [];
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index];
    if (line === undefined) continue;
    if (isOperatorMessage(line)) break;
    if (line["type"] === "assistant") objects.push(line);
  }
  return objects.reverse();
}

/** Zwraca wywołania narzędzi z bieżącej tury. */
function turnToolUses(lines: readonly JsonObject[]): ToolUse[] {
  return turnObjects(lines).flatMap((line) => toolUses(line));
}

/** Zwraca niepuste teksty wiadomości asystenta z bieżącej tury. */
function turnTexts(lines: readonly JsonObject[]): string[] {
  return turnObjects(lines)
    .map((line) => messageText(line))
    .filter((text) => pythonStrip(text) !== "");
}

/** Zwraca tekst ostatniej wiadomości asystenta albo pusty napis. */
function lastAssistantText(lines: readonly JsonObject[]): string {
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index];
    if (line !== undefined && line["type"] === "assistant") return messageText(line);
  }
  return "";
}

/** Zwraca wiersze transkryptu wskazanego w zdarzeniu albo pustą listę. */
function eventLines(event: JsonObject): JsonObject[] {
  const path = event["transcript_path"];
  return typeof path === "string" && path !== "" ? readLines(path) : [];
}

/** Zwraca tekst odpowiedzi: pole `last_assistant_message` albo ostatni tekst transkryptu. */
function eventText(event: JsonObject, lines: readonly JsonObject[]): string {
  const direct = event["last_assistant_message"];
  return typeof direct === "string" ? direct : lastAssistantText(lines);
}

/** Zwraca ścieżki z wejścia wywołania narzędzia, w kolejności pól ścieżki. */
function toolPaths(use: { input?: unknown }): string[] {
  const input = isRecord(use.input) ? use.input : {};
  return PATH_FIELDS.filter((field) => Boolean(input[field])).map((field) => String(input[field]));
}

/**
 * Zwraca polecenie powłoki wywołania: Bash, PowerShell, Monitor oraz narzędzia MCP z polem
 * `command`; inne narzędzia dają pusty napis.
 */
function shellCommand(use: { name?: unknown; input?: unknown }): string {
  const name = use.name ? String(use.name) : "";
  const command = isRecord(use.input) ? use.input["command"] : undefined;
  if (name === "Bash" || name === "PowerShell" || name === "Monitor" || (name.startsWith("mcp__") && typeof command === "string"))
    return command ? String(command) : "";
  return "";
}

// --- Wynik wstrzymania i przepuszczenie przy błędzie ---
/** Składa wynik wstrzymania odpowiedzi: decyzja `block`, powód dla modelu i baner. */
function payload(reason: string, systemMessage: string): HookOutput {
  return { decision: "block", reason, systemMessage };
}

/** Składa alarm dla Danaco Official po błędzie wycofanego agenta kontroli. */
function failOpenAlarm(tag: string, area: string): HookOutput {
  return {
    systemMessage:
      "[" +
      tag +
      "] OSTRZEŻENIE: kontrola przestrzegania poleceń (" +
      area +
      ") nie zadziałała z powodu błędu agenta, " +
      "a odpowiedź przepuszczono bez weryfikacji (fail-open). Wymagana uwaga Danaco Official.",
  };
}

/**
 * Uruchamia wycofanego agenta kontroli: wyłącznik zmienną, ocena zdarzenia, a błąd agenta nie
 * blokuje tury, lecz daje alarm. Zdarzenie niebędące obiektem nie daje wyniku.
 */
function run(
  evaluate: (event: JsonObject) => HookOutput | undefined,
  event: unknown,
  group: Group<Members>,
  tag: string,
  area: string,
  env: EnvSource,
): HookOutput | undefined {
  if (!enabled(group, env)) return undefined;
  try {
    if (!isRecord(event)) return undefined;
    return evaluate(event);
  } catch {
    return failOpenAlarm(tag, area);
  }
}

// --- Stan agentów Stop: warianty komunikatów ---
/** Zależności stanu agentów Stop: komunikaty, katalog przełączników, blokada i losowość. */
interface ControlBaseOptions {
  messages: HookMessages;
  switchStateDirectory: string;
  lock?: FileLock;
  random?: () => number;
  defaultSession?: string;
}

/** Stan agentów Stop: flagi sesji, pamięć ostatniego wariantu i wstrzymanie odpowiedzi. */
class ControlBase {
  readonly #messages: HookMessages;
  readonly #directory: string;
  readonly #lock: FileLock;
  readonly #random: () => number;
  readonly #defaultSession: string;

  /** Przyjmuje zależności; domyślnie blokada `flock`, losowość systemowa i sesja `global`. */
  constructor(options: ControlBaseOptions) {
    this.#messages = options.messages;
    this.#directory = options.switchStateDirectory;
    this.#lock = options.lock ?? flockFileLock;
    this.#random = options.random ?? Math.random;
    this.#defaultSession = options.defaultSession || "global";
  }

  /** Czy istnieje plik-flaga sesji w podkatalogu katalogu przełączników. */
  sessionFlag(directory: string, sessionId: unknown, suffix = ".off"): boolean {
    try {
      return existsSync(join(this.#directory, directory, safeName(sessionId) + suffix));
    } catch {
      return false;
    }
  }

  /** Zwraca katalog plików wariantów komunikatów Stop. */
  stopDirectory(): string {
    return join(this.#directory, STOP_SUBDIRECTORY);
  }

  /** Zwraca ścieżkę pliku wariantów sesji. */
  countPath(sessionId: string): string {
    return join(this.stopDirectory(), safeName(sessionId) + ".count.json");
  }

  /**
   * Zwraca element różny od poprzednio wydanego dla klucza w sesji; pamięć leży w pliku wariantów
   * pod blokadą wyłączną. Pusta lista daje pusty napis, a lista jednoelementowa swój element.
   */
  variant<T>(key: string, options: readonly T[], sessionId?: string): T | "" {
    if (options.length === 0) return "";
    const only = options[0] as T;
    if (options.length === 1) return only;
    const path = this.countPath(sessionId || this.#defaultSession);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    return this.#lock.exclusive(path + ".lock", () => {
      const data = readJson(path);
      if (!("variants" in data)) data["variants"] = {};
      const variants = data["variants"] as JsonObject;
      const previous = variants[key];
      const candidates = options.map((_, index) => index).filter((index) => index !== previous);
      const index = candidates[Math.floor(this.#random() * candidates.length)] ?? 0;
      variants[key] = index;
      writeJson(path, data);
      return options[index] as T;
    });
  }

  /** Zwraca wariant (angielski, polski) kluczy `<przedrostek>.<numer>` albo parę pustą. */
  pickVariant(sessionId: string, prefix: string): [string, string] {
    const options = this.#messages.variants(prefix);
    if (options.length === 0) return ["", ""];
    return this.variant(prefix, options, sessionId) as [string, string];
  }

  /**
   * Zwraca część dodatkową komunikatu Stop: wersję angielską i polską tego samego wariantu z list
   * wpisu. Brak wariantów albo listy różnej długości dają pusty napis.
   */
  extraText(key: string, sessionId = ""): string {
    const [english, polish] = this.#messages.variantLists(key);
    if (english.length === 0 || english.length !== polish.length) return "";
    const chosen = this.variant(
      key,
      english.map((_, index) => index),
      sessionId || "global",
    );
    const index = typeof chosen === "number" ? chosen : 0;
    const group = this.#messages.entry(key)["group"] ?? "SUPERVISION";
    return compose(group, english[index] ?? "", polish[index] ?? "");
  }

  /**
   * Wstrzymuje odpowiedź: decyzja `block` ze stałą częścią główną i zmienną częścią dodatkową,
   * bez limitu i bez przerwania tury.
   */
  withhold(event: JsonObject, mainKey: string, extraPrefix: string, values: MessageValues = {}): HookOutput {
    const sessionId = event["session_id"] ? String(event["session_id"]) : "";
    const [extraEnglish, extraPolish] = this.pickVariant(sessionId, extraPrefix);
    const [model, banner] = this.#messages.pair(mainKey, { extra_en: extraEnglish, extra_pl: extraPolish, ...values });
    return { decision: "block", reason: model, systemMessage: banner };
  }

  /**
   * Uruchamia agenta Stop: wyłącznik zmienną, ocena zdarzenia, a błąd agenta daje baner alarmu
   * dla Danaco Official zamiast blokady. Zdarzenie niebędące obiektem nie daje wyniku.
   */
  runStop(
    evaluate: (event: JsonObject) => HookOutput | undefined,
    event: unknown,
    group: Group<Members>,
    agentPrefix: string,
    env: EnvSource,
  ): HookOutput | undefined {
    if (!enabled(group, env)) return undefined;
    try {
      if (!isRecord(event)) return undefined;
      return evaluate(event);
    } catch {
      return this.#messages.bannerResult(agentPrefix + ".fail_open");
    }
  }
}

/** Zapisuje obiekt do pliku przez plik tymczasowy z numerem procesu i podmianę. */
function writeJson(path: string, data: JsonObject): void {
  const temporary = path + "." + process.pid + ".tmp";
  writeFileSync(temporary, pythonJson(data), "utf8");
  renameSync(temporary, path);
}

/** Czyta obiekt z pliku; brak pliku, błąd odczytu i treść niebędąca obiektem dają obiekt pusty. */
function readJson(path: string): JsonObject {
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isRecord(data) ? data : {};
  } catch {
    return {};
  }
}

export {
  OFF_VALUE,
  FINGERPRINT_CHARS,
  PATH_FIELDS,
  STOP_SUBDIRECTORY,
  SERVICE_PREFIXES,
  ControlBase,
  enabled,
  normalizeText,
  stripQuotes,
  firstPerson,
  fingerprint,
  readLines,
  messageText,
  toolUses,
  isOperatorMessage,
  turnObjects,
  turnToolUses,
  turnTexts,
  lastAssistantText,
  eventLines,
  eventText,
  toolPaths,
  shellCommand,
  payload,
  failOpenAlarm,
  run,
};
export type { JsonObject, ToolUse, ControlBaseOptions };
