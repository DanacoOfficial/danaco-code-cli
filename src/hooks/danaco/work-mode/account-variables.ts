// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/account-variables.
//
// Odpowiedzialność: moduł odczytuje wartości zasad z konfiguracji konta — blokady, zakazy narzędzi
// oraz progi — i wyznacza ich skutek w obrębie trybu pracy. Wartość błędna albo nieobecna zastępowana
// jest wartością domyślną.
//
// Zależności: typ EnvSource, moduł python-format oraz moduły work-mode notice, python-digits,
// python-value i tool-equivalents.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { EnvSource } from "../../../config/index.ts";
import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS, pythonStrip } from "../python-format.ts";
import type { MessageValues } from "../python-format.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";
import { pythonIntFromDigits, pythonIsDigit } from "./python-digits.ts";
import { isPyDict, pyStr, pyTruthy } from "./python-value.ts";
import type { PyDict } from "./python-value.ts";
import { nativeToolName } from "./tool-equivalents.ts";

/** Rodzaje agentów w tle. */
const AGENT_TYPES = ["ogolny", "rozpoznanie", "wykonawca", "planowanie", "weryfikator", "orkiestrator"] as const;
/** Role zespołu z typem agenta w tle. */
const AGENT_ROLES = ["researcher", "executor", "controller", "debugger"] as const;
/** Poziomy effort od najniższego. */
const EFFORTY = ["low", "medium", "high", "xhigh", "max"] as const;
/** Modele agentów w tle. */
const MODELS = [
  "claude-opus-5-5", "claude-fable-5-1", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-haiku-4-5", "claude-sonnet-5",
  "claude-opus-5", "claude-fable-5", "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6", "claude-sonnet-4-6",
] as const;
/** Konta modelu w magazynie bramy. */
const MODEL_ACCOUNTS = ["account-1", "account-2", "account-3", "account-4", "account-5"] as const;
/** Klucze blokad stanu trybów. */
const LOCKS = ["bash", "python", "masowe", "reczne", "sleep", "podagenci", "sudo", "siec", "zapis", "pytania", "kopie", "usuwanie", "git", "produkcja"] as const;
/** Angielskie nazwy blokad w plikach kont i ich klucze stanu. */
const LOCK_CONFIG_NAMES: Readonly<Record<string, string>> = {
  mass: "masowe", manual: "reczne", subagent: "podagenci", web: "siec", write: "zapis",
  questions: "pytania", copy: "kopie", remove: "usuwanie", production: "produkcja",
};
/** Nazwy blokad przyjmowane w plikach kont. */
const LOCK_NAMES: readonly string[] = [...LOCKS, ...Object.keys(LOCK_CONFIG_NAMES)];
/** Narzędzia wbudowane, które plik konta może wyłączyć. */
const TOOLS = [
  "Agent", "Task", "AskUserQuestion", "Bash", "CronCreate", "Edit", "EnterPlanMode", "EnterWorktree", "ExitPlanMode", "Glob", "Grep",
  "LSP", "Monitor", "MultiEdit", "NotebookEdit", "PowerShell", "Read", "ScheduleWakeup", "SendMessage", "Skill", "TaskCreate", "TaskStop",
  "TodoWrite", "WebFetch", "WebSearch", "Workflow", "Write",
] as const;
/** Serwery MCP miejsc kont. */
const SERVERS_MCP = ["danaco-programs-mcp", "danaco-agents-mcp", "Danaco", "lex", "lex-baza-prawa"] as const;
/** Programy powłoki, które plik konta może wyłączyć. */
const PROGRAMS_SHELL = [
  "apt", "apt-get", "chmod", "chown", "crontab", "curl", "dd", "docker", "dpkg", "gh", "git", "iptables", "kill", "killall", "mount",
  "mysql", "nft", "node", "npm", "npx", "nsenter", "pip", "pip3", "pkill", "podman", "psql", "reboot", "rsync", "scp", "sftp", "shutdown",
  "snap", "ssh", "su", "sudo", "systemctl", "ufw", "umount", "wget",
] as const;
/** Rozszerzenia plików chronionych przed zapisem. */
const EXTENSIONS = [
  "bash", "conf", "css", "env", "go", "html", "ini", "js", "json", "md", "mjs", "php", "py", "rs", "service", "sh", "sql", "timer", "toml",
  "ts", "yaml", "yml",
] as const;
/** Narzędzia agenta głównego z serwera agentów w tle. */
const TOOLS_AGENTS_IN_BACKGROUND = [
  "danaco_agent_start", "danaco_agent_result", "danaco_agent_send", "danaco_agent_stop", "AgentStart", "AgentResult", "AgentSend", "AgentStop",
] as const;
/** Narzędzia plikowe objęte zakazem rozszerzeń. */
const TOOLS_FILE: readonly string[] = ["Write", "Edit", "MultiEdit", "NotebookEdit"];

