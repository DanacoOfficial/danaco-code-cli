// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Hook `dcc_programs_hook` (grupa RESOURCES) wymaga odczytu skilla programu katalogu Danaco przed
// jego użyciem. Tryb `after` zapisuje w stanie sesji przeczytany program i skill, a tryb `before`
// odmawia uruchomienia programu złożonego i wejścia na maszynę bez skilla. Port
// `programs_hook.py`.

import { closeSync, mkdirSync, openSync, renameSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import type { EnvSource } from "../../../config/index.ts";
import { flockFileLock } from "../../../shared/file-lock.ts";
import { programsPath } from "../host-slots.ts";
import { answered, failed, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookMessages, HookOutput } from "../messages.ts";
import { PYTHON_WORD_CLASS, pythonSplit, pythonStrip } from "../python-format.ts";
import { STATE_ROOT_NAME, hooksStateDirectory, realPath, safeName } from "../state.ts";
import { pythonDumps } from "../work-mode/python-value.ts";
import type { PyValue } from "../work-mode/python-value.ts";
import {
  NON_SPACE,
  PySet,
  SPACE,
  baseName,
  codePointSlice,
  dirName,
  globDirectory,
  hashKey,
  isDict,
  isDirectory,
  isFile,
  isOsError,
  isValueError,
  joinPaths,
  loadJson,
  pyGet,
  pyIn,
  pyIndex,
  pyIter,
  pySorted,
  pyStr,
  pyTruthy,
  readTextReplacing,
  eventValue,
} from "./python.ts";
import { shlexSplit } from "./shlex.ts";

/** Stała dotyczy: położenie katalogu programów względem korzenia katalogu programów (`DANACO_PROGRAMS_ROOT`). */
const NEXUS_RELATIVE_DIRECTORY = "catalog";

/** Katalog programów lokalny dla hosta; jego brak powoduje użycie kopii w pamięci podręcznej konta. */
function nexusDirectory(env: EnvSource = process.env): string {
  return programsPath(NEXUS_RELATIVE_DIRECTORY, env);
}

/** Stała dotyczy: podkatalog stanu przeczytanych opisów w katalogu stanu hooków. */
const PROGRAMS_STATE_NAME = "przeczytane-opisy";

/** Stała dotyczy: narzędzia zapisu plików sesji. */
const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** Stała dotyczy: narzędzia zapisu serwerów MCP (ostatni człon nazwy narzędzia). */
const MCP_WRITE_TOOLS = new Set(["Write", "Edit", "NotebookEdit", "danaco_write", "danaco_edit", "danaco_notebook_edit"]);

/** Stała dotyczy: przedrostki narzędzi MCP Danaco. */
const MCP_PREFIX = ["mcp__danaco-", "mcp__Danaco__"];

/** Narzędzia MCP, które same czytają opisy i skille (bez przypomnienia o skillu). */
const MCP_WITHOUT_REMINDER = new RegExp(
  `^(mcp__danaco-[${PYTHON_WORD_CLASS}-]+__(danaco_programs_[${PYTHON_WORD_CLASS}]+|danaco_vm_catalog)`
    + `|mcp__Danaco__(SearchPrograms|Programs[${PYTHON_WORD_CLASS}]+|VmCatalog|Danaco[${PYTHON_WORD_CLASS}]+))(?=\\n?$)`,
  "u",
);

/** Stała dotyczy: nazwy powłok rozbieranych rekurencyjnie z opcją `-c`. */
const SHELL_NAMES = new Set(["bash", "sh", "zsh", "dash", "ksh"]);

/** Polecenia, które tylko wypisują ścieżkę albo rodzaj polecenia. */
const NOT_RUNNING = new Set(["type", "which", "whereis", "hash"]);

/** Opakowania i ich opcje z wartością (następne słowo jest wartością, nie programem). */
const WRAPPER_OPTIONS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["sudo", new Set(["-u", "-g", "-h", "-p", "-C", "-r", "-t", "-U", "-D", "-R", "-T", "--user", "--group", "--host",
    "--prompt", "--close-from", "--role", "--type", "--other-user", "--chdir", "--chroot"])],
  ["nice", new Set(["-n", "--adjustment"])],
  ["ionice", new Set(["-c", "-n", "-p", "-P", "-u", "--class", "--classdata"])],
  ["timeout", new Set(["-s", "-k", "--signal", "--kill-after"])],
  ["env", new Set(["-u", "-C", "-S", "--unset", "--chdir", "--split-string"])],
  ["stdbuf", new Set(["-i", "-o", "-e"])],
  ["time", new Set(["-f", "-o", "--format", "--output"])],
  ["exec", new Set(["-a"])],
  ["xargs", new Set(["-I", "-n", "-P", "-L", "-d", "-s", "-E", "-a", "-l"])],
  ["command", new Set<string>()],
  ["builtin", new Set<string>()],
  ["nohup", new Set<string>()],
]);

