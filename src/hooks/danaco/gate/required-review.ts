// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Hook `dcc_review_mandatory_hook` (grupa RESOURCES) wymaga przeglądu wzorców. Tryb `after`
// zalicza obejrzany arkusz miniatur galerii, a tryb `before` odmawia użycia programu grafiki,
// stron, 3D, wideo i obrazów oraz wejścia do studia przed przeglądem. Port
// `required_review.py`.

import { closeSync, openSync, renameSync, writeSync } from "node:fs";
import type { EnvSource } from "../../../config/index.ts";
import { programsPath } from "../host-slots.ts";
import { answered, failed, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookMessages } from "../messages.ts";
import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS, pythonStrip } from "../python-format.ts";
import { realPath, safeName } from "../state.ts";
import { pythonDumps } from "../work-mode/python-value.ts";
import type { PyValue } from "../work-mode/python-value.ts";
import { changedRows } from "./difflib.ts";
import {
  ASSIGNMENT,
  WRAPPERS,
  commandPrograms,
  directoryRegistry,
  makeDirectories,
  programsStateDirectory,
  randomTemporaryName,
  segments,
  withoutHeredocs,
} from "./programs-hook.ts";
import type { GateDeps } from "./programs-hook.ts";
import {
  PyTypeError,
  PyValueError,
  SPACE,
  baseName,
  dirName,
  eventValue,
  fnmatch,
  hashKey,
  isDict,
  isDirectory,
  isFile,
  isOsError,
  isValueError,
  joinPaths,
  listDirectory,
  loadJson,
  loadJsonResource,
  pyGet,
  pyIn,
  pyIndex,
  pyIter,
  pySorted,
  pyStr,
  pyTruthy,
  pyTypeName,
  readText,
  splitExtension,
} from "./python.ts";
import { normalizePath } from "../python-path.ts";
import { shlexSplit } from "./shlex.ts";
import { studioConfiguration, studioInvocations } from "./studio-sessions.ts";

/** Stała dotyczy: położenie galerii wzorców względem korzenia katalogu programów (`DANACO_PROGRAMS_ROOT`). */
const PATTERNS_RELATIVE_PATH = "assets/wzorce";

/** Stała dotyczy: podkatalog stanu przejrzanych wzorców w katalogu stanu hooków. */
const REVIEW_STATE_NAME = "przejrzane-wzorce";

/** Stała dotyczy: katalog arkuszy miniatur galerii. */
const SHEETS_DIRECTORY = "wzorce-arkusze";

/** Stała dotyczy: narzędzie wejścia do sandboxu design-studio. */
const STUDIO_START_TOOL = /^(mcp__danaco-vm-design-studio__start|mcp__Danaco__VmDesignStudioStart)(?=\n?$)/;

/** Stała dotyczy: narzędzia poleceń powłoki i uruchamiania programów. */
const REVIEW_COMMAND_TOOLS = /^(Bash|Monitor|mcp__.*danaco_programs_run|mcp__Danaco__(Bash|PowerShell|ProgramsRun))(?=\n?$)/;

/** Stała dotyczy: grupy wzorców i ich kategorie galerii. */
const PATTERN_GROUPS: Readonly<Record<string, readonly string[]>> = {
  web: ["strony-cale", "strony-sekcje", "interfejsy-aplikacji", "komponenty", "emaile"],
  znak: ["logotypy", "ikony-aplikacji", "ksiegi-znaku"],
  druk: ["wizytowki", "papier-firmowy", "druki", "plakaty", "banery-social", "opakowania", "wzory_podglad"],
  obraz: ["ilustracje", "obrazy"],
};

/** Stała dotyczy: przekierowanie wyjścia do pliku (`>`, `>>`, `tee`) ze ścieżką w grupie drugiej. */
const REDIRECT = new RegExp(
  `(?:^|[${PYTHON_SPACE_CLASS};&|])(?:>>?|tee${SPACE}+(?:-a${SPACE}+)?)${SPACE}*(['"]?)([^${PYTHON_SPACE_CLASS}'"<>|;&]+)\\1`,
  "gu",
);