const MAIN_TOOLS = "DANACO_CODE_CLI_MAIN_AGENT_TOOLS_DENY_ENABLED";
const MAIN_TOOLS_LIST = "DANACO_MAIN_AGENT_TOOLS_DENIED";
const MAIN_MCP = "DANACO_CODE_CLI_MAIN_AGENT_MCP_SERVERS_DENY_ENABLED";
const MAIN_MCP_LIST = "DANACO_MAIN_AGENT_MCP_SERVERS_DENIED";
const MAIN_SHELL = "DANACO_CODE_CLI_MAIN_AGENT_SHELL_PROGRAMS_DENY_ENABLED";
const MAIN_SHELL_LIST = "DANACO_MAIN_AGENT_SHELL_PROGRAMS_DENIED";
const MAIN_LOCKS = "DANACO_CODE_CLI_MAIN_AGENT_LOCKS_FORCE_ENABLED";
const MAIN_LOCKS_LIST = "DANACO_MAIN_AGENT_LOCKS_FORCED";
const MAIN_FILES = "DANACO_CODE_CLI_MAIN_AGENT_FILE_TYPES_PROTECT_ENABLED";
const MAIN_FILES_LIST = "DANACO_MAIN_AGENT_FILE_TYPES_PROTECTED";
const MAIN_AGENT_TOOLS = "DANACO_CODE_CLI_MAIN_AGENT_BACKGROUND_TOOLS_FILTER_ENABLED";
const MAIN_AGENT_TOOLS_LIST = "DANACO_MAIN_AGENT_BACKGROUND_TOOLS_ALLOWED";
const MAIN_SUPERVISOR = "DANACO_CODE_CLI_MAIN_AGENT_SUPERVISOR_DEFAULT_ENABLED";
const MAIN_SUPERVISOR_MINUTES = "DANACO_MAIN_AGENT_SUPERVISOR_MINUTES";
const MAIN_LOCKS_DEFAULT = "DANACO_CODE_CLI_MAIN_AGENT_LOCKS_DEFAULT_ENABLED";
const MAIN_LOCKS_DEFAULT_LIST = "DANACO_MAIN_AGENT_LOCKS_DEFAULT";
const MAIN_BULK = "DANACO_CODE_CLI_MAIN_AGENT_BULK_LIMIT_ENABLED";
const MAIN_BULK_FILES = "DANACO_MAIN_AGENT_BULK_FILES_MAX";
const MAIN_WAIT = "DANACO_CODE_CLI_MAIN_AGENT_WAIT_LIMITS_ENABLED";
const MAIN_WAIT_BASH_MS = "DANACO_MAIN_AGENT_BASH_TIMEOUT_MS";
const MAIN_WAIT_RESULT_S = "DANACO_MAIN_AGENT_RESULT_WAIT_SECONDS";
const MAIN_WAIT_SLEEP_S = "DANACO_MAIN_AGENT_SLEEP_MAX_SECONDS";
const MAIN_CHAT = "DANACO_CODE_CLI_MAIN_AGENT_CHAT_SILENCE_TUNING_ENABLED";
const MAIN_CHAT_WINDOW_S = "DANACO_MAIN_AGENT_CHAT_REPLY_WINDOW_SECONDS";
const MAIN_CHAT_ON_WORK = "DANACO_MAIN_AGENT_CHAT_SILENCE_ON_WORK";
const BG_TOOLS = "DANACO_CODE_CLI_BACKGROUND_AGENT_TOOLS_DENY_ENABLED";
const BG_TOOLS_LIST = "DANACO_BACKGROUND_AGENT_TOOLS_DENIED";
const BG_MCP = "DANACO_CODE_CLI_BACKGROUND_AGENT_MCP_SERVERS_DENY_ENABLED";
const BG_MCP_LIST = "DANACO_BACKGROUND_AGENT_MCP_SERVERS_DENIED";
const BG_SHELL = "DANACO_CODE_CLI_BACKGROUND_AGENT_SHELL_PROGRAMS_DENY_ENABLED";
const BG_SHELL_LIST = "DANACO_BACKGROUND_AGENT_SHELL_PROGRAMS_DENIED";
const BG_LOCKS = "DANACO_CODE_CLI_BACKGROUND_AGENT_LOCKS_FORCE_ENABLED";
const BG_LOCKS_LIST = "DANACO_BACKGROUND_AGENT_LOCKS_FORCED";
const BG_FILES = "DANACO_CODE_CLI_BACKGROUND_AGENT_FILE_TYPES_PROTECT_ENABLED";
const BG_FILES_LIST = "DANACO_BACKGROUND_AGENT_FILE_TYPES_PROTECTED";
const BG_REQUESTS = "DANACO_CODE_CLI_BACKGROUND_AGENT_REQUESTS_ENABLED";
const BG_REQUESTS_MAX = "DANACO_BACKGROUND_AGENT_REQUESTS_MAX";
const SESSION_HELPERS = "DANACO_CODE_CLI_SESSION_SUBAGENTS_TOOLS_DENY_ENABLED";
const SESSION_HELPERS_TOOLS = "DANACO_SESSION_SUBAGENTS_TOOLS_DENIED";
const SESSION_HELPERS_SHELL = "DANACO_SESSION_SUBAGENTS_SHELL_PROGRAMS_DENIED";
const WF_HELPERS = "DANACO_CODE_CLI_WORKFLOW_HELPERS_TOOLS_DENY_ENABLED";
const WF_HELPERS_TOOLS = "DANACO_WORKFLOW_HELPERS_TOOLS_DENIED";
const WF_HELPERS_SHELL = "DANACO_WORKFLOW_HELPERS_SHELL_PROGRAMS_DENIED";
const WF_MESSAGES = "DANACO_CODE_CLI_WORKFLOW_ORCHESTRATOR_MESSAGES_ENABLED";

