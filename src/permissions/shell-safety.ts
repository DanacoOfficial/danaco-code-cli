// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: shell-safety (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł ocenia bezpieczeństwo rozebranego polecenia powłoki dla trybu akceptacji
//   edycji oraz dla trybu planowania, badając nazwy poleceń, opcje, ścieżki argumentów i cele
//   przekierowań; każda wątpliwość wyłącza zgodę automatyczną.
// Zależności: moduł korzysta z grupy PERMISSION oraz z typów polecenia, dostępu i zakresu modułu
//   types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/**
 * Profil oceny bezpieczeństwa polecenia. Pola zawierają zbiór poleceń bezpiecznych, zbiór poleceń
 * zapisujących, zbiór bezpiecznych celów przekierowania, zbiór zablokowanych opcji, funkcję kontroli
 * zakresu ścieżek oraz znacznik `readOnly`, który wyklucza każdy zapis.
 */
interface SafetyProfile {
  safeCommands: ReadonlySet<string>;
  writeCommands: ReadonlySet<string>;
  safeRedirectTargets: ReadonlySet<string>;
  blockedOptions: ReadonlySet<string>;
  scope: PathScopeCheck;
  readOnly: boolean;
}

/**
 * Wynik oceny bezpieczeństwa. Wariant bezpieczny nie niesie dodatkowych danych, a wariant
 * niebezpieczny niesie tekstowe uzasadnienie.
 */
type SafetyFinding = { safe: true } | { safe: false; reason: string };

interface ArgumentRules {
  access: PathAccess;
  guardPatterns: boolean;
}

/**
 * Domyślna lista zablokowanych opcji poleceń. Opcje te wykonują kod: narzędzie przeszukiwania
 * uruchamia program, a opcja indeksu testu oblicza indeks tablicy wraz z podstawieniem.
 */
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

/**
 * Ocenia zakres ścieżki bez dostępu do dysku. Ścieżka bezwzględna, rozpoczynająca się od katalogu
 * domowego albo zawierająca człon „..” jest uznawana za leżącą poza zakresem.
 *
 * @param path Ścieżka poddawana ocenie.
 * @param _access Rodzaj dostępu; nie wpływa na ocenę leksykalną.
 * @returns Wynik zakresu wskazujący położenie wewnątrz zakresu albo konieczność pytania.
 */
function lexicalScope(path: string, _access: PathAccess): ScopeOutcome {
  return path.startsWith("/") || path.startsWith("~") || hasParentSegment(path) ? "ask" : "inside";
}

/**
 * Wyznacza najdłuższy początkowy katalog ścieżki niezawierający znaku wzorca.
 *
 * @param path Ścieżka operandu.
 * @param at Pozycja pierwszego znaku wzorca albo wartość -1, gdy wzorzec nie występuje.
 * @returns Początkowy katalog ścieżki bez znaku wzorca.
 */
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

/**
 * Wyznacza możliwe ścieżki zawarte w opcji: wartość po znaku równości, tekst za opcją jednoliterową
 * oraz tekst od pierwszego ukośnika w zbitce liter.
 *
 * @param option Argument będący opcją polecenia.
 * @returns Lista tekstów mogących być ścieżkami.
 */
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

/**
 * Ocenia bezpieczeństwo rozebranego polecenia. Bezpieczne jest wyłącznie polecenie rozebrane w
 * całości, niepuste, bez podstawień oraz złożone z samych poleceń dozwolonych.
 *
 * @param analysis Wynik analizy polecenia powłoki.
 * @param profile Profil oceny bezpieczeństwa.
 * @returns Wynik oceny wskazujący bezpieczeństwo albo uzasadnienie odrzucenia.
 */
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