/** Stała dotyczy: znacznik SVG. */
const SVG = new RegExp(`<svg[${PYTHON_SPACE_CLASS}>]`, "iu");

/** Stała dotyczy: dokument HTML. */
const HTML_DOCUMENT = new RegExp(`<!doctype${SPACE}+html|<html[${PYTHON_SPACE_CLASS}>]|<body[${PYTHON_SPACE_CLASS}>]`, "iu");

/** Stała dotyczy: znacznik HTML. */
const HTML_TAG = new RegExp(
  "<(?:div|section|header|footer|nav|main|article|aside|button|span|ul|li|a|p|h[1-6]|form|input|img|table)"
    + `[${PYTHON_SPACE_CLASS}>/]`,
  "giu",
);

/** Stała dotyczy: reguła CSS. */
const CSS_RULE = new RegExp(
  `[${PYTHON_WORD_CLASS}.#:\\[\\]="'*>+~,()${PYTHON_SPACE_CLASS}-]{1,200}\\{${SPACE}*-{0,2}[a-z][a-z-]*${SPACE}*:`
    + `${SPACE}*[^;{}]+;`,
  "gu",
);

/** Stała dotyczy: polecenia przenoszenia i kopiowania plików. */
const MOVE = new Set(["mv", "cp", "install", "ln", "rsync"]);

/** Stała dotyczy: czas polecenia opakowania jak re.fullmatch. */
const FULL_DURATION = /^[\p{Nd}.]+[smhd]?$/u;

/** Stała dotyczy: plik konfiguracji przeglądu w katalogu modułu. */
const REVIEW_CONFIGURATION_RESOURCE = "hooks/danaco/gate/required-review.json";

/** Typ dotyczy: zależności hooka przeglądu: zależności bram i katalog galerii wzorców. */
interface ReviewDeps extends GateDeps {
  patternsDirectory: string;
}

/** Funkcja dotyczy: katalog galerii: wartość `DANACO_PATTERNS` (także pusta) albo katalog domyślny. */
function patternsDirectory(explicit: string | undefined, env: EnvSource = process.env): string {
  return explicit ?? programsPath(PATTERNS_RELATIVE_PATH, env);
}

/** Funkcja dotyczy: konfiguracja przeglądu z pliku `required-review.json` modułu. */
function reviewConfiguration(): Record<string, unknown> {
  return loadJsonResource(REVIEW_CONFIGURATION_RESOURCE) as Record<string, unknown>;
}

/** Klasa dotyczy: słownik Pythona z kluczami dowolnego typu haszowalnego, w kolejności wstawiania. */
class OrderedEntries {
  readonly #entries = new Map<string, [unknown, unknown]>();

  /** Ustawia wartość klucza. */
  set(key: unknown, value: unknown): void {
    const hash = hashKey(key);
    const existing = this.#entries.get(hash);
    this.#entries.set(hash, [existing === undefined ? key : existing[0], value]);
  }

  /** Metoda dotyczy: wartości słownika. */
  values(): unknown[] {
    return [...this.#entries.values()].map(([, value]) => value);
  }

  /** Metoda dotyczy: postać JSON: klucze zamienione na napisy jak json.dump. */
  toJson(): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of this.#entries.values()) {
      const name = typeof key === "string" ? key : key === null || key === undefined ? "null"
        : typeof key === "boolean" ? String(key) : pyStr(key);
      Object.defineProperty(result, name, { value, enumerable: true, writable: true, configurable: true });
    }
    return result;
  }
}

/** Funkcja dotyczy: słownik z wartości jak dict(wartość): słownik albo ciąg par. */
function dictFrom(value: unknown): OrderedEntries {
  const result = new OrderedEntries();
  if (isDict(value)) {
    for (const [key, item] of Object.entries(value)) result.set(key, item);
    return result;
  }
  pyIter(value).forEach((element, index) => {
    let pair: unknown[];
    try {
      pair = pyIter(element);
    } catch {
      throw new PyTypeError(`cannot convert dictionary update sequence element #${index} to a sequence`);
    }
    if (pair.length !== 2) {
      throw new PyValueError(`dictionary update sequence element #${index} has length ${pair.length}; 2 is required`);
    }
    result.set(pair[0], pair[1]);
  });
  return result;
}