/** Zmienne działające w procesie agenta w tle (migawka `zmienne_konta`). */
const FOR_BACKGROUND_AGENT = [
  BG_TOOLS, BG_TOOLS_LIST, BG_MCP, BG_MCP_LIST, BG_SHELL, BG_SHELL_LIST, BG_LOCKS, BG_LOCKS_LIST, BG_FILES, BG_FILES_LIST, BG_REQUESTS, BG_REQUESTS_MAX,
] as const;
/** Zmienne działające w procesie orkiestratora. */
const FOR_ORCHESTRATOR = [WF_HELPERS, WF_HELPERS_TOOLS, WF_HELPERS_SHELL, WF_MESSAGES] as const;
/** Zmienna oznaczająca proces agenta w tle. */
const SUBAGENT_VARIABLE = "DANACO_SUBAGENT";
/** Zmienna trybu orkiestratora. */
const ORCHESTRATOR_MODE_VARIABLE = "DANACO_CODE_CLI_WORKFLOW_ORCHESTRATOR_MODE";

/** Rodzaje zbiorów zasad wywołującego. */
type RoleEvent = "glowny" | "podagent_sesji" | "agent_w_tle" | "podagent_orkiestratora";
/** Rodzaje zakazów. */
type RuleKind = "narzedzia" | "mcp" | "powloka" | "pliki";

/** Analiza poleceń powłoki (moduł `rules`); brak albo wyjątek włącza analizę zastępczą. */
interface ShellParser {
  commands(command: string): readonly (readonly [readonly string[], readonly string[], unknown])[];
  name(argv: readonly string[]): string;
}

/** Zależności zasad odmowy: komunikaty, zamiana nazw poleceń i analiza poleceń. */
interface AccountRulesDeps {
  readonly notice: NoticeDeps;
  readonly env: EnvSource;
  readonly parser?: ShellParser;
}

