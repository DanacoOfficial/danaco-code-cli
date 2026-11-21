// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/commands.
//
// Odpowiedzialność: moduł rozpoznaje polecenia Danaco Official w treści wiadomości. Katalog poleceń
// jest jedynym źródłem nazw poleceń, a tabela akcji opisuje zachowanie obsługi zdarzeń dla każdego
// polecenia.
//
// Zależności: biblioteka standardowa node:fs, moduł python-format oraz moduł work-mode/exec-table.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { readFileSync } from "node:fs";
import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS, pythonSplitLines, pythonStrip } from "../python-format.ts";
import { EXEC } from "./exec-table.ts";
import { decodeUtf8, isOsError } from "./python-io.ts";
import { isValueError } from "./python-string-ops.ts";
import { isPyDict, parsePythonJson, pyStr, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { NAMES_COMMANDS, TEMATY, agentCore } from "./state.ts";

/** Akcja polecenia: rodzaj i parametry. */
type Action = readonly (string | boolean)[];

const SPACE = PYTHON_SPACE_CLASS;
const WORD = PYTHON_WORD_CLASS;

/**
 * Nazwa polecenia podagentów i agentów w tle (`danaco-subagent-*`) odpowiadająca nazwie polecenia
 * agenta głównego.
 */
function agentCommandName(name: string): string {
  const cut = name.lastIndexOf("-");
  const core = cut < 0 ? "" : name.slice(0, cut);
  const direction = cut < 0 ? name : name.slice(cut + 1);
  if (direction !== "on" && direction !== "off") return name;
  if (core === "danaco-work") return `danaco-subagent-work-${direction}`;
  if (core === "danaco-work-readonly") return `danaco-subagent-readonly-${direction}`;
  return `${agentCore(core)}-${direction}`;
}

/** Rodzaje akcji agenta odpowiadające rodzajom agenta głównego. */
const AGENT_KINDS: Readonly<Record<string, string>> = {
  praca: "agent-praca", start: "agent-start", czytanie: "agent-czytanie", blok: "agent-blok", wszystko: "agent-wszystko",
};

/** Zbiory akcji poleceń stałych: akcja przypisana do identyfikatora. */
const VIEWS: Readonly<Record<string, Action>> = {
  status: ["widok", "tryb"], "session-journal": ["widok", "dziennik"], "session-info": ["widok", "sesja-id"], "session-all": ["widok", "sesje"],
  report: ["widok", "raport"], "report-cost": ["widok", "koszt"], "report-accounts": ["widok", "konta"], "session-active": ["widok", "sesje-aktywne"],
};
const DECISIONS: Readonly<Record<string, Action>> = { "supervision-accept": ["akceptuj"], "supervision-reject": ["odrzuc"] };
const AUTO: Readonly<Record<string, Action>> = { "work-auto": ["praca-auto"] };
const DECISIONS_VIEW: Readonly<Record<string, Action>> = { "supervision-decisions": ["widok", "decyzje"] };
const SUPERVISION: Readonly<Record<string, Action>> = {
  "danaco-supervision-on": ["nadzor", true], "danaco-supervision-off": ["nadzor", false], "supervision-question": ["nadzor-pytanie"],
};
const DEBUG: Readonly<Record<string, Action>> = {
  "danaco-debugger-on": ["debug", true], "danaco-debugger-off": ["debug", false], "debugger-question": ["debug-pytanie"],
};
const AGENTS_BACKGROUND: Readonly<Record<string, Action>> = {
  "team-agents-list": ["agenci-tlo", "lista"], "team-agents-preview": ["agenci-tlo", "podglad"], "team-agents-write": ["agenci-tlo", "napisz"],
  "danaco-team-consent-on": ["zgoda-agentow", true], "danaco-team-consent-off": ["zgoda-agentow", false],
};
const SCOPE_LIMIT: Readonly<Record<string, Action>> = {
  "danaco-work-scope-on": ["zakres", true], "danaco-work-scope-off": ["zakres", false],
  "danaco-work-limit-on": ["limit", true], "danaco-work-limit-off": ["limit", false],
};
const CHAT: Readonly<Record<string, Action>> = { "danaco-chat-off": ["czat", "off"], "danaco-chat-on": ["czat", "on"] };
const REQUEST_AGENT: Readonly<Record<string, Action>> = { "danaco-request-agent-on": ["request-agent", true], "danaco-request-agent-off": ["request-agent", false] };
const COMPLIANCE_AGENT: Readonly<Record<string, Action>> = { "danaco-compliance-agent-on": ["compliance-agent", true], "danaco-compliance-agent-off": ["compliance-agent", false] };
const BREVITY_AGENT: Readonly<Record<string, Action>> = { "danaco-brief-on": ["brevity-agent", true], "danaco-brief-off": ["brevity-agent", false] };
const SUPERVISION_VERIFY: Readonly<Record<string, Action>> = { "supervision-verify": ["weryfikuj-dorazna"] };
const TARGET_RESUME: Readonly<Record<string, Action>> = {
  "work-goal": ["cel"], "danaco-work-resume-on": ["wznowienie", true], "danaco-work-resume-off": ["wznowienie", false],
};
const AUTOPILOT: Readonly<Record<string, Action>> = { "work-autopilot": ["praca-autopilot"] };
const TEAM: Readonly<Record<string, Action>> = {
  team: ["zespol"], "team-stop": ["zespol-stop"], "team-list": ["agenci-tlo", "zespol-lista"],
  "team-preview": ["agenci-tlo", "zespol-podglad"], "team-write": ["agenci-tlo", "zespol-napisz"],
};
/** Identyfikatory poleceń grup `account` i `billing`. */
const ACCOUNT_BILLING_IDS: readonly string[] = [
  "account-list", "account-set", "account-reset", "account-info", "account-usage", "account-cost", "account-rotate", "account-pin",
  "account-release", "danaco-account-switch-on", "danaco-account-switch-off", "account-balance", "account-refresh", "account-recover",
  "account-protect", "billing", "billing-month", "billing-day", "billing-session", "billing-model", "billing-account", "billing-export",
  "billing-forecast", "billing-alert-on", "billing-alert-off", "billing-limit-on", "billing-limit-off", "billing-detail", "billing-reset",
  "billing-summary",
];

/** Tabela akcji i mapa nazw agentów zbudowane jak przy imporcie modułu. */
function buildActions(): { actions: Map<string, Action>; agentCommands: Map<string, string>; accountBilling: Set<string> } {
  const actions = new Map<string, Action>([
    ["danaco-work-on", ["praca", true]], ["danaco-work-off", ["praca", false]],
    ["danaco-startup-off", ["start", true]], ["danaco-startup-on", ["start", false]],
    ["danaco-work-readonly-on", ["czytanie", true]], ["danaco-work-readonly-off", ["czytanie", false]],
    ["danaco-all-off", ["wszystko", false]], ["danaco-all-on", ["wszystko", true]],
  ]);
  for (const [topic, key] of Object.entries(TEMATY)) {
    const core = NAMES_COMMANDS[topic] as string;
    actions.set(`${core}-off`, ["blok", key, true]);
    actions.set(`${core}-on`, ["blok", key, false]);
  }
  const agentCommands = new Map<string, string>();
  for (const [name, action] of [...actions]) {
    const agentName = agentCommandName(name);
    agentCommands.set(name, agentName);
    actions.set(agentName, [AGENT_KINDS[action[0] as string] as string, ...action.slice(1)]);
  }
  const accountBilling = new Set(ACCOUNT_BILLING_IDS);
  const sets: readonly Readonly<Record<string, Action>>[] = [CHAT, REQUEST_AGENT, COMPLIANCE_AGENT, BREVITY_AGENT, VIEWS, AGENTS_BACKGROUND, SCOPE_LIMIT, DECISIONS, AUTO, DECISIONS_VIEW, SUPERVISION, DEBUG, SUPERVISION_VERIFY, TARGET_RESUME, AUTOPILOT, TEAM];
  for (const set of sets) for (const [name, action] of Object.entries(set)) actions.set(name, action);
  for (const name of ACCOUNT_BILLING_IDS) actions.set(name, ["widok", name]);
  for (const [id, spec] of Object.entries(EXEC)) {
    if (spec.rodzaj === "gate-view") {
      if (!actions.has(id)) actions.set(id, ["execute", id]);
      continue;
    }
    if (actions.has(id) && !accountBilling.has(id)) continue;
    actions.set(id, spec.rodzaj === "flag" ? ["flag", id] : ["execute", id]);
  }
  return { actions, agentCommands, accountBilling };
}

/** Zdjęcia trybu bez treści dla modelu. */
const MODEL_FREE_REMOVALS: ReadonlySet<string> = new Set(["danaco-work-off", "danaco-subagent-work-off", "danaco-startup-on", "danaco-subagent-startup-on"]);
/** Polecenia włączające pracę (po nich startuje nadzorca domyślny). */
const COMMANDS_WORK: readonly string[] = ["danaco-work-on", "work-auto", "work-autopilot"];
/** Polecenia z zadaniem dla modelu. */
const TASK_COMMANDS: readonly string[] = ["danaco-work-on", "work-auto", "work-autopilot", "danaco-work-readonly-on"];
const KINDS_IMMEDIATE: ReadonlySet<string> = new Set(["praca", "start", "czytanie", "wszystko", "blok", "agent-praca", "agent-start", "agent-czytanie", "agent-blok", "agent-wszystko", "czat"]);
const SETTINGS_KINDS: ReadonlySet<string> = new Set(["nadzor", "debug", "zakres", "limit", "zgoda-agentow", "cel", "wznowienie", "request-agent", "compliance-agent", "brevity-agent", "flag"]);
const KINDS_VIEWS: ReadonlySet<string> = new Set(["widok", "agenci-tlo", "nadzor-pytanie", "debug-pytanie", "weryfikuj-dorazna", "execute"]);
const CLASS_IMMEDIATE = "natychmiastowe";
const CLASS_VIEW = "widok";
const CLASS_EXECUTIVE = "wykonawcze";
/** Komunikat o zmianie nazwy; `{old}` i `{new}` bez `/`. */
const RENAMED_NOTICE = "Polecenie zmieniło nazwę: /{old} → /{new}. Dawna nazwa działa w okresie przejściowym.";

/** Wczytuje katalog poleceń; błąd odczytu albo niepoprawny katalog daje katalog pusty. */
function loadDirectory(file: string): PyDict {
  const empty = (): PyDict => ({ commands: [], groups: [] });
  try {
    const data = parsePythonJson(decodeUtf8(readFileSync(file)));
    if (isPyDict(data) && Array.isArray(data["commands"])) return data;
    return empty();
  } catch (failure) {
    if (isOsError(failure) || isValueError(failure)) return empty();
    throw failure;
  }
}

/** Długość `re.escape(text)` Pythona (punkty kodowe), używana do kolejności alternatyw. */
function escapedLength(text: string): number {
  let length = 0;
  for (const char of text) length += "()[]{}?*+-|^$\\.&~# \t\n\r\v\f".includes(char) ? 2 : 1;
  return length;
}

/** Zapis nazwy w wyrażeniu regularnym JavaScript. */
function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/-]/g, (char) => (char === "-" ? "\\x2d" : `\\${char}`));
}