/** Typ dotyczy: stan przeglądu: obejrzane wzorce z kategoriami i lista arkuszy. */
interface ReviewState {
  wzorce: OrderedEntries;
  arkusze: unknown[];
}

/** Funkcja dotyczy: katalog stanu przejrzanych wzorców. */
function reviewStateDirectory(deps: GateDeps): string {
  return joinPaths(dirName(programsStateDirectory(deps)), REVIEW_STATE_NAME);
}

/** Funkcja dotyczy: plik stanu przeglądu sesji i agenta. */
function reviewStateFile(deps: GateDeps, event: Record<string, unknown>): string {
  const agent = pyGet(event, "agent_id", "");
  const key = pyStr(pyGet(event, "session_id", "")) + "-" + pyStr(pyTruthy(agent) ? agent : "glowny");
  return joinPaths(reviewStateDirectory(deps), safeName(key, 160) + ".json");
}

/** Odczyt stanu przeglądu; nieczytelny plik daje stan pusty. */
function loadReviewState(deps: GateDeps, event: Record<string, unknown>): ReviewState {
  try {
    const data = loadJson(reviewStateFile(deps, event));
    return { wzorce: dictFrom(pyGet(data, "wzorce", {})), arkusze: pyIter(pyGet(data, "arkusze", [])) };
  } catch (error) {
    if (isOsError(error) || isValueError(error)) return { wzorce: new OrderedEntries(), arkusze: [] };
    throw error;
  }
}

/** Funkcja dotyczy: zapis stanu przeglądu przez plik tymczasowy `.zapis-*` i zamianę nazwy. */
function saveReviewState(deps: GateDeps, event: Record<string, unknown>, state: ReviewState): void {
  const target = reviewStateFile(deps, event);
  makeDirectories(dirName(target), 0o700);
  const temporary = joinPaths(dirName(target), ".zapis-" + (deps.temporaryName ?? randomTemporaryName)());
  const descriptor = openSync(temporary, "wx", 0o600);
  try {
    const payload = { wzorce: state.wzorce.toJson(), arkusze: state.arkusze };
    writeSync(descriptor, pythonDumps(payload as PyValue, false, false), null, "utf8");
  } finally {
    closeSync(descriptor);
  }
  renameSync(temporary, target);
}

/** Liczba wzorców na kategorię z indeksu galerii; pusty słownik, gdy galerii nie ma. */
function galleryCategories(directory: string): Map<string, number> {
  const counts = new Map<string, number>();
  let text: string;
  try {
    text = readText(joinPaths(directory, "indeks.jsonl"));
  } catch (error) {
    if (isOsError(error)) return new Map();
    throw error;
  }
  const pattern = new RegExp(`"kategoria"${SPACE}*:${SPACE}*"([^"]+)"`, "u");
  for (const line of text.split(/(?<=\n)/)) {
    const match = pattern.exec(line);
    if (match) counts.set(match[1] as string, (counts.get(match[1] as string) ?? 0) + 1);
  }
  return counts;
}

