// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-tool-evaluate.
//
// Odpowiedzialność: moduł rozstrzyga ocenę trybu pracy dla wywołania narzędzia — egzekwuje ochronę
// stanu, blokady sesji oraz zasady stałe, zwracając odmowę albo prośbę o potwierdzenie wraz z
// uzasadnieniem.
//
// Zależności: moduły guards/python-os, python-regex i guards/secrets-guard oraz moduły work-mode
// event-tool-protection, event-tool-ports, rules-deps, rules, state, python-string-ops i python-value.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { PythonTypeError } from "../guards/python-os.ts";
import { pythonRegex } from "../python-regex.ts";
import { PATHS_FILE, killingClient, protectsMechanism, relatedFromState, withSource, writeToClient } from "./event-tool-protection.ts";
import type { ToolDeps, Verdict } from "./event-tool-ports.ts";
import { route } from "./rules-deps.ts";
import * as R from "./rules.ts";
import { withoutHeredoc } from "../guards/secrets-guard.ts";
import { active } from "./state.ts";
import { pyStrOf } from "./python-string-ops.ts";
import { isPyDict, pyTruthy, pythonDumps } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

/** Narzędzia MCP uruchamiające program bez pola z poleceniem powłoki; rozbiór poleceń ich nie obejmuje, więc są rozpoznawane po nazwie. */
const MCP_STARTING = new Set(["danaco_programs_run", "danaco_vm_catalog", "run", "vm", "ProgramsRun", "VmCatalog"]);
const DANACO_SERVER_PREFIX = "mcp__Danaco__";
const MCP_RETIRED_NAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "danaco-programs-mcp": {
    szukaj: "danaco_programs_search", opis: "danaco_programs_describe", uruchom: "danaco_programs_run",
    dzialy: "danaco_programs_catalog", lista: "danaco_programs_catalog", maszyny: "danaco_vm_catalog", maszyna: "danaco_vm_catalog",
  },
  "danaco-agents-mcp": {
    agent_uruchom: "danaco_agent_start", agent_wynik: "danaco_agent_result", agent_wiadomosc: "danaco_agent_send",
    agent_zatrzymaj: "danaco_agent_stop", agent_lista: "danaco_agent_list",
  },
};
const TOOLS_SESSION = new Set(["stop_session", "detach_session", "archive_session", "delete_session", "clear_session", "move_to_cloud", "set_session_permission_mode"]);
const TOOLS_QUESTIONS = new Set(["AskUserQuestion", "ExitPlanMode", "EnterPlanMode"]);
const TOOLS_READ = new Set(["Read", "NotebookRead"]);
const MCP_ADDRESS_FIELDS = ["url", "uri", "href", "link", "address", "adres", "target_url"];
const MCP_FIELDS_PATHS = ["path", "file_path", "filepath", "file", "filename", "paths", "files", "source", "destination", "target", "sciezka", "plik", "katalog", "directory", "dir"];
const MCP_FIELDS_FILES = ["files", "paths", "input_files"];
const MCP_RESULTS_LOCAL = new Set(["danaco_programs_run", "run", "ProgramsRun"]);
const MCP_TEXT_FOR_AGENT = new Set(["danaco_agent_start", "danaco_agent_send", "agent_run", "agent_message", "AgentStart", "AgentSend"]);

const ADDRESS_LOCAL = pythonRegex(String.raw`^(https?|wss?)://(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)(:\d+)?(/|$)`, { ignoreCase: true });
const ADDRESS_REMOTE = pythonRegex(String.raw`^(https?|wss?|ftp)://`, { ignoreCase: true });
const MCP_NETWORK = pythonRegex(
  String.raw`(web_?search|search_?(web|internet|google|online)|web_?fetch|fetch_?(url|page|html|web|site)|http_?(get|post|request)|scrape|crawl)`, { ignoreCase: true },
);
const MCP_QUESTIONS = pythonRegex(
  String.raw`(ask_?(user|question|human|owner|operator)|request_?(user_?)?input|elicit|get_?user_?input|human_?input|user_?confirm)`, { ignoreCase: true },
);
const MCP_CHANGE_FILE = pythonRegex(
  String.raw`((^|_)(write|edit|create|save|upload|delete|remove|unlink|move|rename|mkdir|trash|append|patch|copy|rm|rmdir)(_|$)|^notebookedit$|^vm\w+(upload|install)$|^git(commit|branch)$)`,
  { ignoreCase: true },
);
const MCP_REMOVAL_FILE = pythonRegex(String.raw`(^|_)(delete|remove|unlink|trash|rm|rmdir)(_|$)`, { ignoreCase: true });
const TEXT_SENDING_TOOL = pythonRegex(String.raw`send|message|notif|terminal|prompt|slash|push`, { ignoreCase: true });
const PASSWORDS_COMMAND = pythonRegex(String.raw`^\s*/(?:danaco-praca:)?(?:haslo|auth|password)(?:-[\wąćęłńóśźż]+)?(?=\s|$)`, { multiline: true });