/** Zasady odmowy: rodzaj, głowa grupy i zmienna listy. */
const RULES: Readonly<Record<RoleEvent, Partial<Record<RuleKind, readonly [string, string]>>>> = {
  glowny: {
    narzedzia: [MAIN_TOOLS, MAIN_TOOLS_LIST], mcp: [MAIN_MCP, MAIN_MCP_LIST],
    powloka: [MAIN_SHELL, MAIN_SHELL_LIST], pliki: [MAIN_FILES, MAIN_FILES_LIST],
  },
  agent_w_tle: {
    narzedzia: [BG_TOOLS, BG_TOOLS_LIST], mcp: [BG_MCP, BG_MCP_LIST],
    powloka: [BG_SHELL, BG_SHELL_LIST], pliki: [BG_FILES, BG_FILES_LIST],
  },
  podagent_sesji: { narzedzia: [SESSION_HELPERS, SESSION_HELPERS_TOOLS], powloka: [SESSION_HELPERS, SESSION_HELPERS_SHELL] },
  podagent_orkiestratora: { narzedzia: [WF_HELPERS, WF_HELPERS_TOOLS], powloka: [WF_HELPERS, WF_HELPERS_SHELL] },
};

/** Wartości przyjmowane dla rodzaju zakazu. */
const VALUES: Readonly<Record<RuleKind, readonly string[]>> = { narzedzia: TOOLS, mcp: SERVERS_MCP, powloka: PROGRAMS_SHELL, pliki: EXTENSIONS };

/** Klucze opisów ról w katalogu komunikatów. */
const DESCRIPTIONS_ROLES: Readonly<Record<RoleEvent, string>> = {
  glowny: "work_mode.account_rules.role_main",
  agent_w_tle: "work_mode.account_rules.role_background",
  podagent_sesji: "work_mode.account_rules.role_session_helper",
  podagent_orkiestratora: "work_mode.account_rules.role_orchestrator_helper",
};

/** Wartość zmiennej bez białych znaków na brzegach albo undefined. */
function raw(name: string, env: EnvSource): string | undefined {
  const value = env[name];
  return value === undefined || value === null ? undefined : pythonStrip(String(value));
}

/** `1` daje prawdę, `0` fałsz, brak albo inna wartość daje `fallback`. */
function switchValue(name: string, fallback: boolean, env: EnvSource): boolean {
  const value = raw(name, env) || "";
  return value === "1" ? true : value === "0" ? false : fallback;
}

/** Liczba całkowita z zakresu; brak albo wartość spoza zakresu daje `fallback`. */
function integer<T>(name: string, fallback: T, low: number, high: number, env: EnvSource): number | T {
  const text = raw(name, env) || "";
  if (!pythonIsDigit(text)) return fallback;
  const value = pythonIntFromDigits(text);
  return BigInt(low) <= value && value <= BigInt(high) ? Number(value) : fallback;
}

/** Lista po przecinkach z wartości dozwolonych, bez powtórzeń; błąd daje `fallback` w całości. */
function values(name: string, allowed: readonly string[], fallback: readonly string[], env: EnvSource): string[] {
  const text = raw(name, env);
  if (!text) return [...fallback];
  const items = text.split(",").map(pythonStrip);
  if (items.some((item) => !allowed.includes(item)) || new Set(items).size !== items.length) return [...fallback];
  return items;
}

/** Jedna z wartości dozwolonych; inaczej `fallback`. */
function choice(name: string, allowed: readonly string[], fallback: string, env: EnvSource): string {
  const value = raw(name, env);
  return value !== undefined && allowed.includes(value) ? value : fallback;
}

/** Czy grupa działa (głowa równa 1). */
function enabled(head: string, env: EnvSource, fallback = false): boolean {
  return switchValue(head, fallback, env);
}

/** Lista członka grupy, gdy głowa jest równa 1; inaczej pusta. */
function groupMemberList(head: string, name: string, allowed: readonly string[], env: EnvSource): string[] {
  return enabled(head, env) ? values(name, allowed, [], env) : [];
}

/** Wartości zmiennych obecne w środowisku (do przekazania procesowi agenta). */
function snapshot(names: readonly string[], env: EnvSource): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of names) {
    const value = env[name];
    if (value !== undefined && value !== null) result[name] = pythonStrip(String(value));
  }
  return result;
}