/** Stała dotyczy: nazwy opakowań. */
const WRAPPERS: ReadonlySet<string> = new Set(WRAPPER_OPTIONS.keys());

/** Słowa kluczowe powłoki pomijane przed nazwą programu. */
const SHELL_WORDS = new Set(["if", "then", "else", "elif", "fi", "do", "done", "while", "until", "for", "in", "case",
  "esac", "!", "{", "}", "[[", "]]", "function", "select"]);

/** Stała dotyczy: przypisanie zmiennej przed poleceniem. */
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Stała dotyczy: czas polecenia `timeout`. */
const DURATION = /^[\p{Nd}.]+[smhd]?(?=\n?$)/u;

/** Stała dotyczy: znaki kończące segment polecenia poza cudzysłowem. */
const SEPARATORS = new Set(["|", ";", "&", "\n", "(", ")"]);

/** Stała dotyczy: początek heredoca ze znacznikiem w grupie drugiej. */
const HEREDOC = new RegExp(`<<-?${SPACE}*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\\1`, "gu");

/** Operacje polecenia stref, które nie wchodzą na maszynę. */
const OPERATIONS_WITHOUT_INPUT = new Set(["", "status", "queue", "pools", "zones", "stan", "kolejka", "strefy", "-h",
  "--help", "help", "pomoc"]);

/** Stała dotyczy: opcje polecenia stref z wartością. */
const OPTIONS_WITH_VALUE = new Set(["--job", "--zadanie"]);

/** Stała dotyczy: polecenia wejścia na maszyny wirtualne. */
const MACHINE_COMMANDS = ["danaco-vm"];

/** Stała dotyczy: największa głębokość rozbioru `bash -c`. */
const MAX_SHELL_DEPTH = 3;

/** Stała dotyczy: ścieżka zapisanego wyniku narzędzia dłuższego niż limit wyniku MCP. */
const SAVED_OUTPUT = new RegExp(`Output has been saved to (/${NON_SPACE}+?\\.txt)`, "u");

/** Stała dotyczy: końcówki nazw narzędzi katalogu maszyn. */
const MACHINE_CATALOG_SUFFIXES = ["__danaco_vm_catalog", "__vm", "__VmCatalog"];

/**
 * Typ dotyczy: zależności hooka bram: komunikaty, środowisko, katalogi i generator nazw plików tymczasowych.
 */
interface GateDeps {
  messages: HookMessages;
  env: EnvSource;
  configurationDirectory: string;
  catalogDirectory: string;
  temporaryName?: () => string;
}

/**
 * Funkcja dotyczy: katalog programów: jawna wartość `DANACO_CATALOG`, istniejący katalog serwera ze slotu
 * `DANACO_HOST_NEXUS_ROOT`, w pozostałych przypadkach kopia w pamięci podręcznej konta
 * (`$XDG_CACHE_HOME/danaco-programs/katalog`).
 */
function programsDirectory(explicit: string | undefined, xdgCacheHome: string | undefined, home: string, env: EnvSource = process.env): string {
  if (explicit) return explicit;
  const server = nexusDirectory(env);
  if (server !== "" && isDirectory(server)) return server;
  return joinPaths(xdgCacheHome || joinPaths(home, ".cache"), "danaco-programs", "katalog");
}

/** Nazwy zaliczane razem z podaną; katalog zna wyłącznie nazwy bieżące. */
function equivalents(name: unknown): unknown[] {
  return [name];
}

/** Funkcja dotyczy: losowa nazwa pliku tymczasowego jak tempfile.mkstemp. */
function randomTemporaryName(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789_";
  return Array.from(randomBytes(8), (byte) => alphabet[byte % alphabet.length]).join("");
}