/** Alternatywa nazw od najdłuższej (kolejność równych długości zachowana). */
function alternation(names: Iterable<string>): string {
  return [...names].sort((left, right) => escapedLength(right) - escapedLength(left)).map(escapeRegex).join("|");
}

/** Wynik budowy słowników z katalogu. */
interface BuiltCommands {
  commands: Map<string, Action>;
  labels: Map<string, string>;
  nameToId: Map<string, string>;
  legacyToId: Map<string, string>;
  undefinedActions: string[];
  variants: Map<string, Map<string, string>>;
  argRoutes: Map<string, Map<string, string>>;
}

/** Pole słownikowe wpisu katalogu (`value or {}`) jako lista par. */
function entriesOf(value: PyValue | undefined): [string, PyValue][] {
  return pyTruthy(value) && isPyDict(value) ? Object.entries(value) : [];
}

function buildCommands(directory: PyDict, actions: ReadonlyMap<string, Action>): BuiltCommands {
  const catalog = directory["commands"];
  let entries: PyDict[] = Array.isArray(catalog) ? (catalog as PyDict[]).filter((item) => item["handler"] === "hook") : [];
  if (!pyTruthy(catalog)) entries = [...actions.keys()].map((key) => ({ id: key, name: key, legacy_names: [] }));
  const removed = directory["removed_commands"];
  if (pyTruthy(removed) && Array.isArray(removed)) entries = entries.concat((removed as PyDict[]).map((item) => ({ ...item, handler: "hook" })));
  const commands = new Map<string, Action>();
  const labels = new Map<string, string>();
  const skipped: string[] = [];
  const names = new Map<string, string>();
  const legacyToId = new Map<string, string>();
  const variants = new Map<string, Map<string, string>>();
  const argRoutes = new Map<string, Map<string, string>>();
  const idOf = (entry: PyDict): string => pyStr(pyTruthy(entry["id"]) ? entry["id"] : entry["name"]).toLowerCase();
  for (const entry of entries) {
    const id = idOf(entry);
    if (!actions.has(id)) {
      skipped.push(id);
      continue;
    }
    const name = pyStr(entry["name"]).toLowerCase();
    commands.set(id, actions.get(id) as Action);
    labels.set(id, name);
    names.set(name, id);
    for (const [scope, variantId] of entriesOf(entry["variants"])) {
      if (typeof variantId === "string" && actions.has(variantId)) {
        commands.set(variantId, actions.get(variantId) as Action);
        labels.set(variantId, `${name} ${scope}`);
        if (!variants.has(id)) variants.set(id, new Map());
        (variants.get(id) as Map<string, string>).set(scope, variantId);
      }
    }
    for (const [, legacyId] of entriesOf(entry["legacy_ids"])) {
      if (typeof legacyId === "string" && actions.has(legacyId)) {
        commands.set(legacyId, actions.get(legacyId) as Action);
        if (!labels.has(legacyId)) labels.set(legacyId, name);
      }
    }
    if (pyTruthy(entry["arg_routes"])) {
      const routes = new Map<string, string>();
      for (const [key, value] of entriesOf(entry["arg_routes"])) if (typeof value === "string" && actions.has(value)) routes.set(key, value);
      argRoutes.set(id, routes);
      for (const routeId of routes.values()) {
        if (!commands.has(routeId)) commands.set(routeId, actions.get(routeId) as Action);
        if (!labels.has(routeId)) labels.set(routeId, name);
      }
    }
  }
  const nameToId = new Map(names);
  for (const id of commands.keys()) nameToId.set(id, id);
  for (const entry of entries) {
    const id = idOf(entry);
    if (!commands.has(id)) continue;
    const legacyNames = entry["legacy_names"];
    for (const rawOld of pyTruthy(legacyNames) && Array.isArray(legacyNames) ? legacyNames : []) {
      const old = pyStr(rawOld).toLowerCase();
      const variantValues = entriesOf(entry["variants"]).map(([, value]) => value);
      const legacyValues = entriesOf(entry["legacy_ids"]).map(([, value]) => value);
      const ownIds = new Set<PyValue>([id, ...variantValues, ...legacyValues]);
      if (names.has(old) || legacyToId.has(old) || (commands.has(old) && !ownIds.has(old))) continue;
      const fromLegacy = entriesOf(entry["legacy_ids"]).find(([key]) => key === old)?.[1];
      const own = variantValues.includes(old) ? old : pyTruthy(fromLegacy) ? fromLegacy : id;
      legacyToId.set(old, pyStr(own));
    }
  }
  for (const [key, value] of legacyToId) nameToId.set(key, value);
  return { commands, labels, nameToId, legacyToId, undefinedActions: skipped, variants, argRoutes };
}

