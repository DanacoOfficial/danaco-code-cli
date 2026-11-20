// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/hook-rules-core.
//
// Odpowiedzialność: moduł stanowi wspólną część oceny reguł własnych — definiuje stałe, walidację
// dokumentu reguł, fakty o zdarzeniu oraz dopasowanie reguł do faktów.
//
// Zależności: biblioteka standardowa node:fs, moduł config, typ EnvSource oraz moduły pomocnicze
// work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import { dataHome } from "../../../config/platform.ts";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import type { FileLock } from "../../../shared/file-lock.ts";
import { PyAttributeError, fnmatch, isDict, pyEquals, pyIn, pyStr, pyTruthy, readText } from "../gate/python.ts";
import { PYTHON_SPACE_CLASS, pythonSplit, pythonSplitLines } from "../python-format.ts";
import { joinPath, normalizePath } from "../python-path.ts";
import { PythonRegexError, pythonRegex } from "../python-regex.ts";
import { compose, tagged } from "./notice.ts";
import { PythonFloat, parsePythonJson, pyNumber, pythonDumps, pythonDumpsIndented, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { FloatConversionError, floatOf, route as routeMessage } from "./rules-deps.ts";
import type { RulesDeps } from "./rules-deps.ts";
import { isServerProfile, resolveProfile } from "../../../config/profile.ts";
import { SERVER_PROFILE_DEFAULTS, hostPath, nexusRoot, serverConfigPathOf, serverStatePathOf } from "../guards/host-slots.ts";
import { withoutHeredoc } from "../guards/secrets-guard.ts";
import { commandShell } from "./rules-shell.ts";
import { assignments, commands as parseCommands, expandTarget, gitSubcommand, name as programName, redirects } from "./rules-parse.ts";
import { writeTargets } from "./rules-writes.ts";
import { nativeToolName } from "./tool-equivalents.ts";

type V = PyValue | undefined;

const HOOK_RULES = defineGroup("HOOK_RULES", {
  FILE: { kind: "optional" },
  BUDGET_S: { kind: "optional" },
  SERVER: { kind: "optional" },
  STATE: { kind: "optional" },
  TRUST_STATE: { kind: "optional" },
  TRANSCRIPTS: { kind: "optional" },
});

/**
 * Zależności oceny reguł: komunikaty i środowisko reguł powłoki, zegar, proces, blokada pliku i
 * konta systemu.
 */
interface HookRulesDeps {
  readonly rules: RulesDeps;
  readonly clock: Clock;
  readonly pid: number;
  readonly lock: FileLock;
  readonly scriptsDirectory: string;
  readonly startedAt: number;
  readonly effectiveUid: number;
  readonly userName: (uid: number) => string | null;
}

const FORMAT = 1;
const MAX_RULES = 200;
const MAX_SIZE_B = 256 * 1024;
const MAX_CONTEXT = 2000;
const MAX_FRAGMENT = 160;
const MAX_OUTPUT_RUN = 4096;
const MAX_LOG_B = 5 * 1024 * 1024;
const TIME_MARGIN_S = 3;
const BUDGET_DEFAULT_S = 2.0;
const MAX_LOCKS_STOP = 3;
const HOOK_LIMIT_DEFAULT_S = 10;
const LIMITS_HOOK_S: Readonly<Record<string, number>> = { UserPromptSubmit: 45, PreToolUse: 15, Stop: 15, SessionStart: 10 };
const EVENTS_FALLBACK: readonly string[] = [
  "SessionStart", "Setup", "InstructionsLoaded", "UserPromptSubmit", "UserPromptExpansion", "MessageDisplay", "PreToolUse", "PermissionRequest", "PermissionDenied",
  "PostToolUse", "PostToolUseFailure", "PostToolBatch", "Notification", "SubagentStart", "SubagentStop", "TaskCreated", "TaskCompleted", "Stop", "StopFailure",
  "TeammateIdle", "ConfigChange", "CwdChanged", "DirectoryAdded", "FileChanged", "WorktreeCreate", "WorktreeRemove", "PreCompact", "PostCompact", "PreModelSwitch",
  "PostModelSwitch", "SessionEnd", "Elicitation", "ElicitationResult",
];
const VARIABLES_LABELS: readonly string[] = ["tool", "path", "command", "rule", "account"];
const ACTIONS_ALL: readonly string[] = ["block", "allow", "ask", "add_context", "run", "notify", "log", "set_input"];
const SET_INPUT_ALLOWED: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  Bash: { run_in_background: "boolean" },
  PowerShell: { run_in_background: "boolean" },
};
const POWER: Readonly<Record<string, number>> = { deny: 3, ask: 2 };
const TOOLS_FILE: readonly string[] = ["file_path", "notebook_path", "path"];
const MCP_ADDRESS_FIELDS: readonly string[] = ["url", "uri", "href", "link", "address", "adres", "target_url"];
const UNBLOCKABLE = {
  programs: ["danaco-haslo*", "danaco-password*", "danaco-diagnostic*", "danaco-config-deploy", "danaco-code-cli*", "danaco-zarzadzane-wdroz"],
  texts: ["/auth", "127.0.0.1:9180", "hook-rules.json", "hook-rules.needs.json", "hook-rules/"],
} as const;

const SERVER_RULES_RELATIVE_DIR = "hooks/work-mode";
const KILL_SWITCH_RELATIVE_PATH = "hook-rules/kill-switch.json";
const COUNTERS_RELATIVE_PATH = "hook-rules/counters.json";
const protectedEvent = (tool: string, input: PyDict): PyDict => ({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: input });
/**
 * Zdarzenia chronione; reguły pochodzą z katalogu konfiguracji (serwera w profilu `server`, inaczej
 * produktu), a przełącznik awaryjny i liczniki z katalogu stanu.
 */
function eventsProtected(env: EnvSource): readonly PyDict[] {
  const name = SERVER_PROFILE_DEFAULTS.serverName;
  const rulesDirectory = serverConfigPathOf(name, SERVER_RULES_RELATIVE_DIR, env);
  const killSwitch = serverStatePathOf(name, KILL_SWITCH_RELATIVE_PATH, env);
  const counters = serverStatePathOf(name, COUNTERS_RELATIVE_PATH, env);
  return [
  protectedEvent("Bash", { command: "danaco-diagnostic-release status" }),
  protectedEvent("Bash", { command: "danaco-diagnostic-zainstaluj --pomoc" }),
  protectedEvent("Bash", { command: "danaco-config-deploy --check" }),
  protectedEvent("Bash", { command: "danaco-code-cli restore danaco-official/danaco-official" }),
  protectedEvent("Bash", { command: "danaco-zarzadzane-wdroz --proba" }),
  protectedEvent("Bash", { command: "danaco-haslo sprawdz" }),
  protectedEvent("Bash", { command: "systemctl status danaco-diagnostic" }),
  protectedEvent("Edit", { file_path: `${rulesDirectory}/hook-rules.json` }),
  protectedEvent("Write", { file_path: `${rulesDirectory}/hook-rules.needs.json` }),
  protectedEvent("Write", { file_path: killSwitch }),
  protectedEvent("Bash", { command: `cat ${counters}` }),
  { hook_event_name: "UserPromptSubmit", prompt: "/auth" },
  ];
}

