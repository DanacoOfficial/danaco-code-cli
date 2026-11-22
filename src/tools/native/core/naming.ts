// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: naming (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł egzekwuje reguły nazewnictwa narzędzi, programów, parametrów i poleceń.
//   Sprawdza zgodność nazwy ze wzorcem i słownikiem rodzin pojęciowych, obecność i czystość opisów,
//   zapis parametrów w notacji snake_case oraz brak słów zakazanych, a także wykrywa kolizje nazw
//   narzędzi między programami.
// Zależności: typy właściwości schematu oraz definicji narzędzia z modułu kontraktu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { JsonSchemaProperty, ToolDefinition } from "./contract.ts";

const NAME_PATTERN = /^[A-Z][A-Za-z0-9]*$/;
const MAX_LENGTH = 64;

/** Zamknięty słownik rodzin pojęciowych; pierwszy człon nazwy narzędzia. */
const FAMILIES: readonly string[] = ["Search", "Task", "Agent", "Vm", "Programs", "Cron", "Git", "Test", "Evidence", "Code", "Session", "Media"];

/** Zamknięta lista nazw bez rodziny. */
const BARE: readonly string[] = [
  "Read",
  "Write",
  "Edit",
  "Stat",
  "NotebookEdit",
  "Bash",
  "PowerShell",
  "Work",
  "Monitor",
  "Fetch",
  "Report",
  "Status",
  "Lsp",
  "Delete",
  "Undo",
  "PromptQuery",
  "SubpromAssist",
  "SubcorAssist",
  "SubverAssist",
];

/** Zamknięta lista dozwolonych nazw programów dostarczających narzędzia. */
const PROGRAMS: readonly string[] = ["core", "safety", "files", "terminal", "web", "tasks", "session", "agents", "programs", "vm", "cron", "lsp", "git", "verify", "prompt-query", "sub-assist", "media", "remote"];

/** Słowa niedopuszczalne w nazwach narzędzi. */
const FORBIDDEN_WORDS: readonly string[] = ["Danaco", "Shell", "Job"];

/** Wyjątki od snake_case w nazwach parametrów, zgodne z narzędziami wbudowanymi. */
const PARAMETER_EXCEPTIONS: readonly string[] = [
  "taskId",
  "blockedBy",
  "activeForm",
  "addBlockedBy",
  "removeBlockedBy",
  "addBlocks",
  "removeBlocks",
  "-A",
  "-B",
  "-C",
  "-i",
  "-n",
];

/**
 * Programy nadane przez Operatora, budowane na osobnych gałęziach; kontrola nazw je dopuszcza,
 * a lista `PROGRAMS` obejmuje je po scaleniu gałęzi programu.
 */
const ANNOUNCED_PROGRAMS: readonly string[] = [];

const PARAMETER_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const FORBIDDEN_PARAMETER = /(?:^|_)(?:jobs?|shell)(?:_|$)/;
const FORBIDDEN_TEXT = /(?<![A-Za-z])(?:shell|jobs?)(?![A-Za-z])/i;
/** Słowo zakazane w opisach narzędzi, poleceń i parametrów. */
const FORBIDDEN_BRAND = /danaco/i;
/** Zapisy dopuszczone w opisach: nazwy zmiennych środowiska `DANACO_*` oraz ścieżki plików. */
const BRAND_ALLOWED = /\$?\{?DANACO_[A-Z0-9_*]+\}?|(?:~|\.)?\/[\w.\/-]*danaco[\w.\/-]*/gi;
const COMMAND_PATTERN = /^[a-z][a-z0-9_]*$/;

/** Błąd zbiorczy reguł nazewnictwa; niesie listę wszystkich wykrytych naruszeń. */
class NamingError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super("Naruszenia reguł nazw narzędzi:\n" + problems.map((item) => "- " + item).join("\n"));
    this.name = "NamingError";
    this.problems = problems;
  }
}

/** Rodzina nazwy albo pusty napis dla nazwy bez rodziny i nazwy spoza słownika. */
function family(name: string): string {
  const candidates = [...FAMILIES].sort((left, right) => right.length - left.length);
  for (const candidate of candidates) {
    const next = name.charAt(candidate.length);
    if (name.startsWith(candidate) && (next === "" || next !== next.toLowerCase() || /\d/.test(next))) return candidate;
  }
  return "";
}

/**
 * Zwraca listę naruszeń reguł nazwy narzędzia: niezgodność ze wzorcem, przekroczenie długości,
 * obecność słowa zakazanego oraz pierwszy człon spoza słownika rodzin.
 *
 * @param name Nazwa narzędzia poddawana kontroli.
 * @returns Lista komunikatów naruszeń; pusta, gdy nazwa jest zgodna.
 */