/** Stan sesji: przeczytane programy, przeczytane skille i narzędzia, o których przypomniano. */
interface ProgramsState {
  przeczytane: PySet;
  skille: PySet;
  reminded: PySet;
}

/** Funkcja dotyczy: katalog stanu przeczytanych opisów. */
function programsStateDirectory(deps: GateDeps): string {
  return joinPaths(hooksStateDirectory(deps.env, deps.configurationDirectory), PROGRAMS_STATE_NAME);
}

/** Funkcja dotyczy: nazwa pliku stanu z identyfikatora jak safe_name Pythona (str() wartości). */
function stateFileName(value: unknown, limit = 120): string {
  return safeName(pyTruthy(value) ? pyStr(value) : "", limit);
}

/** Funkcja dotyczy: plik stanu sesji. */
function sessionFile(deps: GateDeps, session: unknown): string {
  return joinPaths(programsStateDirectory(deps), stateFileName(session) + ".json");
}

function makeDirectories(path: string, mode: number): void {
  if (isDirectory(path)) return;
  const parent = dirName(path);
  if (parent && parent !== path) mkdirSync(parent, { recursive: true });
  try {
    mkdirSync(path, { mode });
  } catch (error) {
    if (!isDirectory(path)) throw error;
  }
}

/** Wykonuje czynność pod wyłączną blokadą `flock` na pliku stanu sesji. */
function withStateLock<T>(deps: GateDeps, session: unknown, action: () => T): T {
  const lockPath = sessionFile(deps, session) + ".lock";
  makeDirectories(dirName(lockPath), 0o700);
  return flockFileLock.exclusive(lockPath, action);
}

/** Odczyt stanu sesji; nieczytelny plik daje stan pusty. */
function loadState(deps: GateDeps, session: unknown): ProgramsState {
  let data: unknown;
  try {
    data = loadJson(sessionFile(deps, session));
  } catch (error) {
    if (!isOsError(error) && !isValueError(error)) throw error;
    data = {};
  }
  if (!isDict(data)) data = {};
  return {
    przeczytane: new PySet(pyIter(pyGet(data, "przeczytane", [])).flatMap(equivalents)),
    skille: new PySet(pyIter(pyGet(data, "skille", [])).flatMap(equivalents)),
    reminded: new PySet(pyIter(pyGet(data, "reminded", []))),
  };
}

/** Funkcja dotyczy: zapis stanu sesji przez plik tymczasowy `.zapis-*` i zamianę nazwy. */
function storeState(deps: GateDeps, session: unknown, state: ProgramsState): void {
  const target = sessionFile(deps, session);
  makeDirectories(dirName(target), 0o700);
  const temporary = joinPaths(dirName(target), ".zapis-" + (deps.temporaryName ?? randomTemporaryName)());
  const descriptor = openSync(temporary, "wx", 0o600);
  try {
    const payload = {
      sesja: session,
      przeczytane: pySorted(state.przeczytane.values()),
      skille: pySorted(state.skille.values()),
      reminded: pySorted(state.reminded.values()),
    };
    writeSync(descriptor, pythonDumps(payload as PyValue, false, false), null, "utf8");
  } finally {
    closeSync(descriptor);
  }
  renameSync(temporary, target);
}

/** Typ dotyczy: rejestr katalogu: skill przypisany do polecenia oraz polecenia ze skillem opcjonalnym i wymaganym. */
interface ProgramsRegistry {
  skille: Map<string, { command: unknown; skill: unknown }>;
  opcjonalne: PySet;
  wymagane: PySet;
}

/** Funkcja dotyczy: odczyt rejestru z plików JSON podkatalogu `registry` katalogu programów. */
function directoryRegistry(catalogDirectory: string): ProgramsRegistry {
  const registry: ProgramsRegistry = { skille: new Map(), opcjonalne: new PySet(), wymagane: new PySet() };
  for (const file of globDirectory(joinPaths(catalogDirectory, "registry"), "*.json")) {
    const data = loadJson(file);
    const tools = pyGet(data, "tools");
    for (const entry of pyIter(pyTruthy(tools) ? tools : [])) {
      const command = pyGet(entry, "command");
      if (!pyTruthy(command)) continue;
      const skill = pyGet(entry, "skill");
      registry.skille.set(hashKey(command), { command, skill: pyTruthy(skill) ? skill : "" });
      if (pyGet(entry, "skill_optional") === true) registry.opcjonalne.add(command);
      if (pyGet(entry, "skill_required") === true) registry.wymagane.add(command);
    }
  }
  return registry;
}

