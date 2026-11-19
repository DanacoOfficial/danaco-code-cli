// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Ocena bezpieczeństwa rozebranego polecenia powłoki dla trybu acceptEdits i dla trybu plan: nazwy
// poleceń, opcje, ścieżki argumentów i cele przekierowań. Każda wątpliwość wyłącza zgodę automatyczną.

import { PERMISSION } from "./keys.ts";
import type {
  CommandAnalysis,
  PathAccess,
  PathScopeCheck,
  ScopeOutcome,
  ShellConstruct,
  ShellRedirect,
  SimpleCommand,
} from "./types.ts";

/** Zbiory i kontrola zakresu oceny; `readOnly` wyklucza każdy zapis. */
interface SafetyProfile {
  safeCommands: ReadonlySet<string>;
  writeCommands: ReadonlySet<string>;
  safeRedirectTargets: ReadonlySet<string>;
  blockedOptions: ReadonlySet<string>;
  scope: PathScopeCheck;
  readOnly: boolean;
}

type SafetyFinding = { safe: true } | { safe: false; reason: string };

interface ArgumentRules {
  access: PathAccess;
  guardPatterns: boolean;
}

/** Opcje wykonujące kod: rg uruchamia program, a test -v oblicza indeks tablicy razem z podstawieniem. */
const DEFAULT_BLOCKED_OPTIONS: readonly string[] = PERMISSION.members.ACCEPT_EDITS_BLOCKED_OPTIONS.fallback;