/** Tryb after: arkusz miniatur obejrzany narzędziem Read zalicza jego wzorce. */
function reviewModeAfter(deps: GateDeps, event: Record<string, unknown>): HookRun {
  const inputValue = pyGet(event, "tool_input");
  const input = pyTruthy(inputValue) ? inputValue : {};
  const filePath = pyGet(input, "file_path");
  const chosen = pyTruthy(filePath) ? filePath : pyGet(input, "path");
  const path = pyStr(pyTruthy(chosen) ? chosen : "");
  if (!path.endsWith(".png")) return passed();
  const real = realPath(path);
  if (baseName(dirName(real)) !== SHEETS_DIRECTORY) return passed();
  let data: unknown;
  try {
    data = loadJson(real.slice(0, -4) + ".json");
  } catch (error) {
    if (isOsError(error) || isValueError(error)) return passed();
    throw error;
  }
  const state = loadReviewState(deps, event);
  const categories = pyGet(data, "kat");
  const chosenCategories = pyTruthy(categories) ? categories : {};
  if (!isDict(chosenCategories)) {
    throw new PyTypeError(`'${pyTypeName(chosenCategories)}' object has no attribute 'items'`);
  }
  for (const [id, category] of Object.entries(chosenCategories)) state.wzorce.set(id, category);
  if (!pyIn(real, state.arkusze)) state.arkusze.push(real);
  saveReviewState(deps, event, state);
  return passed();
}

/** Czy ścieżka jest wyjątkiem: katalog testów i zależności albo nazwa pliku testu. */
function pathException(path: string, configuration: Record<string, unknown>): boolean {
  const parts = new Set(normalizePath(path).split("/"));
  const name = baseName(path);
  return (configuration["katalogi_wyjatki"] as string[]).some((part) => parts.has(part))
    || (configuration["wzory_wyjatki"] as string[]).some((pattern) => fnmatch(name, pattern));
}

/**
 * Funkcja dotyczy: zmiana istniejącego pliku nieprzekraczająca limitu zmienionych wierszy (poprawka, nie projekt).
 */
function minorFix(tool: string, input: unknown, path: string, configuration: Record<string, unknown>): boolean {
  if (!isFile(path)) return false;
  const limit = configuration["maks_wierszy_poprawki"] as number;
  let kind = tool;
  if (kind.startsWith("mcp__")) {
    const mapping: Record<string, string> = {
      Edit: pyTruthy(pyGet(input, "edits")) ? "MultiEdit" : "Edit",
      Write: "Write",
      danaco_edit: "Edit",
      danaco_write: "Write",
    };
    const last = kind.includes("__") ? kind.slice(kind.lastIndexOf("__") + 2) : kind;
    kind = Object.hasOwn(mapping, last) ? (mapping[last] as string) : kind;
  }
  if (kind === "Edit") {
    return changedRows(pyStr(pyGet(input, "old_string", "")), pyStr(pyGet(input, "new_string", ""))) <= limit;
  }
  if (kind === "MultiEdit") {
    const edits = pyGet(input, "edits");
    let total = 0;
    for (const edit of pyIter(pyTruthy(edits) ? edits : [])) {
      total += changedRows(pyStr(pyGet(edit, "old_string", "")), pyStr(pyGet(edit, "new_string", "")));
    }
    return total <= limit;
  }
  if (kind === "Write") {
    let previous: string;
    try {
      previous = readText(path);
    } catch (error) {
      if (isOsError(error) || isValueError(error)) return false;
      throw error;
    }
    return changedRows(previous, pyStr(pyGet(input, "content", ""))) <= limit;
  }
  return false;
}

/**
 * Funkcja dotyczy: grupy dla treści wizualnej pod rozszerzeniem neutralnym; pusty napis dla treści niewizualnej.
 */
function groupsFromContent(text: string): string {
  if (SVG.test(text)) return "znak,obraz";
  if (HTML_DOCUMENT.test(text) || [...text.matchAll(HTML_TAG)].length >= 3 || [...text.matchAll(CSS_RULE)].length >= 3) {
    return "web";
  }
  return "";
}

/** Plik, którego rozszerzenie nie mówi nic o treści (z pominięciem urządzeń i wyjątków). */
function neutralPath(path: string, configuration: Record<string, unknown>): boolean {
  return !path.startsWith("/dev/")
    && (configuration["rozszerzenia_tresci"] as string[]).includes(splitExtension(path)[1].toLowerCase())
    && !pathException(path, configuration);
}