/** Skill polecenia z rejestru albo undefined, gdy polecenia nie ma. */
function registrySkill(registry: ProgramsRegistry, name: unknown): unknown {
  return registry.skille.get(hashKey(name))?.skill;
}

/** Wykaz maszyn z `vms.json` w układzie hooka; pusty słownik, gdy plik jest nieczytelny. */
function directoryMachines(catalogDirectory: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = loadJson(joinPaths(catalogDirectory, "vms.json"));
  } catch (error) {
    if (isOsError(error) || isValueError(error)) return {};
    throw error;
  }
  if (!isDict(data)) return {};
  const machines = pyGet(data, "vms");
  if (!isDict(machines)) return {};
  const groups = pyGet(data, "groups");
  return { ...data, maszyny: machines, polecenie: pyGet(data, "command"), grupy: pyTruthy(groups) ? groups : {} };
}

function withoutHeredocs(text: string): string {
  const kept: string[] = [];
  const markers: string[] = [];
  for (const line of text.split("\n")) {
    if (markers.length > 0) {
      if (pythonStrip(line) === markers[0]) markers.shift();
      continue;
    }
    kept.push(line);
    for (const match of line.matchAll(HEREDOC)) markers.push(match[2] as string);
  }
  return kept.join("\n");
}

/**
 * Funkcja dotyczy: segmenty polecenia powłoki: części potoku i listy oraz treść podstawień `$( … )` i grawisów.
 */
function segments(text: string): string[] {
  const done: string[] = [];
  const buffers: string[][] = [[]];
  const contexts: string[] = ["polecenie"];
  let index = 0;
  while (index < text.length) {
    const character = text[index] as string;
    const context = contexts[contexts.length - 1];
    const buffer = buffers[buffers.length - 1] as string[];
    if (context === "apostrof") {
      buffer.push(character);
      if (character === "'") contexts.pop();
      index++;
      continue;
    }
    if (character === "\\" && index + 1 < text.length) {
      buffer.push(text.slice(index, index + 2));
      index += 2;
      continue;
    }
    if (character === "$" && text.slice(index + 1, index + 2) === "(" && text.slice(index + 2, index + 3) !== "(") {
      buffer.push("X");
      contexts.push("podstawienie");
      buffers.push([]);
      index += 2;
      continue;
    }
    if (character === "`") {
      if (context === "grawis") {
        done.push((buffers.pop() as string[]).join(""));
        contexts.pop();
      } else {
        buffer.push("X");
        contexts.push("grawis");
        buffers.push([]);
      }
      index++;
      continue;
    }
    if (context === "cudzyslow") {
      buffer.push(character);
      if (character === '"') contexts.pop();
      index++;
      continue;
    }
    if (character === ")" && context === "podstawienie") {
      done.push((buffers.pop() as string[]).join(""));
      contexts.pop();
      index++;
      continue;
    }
    if (character === "'") contexts.push("apostrof");
    else if (character === '"') contexts.push("cudzyslow");
    else if (SEPARATORS.has(character)) {
      done.push(buffer.join(""));
      buffers[buffers.length - 1] = [];
      index++;
      continue;
    }
    buffer.push(character);
    index++;
  }
  for (const buffer of [...buffers].reverse()) done.push(buffer.join(""));
  return done.filter((segment) => pythonStrip(segment) !== "");
}

/**
 * Indeks pierwszego słowa po opakowaniu: pomija jego opcje z wartościami, a dla `timeout` czas.
 */
function skipWrapperOptions(name: string, words: string[], start: number): number {
  const options = WRAPPER_OPTIONS.get(name) ?? new Set<string>();
  let durationSkipped = name !== "timeout";
  let index = start;
  while (index < words.length) {
    const word = words[index] as string;
    if (word === "--") return index + 1;
    if (word.startsWith("-") && word.length > 1) {
      const last = Array.from(word).pop() as string;
      const joined = !word.startsWith("--") && Array.from(word).length > 2 && options.has("-" + last);
      index += options.has(word) || joined ? 2 : 1;
      continue;
    }
    if (!durationSkipped && DURATION.test(word)) {
      durationSkipped = true;
      index++;
      continue;
    }
    if (name === "env" && ASSIGNMENT.test(word)) {
      index++;
      continue;
    }
    break;
  }
  return index;
}