/**
 * Wyznacza ostatni człon nazwy narzędzia po podziale względem podwójnego podkreślenia.
 *
 * @param tool Nazwa narzędzia.
 * @returns Ostatni człon nazwy narzędzia.
 */
function lastSegment(tool: string): string {
  const parts = tool.split("__");
  return parts[parts.length - 1] as string;
}

/**
 * Sprowadza wartość do tekstu, traktując wartość fałszywą jak łańcuch pusty.
 *
 * @param value Wartość wejściowa.
 * @returns Reprezentacja tekstowa wartości albo łańcuch pusty.
 */
function textOf(value: PyValue | undefined): string {
  return pyTruthy(value) ? pyStrOf(value) : "";
}

/** Wszystkie łańcuchy w strukturze wejścia narzędzia, do wykrycia podrzuconego polecenia. */
function valuesText(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(valuesText);
  if (isPyDict(value as PyValue)) return Object.values(value as PyDict).flatMap(valuesText);
  return [];
}

/** Wartości pól ścieżek narzędzia MCP: napisy i listy napisów. */
function mcpPaths(input: PyDict): string[] {
  const result: string[] = [];
  for (const field of MCP_FIELDS_PATHS) {
    const value = input[field];
    if (typeof value === "string" && value.trim() !== "") result.push(value);
    else if (Array.isArray(value)) result.push(...value.filter((item): item is string => typeof item === "string" && item.trim() !== ""));
  }
  return result;
}

/** Zdalny adres w polu adresu narzędzia MCP, na przykład przeglądarki. */
function addressNetworkMcp(tool: string, input: PyDict): string | null {
  if (!tool.startsWith("mcp__")) return null;
  for (const field of MCP_ADDRESS_FIELDS) {
    const value = input[field];
    if (typeof value === "string" && ADDRESS_REMOTE.test(value.trim()) && !ADDRESS_LOCAL.test(value.trim())) return Array.from(value.trim()).slice(0, 200).join("");
  }
  return null;
}

/** Nazwa obowiązująca, gdy narzędzie serwera Danaco jest wywołane nazwą wycofaną. */
function retiredMcpName(tool: string): string | null {
  if (!tool.startsWith("mcp__") || !tool.slice(5).includes("__")) return null;
  const rest = tool.slice(5);
  const index = rest.lastIndexOf("__");
  const server = rest.slice(0, index);
  const name = rest.slice(index + 2);
  for (const [known, names] of Object.entries(MCP_RETIRED_NAMES)) {
    if (server.endsWith(known) && Object.hasOwn(names, name)) return names[name] as string;
  }
  return null;
}

/** Ścieżki, do których narzędzie zapisuje: pliki narzędzi plikowych i wyniki programów MCP. */
function toolsWriteTargets(tool: string, input: PyDict): string[] {
  const targets: string[] = [];
  if (R.fileWriteTool(tool)) {
    for (const field of PATHS_FILE) if (pyTruthy(input[field])) targets.push(pyStrOf(input[field]));
  } else if (tool.startsWith("mcp__")) {
    for (const field of ["results_dir", "output", "out"]) if (typeof input[field] === "string" && input[field] !== "") targets.push(input[field] as string);
  }
  return targets;
}