/**
 * Katalog poleceń z wyrażeniami rozpoznającymi i klasami; odpowiada stanowi modułu `commands.py`
 * po imporcie.
 */
class CommandCatalog {
  readonly directory: PyDict;
  readonly actions: Map<string, Action>;
  readonly agentCommands: Map<string, string>;
  readonly outsideHook: ReadonlySet<string>;
  readonly commands: Map<string, Action>;
  readonly labels: Map<string, string>;
  readonly nameToId: Map<string, string>;
  readonly legacyToId: Map<string, string>;
  readonly undefinedActions: string[];
  readonly variants: Map<string, Map<string, string>>;
  readonly argRoutes: Map<string, Map<string, string>>;
  readonly onList: readonly string[];
  readonly agentLabels: Map<string, string>;
  readonly classes: Map<string, string>;
  readonly #row: RegExp;
  readonly #expanded: RegExp;
  readonly #arguments: RegExp;
  readonly #token: RegExp;
  readonly #agentPattern: RegExp;
  readonly #current: Map<string, string>;
  readonly #currentPattern: RegExp;

  constructor(directory: PyDict) {
    this.directory = directory;
    const { actions, agentCommands } = buildActions();
    this.actions = actions;
    this.agentCommands = agentCommands;
    const commandsList = directory["commands"];
    this.outsideHook = new Set((Array.isArray(commandsList) ? (commandsList as PyDict[]) : []).filter((item) => item["handler"] !== "hook").map((item) => pyStr(item["name"])));
    const built = buildCommands(directory, actions);
    this.commands = built.commands;
    this.labels = built.labels;
    this.nameToId = built.nameToId;
    this.legacyToId = built.legacyToId;
    this.undefinedActions = built.undefinedActions;
    this.variants = built.variants;
    this.argRoutes = built.argRoutes;
    this.onList = [...built.commands.keys()];
    const names = alternation(built.nameToId.keys());
    const namespace = `(?:[${WORD}.\\-]+:)?`;
    this.#row = new RegExp(`^[${SPACE}]*/${namespace}(${names})(?:[ \\t]+([^\\n]*))?[${SPACE}]*$`, "iu");
    this.#expanded = new RegExp(`<command-name>[${SPACE}]*/?${namespace}(${names})[${SPACE}]*</command-name>`, "iu");
    this.#arguments = new RegExp("<command-args>([\\s\\S]*?)</command-args>", "u");
    this.#token = new RegExp(`(?:^|(?<=\\n)|[${SPACE}"'\`(=\\\\])/${namespace}(${names})(?=$|[${SPACE}"'\`)\\\\.,;:!?])`, "u");
    this.agentLabels = new Map();
    for (const id of agentCommands.keys()) {
      const agentId = agentCommands.get(id) as string;
      if (this.labels.has(id) && this.labels.has(agentId)) this.agentLabels.set(this.labels.get(id) as string, this.labels.get(agentId) as string);
    }
    for (const id of agentCommands.keys()) {
      const agentId = agentCommands.get(id) as string;
      if (this.labels.has(id) && this.labels.has(agentId)) this.agentLabels.set(id, this.labels.get(agentId) as string);
    }
    this.#agentPattern = new RegExp(`(?<![${WORD}/\\-])/(${alternation(this.agentLabels.keys())})(?![${WORD}\\-])`, "gu");
    this.#current = new Map();
    for (const [name, id] of this.nameToId) if (name !== this.labels.get(id) && this.labels.has(id)) this.#current.set(name, "/" + (this.labels.get(id) as string));
    this.#currentPattern = new RegExp(`(?<![${WORD}/\\-])/(${alternation(this.#current.keys())})(?![${WORD}/\\-])`, "gu");
    this.classes = new Map();
    for (const [name, action] of this.commands) {
      const kind = action[0] as string;
      this.classes.set(name, KINDS_IMMEDIATE.has(kind) || SETTINGS_KINDS.has(kind) ? CLASS_IMMEDIATE : KINDS_VIEWS.has(kind) ? CLASS_VIEW : CLASS_EXECUTIVE);
    }
    for (const name of ["team-stop", "team-list", "team-preview"]) this.classes.set(name, CLASS_IMMEDIATE);
  }