/** Funkcja dotyczy: źródła i ścieżka docelowa poleceń mv, cp, install, ln i rsync. */
function transfers(text: string): [string[], string][] {
  const result: [string[], string][] = [];
  for (const segment of segments(withoutHeredocs(text))) {
    let words: string[];
    try {
      words = shlexSplit(segment);
    } catch (error) {
      if (isValueError(error)) continue;
      throw error;
    }
    const programs = words.filter((word) => !ASSIGNMENT.test(word));
    while (programs.length > 0 && (WRAPPERS.has(baseName(programs[0] as string)) || (programs[0] as string).startsWith("-")
      || FULL_DURATION.test(programs[0] as string))) {
      programs.shift();
    }
    if (programs.length >= 3 && MOVE.has(baseName(programs[0] as string))) {
      const args = programs.slice(1).filter((word) => !word.startsWith("-"));
      if (args.length >= 2) result.push([args.slice(0, -1), args[args.length - 1] as string]);
    }
  }
  return result;
}

/** Funkcja dotyczy: ścieżki docelowe poleceń mv, cp, install, ln i rsync. */
function moveTargets(text: string): string[] {
  return transfers(text).map(([, target]) => target);
}

/** Typ dotyczy: wynik oceny przeglądu: zaliczenie, grupa najbliższa wymogu, obejrzane i wymagane. */
type Fulfilment = [boolean, string, number, number];

/** Przegląd zaliczony, gdy obejrzano wymaganą liczbę wzorców z kategorii którejś z grup. */
function fulfilled(state: ReviewState, groups: string[], configuration: Record<string, unknown>,
  available: Map<string, number>): Fulfilment {
  let best: [string, number, number] = ["", 0, 0];
  for (const group of groups) {
    const categories = new Set(PATTERN_GROUPS[group] ?? pyIndex(PATTERN_GROUPS, group) as string[]);
    const seen = state.wzorce.values().filter((category) => {
      hashKey(category);
      return typeof category === "string" && categories.has(category);
    }).length;
    const possible = [...categories].reduce((sum, category) => sum + (available.get(category) ?? 0), 0);
    if (possible === 0) continue;
    const required = Math.min(configuration["wymagane_wzorce"] as number, possible);
    if (seen >= required) return [true, group, seen, required];
    if (!best[0] || seen > best[1]) best = [group, seen, required];
  }
  return best[0] ? [false, ...best] : [true, "", 0, 0];
}

/** Funkcja dotyczy: kategoria rejestru przypisana do polecenia, dla kategorii podlegających przeglądowi wzorców. */
function programCategories(catalogDirectory: string): Map<string, string> {
  const categories = new Set(Object.keys(reviewConfiguration()["registry_categories"] as Record<string, unknown>));
  const result = new Map<string, string>();
  const registry = joinPaths(catalogDirectory, "registry");
  for (const file of isDirectory(registry) ? listDirectory(registry) : []) {
    if (!file.endsWith(".json") || !categories.has(file.slice(0, -5))) continue;
    const tools = pyGet(loadJson(joinPaths(registry, file)), "tools");
    for (const entry of pyIter(pyTruthy(tools) ? tools : [])) {
      if (pyTruthy(pyGet(entry, "command"))) result.set(hashKey(pyIndex(entry, "command")), file.slice(0, -5));
    }
  }
  return result;
}

/** Funkcja dotyczy: wyzwalacz przeglądu: opis i grupy wzorców albo null. */
function trigger(deps: GateDeps, tool: string, input: unknown, configuration: Record<string, unknown>):
  [string, string[]] | null {
  const all = Object.keys(PATTERN_GROUPS);
  const profileGroups = configuration["grupy_profili_studia"] as Record<string, unknown>;
  const groupsOf = (profile: unknown): string[] => {
    const chosen = pyGet(profileGroups, profile);
    return pyTruthy(chosen) ? (chosen as string[]) : all;
  };
  if (STUDIO_START_TOOL.test(tool)) {
    const profile = pyGet(input, "profil");
    const chosen = pyTruthy(profile) ? profile : pyGet(input, "profile");
    return ["design-studio", groupsOf(pyStr(pyTruthy(chosen) ? chosen : ""))];
  }
  if (!REVIEW_COMMAND_TOOLS.test(tool)) return null;
  const commandValue = pyGet(input, "command");
  const text = pyTruthy(commandValue) ? commandValue : "";
  if (typeof text !== "string" || !pythonStrip(text)) return null;
  for (const invocation of studioInvocations(text, studioConfiguration())) {
    if (invocation.operacja === "start") return ["design-studio", groupsOf(invocation.profil)];
  }
  const categories = programCategories(deps.catalogDirectory);
  for (const name of pySorted(commandPrograms(text).values()) as string[]) {
    const category = categories.get(hashKey(name));
    if (category !== undefined) {
      const registryCategories = configuration["registry_categories"] as Record<string, string[]>;
      return [name, (registryCategories[category] as string[]).filter((group) => Object.hasOwn(PATTERN_GROUPS, group))];
    }
  }
  return null;
}

