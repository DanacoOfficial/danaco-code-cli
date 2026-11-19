// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Tabela zmian nazw narzędzi, programów, poleceń i parametrów: nazwa serwera MCP Danaco → nazwa natywna.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const DANACO_SERVER_PREFIX = "mcp__Danaco__";
/** Wykaz przeniesienia narzędzi natywnych: źródło nazw bez ładowania kodu narzędzi. */
const IMPORT_RECORD = join(import.meta.dir, "..", "tools", "native", "IMPORT.json");

let importedNames: ReadonlySet<string> | undefined;

function isNativeToolName(name: string): boolean {
  if (importedNames === undefined) {
    const record = JSON.parse(readFileSync(IMPORT_RECORD, "utf8")) as { tools: { name: string }[] };
    importedNames = new Set(record.tools.map((tool) => tool.name));
  }
  return importedNames.has(name);
}

const TOOL_RENAMES: Readonly<Record<string, string>> = { Jobs: "Work" };

const PROGRAM_RENAMES: Readonly<Record<string, string>> = { shell: "terminal" };

const VM_FAMILY = "Vm*";

/** Klucz tabel parametrów to narzędzie natywne albo rodzina `Vm*`. */
const PARAMETER_RENAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  Work: { job_id: "work_id", since: "cursor" },
  Monitor: { job_id: "work_id" },
  Bash: { shell: "session_name" },
  PowerShell: { shell: "session_name" },
  ProgramsRun: { keep_job: "keep_work" },
  [VM_FAMILY]: { job: "vm_session" },
};

const REMOVED_PARAMETERS: Readonly<Record<string, readonly string[]>> = {
  Work: ["wait_s", "wait_for", "until", "save_to"],
  Monitor: ["wait_s"],
  Bash: ["background", "run_in_background", "save_to"],
  PowerShell: ["background", "run_in_background", "save_to"],
  Read: ["save_to"],
  SearchFile: ["save_to"],
  SearchContent: ["save_to"],
  AgentResult: ["wait_s"],
  [VM_FAMILY]: ["wait_s"],
};

const COMMAND_RENAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = { Work: { shells: "sessions" } };

const REMOVED_COMMANDS: Readonly<Record<string, readonly string[]>> = { Work: ["wait_any"] };

const COMMAND_PARAMETER = "action";

interface RenamedInput {
  input: Record<string, unknown>;
  dropped: string[];
}

function own<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

function tableKeys(tool: string): string[] {
  return tool.startsWith(VM_FAMILY.slice(0, -1)) ? [tool, VM_FAMILY] : [tool];
}

/** Nazwa natywna dla nazwy z reguły: bez przedrostka serwera MCP Danaco i po zmianie nazwy narzędzia. */
function nativeToolName(name: string): string {
  const bare = name.startsWith(DANACO_SERVER_PREFIX) ? name.slice(DANACO_SERVER_PREFIX.length) : name;
  return own(TOOL_RENAMES, bare) ?? bare;
}

/** Nazwy, pod którymi narzędzie natywne występuje w regułach pisanych dla serwera MCP Danaco. */
function formerToolNames(native: string): string[] {
  const former = Object.entries(TOOL_RENAMES)
    .filter(([, renamed]) => renamed === native)
    .map(([name]) => name);
  return [DANACO_SERVER_PREFIX + native, ...former.flatMap((name) => [name, DANACO_SERVER_PREFIX + name])];
}

function nativeProgramName(name: string): string {
  return own(PROGRAM_RENAMES, name) ?? name;
}

function renamedCommand(tool: string, value: unknown, dropped: string[]): unknown {
  if (typeof value !== "string") return value;
  if (own(REMOVED_COMMANDS, tool)?.includes(value) === true) {
    dropped.push(COMMAND_PARAMETER + "=" + value);
    return undefined;
  }
  return own(own(COMMAND_RENAMES, tool) ?? {}, value) ?? value;
}

/** Wejście zapisane nazwami MCP w postaci natywnej; parametr natywny podany wprost ma pierwszeństwo. */
function renameInput(tool: string, input: Readonly<Record<string, unknown>>): RenamedInput {
  const keys = tableKeys(tool);
  const renames = Object.assign({}, ...keys.map((key) => own(PARAMETER_RENAMES, key) ?? {})) as Record<string, string>;
  const removed = keys.flatMap((key) => own(REMOVED_PARAMETERS, key) ?? []);
  const dropped: string[] = [];
  const output: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(input)) {
    if (removed.includes(name)) {
      dropped.push(name);
      continue;
    }
    const target = own(renames, name) ?? name;
    if (target !== name && Object.hasOwn(input, target)) continue;
    const renamed = name === COMMAND_PARAMETER ? renamedCommand(tool, value, dropped) : value;
    if (renamed !== undefined) output[target] = renamed;
  }
  return { input: output, dropped };
}

export {
  COMMAND_RENAMES,
  DANACO_SERVER_PREFIX,
  PARAMETER_RENAMES,
  PROGRAM_RENAMES,
  REMOVED_COMMANDS,
  REMOVED_PARAMETERS,
  TOOL_RENAMES,
  formerToolNames,
  isNativeToolName,
  nativeProgramName,
  nativeToolName,
  renameInput,
};
export type { RenamedInput };