/** Funkcja dotyczy: treść skryptu z opcji `-c` powłoki (także w opcjach łączonych); null, gdy jej brak. */
function shellScript(words: string[]): string | null {
  for (const [index, word] of words.entries()) {
    if (word.startsWith("-") && !word.startsWith("--") && word.slice(1).includes("c")) {
      return index + 1 < words.length ? (words[index + 1] as string) : null;
    }
  }
  return null;
}

/** Typ dotyczy: wywołanie programu w poleceniu powłoki: nazwa i argumenty. */
type Invocation = [string, string[]];

/** Funkcja dotyczy: wywołania w poleceniu powłoki: pierwsze słowo każdego segmentu, opakowania i skrypty `-c`. */
function invocations(text: string, depth = 0): Invocation[] {
  const result: Invocation[] = [];
  for (const segment of segments(withoutHeredocs(text))) {
    let words: string[];
    try {
      words = shlexSplit(segment);
    } catch (error) {
      if (!isValueError(error)) throw error;
      words = pythonSplit(segment);
    }
    let index = 0;
    while (index < words.length) {
      const word = words[index] as string;
      if (ASSIGNMENT.test(word) || SHELL_WORDS.has(word)) {
        index++;
        continue;
      }
      const name = baseName(word);
      if (NOT_RUNNING.has(name)) break;
      if (name === "command" && index + 1 < words.length && ["-v", "-V"].includes(words[index + 1] as string)) break;
      if (WRAPPERS.has(name)) {
        result.push([name, []]);
        index = skipWrapperOptions(name, words, index + 1);
        continue;
      }
      result.push([name, words.slice(index + 1)]);
      if (SHELL_NAMES.has(name) && depth < MAX_SHELL_DEPTH) {
        const script = shellScript(words.slice(index + 1));
        if (script) result.push(...invocations(script, depth + 1));
      }
      break;
    }
  }
  return result;
}

/** Funkcja dotyczy: programy wywołane w poleceniu powłoki. */
function commandPrograms(text: string): PySet {
  return new PySet(invocations(text).map(([name]) => name));
}

/** Strefy, na które polecenie wchodzi, i czy któreś wywołanie podaje strefę niedosłownie. */
function machineEntries(text: string, data: Record<string, unknown>): [PySet, boolean] {
  const commands = new PySet(MACHINE_COMMANDS);
  if (pyTruthy(pyGet(data, "polecenie"))) commands.add(data["polecenie"]);
  const machinesValue = pyGet(data, "maszyny");
  const machines = pyTruthy(machinesValue) ? machinesValue : {};
  const wrappers = new Map<string, unknown>();
  for (const [zone, machine] of Object.entries(machines as Record<string, unknown>)) {
    if (isDict(machine) && pyTruthy(pyGet(machine, "wrapper"))) wrappers.set(hashKey(machine["wrapper"]), zone);
  }
  const zones = new PySet();
  let notLiteral = false;
  for (const [name, args] of invocations(text)) {
    if (wrappers.has(hashKey(name))) {
      const operation = args.length > 0 ? (args[0] as string) : "stan";
      if (!OPERATIONS_WITHOUT_INPUT.has(operation)) zones.add(wrappers.get(hashKey(name)));
      continue;
    }
    if (!commands.has(name)) continue;
    let index = 0;
    while (index < args.length && (args[index] as string).startsWith("-")) {
      index += OPTIONS_WITH_VALUE.has(args[index] as string) ? 2 : 1;
    }
    const zone = index < args.length ? (args[index] as string) : "";
    const operation = index + 1 < args.length ? (args[index + 1] as string) : "";
    if (OPERATIONS_WITHOUT_INPUT.has(zone) || OPERATIONS_WITHOUT_INPUT.has(operation)) continue;
    let found = false;
    for (const variant of equivalents(zone)) {
      const groupsValue = pyGet(data, "grupy");
      if (pyIn(variant, machines)) {
        zones.add(variant);
        found = true;
      } else if (pyIn(variant, pyTruthy(groupsValue) ? groupsValue : {})) {
        for (const member of pyIter(pyIndex(data["grupy"], variant))) if (pyIn(member, machines)) zones.add(member);
        found = true;
      }
    }
    if (!found && (zone.includes("$") || zone.includes("`"))) notLiteral = true;
  }
  return [zones, notLiteral];
}

