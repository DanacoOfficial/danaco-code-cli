// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: profile narzędzi i ścieżki planowanych wywołań Code CLI.
// Odpowiedzialność: moduł opisuje profile narzędzi potrzebne do przewidywania uprawnień, rozwiązuje ścieżki wskazane
// w planowanych wywołaniach, wyznacza zakres zapisu i dialekt poleceń oraz kontroluje planowane polecenia.
// Zależności: moduł korzysta z rdzenia narzędzi, z modułu bezpieczeństwa oraz z modułów node:fs i node:path.

import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize } from "node:path";
import type { EnvSource, SideEffects } from "../../core/index.ts";
import { inspectCommand } from "../../safety/index.ts";
import type { CommandDialect, CommandInspection } from "../../safety/index.ts";

/** Opis narzędzia potrzebny do przewidzenia decyzji; źródłem jest rejestr (usługa `tools`) albo profil wbudowany. */
interface ToolProfile {
  name: string;
  effects: SideEffects;
  /** `registry` — dane z rejestru narzędzi; `builtin` — profil wbudowany; `assumed` — narzędzie nieznane, przyjęto zapis. */
  source: "registry" | "builtin" | "assumed";
}

/** Ścieżka wskazana w planowanym wywołaniu wraz z rodzajem operacji. */
interface PlannedPath {
  parameter: string;
  path: string;
  resolved: string;
  op: "read" | "write";
}

const READ_TOOLS = [
  "Read", "Stat", "SearchFile", "SearchContent", "SearchCode", "SearchPrograms", "Lsp", "GitStatus", "GitDiff", "GitLog", "GitShow", "GitReview", "TaskGet", "TaskList",
  "AgentList", "AgentResult", "CronList", "Status", "ProgramsCatalog", "ProgramsDescribe", "VmCatalog", "Monitor", "SessionCost", "SessionAudit", "SessionPolicy",
  "CodeAnalyze", "CodeProfile", "EvidenceVerify", "TestGate",
];
const WRITE_TOOLS = [
  "Write", "Edit", "NotebookEdit", "Delete", "Undo", "CodeRename", "GitCommit", "GitBranch", "GitStage", "GitCheckpoint", "TaskCreate", "TaskUpdate", "Report",
  "CronCreate", "CronDelete", "EvidenceRecord", "AgentMerge",
];
const NETWORK_TOOLS = ["Fetch", "SearchWeb"];
const EXEC_PREFIXES = ["Vm", "Programs", "Agent", "Task", "Test"];
const EXEC_TOOLS = ["Bash", "PowerShell", "Work"];

const PATH_PARAMETERS = ["file_path", "notebook_path", "path", "paths", "files", "directory", "cwd", "root", "target", "source", "content_from", "repo"];
const TARGET_PARAMETERS = new Set(["file_path", "notebook_path", "path", "paths", "files", "target"]);
const OUTPUT_PARAMETERS = ["save_to", "destination", "new_path", "output_path"];
const COMMAND_DIALECTS: Record<string, CommandDialect> = { Bash: "bash", PowerShell: "powershell" };
const SCOPE_VARIABLES = ["DANACO_WRITE_SCOPE", "DANACO_RUNTIME_AGENTS_WRITE_SCOPE", "DANACO_CODE_CLI_RUNTIME_AGENTS_WRITE_SCOPE"];

/** Profil wbudowany narzędzia; nazwa spoza wykazu jest traktowana ostrożnie jak narzędzie zapisujące. */
function builtinProfile(name: string): ToolProfile {
  if (READ_TOOLS.includes(name)) return { name, effects: "read", source: "builtin" };
  if (WRITE_TOOLS.includes(name)) return { name, effects: "write", source: "builtin" };
  if (NETWORK_TOOLS.includes(name)) return { name, effects: "network", source: "builtin" };
  if (EXEC_TOOLS.includes(name) || EXEC_PREFIXES.some((prefix) => name.startsWith(prefix) && name.length > prefix.length)) return { name, effects: "exec", source: "builtin" };
  return { name, effects: "write", source: "assumed" };
}

function expandHome(path: string, env: EnvSource): string {
  return path === "~" || path.startsWith("~/") ? (env["HOME"] ?? "~") + path.slice(1) : path;
}

/** Rozwiązuje dowiązania najgłębszego istniejącego przodka i dokleja brakującą resztę ścieżki. */
function resolveLoose(path: string): string {
  let current = path;
  let rest = "";
  for (;;) {
    try {
      return rest === "" ? realpathSync(current) : join(realpathSync(current), rest);
    } catch {
      const parent = dirname(current);
      if (parent === current) return path;
      rest = rest === "" ? basename(current) : join(basename(current), rest);
      current = parent;
    }
  }
}