/**
 * Wzór bez rozróżniania wielkości liter zapisany klasami znaków, bo wzorzec ma jeden fragment
 * wrażliwy na wielkość liter.
 */
function anyCase(word: string): string {
  const extra: Record<string, string> = { k: "\\u212a", s: "\\u017f", i: "\\u0131\\u0130" };
  return Array.from(word)
    .map((letter) => (letter.toLowerCase() === letter.toUpperCase() ? letter : `[${letter.toLowerCase()}${letter.toUpperCase()}${extra[letter.toLowerCase()] ?? ""}]`))
    .join("");
}

const SECRET_WORDS = ["token", "secret", "sekret", "password", "passwd", "haslo", "hasło"].map(anyCase).join("|") + "|" + anyCase("api") + "_?" + anyCase("key");
const SECRET_PATTERN = new RegExp(
  "-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|" +
    `(?:${SECRET_WORDS})[${PYTHON_SPACE_CLASS}]*[=:][${PYTHON_SPACE_CLASS}]*[^${PYTHON_SPACE_CLASS}]+`,
  "gu",
);

class ExceededTime extends Error {
  override name = "ExceededTime";
}

class ErrorDocument extends Error {
  override name = "ErrorDocument";
}

/** Błąd wartości odpowiadający ValueError. */
class RuleValueError extends Error {
  override name = "ValueError";
}

const route = (deps: HookRulesDeps, key: string, values: Record<string, string | number> = {}): string => routeMessage(deps.rules, key, values);

function asNumber(value: V): string | number {
  if (value instanceof PythonFloat || (typeof value === "number" && !Number.isInteger(value))) return pyStr(value);
  return typeof value === "number" ? value : pyStr(value);
}

function dictOf(value: V): PyDict {
  return value !== undefined && value !== null && isDict(value) ? (value as PyDict) : {};
}

function listOf(value: V): PyValue[] {
  return Array.isArray(value) ? value : [];
}

function getKey(dict: PyDict, key: string, fallback: PyValue = null): PyValue {
  return Object.hasOwn(dict, key) ? (dict[key] as PyValue) : fallback;
}

function isStr(value: V): value is string {
  return typeof value === "string";
}

function isIntValue(value: V): boolean {
  return typeof value === "boolean" || (typeof value === "number" && Number.isInteger(value));
}

function isRealNumber(value: V): boolean {
  return (typeof value === "number" || value instanceof PythonFloat) && typeof value !== "boolean";
}

/**
 * Wyrażenie pasujące do całego tekstu jak `re.fullmatch`; flagi wpisane na początku wzorca
 * zostają na początku.
 */
function fullMatch(pattern: string, text: string): boolean {
  const flags = /^\(\?[a-zA-Z]+\)/.exec(pattern);
  const head = flags ? flags[0] : "";
  return pythonRegex(`${head}^(?:${pattern.slice(head.length)})\\Z`).test(text);
}

function search(pattern: string, text: string): boolean {
  return pythonRegex(pattern).test(text);
}