/** Funkcja dotyczy: polecenie z rzeczywistą ścieżką katalogu stanu hooków albo zapis pliku w katalogu stanu. */
function reachesProgramsState(deps: GateDeps, tool: string, input: unknown, text: string): boolean {
  const directory = hooksStateDirectory(deps.env, deps.configurationDirectory);
  const last = tool.includes("__") ? tool.slice(tool.lastIndexOf("__") + 2) : tool;
  if (WRITE_TOOLS.has(tool) || (tool.startsWith("mcp__") && MCP_WRITE_TOOLS.has(last))) {
    const filePath = pyGet(input, "file_path");
    const chosen = pyTruthy(filePath) ? filePath : pyGet(input, "notebook_path");
    const path = pyStr(pyTruthy(chosen) ? chosen : "");
    return path !== "" && realPath(path).startsWith(directory + "/");
  }
  return text.includes(directory) || text.includes(STATE_ROOT_NAME + "/");
}

/** Funkcja dotyczy: wynik hooka z banerami zapamiętanych par komunikatów. */
function emit(messages: HookMessages, output: HookOutput): HookRun {
  return answered(messages.attachOfficial(output));
}

/** Funkcja dotyczy: odmowa PreToolUse z gotowym tekstem. */
function refusal(messages: HookMessages, reason: string): HookRun {
  return emit(messages, {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  });
}

/** Funkcja dotyczy: cichy kontekst dla modelu w PreToolUse (bez banera). */
function contextBefore(messages: HookMessages, reason: string): HookRun {
  return emit(messages, { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: reason } });
}

/** Funkcja dotyczy: lista programów w odwrotnych apostrofach, rozdzielona przecinkami. */
function quotedList(names: unknown[]): string {
  return names.map((name) => "`" + pyStr(name) + "`").join(", ");
}

/** Zalicza skill w stanie sesji. */
function creditSkill(deps: GateDeps, session: unknown, skill: unknown): HookRun {
  withStateLock(deps, session, () => {
    const state = loadState(deps, session);
    state.skille.add(skill);
    storeState(deps, session, state);
  });
  return passed();
}

function savedOutputHasSkill(response: string): boolean {
  const found = SAVED_OUTPUT.exec(response);
  if (!found) return false;
  try {
    return readTextReplacing(found[1] as string).includes("--- SKILL:");
  } catch {
    return false;
  }
}

/** Zalicza skill maszyny po odczycie katalogu maszyn. */
function creditMachineSkill(deps: GateDeps, input: unknown, session: unknown, full: boolean): HookRun {
  const data = directoryMachines(deps.catalogDirectory);
  const machinesValue = pyGet(data, "maszyny");
  const machines = pyTruthy(machinesValue) ? machinesValue : {};
  const pool = pyGet(input, "pool");
  const given = pythonStrip(pyStr(pyTruthy(pool) ? pool : "")).toLowerCase();
  let zone: unknown = given;
  for (const variant of equivalents(given)) {
    const groups = pyGet(data, "grupy");
    if (pyIn(variant, machines) || pyIn(variant, pyTruthy(groups) ? groups : {})) {
      zone = variant;
      break;
    }
  }
  if (!pyIn(zone, machines)) {
    const groups = pyGet(data, "grupy");
    const members = pyGet(pyTruthy(groups) ? groups : {}, zone);
    const first = pyIter(pyTruthy(members) ? members : [])[0];
    if (first !== undefined) zone = first;
  }
  const machineValue = pyGet(machines, zone);
  const machine = pyTruthy(machineValue) ? machineValue : {};
  if (full && pyTruthy(pyGet(machine, "skill"))) return creditSkill(deps, session, pyIndex(machine, "skill"));
  return passed();
}