function nameProblems(name: string): string[] {
  const found: string[] = [];
  if (!NAME_PATTERN.test(name)) found.push(name + ": nazwa musi pasować do " + NAME_PATTERN.source);
  if (name.length > MAX_LENGTH) found.push(name + ": nazwa dłuższa niż " + MAX_LENGTH + " znaki");
  if (BARE.includes(name)) return found;
  for (const word of FORBIDDEN_WORDS) if (name.toLowerCase().includes(word.toLowerCase())) found.push(name + ": nazwa nie może zawierać słowa " + word);
  const group = family(name);
  if (group === "") found.push(name + ": pierwszy człon spoza słownika rodzin (" + FAMILIES.join(", ") + ") i nazwa spoza listy nazw bez rodziny");
  else if (group === name) found.push(name + ": sama nazwa rodziny nie jest nazwą narzędzia");
  return found;
}

/**
 * Zwraca listę naruszeń nazwy programu; nazwa spoza listy dozwolonych programów jest naruszeniem.
 *
 * @param program Nazwa programu poddawana kontroli.
 * @returns Lista komunikatów naruszeń; pusta, gdy nazwa jest dozwolona.
 */
function programProblems(program: string): string[] {
  return PROGRAMS.includes(program) || ANNOUNCED_PROGRAMS.includes(program) ? [] : ["program " + program + ": nazwa spoza listy programów (" + PROGRAMS.join(", ") + ")"];
}

/**
 * Zwraca listę naruszeń opisu: brak opisu oraz obecność słów zakazanych, z pominięciem dozwolonych
 * zapisów nazw zmiennych środowiskowych i ścieżek.
 *
 * @param subject Oznaczenie podmiotu opisu używane w komunikacie naruszenia.
 * @param text Opis poddawany kontroli albo brak opisu.
 * @returns Lista komunikatów naruszeń; pusta, gdy opis jest zgodny.
 */
function textProblems(subject: string, text: string | undefined): string[] {
  if (text === undefined || text.trim() === "") return [subject + ": brak opisu"];
  const found = FORBIDDEN_TEXT.test(text) ? [subject + ": opis zawiera zakazane słowo (Shell albo Job)"] : [];
  if (FORBIDDEN_BRAND.test(text.replace(BRAND_ALLOWED, ""))) found.push(subject + ": opis zawiera zakazane słowo (Danaco)");
  return found;
}

function parameterProblems(tool: string, name: string, property: JsonSchemaProperty): string[] {
  const subject = tool + "." + name;
  const found = textProblems(subject, property.description);
  if (PARAMETER_EXCEPTIONS.includes(name)) return found;
  if (!PARAMETER_PATTERN.test(name)) found.push(subject + ": nazwa parametru musi być w snake_case");
  if (FORBIDDEN_PARAMETER.test(name)) found.push(subject + ": nazwa parametru zawiera zakazane słowo");
  return found;
}

function commandProblems(tool: ToolDefinition): string[] {
  const found: string[] = [];
  for (const [name, command] of Object.entries(tool.commands?.entries ?? {})) {
    if (!COMMAND_PATTERN.test(name)) found.push(tool.name + ": polecenie " + name + " musi być zapisane małymi literami");
    found.push(...textProblems(tool.name + " polecenie " + name, command.description));
  }
  return found;
}

/** Naruszenia jednej definicji: nazwa, opis, parametry i polecenia. */
function toolProblems(tool: ToolDefinition): string[] {
  const found = [...nameProblems(tool.name), ...textProblems(tool.name, tool.description), ...commandProblems(tool)];
  for (const [name, property] of Object.entries(tool.inputSchema.properties)) found.push(...parameterProblems(tool.name, name, property));
  return found;
}

/** Naruszenia zbioru narzędzi wszystkich programów wraz z kolizjami nazw między programami. */
function checkNames(byProgram: Record<string, readonly ToolDefinition[]>): string[] {
  const holders = new Map<string, string[]>();
  const found: string[] = [];
  for (const [program, tools] of Object.entries(byProgram)) {
    found.push(...programProblems(program));
    for (const tool of tools) {
      holders.set(tool.name, [...(holders.get(tool.name) ?? []), program]);
      found.push(...toolProblems(tool));
    }
  }
  for (const [name, programs] of [...holders.entries()].sort()) if (programs.length > 1) found.push(name + ": kolizja nazw w programach " + programs.join(", "));
  return found;
}

/**
 * Egzekwuje reguły nazewnictwa dla zbioru narzędzi wszystkich programów, zgłaszając błąd zbiorczy,
 * gdy wykryto jakiekolwiek naruszenie.
 *
 * @param byProgram Mapa programów na listy ich definicji narzędzi.
 * @throws NamingError, gdy wykryto przynajmniej jedno naruszenie reguł nazewnictwa.
 */
function requireNames(byProgram: Record<string, readonly ToolDefinition[]>): void {
  const found = checkNames(byProgram);
  if (found.length > 0) throw new NamingError(found);
}

export { FAMILIES, BARE, PROGRAMS, ANNOUNCED_PROGRAMS, FORBIDDEN_WORDS, PARAMETER_EXCEPTIONS, NamingError, family, nameProblems, programProblems, textProblems, toolProblems, checkNames, requireNames };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