/**
 * Rozwiązuje ścieżkę do postaci bezwzględnej i znormalizowanej, rozwijając katalog domowy.
 *
 * @param path Ścieżka bezwzględna albo względna.
 * @param cwd Katalog, względem którego rozwiązywane są ścieżki względne.
 * @param env Mapa zmiennych środowiska.
 * @returns Ścieżka bezwzględna.
 */
function resolvePath(path: string, cwd: string, env: EnvSource): string {
  const expanded = expandHome(path.trim(), env);
  return resolveLoose(normalize(isAbsolute(expanded) ? expanded : join(cwd, expanded)));
}

/**
 * Zamienia wartość na tablicę niepustych tekstów.
 *
 * @param value Tekst albo tablica.
 * @returns Tablica niepustych tekstów; pusta dla wartości innych typów.
 */
function stringsOf(value: unknown): string[] {
  if (typeof value === "string") return value.trim() === "" ? [] : [value];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "") : [];
}

/** Dialekt polecenia narzędzia przyjmującego wiersz poleceń albo `null`. */
function commandDialect(tool: string, input: Record<string, unknown>): CommandDialect | null {
  const dialect = COMMAND_DIALECTS[tool];
  return dialect !== undefined && typeof input["command"] === "string" ? dialect : null;
}

/** Analiza wiersza poleceń wzorcami warstwy bezpieczeństwa zmian; `null`, gdy wywołanie nie niesie polecenia. */
function inspectPlannedCommand(tool: string, input: Record<string, unknown>): CommandInspection | null {
  const dialect = commandDialect(tool, input);
  return dialect === null ? null : inspectCommand(String(input["command"]), dialect);
}

/**
 * Wyznacza ścieżki planowanego wywołania: parametry ścieżkowe oraz cele wykryte w wierszu poleceń.
 * `locate` zwraca ścieżkę adresu `alias:ścieżka` przestrzeni roboczej albo `null` dla zwykłej ścieżki.
 */
function plannedPaths(profile: ToolProfile, input: Record<string, unknown>, cwd: string, env: EnvSource, locate: (path: string) => string | null = () => null): PlannedPath[] {
  const found: PlannedPath[] = [];
  const place = (path: string, directory: string): string => locate(path) ?? resolvePath(path, directory, env);
  const base = typeof input["cwd"] === "string" && input["cwd"].trim() !== "" ? place(input["cwd"], cwd) : cwd;
  const add = (parameter: string, path: string, op: PlannedPath["op"]): void => {
    found.push({ parameter, path, resolved: place(path, base), op });
  };
  for (const parameter of PATH_PARAMETERS) {
    const op = profile.effects === "write" && TARGET_PARAMETERS.has(parameter) ? "write" : "read";
    for (const path of stringsOf(input[parameter])) add(parameter, path, op);
  }
  for (const parameter of OUTPUT_PARAMETERS) for (const path of stringsOf(input[parameter])) add(parameter, path, "write");
  const inspection = inspectPlannedCommand(profile.name, input);
  for (const target of inspection?.targets ?? []) if (!/[*?$`{]/.test(target)) add("command", target, "write");
  return found;
}

/** Zakres zapisu: parametr wywołania, a bez niego zmienna środowiska (lista JSON albo ścieżki rozdzielone dwukropkiem). */
function readWriteScope(value: unknown, cwd: string, env: EnvSource): string[] {
  let entries = stringsOf(value);
  if (value === undefined) {
    const raw = SCOPE_VARIABLES.map((name) => (env[name] ?? "").trim()).find((item) => item !== "") ?? "";
    entries = raw.startsWith("[") ? stringsOf(safeJson(raw)) : raw.split(":").filter((item) => item.trim() !== "");
  }
  return [...new Set(entries.map((entry) => resolvePath(entry, cwd, env)))];
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return [];
  }
}

/**
 * Rozstrzyga, czy ścieżka leży w katalogu albo jest nim samym.
 *
 * @param path Ścieżka bezwzględna.
 * @param root Katalog.
 * @returns `true`, gdy ścieżka jest katalogiem lub leży w jego poddrzewie.
 */
function isWithin(path: string, root: string): boolean {
  const trimmed = root.replace(/\/+$/, "");
  return path === trimmed || path.startsWith(trimmed + "/");
}

export { builtinProfile, resolvePath, plannedPaths, readWriteScope, isWithin, commandDialect, inspectPlannedCommand, stringsOf };
export type { ToolProfile, PlannedPath };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