/** Klucze stanu dla nazw blokad z pliku konta; nieznane pomijane, bez powtórzeń. */
function lockKeys(names: readonly string[]): string[] {
  const keys: string[] = [];
  for (const name of names) {
    const stripped = pythonStrip(name);
    if (!name || !stripped) continue;
    const key = Object.hasOwn(LOCK_CONFIG_NAMES, stripped) ? (LOCK_CONFIG_NAMES[stripped] as string) : stripped;
    if ((LOCKS as readonly string[]).includes(key) && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

/** Zbiory zasad dla zdarzenia. */
function roleEvents(event: PyDict | null, env: EnvSource): RoleEvent[] {
  const agentId = pyTruthy(event?.["agent_id"]);
  if (env[SUBAGENT_VARIABLE] === "1") return agentId ? ["agent_w_tle", "podagent_orkiestratora"] : ["agent_w_tle"];
  return agentId ? ["podagent_sesji"] : ["glowny"];
}

/**
 * Nazwy programów polecenia: rdzenie i przedrostki odcinków; bez parsera słowa na początku
 * odcinków.
 */
function programsShell(command: string, parser: ShellParser | undefined): string[] {
  try {
    if (!parser) throw new Error("no parser");
    const result: string[] = [];
    for (const [core, prefixes] of parser.commands(command)) {
      for (const prefix of prefixes) result.push(parser.name([prefix]));
      if (core.length > 0) result.push(parser.name(core));
    }
    return result;
  } catch {
    const pattern = new RegExp(`(?:^|[;&|(][${PYTHON_SPACE_CLASS}]*)([${PYTHON_WORD_CLASS}./-]+)`, "gu");
    return [...command.matchAll(pattern)].map((match) => (match[1] as string).slice((match[1] as string).lastIndexOf("/") + 1));
  }
}

/** Polecenie powłoki z wejścia narzędzia albo undefined. */
function commandOf(tool: string, input: PyDict): string | undefined {
  if (tool === "Bash" || tool === "PowerShell" || tool === "Monitor") return pyStr(pyTruthy(input["command"]) ? input["command"] : "");
  if (tool.startsWith("mcp__")) {
    for (const field of ["command", "cmd", "script", "polecenie", "exec", "execute", "shell"]) {
      if (typeof input[field] === "string") return input[field] as string;
    }
  }
  return undefined;
}

/** Powód odmowy narzędzia według pliku konta albo null. */
function refusalTools(event: PyDict | null, deps: AccountRulesDeps): string | null {
  const route = (key: string, params: MessageValues): string => routeNotice(deps.notice, key, params);
  const toolName = event?.["tool_name"];
  const rawTool = pyStr(pyTruthy(toolName) ? toolName : "");
  const tool = nativeToolName(rawTool);
  const toolInput = event?.["tool_input"];
  const input: PyDict = isPyDict(toolInput) ? toolInput : {};
  for (const role of roleEvents(event, deps.env)) {
    const who = deps.notice.messages.text(DESCRIPTIONS_ROLES[role]);
    for (const [kind, [head, variable]] of Object.entries(RULES[role]) as [RuleKind, readonly [string, string]][]) {
      const disabled = groupMemberList(head, variable, VALUES[kind], deps.env);
      if (disabled.length === 0) continue;
      if (kind === "narzedzia" && (disabled.includes(tool) || disabled.includes(rawTool) || ((tool === "Agent" || tool === "Task") && (disabled.includes("Agent") || disabled.includes("Task"))))) {
        return route("work_mode.account_rules.tool", { tool, role: who, variable });
      }
      if (kind === "mcp") {
        const server = /^mcp__([^\n]+?)__/u.exec(rawTool);
        if (server && disabled.includes(server[1] as string)) return route("work_mode.account_rules.mcp", { server: server[1] as string, role: who, variable });
      }
      if (kind === "powloka") {
        const command = commandOf(tool, input);
        if (command) {
          const hits = [...new Set(programsShell(command, deps.parser))].filter((name) => disabled.includes(name)).sort();
          if (hits.length > 0) return route("work_mode.account_rules.shell", { programs: hits.join(", "), role: who, variable });
        }
      }
      if (kind === "pliki" && TOOLS_FILE.includes(tool)) {
        const path = pyStr(pyTruthy(input["file_path"]) ? input["file_path"] : pyTruthy(input["notebook_path"]) ? input["notebook_path"] : "");
        const base = path.slice(path.lastIndexOf("/") + 1);
        const extension = base.includes(".") ? path.slice(path.lastIndexOf(".") + 1).toLowerCase() : "";
        if (disabled.includes(extension)) return route("work_mode.account_rules.files", { extension, role: who, variable });
      }
    }
  }
  return null;
}

/** Blokady wymuszone plikiem konta dla wywołującego. */
function forcedLocks(event: PyDict | null, env: EnvSource): string[] {
  const role = roleEvents(event, env);
  if (role.includes("glowny")) return lockKeys(groupMemberList(MAIN_LOCKS, MAIN_LOCKS_LIST, LOCK_NAMES, env));
  if (role.includes("agent_w_tle")) return lockKeys(groupMemberList(BG_LOCKS, BG_LOCKS_LIST, LOCK_NAMES, env));
  return [];
}

/** Stan do oceny narzędzia z blokadami wymuszonymi (kopia). */
function withForcedLocks(state: PyDict, event: PyDict | null, env: EnvSource): PyDict {
  const forced = forcedLocks(event, env);
  const locks = isPyDict(state) ? state["blokady"] : undefined;
  if (forced.length === 0 || !isPyDict(locks)) return state;
  const merged: PyDict = { ...locks };
  for (const key of forced) if (Object.hasOwn(locks, key)) merged[key] = true;
  return { ...state, blokady: merged };
}

/** Czy wątek główny orkiestratora może pisać do podagentów (brak = tak). */
function messagesOrchestrator(env: EnvSource): boolean {
  return switchValue(WF_MESSAGES, true, env);
}

/** Blokady startowe sesji z pliku konta albo null. */
function locksStartupAccounts(env: EnvSource): string[] | null {
  if (!enabled(MAIN_LOCKS_DEFAULT, env)) return null;
  return lockKeys(values(MAIN_LOCKS_DEFAULT_LIST, LOCK_NAMES, [], env));
}

/** Próg pracy masowej z pliku konta; brak daje `fallback`. */
function filesLimitBulk(fallback: number, env: EnvSource): number {
  return enabled(MAIN_BULK, env) ? integer(MAIN_BULK_FILES, fallback, 1, 100000, env) : fallback;
}

/** Progi limitów czekania z pliku konta; tylko ustawione i poprawne. */
function limitsWaiting(env: EnvSource): Record<string, number> {
  if (!enabled(MAIN_WAIT, env)) return {};
  const all: Record<string, number | null> = {
    bash_timeout_ms: integer(MAIN_WAIT_BASH_MS, null, 1000, 600000, env),
    agent_result_wait_s: integer(MAIN_WAIT_RESULT_S, null, 1, 1800, env),
    sleep_s: integer(MAIN_WAIT_SLEEP_S, null, 1, 3600, env),
  };
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(all)) if (value !== null) result[key] = value;
  return result;
}

/** Okno odpowiedzi i włączanie ciszy przy pracy z pliku konta; tylko ustawione i poprawne. */
function chatSilenceTuning(env: EnvSource): { operator_reply_window_s?: number; auto_on_work?: boolean } {
  if (!enabled(MAIN_CHAT, env)) return {};
  const window = integer(MAIN_CHAT_WINDOW_S, null, 0, 86400, env);
  const work = choice(MAIN_CHAT_ON_WORK, ["1", "0"], "", env);
  const result: { operator_reply_window_s?: number; auto_on_work?: boolean } = {};
  if (window !== null) result.operator_reply_window_s = window;
  if (work) result.auto_on_work = work === "1";
  return result;
}

/** Cykl nadzorcy domyślnego z pliku konta (minuty jako tekst) albo null. */
function minutesSupervisor(env: EnvSource): string | null {
  if (!enabled(MAIN_SUPERVISOR, env)) return null;
  return String(integer(MAIN_SUPERVISOR_MINUTES, 10, 1, 1440, env));
}

export {
  AGENT_TYPES, AGENT_ROLES, EFFORTY, MODELS, MODEL_ACCOUNTS, LOCKS, LOCK_CONFIG_NAMES, LOCK_NAMES, TOOLS, SERVERS_MCP, PROGRAMS_SHELL,
  EXTENSIONS, TOOLS_AGENTS_IN_BACKGROUND, TOOLS_FILE, RULES, VALUES, FOR_BACKGROUND_AGENT, FOR_ORCHESTRATOR, SUBAGENT_VARIABLE,
  ORCHESTRATOR_MODE_VARIABLE, MAIN_AGENT_TOOLS, MAIN_AGENT_TOOLS_LIST, BG_REQUESTS, BG_REQUESTS_MAX,
  switchValue, integer, values, choice, enabled, groupMemberList, snapshot, lockKeys, roleEvents, refusalTools, forcedLocks,
  withForcedLocks, messagesOrchestrator, locksStartupAccounts, filesLimitBulk, limitsWaiting, chatSilenceTuning, minutesSupervisor,
};
export type { RoleEvent, RuleKind, ShellParser, AccountRulesDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