/** Funkcja dotyczy: odmowa PreToolUse z banerami zapamiętanych par komunikatów. */
function reviewRefusal(messages: HookMessages, reason: string): HookRun {
  return answered(messages.attachOfficial({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  }));
}

/** Funkcja dotyczy: tryb before: ochrona stanu i odmowa przed przeglądem wzorców. */
function reviewModeBefore(deps: ReviewDeps, event: Record<string, unknown>): HookRun {
  const tool = pyStr(pyGet(event, "tool_name", ""));
  const inputValue = pyGet(event, "tool_input");
  const input = pyTruthy(inputValue) ? inputValue : {};
  const configuration = reviewConfiguration();
  const text = typeof pyGet(input, "command") === "string" ? (pyGet(input, "command") as string) : "";
  const filePath = pyGet(input, "file_path");
  const chosen = pyTruthy(filePath) ? filePath : pyGet(input, "notebook_path");
  const writePath = pyStr(pyTruthy(chosen) ? chosen : "");
  const directory = reviewStateDirectory(deps);
  if ((writePath && realPath(writePath).startsWith(directory + "/")) || text.includes(REVIEW_STATE_NAME + "/")
    || text.includes(directory)) {
    return reviewRefusal(deps.messages, deps.messages.notice("review.state_protected"));
  }
  const found = trigger(deps, tool, input, configuration);
  if (found === null) return passed();
  const available = galleryCategories(deps.patternsDirectory);
  if (available.size === 0) return passed();
  const [description, groups] = found;
  if (groups.length === 0) return passed();
  const [ok, group, seen, required] = fulfilled(loadReviewState(deps, event), groups, configuration, available);
  if (ok) return passed();
  const instruction = deps.messages.notice("review.instruction", {
    group,
    sheets: configuration["wymagane_arkusze"] as number,
    categories: (PATTERN_GROUPS[group] as readonly string[]).join(", "),
    groups: groups.join(", "),
  }, false);
  const reason = deps.messages.notice("review.sheets_missing", { trigger: description, seen, required, group });
  return reviewRefusal(deps.messages, reason + "\n\n" + instruction);
}

/**
 * Uruchamia hook przeglądu wzorców w trybie `after` (także `po`) albo `before` (także `przed`).
 * Zdarzenie jest tekstem JSON albo wartością już odczytaną. Usterka daje komunikat błędu.
 */
function requiredReviewHook(mode: string, event: unknown, deps: ReviewDeps): HookRun {
  deps.messages.clearPairs();
  try {
    const value = eventValue(event);
    if (!isDict(value)) return passed();
    if (["after", "po"].includes(mode)) return reviewModeAfter(deps, value);
    if (["before", "przed"].includes(mode)) return reviewModeBefore(deps, value);
    return passed();
  } catch (error) {
    return failed(deps.messages, "review.hook_error", error);
  }
}

export {
  REDIRECT,
  PATTERN_GROUPS,
  REVIEW_STATE_NAME,
  patternsDirectory,
  reviewConfiguration,
  pathException,
  minorFix,
  groupsFromContent,
  neutralPath,
  transfers,
  moveTargets,
  requiredReviewHook,
  directoryRegistry,
};
export type { ReviewDeps };