/** Tryb after: zapis przeczytanego programu i skilla w stanie sesji. */
function modeAfter(deps: GateDeps, event: Record<string, unknown>): HookRun {
  const inputValue = pyGet(event, "tool_input");
  const input = pyTruthy(inputValue) ? inputValue : {};
  const response = pythonDumps(pyGet(event, "tool_response") as PyValue, false, false);
  const session = pyGet(event, "session_id", "");
  const full = pyGet(input, "include_skill", pyGet(input, "full", true)) !== false
    && (response.includes("--- SKILL:") || savedOutputHasSkill(response));
  const toolName = pyStr(pyGet(event, "tool_name", ""));
  if (MACHINE_CATALOG_SUFFIXES.some((suffix) => toolName.endsWith(suffix))) {
    return creditMachineSkill(deps, input, session, full);
  }
  const nameValue = pyGet(input, "name");
  const name = pythonStrip(pyStr(pyTruthy(nameValue) ? nameValue : ""));
  const registry = directoryRegistry(deps.catalogDirectory);
  if (!name || codePointSlice(response, 0, 200).includes("Nie znam")) return passed();
  if (!registry.skille.has(hashKey(name))) {
    const skillFile = ["skills", "skille"].some((folder) => equivalents(name).some((variant) =>
      isFile(joinPaths(deps.catalogDirectory, folder, variant as string, "SKILL.md"))));
    if (full && skillFile) return creditSkill(deps, session, name);
    return passed();
  }
  const skill = registrySkill(registry, name);
  return withStateLock(deps, session, () => {
    const state = loadState(deps, session);
    if (full) {
      if (pyTruthy(skill)) state.skille.add(skill);
    } else if (pyTruthy(skill) && !state.skille.has(skill)) {
      if (registry.wymagane.has(name)) {
        const text = deps.messages.notice("programs_hook.not_credited", { program: name, skill: pyStr(skill) }, false);
        return emit(deps.messages, { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: text } });
      }
      return passed();
    }
    state.przeczytane.add(name);
    storeState(deps, session, state);
    return passed();
  });
}

/** Funkcja dotyczy: pierwsze użycie narzędzia MCP Danaco w sesji: cichy kontekst z zaleceniem odczytu skilla. */
function mcpReminder(deps: GateDeps, tool: string, session: string): HookRun {
  if (MCP_WITHOUT_REMINDER.test(tool)) return passed();
  const short = tool.split("__").pop() as string;
  const fresh = withStateLock(deps, session, () => {
    const state = loadState(deps, session);
    if (state.reminded.has(tool)) return false;
    state.reminded.add(tool);
    storeState(deps, session, state);
    return true;
  });
  if (!fresh) return passed();
  return contextBefore(deps.messages, deps.messages.notice("programs_hook.tool_recommended", { tool: short }, false));
}

/**
 * Funkcja dotyczy: pierwsze użycie programów ze skillem opcjonalnym: cichy kontekst z zaleceniem odczytu skilla.
 */
function basicReminder(deps: GateDeps, names: unknown[], session: string): HookRun {
  const fresh = withStateLock(deps, session, () => {
    const state = loadState(deps, session);
    const unseen = names.filter((name) => !state.reminded.has(name) && !state.przeczytane.has(name));
    if (unseen.length === 0) return unseen;
    for (const name of unseen) state.reminded.add(name);
    storeState(deps, session, state);
    return unseen;
  });
  if (fresh.length === 0) return passed();
  const text = deps.messages.notice("programs_hook.skill_recommended", { programs: quotedList(fresh) }, false);
  return contextBefore(deps.messages, text);
}

/** Odmowa wejścia na maszynę bez skilla maszyny (z banerem); null, gdy wejście jest dozwolone. */
function machineSkillRequirement(deps: GateDeps, text: string, readSkills: PySet): HookRun | null {
  const data = directoryMachines(deps.catalogDirectory);
  if (Object.keys(data).length === 0) return null;
  const [zones, notLiteral] = machineEntries(text, data);
  const machines = data["maszyny"] as Record<string, unknown>;
  const machineOf = (zone: unknown): unknown => pyIndex(machines, zone);
  const missing = pySorted(zones.values().filter((zone) =>
    pyTruthy(pyGet(machineOf(zone), "skill")) && !readSkills.has(pyIndex(machineOf(zone), "skill"))));
  if (missing.length > 0) {
    const bySkill = new Map<string, { skill: unknown; zones: unknown[] }>();
    for (const zone of missing) {
      const skill = pyIndex(machineOf(zone), "skill");
      const key = hashKey(skill);
      if (!bySkill.has(key)) bySkill.set(key, { skill, zones: [] });
      bySkill.get(key)?.zones.push(zone);
    }
    const parts = [...bySkill.values()].map(({ skill, zones: names }) => deps.messages.notice("programs_hook.machine_first", {
      pools: names.map((name) => pyStr(name)).join(", "),
      pool: pyStr(names[0]),
      skill: pyStr(skill),
      system: pyStr(pyGet(machineOf(names[0]), "system", "")),
    }));
    return refusal(deps.messages, parts.join("\n\n"));
  }
  if (notLiteral) return refusal(deps.messages, deps.messages.notice("programs_hook.literal_pool"));
  return null;
}