function isoTimestamp(moment: number): string {
  const date = new Date(Math.floor(moment) * 1000);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}Z`;
}

function nowSeconds(deps: HookRulesDeps): number {
  return deps.clock.now() / 1000;
}

function nowIso(deps: HookRulesDeps): string {
  return isoTimestamp(nowSeconds(deps));
}

const ISO_FORMAT = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2})(?::(\d{2})(?::(\d{2})(?:[.,](\d{1,6}))?)?)?(Z|[+-]\d{2}(?::?\d{2}(?::?\d{2})?)?)?)?$/;

/** Sekundy epoki z zapisu ISO; zapis bez strefy liczy jako UTC; null, gdy to nie data. */
function fromIso(text: V): number | null {
  if (!isStr(text) || text === "") return null;
  const match = ISO_FORMAT.exec(text.replace("Z", "+00:00"));
  if (!match) return null;
  const [, year, month, day, hour = "0", minute = "0", second = "0", fraction = "", zone] = match;
  const numbers = [Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)] as const;
  if (numbers[1] > 11 || numbers[2] < 1 || numbers[2] > 31 || numbers[3] > 23 || numbers[4] > 59 || numbers[5] > 59) return null;
  const utc = Date.UTC(numbers[0], numbers[1], numbers[2], numbers[3], numbers[4], numbers[5]);
  if (new Date(utc).getUTCDate() !== numbers[2]) return null;
  let offset = 0;
  if (zone !== undefined) {
    const digits = zone.slice(1).replace(/:/g, "");
    offset = (Number(digits.slice(0, 2)) * 3600 + Number(digits.slice(2, 4) || "0") * 60 + Number(digits.slice(4, 6) || "0")) * (zone.startsWith("-") ? -1 : 1);
  }
  return utc / 1000 - offset + Number((fraction + "000000").slice(0, 6)) / 1e6;
}

/**
 * Nazwa serwera reguł: jawna z `DANACO_HOOK_RULES_SERVER`; w profilu `server` nazwa hosta znana z
 * `DANACO_KNOWN_SERVERS`, serwer z katalogu skryptów albo serwer drugi; poza profilem `server` pusty
 * ciąg, czyli brak serwera.
 */
function serverName(deps: HookRulesDeps): string {
  const explicit = readGroup(HOOK_RULES, deps.rules.env).SERVER;
  if (explicit) return explicit;
  if (!isServerProfile({ env: deps.rules.env })) return "";
  const host = deps.rules.hostname.split(".")[0] ?? "";
  if (resolveProfile({ env: deps.rules.env }).knownServers.includes(host)) return host;
  const nexus = nexusRoot(deps.rules.env);
  const onNexus = nexus !== "" && deps.scriptsDirectory.startsWith(nexus + "/");
  if (host === SERVER_PROFILE_DEFAULTS.nexusName || onNexus) return SERVER_PROFILE_DEFAULTS.nexusName;
  return SERVER_PROFILE_DEFAULTS.serverName;
}

function stateDirectory(deps: HookRulesDeps): string {
  return readGroup(HOOK_RULES, deps.rules.env).STATE || serverStatePathOf(serverName(deps), "hook-rules", deps.rules.env);
}

function accountName(deps: HookRulesDeps): string {
  return deps.userName(deps.effectiveUid) ?? `uid-${deps.effectiveUid}`;
}

function modesDirectory(deps: HookRulesDeps): string {
  return deps.scriptsDirectory.slice(0, Math.max(deps.scriptsDirectory.lastIndexOf("/"), 0)) || "/";
}

function rootRepository(deps: HookRulesDeps): string {
  return normalizePath(joinPath(modesDirectory(deps), "../../.."));
}

function rulesFile(deps: HookRulesDeps): string {
  return readGroup(HOOK_RULES, deps.rules.env).FILE || joinPath(modesDirectory(deps), "hook-rules.json");
}

function budgetSeconds(env: EnvSource): number {
  const raw = readGroup(HOOK_RULES, env).BUDGET_S;
  if (!raw) return BUDGET_DEFAULT_S;
  return floatOf(raw);
}

/** Ukrywa sekrety i skraca tekst do `limit` znaków (z wielokropkiem). */
function hide(text: string, limit = MAX_FRAGMENT): string {
  const hidden = text.replaceAll("\n", " ").replace(SECRET_PATTERN, "[ukryto]");
  const characters = Array.from(hidden);
  return characters.length <= limit ? hidden : characters.slice(0, limit - 1).join("") + "…";
}

function eventNames(deps: HookRulesDeps): string[] {
  let lines: string[];
  try {
    lines = pythonSplitLines(readText(joinPath(rootRepository(deps), "danaco-code-cli-config/code-cli/config-validator/indexes/hook-events.tsv"))).slice(1);
  } catch (failure) {
    if (failure instanceof Error && typeof (failure as NodeJS.ErrnoException).code === "string") return [...EVENTS_FALLBACK];
    throw failure;
  }
  const names = lines.filter((line) => /^[A-Za-z]+$/.test(line ? (line.split("\t")[0] as string) : "")).map((line) => line.split("\t")[0] as string);
  return names.length > 0 ? names : [...EVENTS_FALLBACK];
}

function allowedActions(event: string): readonly string[] {
  if (event === "PreToolUse") return ACTIONS_ALL;
  if (event === "PostToolUse" || event === "SubagentStop") return ["add_context", "block", "notify", "log", "run"];
  if (event === "Stop") return ["block", "notify", "log", "run"];
  return ["add_context", "notify", "log", "run"];
}

function hookLimit(event: string): number {
  return Object.hasOwn(LIMITS_HOOK_S, event) ? (LIMITS_HOOK_S[event] as number) : HOOK_LIMIT_DEFAULT_S;
}

function loadSchema(deps: HookRulesDeps): PyDict {
  const schema = parsePythonJson(readText(joinPath(modesDirectory(deps), "hook-rules.schema.json"))) as PyDict;
  setKey(dictOf(schema["$defs"]), "event", { enum: eventNames(deps) });
  return schema;
}

function typeMatches(value: V, type: string): boolean {
  switch (type) {
    case "string":
      return isStr(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return isRealNumber(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return value !== undefined && value !== null && isDict(value);
    default:
      return type === "null" && value === null;
  }
}

function childPath(path: string, key: string | number): string {
  if (typeof key === "number") return `${path}[${key}]`;
  return path ? `${path}.${key}` : String(key);
}

interface SchemaError {
  path: string;
  message: string;
}

/** Błędy wartości względem schematu (podzbiór draft 2020-12 użyty w pliku schematu). */
function validateSchema(deps: HookRulesDeps, value: V, definition: PyDict, root: PyDict, path = ""): SchemaError[] {
  if (Object.hasOwn(definition, "$ref")) {
    let node: PyValue = root;
    for (const part of (definition["$ref"] as string).replace(/^#\//, "").split("/")) node = (node as PyDict)[part] as PyValue;
    return validateSchema(deps, value, node as PyDict, root, path);
  }
  const errors: SchemaError[] = [];
  const fail = (message: string): void => {
    errors.push({ path: path || route(deps, "work_mode.hook_rules.document_root"), message });
  };
  const type = getKey(definition, "type");
  if (type !== null) {
    const types = Array.isArray(type) ? (type as string[]) : [type as string];
    if (!types.some((candidate) => typeMatches(value, candidate))) {
      fail(route(deps, "work_mode.hook_rules.type", { types: types.join(", ") }));
      return errors;
    }
  }
  if (Object.hasOwn(definition, "const") && (!pyEquals(value, definition["const"]) || (typeof value === "boolean") !== (typeof definition["const"] === "boolean"))) {
    fail(route(deps, "work_mode.hook_rules.const", { value: pythonDumps(definition["const"], false, false) }));
  }
  if (Object.hasOwn(definition, "enum") && !pyIn(value, definition["enum"])) {
    const values = listOf(definition["enum"]);
    fail(route(deps, "work_mode.hook_rules.enum", { values: values.slice(0, 12).map((item) => pyStr(item)).join(", ") + (values.length > 12 ? ", …" : "") }));
  }
  if (isStr(value)) {
    const length = Array.from(value).length;
    if (Object.hasOwn(definition, "minLength") && length < pyNumber(definition["minLength"])) fail(route(deps, "work_mode.hook_rules.too_short"));
    if (Object.hasOwn(definition, "maxLength") && length > pyNumber(definition["maxLength"])) fail(route(deps, "work_mode.hook_rules.too_long", { max: asNumber(definition["maxLength"]) }));
    if (Object.hasOwn(definition, "pattern") && !search(definition["pattern"] as string, value)) fail(route(deps, "work_mode.hook_rules.pattern"));
  }
  if (typeMatches(value, "number")) {
    if (Object.hasOwn(definition, "minimum") && pyNumber(value) < pyNumber(definition["minimum"])) fail(route(deps, "work_mode.hook_rules.minimum", { min: asNumber(definition["minimum"]) }));
    if (Object.hasOwn(definition, "maximum") && pyNumber(value) > pyNumber(definition["maximum"])) fail(route(deps, "work_mode.hook_rules.maximum", { max: asNumber(definition["maximum"]) }));
  }
  if (Array.isArray(value)) {
    if (Object.hasOwn(definition, "maxItems") && value.length > pyNumber(definition["maxItems"])) fail(route(deps, "work_mode.hook_rules.max_items", { max: asNumber(definition["maxItems"]) }));
    if (pyTruthy(definition["uniqueItems"]) && new Set(value.map((item) => pythonDumps(item, true, true))).size !== value.length) fail(route(deps, "work_mode.hook_rules.unique"));
    if (Object.hasOwn(definition, "items")) {
      value.forEach((element, index) => errors.push(...validateSchema(deps, element, definition["items"] as PyDict, root, childPath(path, index))));
    }
  }
  if (value !== undefined && value !== null && isDict(value)) {
    const dict = value as PyDict;
    for (const required of listOf(definition["required"]) as string[]) {
      if (!Object.hasOwn(dict, required)) errors.push({ path: childPath(path, required), message: route(deps, "work_mode.hook_rules.required") });
    }
    const properties = dictOf(Object.hasOwn(definition, "properties") ? definition["properties"] : {});
    for (const [key, element] of Object.entries(dict)) {
      if (Object.hasOwn(properties, key)) errors.push(...validateSchema(deps, element, properties[key] as PyDict, root, childPath(path, key)));
      else if (definition["additionalProperties"] === false) errors.push({ path: childPath(path, key), message: route(deps, "work_mode.hook_rules.unknown_field") });
    }
  }
  if (Object.hasOwn(definition, "oneOf")) {
    const branches = listOf(definition["oneOf"]) as PyDict[];
    const results = branches.map((branch) => validateSchema(deps, value, branch, root, path));
    if (results.filter((item) => item.length === 0).length !== 1) {
      const valueType = value !== undefined && value !== null && isDict(value) ? getKey(value as PyDict, "type") : null;
      const matched = results.find((_, index) => {
        const properties = dictOf(getKey(branches[index] as PyDict, "properties", {}));
        const constant = getKey(dictOf(getKey(properties, "type", {})), "const");
        return pyEquals(constant, valueType);
      });
      errors.push(...(matched !== undefined && matched.length > 0 ? matched : [{ path: path || route(deps, "work_mode.hook_rules.document_root"), message: route(deps, "work_mode.hook_rules.one_of") }]));
    }
  }
  for (const sub of listOf(definition["allOf"]) as PyDict[]) {
    if (Object.hasOwn(sub, "if") && validateSchema(deps, value, sub["if"] as PyDict, root, path).length === 0 && Object.hasOwn(sub, "then")) {
      errors.push(...validateSchema(deps, value, sub["then"] as PyDict, root, path));
    }
  }
  return errors;
}

/** Komunikat błędu wyrażenia regularnego albo null. */
function regexProblem(deps: HookRulesDeps, text: V): string | null {
  try {
    pythonRegex(pyStr(text));
  } catch (failure) {
    if (failure instanceof PythonRegexError) return route(deps, "work_mode.hook_rules.regex_invalid", { error: failure.message });
    throw failure;
  }
  return null;
}

function programsManifest(deps: HookRulesDeps): Set<string> {
  const result = new Set<string>();
  // Manifest wdrożeniowy istnieje tylko na serwerze; jego brak (profil samodzielny) daje zbiór pusty.
  const binDirectory = hostPath("nexus", "danaco-services/danaco-code-cli/bin", deps.rules.env);
  try {
    const text = readFileSync(joinPath(rootRepository(deps), "danaco-server-config/deploy/manifest.tsv"), "utf8");
    for (const line of text.split(/(?<=\n)/)) {
      const columns = line.replace(/\n$/, "").split("\t");
      const target = columns[2];
      if (columns.length >= 3 && target !== undefined && (target.startsWith("/usr/local/sbin/") || (binDirectory !== "" && target.startsWith(binDirectory + "/")))) result.add(target);
    }
  } catch (failure) {
    if (!(failure instanceof Error && typeof (failure as NodeJS.ErrnoException).code === "string")) throw failure;
  }
  return result;
}

/**
 * Zdarzenia z hookiem `danaco-work-hook` w polityce zarządzanej serwera i ich najkrótszy limit;
 * null, gdy pliku brak.
 */
function registrations(deps: HookRulesDeps): Record<string, number> | null {
  // Bez nazwy serwera (poza profilem `server`) polityka zarządzana nie istnieje.
  if (serverName(deps) === "") return null;
  const file = joinPath(rootRepository(deps), `danaco-code-cli-config/managed/${serverName(deps)}/managed-settings.json`);
  let hooks: PyValue;
  try {
    const data = parsePythonJson(readText(file));
    if (!isDict(data)) return null;
    hooks = Object.hasOwn(data as PyDict, "hooks") ? ((data as PyDict)["hooks"] as PyValue) : {};
  } catch (failure) {
    const failureName = (failure as Error).name;
    if (failure instanceof Error && (typeof (failure as NodeJS.ErrnoException).code === "string" || ["JSONDecodeError", "ValueError", "UnicodeDecodeError"].includes(failureName))) return null;
    throw failure;
  }
  const result: Record<string, number> = {};
  if (!isDict(hooks)) return result;
  for (const [event, entries] of Object.entries(hooks as PyDict)) {
    for (const entry of listOf(entries)) {
      if (!isDict(entry)) continue;
      for (const hook of listOf(getKey(entry as PyDict, "hooks", []))) {
        if (!isDict(hook) || !pyStr(getKey(hook as PyDict, "command", "")).includes("danaco-work-hook")) continue;
        const timeout = getKey(hook as PyDict, "timeout");
        const limit = isIntValue(timeout) ? Number(timeout) : HOOK_LIMIT_DEFAULT_S;
        result[event] = Math.min(Object.hasOwn(result, event) ? (result[event] as number) : 10 ** 6, limit);
      }
    }
  }
  return result;
}

function checkPattern(deps: HookRulesDeps, pattern: PyDict): [string, string][] {
  const errors: [string, string][] = [];
  const type = getKey(pattern, "type");
  const values = pyTruthy(pattern["values"]) ? listOf(pattern["values"]) : [];
  if (["program", "program_subcommand", "redirect_to", "target_path", "mcp_url"].includes(pyStr(type)) && values.length === 0) {
    errors.push(["pattern.values", route(deps, "work_mode.hook_rules.values_required", { type: pyStr(type) })]);
  }
  if (type === "regex_text" && !pyTruthy(pattern["regex"])) errors.push(["pattern.regex", route(deps, "work_mode.hook_rules.regex_required")]);
  if (type === "input_field") {
    if (!pyTruthy(pattern["field"])) errors.push(["pattern.field", route(deps, "work_mode.hook_rules.field_required")]);
    if (values.length === 0 && !pyTruthy(pattern["regex"])) errors.push(["pattern.values", route(deps, "work_mode.hook_rules.field_values_required")]);
  }
  if (pyTruthy(pattern["regex"])) {
    const problem = regexProblem(deps, pattern["regex"]);
    if (problem) errors.push(["pattern.regex", problem]);
  }
  return errors;
}

function checkSetInput(deps: HookRulesDeps, rule: PyDict, action: PyDict): string[] {
  const settings = action["set"];
  if (!isDict(settings) || Object.keys(settings as PyDict).length === 0) return [route(deps, "work_mode.hook_rules.set_input_required")];
  const errors: string[] = [];
  let tools: string[] = [];
  if (pyTruthy(rule["tool"]) && !regexProblem(deps, rule["tool"])) tools = Object.keys(SET_INPUT_ALLOWED).filter((tool) => fullMatch(pyStr(rule["tool"]), tool));
  if (tools.length === 0) errors.push(route(deps, "work_mode.hook_rules.set_input_tool", { tools: Object.keys(SET_INPUT_ALLOWED).join(", ") }));
  for (const [field, value] of Object.entries(settings as PyDict)) {
    const accepted = tools.some((tool) => Object.hasOwn(SET_INPUT_ALLOWED[tool] as object, field) && typeof value === (SET_INPUT_ALLOWED[tool] as Record<string, string>)[field]);
    if (!accepted) {
      const allowed = Object.entries(SET_INPUT_ALLOWED).flatMap(([tool, fields]) => Object.keys(fields).map((item) => `${tool}.${item}`)).join(", ");
      errors.push(route(deps, "work_mode.hook_rules.set_input_field", { field, allowed }));
    }
  }
  return errors;
}

function checkConditions(deps: HookRulesDeps, conditions: PyDict, field: string): [string, string][] {
  const errors: [string, string][] = [];
  const rows = pyTruthy(conditions["rows"]) ? listOf(conditions["rows"]) : [];
  rows.forEach((row, index) => {
    if (!isDict(row)) return;
    const dict = row as PyDict;
    const operator = getKey(dict, "operator");
    if (operator === "regex") {
      const problem = regexProblem(deps, getKey(dict, "value"));
      if (problem) errors.push([`${field}.rows[${index}].value`, problem]);
    }
    if ((operator === "greater" || operator === "less") && !(isRealNumber(getKey(dict, "value")) || typeof getKey(dict, "value") === "boolean")) {
      errors.push([`${field}.rows[${index}].value`, route(deps, "work_mode.hook_rules.number_required")]);
    }
    if (operator === "in_list" && !Array.isArray(getKey(dict, "value"))) errors.push([`${field}.rows[${index}].value`, route(deps, "work_mode.hook_rules.list_required")]);
  });
  return errors;
}

/** Zawartość wzorca reguły (`values` i `regex`), której dotyczą cele nieblokowalne. */
function protectedValues(rule: PyDict): string[] {
  const pattern = dictOf(rule["pattern"]);
  const values = [...(pyTruthy(pattern["values"]) ? listOf(pattern["values"]) : []).filter(isStr), ...(isStr(pattern["regex"]) ? [pattern["regex"] as string] : [])];
  if (pyTruthy(pattern["negate"])) return [];
  return values.filter((value) => {
    const words = pythonSplit(value);
    const first = words.length > 0 ? (words[0] as string) : value;
    return UNBLOCKABLE.programs.some((item) => fnmatch(first, item)) || UNBLOCKABLE.texts.some((item) => value.includes(item));
  });
}

interface ValidationResult {
  ok: boolean;
  errors: PyDict[];
  warnings: string[];
  protected: { events: number; blocked: number };
}

/** Pełna walidacja dokumentu reguł: schemat, reguły spoza schematu i test zdarzeń chronionych. */
function validate(deps: HookRulesDeps, document: V): ValidationResult {
  const errors: PyDict[] = [];
  const warnings: string[] = [];
  const EVENTS_PROTECTED = eventsProtected(deps.rules.env);
  const schema = loadSchema(deps);
  for (const error of validateSchema(deps, document, schema, schema)) errors.push({ rule: null, path: error.path, message: error.message });
  if (errors.length === 0 && Buffer.byteLength(pythonDumpsIndented(document, 2, false), "utf8") > MAX_SIZE_B) {
    errors.push({ rule: null, path: "rules", message: route(deps, "work_mode.hook_rules.file_too_large", { kb: Math.floor(MAX_SIZE_B / 1024) }) });
  }
  let blocked = 0;
  if (errors.length > 0) return { ok: false, errors, warnings, protected: { events: EVENTS_PROTECTED.length, blocked: 0 } };
  const seen = new Set<string>();
  const registered = registrations(deps);
  const manifest = programsManifest(deps);
  const rulesList = listOf((document as PyDict)["rules"]) as PyDict[];
  rulesList.forEach((rule, index) => {
    const id = rule["id"] as string;
    const path = `rules[${index}]`;
    const add = (field: string, message: string): void => {
      errors.push({ rule: id, path: field ? `${path}.${field}` : path, message });
    };
    if (seen.has(id)) add("id", route(deps, "work_mode.hook_rules.duplicate_id", { id }));
    seen.add(id);
    const event = rule["event"] as string;
    const action = rule["action"] as PyDict;
    const actionType = action["type"] as string;
    if (!allowedActions(event).includes(actionType)) {
      add("action.type", route(deps, "work_mode.hook_rules.action_not_allowed", { action: actionType, event, allowed: allowedActions(event).join(", ") }));
    }
    if (actionType === "set_input") for (const message of checkSetInput(deps, rule, action)) add("action.set", message);
    const labelText = (rule["label"] as string) + (pyTruthy(action["text"]) ? pyStr(action["text"]) : "");
    for (const match of labelText.matchAll(/\{([A-Za-z_]+)\}/g)) {
      const variable = match[1] as string;
      if (!VARIABLES_LABELS.includes(variable)) add("label", route(deps, "work_mode.hook_rules.unknown_variable", { name: variable, allowed: VARIABLES_LABELS.map((item) => `{${item}}`).join(", ") }));
    }
    if (pyTruthy(rule["tool"])) {
      const problem = regexProblem(deps, rule["tool"]);
      if (problem) add("tool", problem);
    }
    if (isDict(rule["pattern"])) for (const [field, message] of checkPattern(deps, rule["pattern"] as PyDict)) add(field, message);
    if (isDict(rule["conditions"])) for (const [field, message] of checkConditions(deps, rule["conditions"] as PyDict, "conditions")) add(field, message);
    (pyTruthy(rule["release"]) ? listOf(rule["release"]) : []).forEach((release, position) => {
      const entry = release as PyDict;
      if (!isDict(entry)) throw new PyAttributeError("object has no attribute 'get'");
      if (entry["type"] === "condition") {
        for (const [field, message] of checkConditions(deps, dictOf(pyTruthy(entry["conditions"]) ? entry["conditions"] : {}), `release[${position}].conditions`)) add(field, message);
      }
      if (entry["type"] === "time" && !(pyTruthy(entry["minutes"]) || pyTruthy(entry["until"]))) add(`release[${position}]`, route(deps, "work_mode.hook_rules.time_release"));
      if (entry["type"] === "time" && pyTruthy(entry["until"]) && fromIso(entry["until"]) === null) add(`release[${position}].until`, route(deps, "work_mode.hook_rules.until_format"));
    });
    const limit = Object.hasOwn(action, "timeout_s") ? (action["timeout_s"] as PyValue) : 5;
    const available = registered !== null && Object.hasOwn(registered, event) ? (registered[event] as number) : hookLimit(event);
    if (pyNumber(limit) > available - TIME_MARGIN_S) {
      add("action.timeout_s", route(deps, "work_mode.hook_rules.timeout", { limit: asNumber(limit), event, margin: TIME_MARGIN_S, available: Math.max(available - TIME_MARGIN_S, 0) }));
    }
    if (actionType === "run" && manifest.size > 0 && !manifest.has(pyStr(getKey(action, "command")))) add("action.command", route(deps, "work_mode.hook_rules.command_not_deployed", { command: pyStr(getKey(action, "command")) }));
    if (actionType === "block" || actionType === "ask") {
      const covered = EVENTS_PROTECTED.filter((protectedItem) => matchesAttempt(deps, rule, protectedItem));
      const values = protectedValues(rule);
      if (covered.length > 0 || values.length > 0) {
        blocked += covered.length;
        add("pattern", covered.length > 0 ? route(deps, "work_mode.hook_rules.protected_events", { count: covered.length, total: EVENTS_PROTECTED.length }) : route(deps, "work_mode.hook_rules.protected_values", { values: values.join(", ") }));
      }
      if (rule["state"] === "enabled") warnings.push(route(deps, "work_mode.hook_rules.enabled_warning", { id }));
    }
    if (rule["state"] !== "disabled" && registered !== null && !Object.hasOwn(registered, event)) {
      warnings.push(route(deps, "work_mode.hook_rules.unregistered_warning", { id, event, server: serverName(deps) }));
    }
  });
  return { ok: errors.length === 0, errors, warnings, protected: { events: EVENTS_PROTECTED.length, blocked } };
}

/** Dane zdarzenia potrzebne regułom, liczone raz na zdarzenie. */
class Facts {
  readonly deps: HookRulesDeps;
  readonly event: PyDict;
  readonly eventName: string;
  readonly tool: string;
  input: PyDict;
  readonly prompt: string;
  readonly cwd: string;
  readonly agent: boolean;
  readonly subagentType: string | null;
  readonly account: string;
  readonly profile: string | null;
  readonly server: string;
  readonly modes: Record<string, boolean> | null;
  readonly session: string;
  #shell: string | null | false = false;
  #commands: ReturnType<typeof parseCommands> | null = null;
  #targets: string[] | null = null;
  #redirects: string[] | null = null;

  constructor(
    deps: HookRulesDeps,
    event: PyDict,
    options: { agent?: boolean | null; sessionAccount?: string | null; profile?: string | null; modes?: Record<string, boolean> | null } = {},
  ) {
    this.deps = deps;
    this.event = event;
    const text = (key: string): string => (pyTruthy(event[key]) ? pyStr(event[key]) : "");
    this.eventName = text("hook_event_name");
    this.tool = text("tool_name");
    this.input = dictOf(event["tool_input"]);
    this.prompt = text("prompt");
    this.cwd = text("cwd");
    const agent = options.agent ?? null;
    this.agent = agent !== null ? agent : pyTruthy(event["agent_id"]) || event["agent"] === "subagent" || deps.rules.env["DANACO_SUBAGENT"] === "1";
    this.subagentType = (pyTruthy(event["agent_type"]) ? pyStr(event["agent_type"]) : text("subagent_type")) || null;
    this.account = options.sessionAccount || text("account") || accountName(deps);
    this.profile = options.profile !== undefined && options.profile !== null ? options.profile : text("place") || deps.rules.env["DANACO_PROFILE"] || null;
    this.server = serverName(deps);
    this.modes = options.modes ?? null;
    this.session = text("session_id");
  }

  get shell(): string | null {
    if (this.#shell === false) this.#shell = this.tool ? commandShell(this.tool, this.input) : null;
    return this.#shell;
  }

  commands(): ReturnType<typeof parseCommands> {
    if (this.#commands === null) this.#commands = this.shell ? parseCommands(this.shell) : [];
    return this.#commands;
  }

  programs(): string[] {
    return this.commands().filter(([rest]) => rest.length > 0).map(([rest]) => programName(rest));
  }

  calls(): string[][] {
    const result: string[][] = [];
    for (const [rest] of this.commands()) {
      if (rest.length === 0) continue;
      if (programName(rest) === "git") result.push(["git", ...gitSubcommand(rest)]);
      else result.push([programName(rest), ...rest.slice(1)]);
    }
    return result;
  }

  redirects(): string[] {
    if (this.#redirects === null) this.#redirects = this.commands().flatMap(([, , words]) => redirects(words).map((item) => expandTarget(item, null, this.deps.rules.env)));
    return this.#redirects;
  }

  paths(): string[] {
    if (this.#targets === null) {
      const targets = TOOLS_FILE.filter((key) => isStr(this.input[key]) && this.input[key] !== "").map((key) => String(pyStr(this.input[key])));
      if (this.shell) targets.push(...writeTargets(this.shell).map((item) => expandTarget(item, null, this.deps.rules.env)));
      this.#targets = targets.map((item) => (this.cwd && !item.startsWith("/") && !item.includes("\x00") ? normalizePath(joinPath(this.cwd, item)) : item));
    }
    return this.#targets;
  }

  addresses(): string[] {
    return this.tool.startsWith("mcp__") ? MCP_ADDRESS_FIELDS.filter((key) => isStr(this.input[key])).map((key) => this.input[key] as string) : [];
  }

  matchingText(): string {
    if (this.shell !== null) return withoutHeredoc(this.shell);
    if (this.prompt) return this.prompt;
    if (Object.keys(this.input).length > 0) return pythonDumps(this.input, true, false);
    return pyTruthy(this.event["last_assistant_message"]) ? pyStr(this.event["last_assistant_message"]) : "";
  }

  project(): string | null {
    const match = /^\/danaco-[a-z]+\/danaco-projects\/([a-z0-9-]+)/.exec(this.cwd);
    if (match) return match[1] as string;
    // Poza profilem `server` projekty leżą w podkatalogu projektów katalogu danych produktu.
    const projects = join(dataHome({ env: this.deps.rules.env }), "projects") + "/";
    if (this.cwd.startsWith(projects)) return /^([a-z0-9-]+)/.exec(this.cwd.slice(projects.length))?.[1] ?? null;
    return null;
  }

  /**
   * Wartości pola warunku i informacja, czy są pewne; pole nieznane w zdarzeniu daje `[null,
   * false]`.
   */
  field(name: string): [PyValue[] | null, boolean] {
    const local = new Date(this.deps.clock.now());
    if (name === "tool") return [this.tool ? [this.tool] : null, Boolean(this.tool)];
    if (name === "command") {
      if (this.shell === null) return [null, false];
      const calls = this.calls().map((words) => words.join(" "));
      return [calls.length > 0 ? calls : [this.shell], true];
    }
    if (name === "path") return [this.paths(), true];
    if (name === "cwd") return this.cwd ? [[this.cwd], true] : [null, false];
    if (name === "account") return [[this.account], true];
    if (name === "server") return [[this.server], true];
    if (name === "place") return this.profile ? [[this.profile], true] : [null, false];
    if (name === "project") {
      const project = this.project();
      return project ? [[project], true] : [[], true];
    }
    if (name === "agent") return [[this.agent ? "subagent" : "main"], true];
    if (name === "subagent_type") return this.subagentType ? [[this.subagentType], true] : [null, false];
    if (name === "hour") return [[local.getHours()], true];
    if (name === "weekday") return [[local.getDay() === 0 ? 7 : local.getDay()], true];
    if (name.startsWith("mode:")) {
      const mode = name.slice(5);
      if (this.modes === null || !Object.hasOwn(this.modes, mode)) return [null, false];
      return [[Boolean(this.modes[mode])], true];
    }
    if (name.startsWith("input_field.")) {
      const key = name.split(".").slice(1).join(".");
      return Object.hasOwn(this.input, key) ? [[this.input[key] as PyValue], true] : [[], true];
    }
    return [null, false];
  }
}

function globMatch(value: string, pattern: string): boolean {
  return fnmatch(value, pattern);
}

function pathMatches(path: string, pattern: string): boolean {
  return globMatch(path, pattern) || globMatch(path, "*" + pattern) || (!/[*?[]/.test(pattern) && path.startsWith(pattern.replace(/\/+$/, "") + "/"));
}

/** Czy wzorzec trafia na wyniku rozbioru powłoki, i opis dla powodów. */
function evaluatePattern(deps: HookRulesDeps, pattern: PyDict, facts: Facts): [boolean, string] {
  const type = getKey(pattern, "type");
  const values = (pyTruthy(pattern["values"]) ? listOf(pattern["values"]) : []).map((item) => pyStr(item));
  let hits: boolean;
  let description: string;
  if (type === "program") {
    const programs = facts.programs();
    hits = programs.some((program) => values.some((item) => globMatch(program, item)));
    description = route(deps, "work_mode.hook_rules.programs", { items: programs.slice(0, 8).join(", ") || route(deps, "work_mode.hook_rules.no_shell_command") });
  } else if (type === "program_subcommand") {
    const calls = facts.calls();
    hits = false;
    for (const words of calls) {
      for (const item of values) {
        const parts = pythonSplit(item);
        if (words.length >= parts.length && parts.every((part, index) => globMatch(words[index] as string, part))) hits = true;
      }
    }
    description = "polecenia: " + (calls.slice(0, 6).map((words) => words.slice(0, 3).join(" ")).join("; ") || "(brak)");
  } else if (type === "redirect_to") {
    const targets = facts.redirects();
    hits = targets.some((target) => values.some((item) => pathMatches(target, item)));
    description = "przekierowania: " + (targets.slice(0, 6).join(", ") || "(brak)");
  } else if (type === "target_path") {
    const targets = facts.paths();
    hits = targets.some((target) => values.some((item) => pathMatches(target, item)));
    description = route(deps, "work_mode.hook_rules.paths", { items: targets.slice(0, 6).join(", ") || route(deps, "work_mode.hook_rules.none") });
  } else if (type === "regex_text") {
    const text = facts.matchingText();
    hits = search(pyTruthy(pattern["regex"]) ? pyStr(pattern["regex"]) : "", text);
    description = "tekst: " + hide(text);
  } else if (type === "mcp_url") {
    const addresses = facts.addresses();
    hits = addresses.some((address) => values.some((item) => globMatch(address, item) || address.includes(item)));
    description = "adresy: " + (addresses.slice(0, 4).join(", ") || "(brak)");
  } else if (type === "input_field") {
    const field = pyTruthy(pattern["field"]) ? pyStr(pattern["field"]) : "";
    const value = Object.hasOwn(facts.input, field) ? (facts.input[field] as PyValue) : null;
    const text = isStr(value) ? value : value !== null ? pythonDumps(value, false, false) : "";
    hits = value !== null && (values.some((item) => globMatch(text, item)) || (pyTruthy(pattern["regex"]) && search(pyStr(pattern["regex"]), text)));
    description = `pole ${field}: ` + hide(text);
  } else {
    return [false, `nieznany typ wzorca ${pyStr(type)}`];
  }
  if (pyTruthy(pattern["negate"])) {
    hits = !hits;
    description = "(zaprzeczenie) " + description;
  }
  return [hits, description];
}

function compareValues(operator: string, value: PyValue, expected: PyValue): boolean {
  if (operator === "greater" || operator === "less") {
    let number: number;
    let reference: number;
    try {
      number = floatOf(value);
      reference = floatOf(expected);
    } catch (failure) {
      if (failure instanceof FloatConversionError) return false;
      throw failure;
    }
    return operator === "greater" ? number > reference : number < reference;
  }
  const text = typeof value === "boolean" ? pyStr(value).toLowerCase() : pyStr(value);
  const wanted = typeof expected === "boolean" ? pyStr(expected).toLowerCase() : pyStr(expected);
  if (operator === "equals") return text === wanted;
  if (operator === "contains") return text.includes(wanted);
  if (operator === "starts_with") return text.startsWith(wanted);
  if (operator === "ends_with") return text.endsWith(wanted);
  if (operator === "regex") return search(wanted, text);
  if (operator === "in_list") return (Array.isArray(expected) ? expected : [expected]).map((item) => pyStr(item)).includes(text);
  return false;
}

interface Reason {
  condition: string;
  matched: boolean;
  detail: string;
}

/**
 * Spełnienie warunków, powody i lista niepewnych pól; pole nieznane w zdarzeniu jest niepewne i
 * niespełnione.
 */
function evaluateConditions(deps: HookRulesDeps, conditions: PyDict, facts: Facts): [boolean, Reason[], string[]] {
  const rows = (pyTruthy(conditions["rows"]) ? listOf(conditions["rows"]) : []).filter((row) => isDict(row)) as PyDict[];
  if (rows.length === 0) return [true, [], []];
  const either = conditions["join"] === "or";
  const results: boolean[] = [];
  const reasons: Reason[] = [];
  const uncertain: string[] = [];
  for (const row of rows) {
    const field = pyStr(getKey(row, "field"));
    const operator = pyStr(getKey(row, "operator"));
    const expected = getKey(row, "value");
    const [values, certain] = facts.field(field);
    if (!certain || values === null) {
      uncertain.push(route(deps, "work_mode.hook_rules.condition_unknown", { field }));
      results.push(false);
      reasons.push({ condition: `${field} ${operator} ${pyStr(expected)}`, matched: false, detail: route(deps, "work_mode.hook_rules.value_unknown") });
      continue;
    }
    const hits = operator === "not_equals" ? values.every((value) => !compareValues("equals", value, expected)) : values.some((value) => compareValues(operator, value, expected));
    results.push(hits);
    reasons.push({ condition: `${field} ${operator} ${pyStr(expected)}`, matched: hits, detail: hide(values.slice(0, 6).map((value) => pyStr(value)).join(", ")) });
  }
  return [either ? results.some(Boolean) : results.every(Boolean), reasons, uncertain];
}

function evaluateScope(deps: HookRulesDeps, scope: PyDict, facts: Facts): [boolean, string, string[]] {
  const uncertain: string[] = [];
  if (pyTruthy(scope["servers"]) && !pyIn(facts.server, scope["servers"])) return [false, `serwer ${facts.server} poza zakresem`, uncertain];
  if (pyTruthy(scope["accounts"]) && !pyIn(facts.account, scope["accounts"])) return [false, `konto ${facts.account} poza zakresem`, uncertain];
  if (pyTruthy(scope["places"])) {
    if (!facts.profile) {
      uncertain.push("zakres miejsc: miejsce sesji nieznane");
      return [false, "miejsce nieznane", uncertain];
    }
    if (!pyIn(facts.profile, scope["places"])) return [false, `miejsce ${facts.profile} poza zakresem`, uncertain];
  }
  if (pyTruthy(scope["projects"]) && !pyIn(facts.project(), scope["projects"])) return [false, `projekt ${facts.project() || "(brak)"} poza zakresem`, uncertain];
  const agents = Object.hasOwn(scope, "agents") ? scope["agents"] : "all";
  if ((agents === "main" && facts.agent) || (agents === "subagents" && !facts.agent)) return [false, "rodzaj agenta poza zakresem", uncertain];
  if (pyTruthy(scope["subagent_types"])) {
    if (!facts.agent) return [false, route(deps, "work_mode.hook_rules.main_agent_out_of_scope"), uncertain];
    if (facts.subagentType === null) {
      uncertain.push(route(deps, "work_mode.hook_rules.agent_type_unknown"));
      return [false, "typ podagenta nieznany", uncertain];
    }
    if (!pyIn(facts.subagentType, scope["subagent_types"])) return [false, `typ podagenta ${facts.subagentType} poza zakresem`, uncertain];
  }
  return [true, "w zakresie", uncertain];
}

/**
 * Dopasowanie reguły do zdarzenia: zdarzenie, narzędzie, zakres, wzorzec i warunki (bez zwolnień
 * i trybu).
 */
function matchRule(deps: HookRulesDeps, rule: PyDict, facts: Facts, options: { explain?: boolean; skipNarrowing?: boolean } = {}): [boolean, Reason[], string[]] {
  const explain = options.explain === true;
  const skip = options.skipNarrowing === true;
  const reasons: Reason[] = [];
  const uncertain: string[] = [];
  const sameEvent = getKey(rule, "event") === facts.eventName;
  reasons.push({ condition: "zdarzenie", matched: sameEvent, detail: `${facts.eventName} / ${pyStr(getKey(rule, "event"))}` });
  if (!sameEvent && !explain) return [false, reasons, uncertain];
  let hits = sameEvent;
  if (pyTruthy(rule["tool"])) {
    const expression = pyStr(rule["tool"]);
    const tool = fullMatch(expression, facts.tool) || fullMatch(expression, nativeToolName(facts.tool));
    reasons.push({ condition: route(deps, "work_mode.hook_rules.tool"), matched: tool, detail: facts.tool || route(deps, "work_mode.hook_rules.none") });
    hits = hits && tool;
    if (!hits && !explain) return [false, reasons, uncertain];
  }
  if (!skip && isDict(rule["scope"])) {
    const [inScope, description, more] = evaluateScope(deps, rule["scope"] as PyDict, facts);
    uncertain.push(...more);
    reasons.push({ condition: "zakres", matched: inScope, detail: description });
    hits = hits && inScope;
    if (!hits && !explain) return [false, reasons, uncertain];
  }
  if (isDict(rule["pattern"])) {
    const [matched, description] = evaluatePattern(deps, rule["pattern"] as PyDict, facts);
    reasons.push({ condition: "wzorzec", matched, detail: description });
    hits = hits && matched;
    if (!hits && !explain) return [false, reasons, uncertain];
  }
  if (!skip && isDict(rule["conditions"])) {
    const [satisfied, more, extra] = evaluateConditions(deps, rule["conditions"] as PyDict, facts);
    reasons.push(...more);
    uncertain.push(...extra);
    hits = hits && satisfied;
  }
  return [hits, reasons, uncertain];
}

/** Czy reguła mogłaby objąć zdarzenie syntetyczne; błąd wyrażenia oznacza, że nie. */
function matchesAttempt(deps: HookRulesDeps, rule: PyDict, event: PyDict): boolean {
  try {
    return matchRule(deps, rule, new Facts(deps, event, { agent: false }), { skipNarrowing: true })[0];
  } catch (failure) {
    if (failure instanceof PythonRegexError || failure instanceof FloatConversionError || failure instanceof TypeError || failure instanceof RuleValueError) return false;
    throw failure;
  }
}

/** Powód, dla którego zdarzenie dotyczy celu nieblokowalnego, albo null. */
function protectedReason(deps: HookRulesDeps, facts: Facts): string | null {
  if (facts.eventName === "UserPromptSubmit") return route(deps, "work_mode.hook_rules.prompt_protected");
  for (const program of facts.programs()) {
    for (const pattern of UNBLOCKABLE.programs) if (globMatch(program, pattern)) return `program ${program}`;
  }
  const texts = [facts.matchingText(), ...facts.paths(), ...facts.addresses()];
  for (const item of UNBLOCKABLE.texts) if (texts.some((text) => text.includes(item))) return `cel ${item}`;
  return null;
}

function renderLabel(template: string, rule: PyDict, facts: Facts): string {
  const paths = facts.paths();
  const variables: Record<string, string> = {
    tool: facts.tool,
    path: paths.length > 0 ? (paths[0] as string) : "",
    command: hide(facts.shell || facts.prompt || ""),
    rule: pyStr(getKey(rule, "id", "")),
    account: facts.account,
  };
  return template.replace(/\{(tool|path|command|rule|account)\}/g, (_whole, key: string) => variables[key] as string);
}

function noticeText(text: string): string {
  const index = text.indexOf("\n\n");
  if (index < 0) return tagged("GUARD", text);
  return compose("GUARD", text.slice(0, index), text.slice(index + 2));
}

export {
  HOOK_RULES, FORMAT, MAX_RULES, MAX_SIZE_B, MAX_CONTEXT, MAX_LOG_B, MAX_OUTPUT_RUN, TIME_MARGIN_S, MAX_LOCKS_STOP, eventsProtected, UNBLOCKABLE, SET_INPUT_ALLOWED,
  POWER, ExceededTime, ErrorDocument, RuleValueError, Facts, route, isoTimestamp, nowSeconds, nowIso, fromIso, serverName, stateDirectory, accountName, modesDirectory,
  rootRepository, rulesFile, budgetSeconds, hide, eventNames, allowedActions, hookLimit, loadSchema, validateSchema, validate, registrations, programsManifest,
  evaluatePattern, evaluateConditions, evaluateScope, matchRule, matchesAttempt, protectedReason, renderLabel, noticeText, fullMatch, search, dictOf, listOf, getKey, isStr,
  isIntValue, isRealNumber,
};
export type { HookRulesDeps, Reason, SchemaError, ValidationResult, V };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