  /** Czy tekst zawiera polecenie jako osobny token. */
  containsToken(text: string): boolean {
    return this.#token.test(text || "");
  }

  /** Identyfikator polecenia z surowego tekstu albo pusty napis. */
  canonical(raw: string): string {
    const parts = pythonStrip(raw || "").replace(/^\/+/, "").split(new RegExp(`[${SPACE}]+`, "u")).filter(Boolean);
    if (parts.length === 0) return "";
    const first = parts[0] as string;
    return this.nameToId.get(first.slice(first.lastIndexOf(":") + 1).toLowerCase()) ?? "";
  }

  /** Zapis polecenia w komunikatach: `/` + nazwa z etykiet. */
  label(name: string): string {
    return "/" + (this.labels.get(name) ?? name);
  }

  /** Odesłania do poleceń agenta głównego zamienia na polecenia podagentów. */
  forSubagents(text: string): string {
    return text.replace(this.#agentPattern, (_match, name: string) => "/" + (this.agentLabels.get(name) as string));
  }

  /** Odesłania do nazw dawnych zamienia na nazwy bieżące. */
  modernize(text: string): string {
    return (text || "").replace(this.#currentPattern, (_match, name: string) => this.#current.get(name) as string);
  }

  /** Lista (nazwa dawna, identyfikator) w kolejności użycia w wiadomości, bez powtórzeń. */
  legacyUsed(text: string): [string, string][] {
    const source = text || "";
    const raw = [...source.matchAll(new RegExp(this.#expanded.source, "giu"))].map((match) => (match[1] as string).toLowerCase());
    const remaining = source.replace(new RegExp(this.#expanded.source, "giu"), "").replace(new RegExp(this.#arguments.source, "gu"), "");
    for (const line of pythonSplitLines(remaining)) {
      const match = this.#row.exec(line);
      if (match) raw.push((match[1] as string).toLowerCase());
    }
    const result: [string, string][] = [];
    for (const name of raw) if (this.legacyToId.has(name) && result.every(([old]) => name !== old)) result.push([name, this.legacyToId.get(name) as string]);
    return result;
  }

  /** Komunikat o zmianie nazwy: wiersz na każdą użytą dawną nazwę. */
  renamedNotice(text: string): string {
    return this.legacyUsed(text).map(([old, id]) => RENAMED_NOTICE.replace("{old}", old).replace("{new}", this.labels.get(id) ?? id)).join("\n");
  }

  /**
   * Polecenie scalone z argumentem zasięgu albo trasą argumentu: lista (identyfikator, argument).
   */
  expandScope(id: string, argument: string): [string, string][] {
    const text = pythonStrip(argument || "");
    const space = text.indexOf(" ");
    const first = space < 0 ? text : text.slice(0, space);
    const rest = space < 0 ? "" : text.slice(space + 1);
    const token = first.toLowerCase();
    const versions = this.variants.get(id);
    if (versions && versions.has("subagent")) {
      const subagent = versions.get("subagent") as string;
      if (token === "subagent") return [[subagent, pythonStrip(rest)]];
      if (token === "all") return [[id, pythonStrip(rest)], [subagent, pythonStrip(rest)]];
      if (token === "agent") return [[id, pythonStrip(rest)]];
    }
    const routes = this.argRoutes.get(id);
    if (routes && routes.size > 0 && routes.has(token)) return [[routes.get(token) as string, pythonStrip(rest)]];
    return [[id, pythonStrip(argument || "")]];
  }

  /** Lista (polecenie, argument) w kolejności oraz reszta wiadomości bez wierszy-poleceń. */
  recognize(text: string): { pairs: [string, string][]; rest: string } {
    let source = text || "";
    const pairs: [string, string][] = [];
    const rest: string[] = [];
    const expanded = [...source.matchAll(new RegExp(this.#expanded.source, "giu"))].map((match) => match[1] as string);
    if (expanded.length > 0) {
      const found = this.#arguments.exec(source);
      const argument = found ? pythonStrip(found[1] as string) : "";
      expanded.forEach((name, index) => {
        pairs.push(...this.expandScope(this.nameToId.get(name.toLowerCase()) as string, index === 0 ? argument : ""));
      });
      source = source.replace(new RegExp(this.#expanded.source, "giu"), "").replace(new RegExp(this.#arguments.source, "gu"), "");
      source = source.replace(/<command-message>[\s\S]*?<\/command-message>/gu, "");
    }
    for (const line of pythonSplitLines(source)) {
      const match = this.#row.exec(line);
      if (match) pairs.push(...this.expandScope(this.nameToId.get((match[1] as string).toLowerCase()) as string, pythonStrip((match[2] as string | undefined) ?? "")));
      else rest.push(line);
    }
    return { pairs, rest: pythonStrip(rest.join("\n")) };
  }

  /** Klasa polecenia; przełącznik z argumentem niesie zadanie, więc jest wykonawczy. */
  commandGroup(name: string, argument = ""): string {
    const result = this.classes.get(name) ?? CLASS_EXECUTIVE;
    const kind = (this.commands.get(name) as Action)?.[0] as string | undefined;
    if (result === CLASS_IMMEDIATE && pythonStrip(argument) !== "" && kind !== undefined && !SETTINGS_KINDS.has(kind) && !KINDS_VIEWS.has(kind)) return CLASS_EXECUTIVE;
    return result;
  }

  /** Klasa wiadomości: wykonawcza, gdy jest polecenie wykonawcze albo inny tekst. */
  classMessages(pairs: readonly (readonly [string, string])[], rest: string): string {
    const classes = new Set(pairs.map(([name, argument]) => this.commandGroup(name, argument)));
    if (pairs.length === 0 || pythonStrip(rest) !== "" || classes.has(CLASS_EXECUTIVE)) return CLASS_EXECUTIVE;
    return classes.has(CLASS_IMMEDIATE) ? CLASS_IMMEDIATE : CLASS_VIEW;
  }
}

export {
  VIEWS, DECISIONS, AUTO, DECISIONS_VIEW, SUPERVISION, DEBUG, AGENTS_BACKGROUND, SCOPE_LIMIT, CHAT, REQUEST_AGENT, COMPLIANCE_AGENT, BREVITY_AGENT,
  SUPERVISION_VERIFY, TARGET_RESUME, AUTOPILOT, TEAM, ACCOUNT_BILLING_IDS, MODEL_FREE_REMOVALS, COMMANDS_WORK, TASK_COMMANDS, KINDS_IMMEDIATE,
  SETTINGS_KINDS, KINDS_VIEWS, CLASS_IMMEDIATE, CLASS_VIEW, CLASS_EXECUTIVE, RENAMED_NOTICE, agentCommandName, buildActions, buildCommands,
  loadDirectory, CommandCatalog,
};
export type { Action, BuiltCommands };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