/** Elementy pola jak przy iteracji w Pythonie: lista, napis po znakach i słownik po kluczach. */
function iterate(value: PyValue | undefined): string[] {
  if (!pyTruthy(value)) return [];
  if (Array.isArray(value)) return value as string[];
  if (typeof value === "string") return Array.from(value);
  if (isPyDict(value)) return Object.keys(value);
  throw new PythonTypeError(`'${typeof value === "number" ? "int" : "bool"}' object is not iterable`);
}

/** Zasady serwera egzekwowane dla każdego narzędzia: sekrety i dysk systemowy. */
function hardRules(deps: ToolDeps, tool: string, input: PyDict, cwd: string, shell: string | null): Verdict {
  const { secrets, disk } = deps.ports.guards;
  const rules = deps.rules;
  if (shell !== null) {
    const result = secrets.evaluate(shell, cwd);
    if (result && result[0] === "deny") return ["deny", route(rules, "guard.secrets.prefix", { reason: result[1] })];
    for (const code of R.builtinCode(shell)[0]) {
      const path = secrets.codeReadsSecret(code, cwd);
      if (path) return ["deny", route(rules, "guard.secrets.inline_code_read", { path })];
    }
  }
  if (TOOLS_READ.has(tool) || (tool === "Grep" && input["output_mode"] === "content")) {
    for (const field of [...PATHS_FILE, "glob"]) {
      const path = textOf(input[field]);
      if (path && secrets.secretPath(path, cwd)) return ["deny", route(rules, "guard.secrets.read_tool", { path, tool })];
    }
  }
  if (tool.startsWith("mcp__")) {
    for (const field of MCP_FIELDS_FILES) {
      for (const path of iterate(input[field])) {
        if (typeof path === "string" && path && secrets.secretPath(path, cwd)) return ["deny", route(rules, "guard.secrets.mcp_file", { tool, path })];
      }
    }
  }
  if (shell !== null) {
    const result = disk.evaluate(shell, cwd);
    if (result) return [result[0], route(rules, "guard.disk.prefix", { reason: result[1] })];
  }
  for (const path of toolsWriteTargets(tool, input)) {
    const result = disk.evaluateFileWrite(path, cwd);
    if (result) return [result[0], route(rules, "guard.disk.prefix", { reason: result[1] })];
  }
  return null;
}

/** `/danaco-work-scope-on`: zapis tylko w podanych katalogach, także dla wyników programów MCP i poleceń powłoki. */
function refusalScope(deps: ToolDeps, state: PyDict, tool: string, input: PyDict, shell: string | null, cwd: string, sessionId: string): string | null {
  const scope = pyTruthy(state["scope"]) ? (state["scope"] as PyDict) : {};
  if (!pyTruthy(scope["enabled"])) return null;
  let targets = toolsWriteTargets(tool, input);
  let undetermined: string | null = null;
  if (shell) {
    const [more, unknown] = R.scopeTargets(deps.rules, shell, 0, cwd);
    undetermined = unknown;
    targets = [...targets, ...more];
  }
  const directories = pyTruthy(scope["dirs"]) ? (scope["dirs"] as string[]) : [];
  return R.scopeLock(deps.rules, targets, directories, cwd, deps.ports.scopeDirectories(sessionId), undetermined);
}

/**
 * Rozstrzyga ocenę trybu pracy dla wywołania narzędzia, zwracając odmowę albo prośbę o
 * potwierdzenie wraz z uzasadnieniem. Reguły oceniają wejście podane przez model; znacznik
 * przeniesienia w tło dotyczy wyłącznie blokady czekania, aby polecenie wstrzymania nie było
 * odrzucane, gdy tryb pracy i tak przeniesie je w tło.
 *
 * @param deps Zależności oceny narzędzi.
 * @param event Słownik danych zdarzenia zawierający nazwę i wejście narzędzia.
 * @param state Stan sesji z blokadami i zakresem pracy.
 * @param directory Katalog stanu trybu pracy.
 * @param movesToBackground Znacznik przeniesienia polecenia w tło.
 * @param agent Znacznik oceny w kontekście agenta podrzędnego.
 * @returns Werdykt oceny: odmowa albo prośba o potwierdzenie z uzasadnieniem, albo wartość null.
 */
