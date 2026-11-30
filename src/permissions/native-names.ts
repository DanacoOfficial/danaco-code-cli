// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: native-names (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł utrzymuje tabele zmiany nazw narzędzi, programów, poleceń i parametrów
//   odwzorowujące nazwy serwera MCP Danaco na nazwy natywne oraz przekształca wejście narzędzia do
//   postaci natywnej, pomijając parametry i polecenia wycofane.
// Zależności: moduł korzysta z loadera zasobów `readResource` sektora core.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readResource } from "../core/resources.ts";

/** Przedrostek, którym serwer MCP Danaco poprzedza nazwy udostępnianych narzędzi. */
const DANACO_SERVER_PREFIX = "mcp__Danaco__";
/** Wykaz przeniesienia narzędzi natywnych: źródło nazw bez ładowania kodu narzędzi. */
const IMPORT_RECORD = "tools/native/IMPORT.json";

let importedNames: ReadonlySet<string> | undefined;

/**
 * Sprawdza, czy podana nazwa odpowiada narzędziu natywnemu wymienionemu w wykazie przeniesienia.
 * Wykaz jest wczytywany jednorazowo i zapamiętywany na czas działania.
 *
 * @param name Nazwa narzędzia poddawana sprawdzeniu.
 * @returns Wartość logiczna „prawda”, gdy nazwa odpowiada narzędziu natywnemu.
 * @throws Error, gdy wykazu przeniesienia nie można odczytać ani przetworzyć.
 */
function isNativeToolName(name: string): boolean {
  if (importedNames === undefined) {
    const record = JSON.parse(readResource(IMPORT_RECORD)) as { tools: { name: string }[] };
    importedNames = new Set(record.tools.map((tool) => tool.name));
  }
  return importedNames.has(name);
}

/** Mapa zmiany nazw narzędzi odwzorowująca nazwę historyczną na nazwę natywną. */
const TOOL_RENAMES: Readonly<Record<string, string>> = { Jobs: "Work" };

/** Mapa zmiany nazw programów katalogu odwzorowująca nazwę historyczną na nazwę natywną. */
const PROGRAM_RENAMES: Readonly<Record<string, string>> = { shell: "terminal" };

const VM_FAMILY = "Vm*";

/** Mapa zmiany nazw parametrów narzędzi; kluczem jest nazwa narzędzia natywnego albo rodzina `Vm*`. */
const PARAMETER_RENAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  Work: { job_id: "work_id", since: "cursor" },
  Monitor: { job_id: "work_id" },
  Bash: { shell: "session_name" },
  PowerShell: { shell: "session_name" },
  ProgramsRun: { keep_job: "keep_work" },
  [VM_FAMILY]: { job: "vm_session" },
};

/** Mapa parametrów wycofanych dla poszczególnych narzędzi. */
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

/** Mapa zmiany nazw poleceń w polu działania poszczególnych narzędzi. */
const COMMAND_RENAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = { Work: { shells: "sessions" } };

/** Mapa poleceń wycofanych dla poszczególnych narzędzi. */
const REMOVED_COMMANDS: Readonly<Record<string, readonly string[]>> = { Work: ["wait_any"] };

const COMMAND_PARAMETER = "action";

/**
 * Wynik przekształcenia wejścia narzędzia. Pole `input` zawiera wejście w postaci natywnej, a pole
 * `dropped` listę nazw parametrów i poleceń pominiętych podczas przekształcenia.
 */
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

/**
 * Wyznacza nazwę natywną dla nazwy użytej w regule, usuwając przedrostek serwera MCP Danaco oraz
 * stosując mapę zmiany nazw narzędzi.
 *
 * @param name Nazwa narzędzia zapisana w regule.
 * @returns Nazwa natywna narzędzia.
 */
function nativeToolName(name: string): string {
  const bare = name.startsWith(DANACO_SERVER_PREFIX) ? name.slice(DANACO_SERVER_PREFIX.length) : name;
  return own(TOOL_RENAMES, bare) ?? bare;
}

/**
 * Zwraca nazwy, pod którymi narzędzie natywne może występować w regułach pisanych dla serwera MCP
 * Danaco, obejmujące nazwę bieżącą oraz nazwy historyczne wraz z ich postaciami z przedrostkiem.
 *
 * @param native Nazwa natywna narzędzia.
 * @returns Lista nazw rozpoznawanych jako odwołania do danego narzędzia.
 */
function formerToolNames(native: string): string[] {
  const former = Object.entries(TOOL_RENAMES)
    .filter(([, renamed]) => renamed === native)
    .map(([name]) => name);
  return [DANACO_SERVER_PREFIX + native, ...former.flatMap((name) => [name, DANACO_SERVER_PREFIX + name])];
}

/**
 * Wyznacza nazwę natywną programu katalogu, stosując mapę zmiany nazw programów.
 *
 * @param name Nazwa programu zapisana w regule.
 * @returns Nazwa natywna programu.
 */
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

/**
 * Przekształca wejście narzędzia zapisane nazwami serwera MCP Danaco do postaci natywnej, zmieniając
 * nazwy parametrów i poleceń oraz pomijając parametry i polecenia wycofane. Parametr natywny podany
 * wprost ma pierwszeństwo przed wartością pochodzącą ze zmiany nazwy.
 *
 * @param tool Nazwa narzędzia, którego wejście jest przekształcane.
 * @param input Wejście narzędzia zapisane nazwami serwera MCP Danaco.
 * @returns Struktura z przekształconym wejściem oraz listą pominiętych nazw.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