/** Funkcja dotyczy: tryb before: ochrona stanu, przypomnienia i odmowy uruchomienia bez skilla. */
function modeBefore(deps: GateDeps, event: Record<string, unknown>): HookRun {
  const tool = pyStr(pyGet(event, "tool_name", ""));
  const inputValue = pyGet(event, "tool_input");
  const input = pyTruthy(inputValue) ? inputValue : {};
  const session = pyStr(pyGet(event, "session_id", ""));
  const commandValue = pyGet(input, "command");
  const chosen = pyTruthy(commandValue) ? commandValue : "";
  const text = typeof chosen === "string" ? chosen : "";
  if (reachesProgramsState(deps, tool, input, text)) {
    return refusal(deps.messages, deps.messages.notice("programs_hook.state_protected"));
  }
  if (MCP_PREFIX.some((prefix) => tool.startsWith(prefix)) && !pythonStrip(text)) return mcpReminder(deps, tool, session);
  if (!pythonStrip(text)) return passed();
  const registry = directoryRegistry(deps.catalogDirectory);
  if (registry.skille.size === 0) return passed();
  const state = loadState(deps, session);
  const used = commandPrograms(text);
  const missing = pySorted(used.intersection(registry.wymagane).difference(state.przeczytane).values());
  if (missing.length > 0) {
    const withSkill = missing.filter((name) => {
      const skill = registrySkill(registry, name);
      return pyTruthy(skill) && !state.skille.has(skill);
    });
    const withoutSkill = missing.filter((name) => !withSkill.includes(name));
    const parts: string[] = [];
    if (withSkill.length > 0) {
      parts.push(deps.messages.notice("programs_hook.skill_required", { programs: quotedList(withSkill) }, false));
    }
    if (withoutSkill.length > 0) {
      parts.push(deps.messages.notice("programs_hook.description_required", { programs: quotedList(withoutSkill) }, false));
    }
    return refusal(deps.messages, parts.join("\n\n"));
  }
  const machineResult = machineSkillRequirement(deps, text, state.skille);
  if (machineResult !== null) return machineResult;
  const basic = pySorted(used.intersection(registry.opcjonalne).difference(state.przeczytane).values());
  return basic.length > 0 ? basicReminder(deps, basic, session) : passed();
}

/**
 * Uruchamia hook programów w trybie `after` (także `post`, `po`) albo `before` (także `pre`,
 * `przed`). Zdarzenie jest tekstem JSON albo wartością już odczytaną. Usterka daje komunikat
 * błędu.
 */
function programsHook(mode: string, event: unknown, deps: GateDeps): HookRun {
  deps.messages.clearPairs();
  try {
    const value = eventValue(event);
    if (!isDict(value)) return passed();
    if (["after", "post", "po"].includes(mode)) return modeAfter(deps, value);
    if (["before", "pre", "przed"].includes(mode)) return modeBefore(deps, value);
    return passed();
  } catch (error) {
    return failed(deps.messages, "programs_hook.hook_error", error);
  }
}

export {
  nexusDirectory,
  PROGRAMS_STATE_NAME,
  WRAPPERS,
  ASSIGNMENT,
  programsDirectory,
  programsStateDirectory,
  stateFileName,
  makeDirectories,
  randomTemporaryName,
  directoryRegistry,
  directoryMachines,
  withoutHeredocs,
  segments,
  invocations,
  commandPrograms,
  machineEntries,
  programsHook,
};
export type { GateDeps, ProgramsRegistry, Invocation };