const SUBSTITUTIONS: readonly ShellConstruct[] = ["commandSubstitution", "processSubstitution"];
const PATTERN_CHARACTER = /[*?[]/;
const LEADING_PATTERN = /^[*?[]/;
const SAFE: SafetyFinding = { safe: true };

function unsafe(reason: string): SafetyFinding {
  return { safe: false, reason };
}

function hasParentSegment(path: string): boolean {
  return path.split("/").includes("..");
}

/** Kontrola bez dostępu do dysku: ścieżka bezwzględna, od tyldy albo z członem „..” leży poza zakresem. */
function lexicalScope(path: string, _access: PathAccess): ScopeOutcome {
  return path.startsWith("/") || path.startsWith("~") || hasParentSegment(path) ? "ask" : "inside";
}

/** Najdłuższy początkowy katalog bez wzorca. */
function patternBase(path: string, at: number): string {
  if (at === -1) return path;
  const cut = path.lastIndexOf("/", at);
  if (cut === -1) return ".";
  return cut === 0 ? "/" : path.slice(0, cut);
}

/** Człon „..” za wzorcem wyprowadza poza sprawdzony katalog, więc taki argument nie przechodzi. */
function pathInside(path: string, access: PathAccess, scope: PathScopeCheck): boolean {
  if (path === "") return true;
  const at = path.search(PATTERN_CHARACTER);
  if (at !== -1 && hasParentSegment(path.slice(at))) return false;
  return scope(patternBase(path, at), access) === "inside";
}

/** Możliwe ścieżki w opcji: wartość po znaku równości, tekst za opcją jednoliterową i tekst od pierwszego ukośnika w zbitce liter. */
function optionValues(option: string): string[] {
  const equals = option.indexOf("=");
  if (equals !== -1) return [option.slice(equals + 1)];
  if (option.startsWith("--") || option.length <= 2) return [];
  const slash = option.indexOf("/");
  return slash <= 2 ? [option.slice(2)] : [option.slice(2), option.slice(slash)];
}

function looksLikePath(value: string): boolean {
  return value.includes("/") || value.startsWith("~") || value === "..";
}

function isBlocked(name: string, argument: string, profile: SafetyProfile): boolean {
  const flag = argument.split("=", 1)[0] ?? argument;
  return profile.blockedOptions.has(`${name}:${flag}`);
}

/** Wartość wyglądająca jak ścieżka jest sprawdzana tak samo jak argument. */
function valueSafe(value: string, access: PathAccess, profile: SafetyProfile): boolean {
  return !looksLikePath(value) || pathInside(value, access, profile.scope);
}

function operandSafe(operand: string, access: PathAccess, profile: SafetyProfile): boolean {
  const equals = operand.indexOf("=");
  if (!pathInside(operand, access, profile.scope)) return false;
  return equals === -1 || valueSafe(operand.slice(equals + 1), access, profile);
}

function hasBlockedOption(name: string, profile: SafetyProfile): boolean {
  const prefix = `${name}:`;
  for (const entry of profile.blockedOptions) if (entry.startsWith(prefix)) return true;
  return false;
}

/**
 * Po znaczniku „--” każdy argument jest ścieżką; opcja zablokowana nie przechodzi w żadnym położeniu.
 * Wzorzec od pierwszego znaku może rozwinąć się w nazwę pliku wyglądającą jak opcja, więc przy
 * `guardPatterns` taki argument nie przechodzi.
 */
function argumentsSafe(command: SimpleCommand, rules: ArgumentRules, profile: SafetyProfile): boolean {
  let optionsEnded = false;
  for (const argument of command.args) {
    if (isBlocked(command.name, argument, profile)) return false;
    if (!optionsEnded && argument === "--") {
      optionsEnded = true;
      continue;
    }
    if (!optionsEnded && rules.guardPatterns && LEADING_PATTERN.test(argument)) return false;
    const safe =
      !optionsEnded && argument.startsWith("-")
        ? optionValues(argument).every((value) => valueSafe(value, rules.access, profile))
        : operandSafe(argument, rules.access, profile);
    if (!safe) return false;
  }
  return true;
}

function redirectSafe(redirect: ShellRedirect, profile: SafetyProfile): boolean {
  if (!redirect.literal) return false;
  if (redirect.kind !== "file") return true;
  if (redirect.access === "read") return profile.scope(redirect.target, "read") === "inside";
  if (profile.safeRedirectTargets.has(redirect.target)) return true;
  return !profile.readOnly && profile.scope(redirect.target, "write") === "inside";
}

function assessSimple(command: SimpleCommand, globbed: boolean, profile: SafetyProfile): SafetyFinding {
  if (command.name === "" || !command.literal) return unsafe("command is not a constant");
  if (command.assignments.length > 0) return unsafe("variable assignment before the command");
  if (!profile.safeCommands.has(command.name)) return unsafe(`command is not on the safe list: ${command.name}`);
  const writes = profile.writeCommands.has(command.name);
  if (writes && profile.readOnly) return unsafe(`command writes: ${command.name}`);
  if (!command.redirects.every((redirect) => redirectSafe(redirect, profile)))
    return unsafe("redirect target is not allowed");
  const rules: ArgumentRules = {
    access: writes ? "write" : "read",
    guardPatterns: globbed && (writes || hasBlockedOption(command.name, profile)),
  };
  if (!argumentsSafe(command, rules, profile))
    return unsafe("argument is outside the allowed scope or may act as a blocked option");
  return SAFE;
}

/** Bezpieczne jest tylko polecenie rozebrane w całości, niepuste, bez podstawień i z samych poleceń dozwolonych. */
function assessCommand(analysis: CommandAnalysis, profile: SafetyProfile): SafetyFinding {
  if (analysis.status !== "parsed") return unsafe(analysis.reason ?? "analysis is undetermined");
  if (analysis.commands.length === 0) return unsafe("empty command");
  if (SUBSTITUTIONS.some((construct) => analysis.constructs.includes(construct)))
    return unsafe("command or process substitution");
  const globbed = analysis.constructs.includes("glob");
  for (const command of analysis.commands) {
    const finding = assessSimple(command, globbed, profile);
    if (!finding.safe) return finding;
  }
  return SAFE;
}

export { DEFAULT_BLOCKED_OPTIONS, assessCommand, lexicalScope, optionValues, patternBase };
export type { SafetyFinding, SafetyProfile };