function evaluateTool(deps: ToolDeps, event: PyDict, state: PyDict, directory: string, movesToBackground = false, agent = false): Verdict {
  const rules = deps.rules;
  const env = deps.env;
  const tool = textOf(event["tool_name"]);
  const input: PyDict = isPyDict(event["tool_input"]) && pyTruthy(event["tool_input"]) ? (event["tool_input"] as PyDict) : {};
  const cwd = textOf(event["cwd"]);
  const raw = pythonDumps(input, false, false);
  const shell = R.commandShell(tool, input);
  const locks = state["blokady"] as PyDict;
  const work = pyTruthy((state["praca"] as PyDict)["wlaczona"]);
  const lock = (name: string): boolean => pyTruthy(locks[name]);
  const deny = (reason: string): Verdict => ["deny", reason];

  const current = retiredMcpName(tool);
  if (current) return deny(route(rules, "work_mode.event.mcp_retired_tool", { tool, new: current }));
  const stateInput = R.fileWriteTool(tool) ? PATHS_FILE.map((field) => textOf(input[field])).join("\n") : raw;
  if (relatedFromState(stateInput, directory, env)) return deny(route(rules, "work_mode.event.state_protected"));
  if (tool === "Skill" || tool === "SlashCommand") {
    const canonical = deps.ports.commands.canon(textOf(input["skill"]) || textOf(input["command"]) || textOf(input["name"]));
    if (canonical) return deny(route(rules, "work_mode.event.skill_command_denied", { command: canonical }));
  }
  let injected = false;
  if (shell !== null) {
    const cleaned = withoutHeredoc(shell);
    injected = deps.ports.commands.recognizes(cleaned) || (R.startsAgent(cleaned) && deps.ports.commands.containsToken(cleaned));
  } else if (TEXT_SENDING_TOOL.test(tool) || MCP_TEXT_FOR_AGENT.has(lastSegment(tool))) {
    injected = valuesText(input).some((text) => deps.ports.commands.recognizes(text) || PASSWORDS_COMMAND.test(text));
  }
  if (injected) return deny(route(rules, "work_mode.event.command_injection"));
  if (shell !== null && R.tooLargeToAnalyse(shell, env)) return deny(route(rules, "work_mode.event.command_too_large"));
  if (active(state).length > 0) {
    const result = protectsMechanism(deps, tool, input, shell, cwd, textOf(event["transcript_path"]));
    if (result) return deny(result);
    if (shell) {
      const resumed = R.resumeSession(rules, shell);
      if (resumed) return deny(resumed);
    }
  }

  if (lock("bash") && (["Bash", "PowerShell", "Monitor"].includes(tool) || (shell !== null && tool.startsWith("mcp__")))) return deny(route(rules, "work_mode.lock.bash", { tool }));
  if (lock("podagenci")) {
    const result = R.denySubagentTool(rules, tool, input) || (shell ? R.subagentsLockShell(rules, shell) : null);
    if (result) return deny(result);
  }
  if (work && shell) {
    for (const reason of [killingClient(deps, shell, cwd), writeToClient(deps, shell, cwd)]) {
      if (reason) return deny(route(rules, "work_mode.event.work_kill_denied", { detail: reason }));
    }
  }
  if (work && TOOLS_SESSION.has(lastSegment(tool))) return deny(route(rules, "work_mode.event.work_session_tool", { tool }));
  if (work && tool.startsWith("mcp__") && !tool.startsWith(DANACO_SERVER_PREFIX) && (shell !== null || MCP_STARTING.has(lastSegment(tool)))) {
    return deny(route(rules, "work_mode.event.work_mcp_foreground", { tool }));
  }
  if (work || lock("sleep")) {
    const strict = lock("sleep");
    const result = R.waitingLockTool(rules, tool, input, strict) || (shell && tool !== "Monitor" ? R.waitingLock(rules, shell, input, strict, movesToBackground) : null);
    if (result) return deny(withSource(rules, result, work && !lock("sleep") ? "work_mode.lock.wait_source_work" : "work_mode.lock.wait_source_lock"));
  }
  if (lock("python")) {
    const result = R.lockPythonFile(rules, tool, input) || (shell ? R.lockPython(rules, shell, cwd) : null);
    if (result) return deny(result);
  }
  const short = tool.startsWith("mcp__") ? lastSegment(tool) : "";
  if ((lock("pytania") || work) && (TOOLS_QUESTIONS.has(tool) || (short && MCP_QUESTIONS.test(short))) && !deps.ports.questionAllowed(state, tool)) {
    return deny(withSource(rules, route(rules, "work_mode.lock.questions"), lock("pytania") ? "work_mode.lock.questions_source_lock" : "work_mode.lock.questions_source_work"));
  }
  if (lock("siec")) {
    const detail = route(rules, "work_mode.detail.tool", { tool });
    if (tool === "WebFetch" || tool === "WebSearch") return deny(route(rules, "work_mode.lock.network_tool", { tool, detail }));
    const address = addressNetworkMcp(tool, input);
    if (address || (short && MCP_NETWORK.test(short))) return deny(route(rules, "work_mode.lock.network_tool", { tool, detail: address || detail }));
    if (shell) {
      const result = R.networkLock(rules, shell, cwd);
      if (result) return deny(result);
    }
  }
  if (lock("zapis")) {
    if (R.fileWriteTool(tool)) return deny(route(rules, "work_mode.lock.write_tool", { tool }));
    if (short && MCP_CHANGE_FILE.test(short) && mcpPaths(input).length > 0) return deny(route(rules, "work_mode.lock.write_tool", { tool }));
    if (MCP_RESULTS_LOCAL.has(short)) {
      const results = textOf(input["results_dir"]);
      if (!results || !R.allowedManualTarget(R.expandTarget(results, null, env).replace(/\/+$/, "") + "/", env)) {
        return deny(route(rules, "work_mode.lock.write_results", { tool, target: results || "./program-results" }));
      }
    }
    if (shell) {
      const result = R.writeLock(rules, shell, cwd);
      if (result) return deny(result);
    }
  }
  if (lock("kopie")) {
    const result = (R.fileWriteTool(tool) ? R.backupLockFile(rules, tool, input, cwd) : null) || (shell ? R.backupLock(rules, shell, cwd) : null);
    if (result) return deny(result);
  }
  if (lock("usuwanie") && short && MCP_REMOVAL_FILE.test(short) && mcpPaths(input).length > 0) return deny(route(rules, "work_mode.lock.remove_tool", { tool }));
  if (lock("usuwanie") && shell) {
    const result = R.removalLock(rules, shell, cwd);
    if (result) return deny(result);
  }
  if (shell && lock("git")) {
    const result = R.lockGit(rules, shell);
    if (result) return deny(result);
  }
  if (lock("produkcja")) {
    let result = shell ? R.lockProduction(rules, shell) : null;
    if (!result) {
      const targets = [...toolsWriteTargets(tool, input), ...(shell ? R.scopeTargets(rules, shell, 0, cwd)[0] : [])];
      result = targets.length > 0 ? R.writeLockProduction(rules, targets, cwd) : null;
    }
    if (result) return deny(result);
  }
  const refusal = refusalScope(deps, state, tool, input, shell, cwd, textOf(event["session_id"])) || deps.ports.limitRefusal(state, tool, input, shell);
  if (refusal) return deny(refusal);
  if (shell) {
    if (lock("sudo")) {
      const result = R.lockSudo(rules, shell);
      if (result) return deny(result);
    }
    if (lock("masowe")) {
      const result = R.lockBulk(rules, shell, cwd, deps.ports.filesLimit(), 0, tool.startsWith("mcp__"));
      if (result) return deny(result);
    }
    if (lock("reczne")) {
      const result = R.lockManual(rules, shell, cwd);
      if (result) return deny(result);
    }
  }
  if (agent || deps.ports.unlockedPassword(event)) return null;
  return hardRules(deps, tool, input, cwd, shell);
}

export {
  MCP_STARTING, TOOLS_SESSION, TOOLS_QUESTIONS, MCP_QUESTIONS, MCP_NETWORK, MCP_CHANGE_FILE, MCP_REMOVAL_FILE, PASSWORDS_COMMAND,
  valuesText, mcpPaths, addressNetworkMcp, retiredMcpName, toolsWriteTargets, hardRules, refusalScope, evaluateTool,
};

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
