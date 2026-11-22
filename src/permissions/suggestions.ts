// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: suggestions (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł tworzy propozycje aktualizacji uprawnień dla żądania wymagającego pytania,
//   obejmujące regułę przedrostka polecenia, regułę domeny, regułę ścieżki, dodanie katalogu oraz
//   zmianę trybu; propozycja nie wykracza poza zakres żądania.
// Zależności: moduł korzysta z funkcji modułu node:path, z funkcji readGroup modułu config, z grupy
//   PERMISSION, z funkcji rozbioru nazwy narzędzia MCP, z funkcji i typu trybów modułu modes oraz z
//   typów żądania i propozycji modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { dirname, isAbsolute, parse, resolve } from "node:path";
import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { PERMISSION } from "./keys.ts";
import { parseMcpToolName } from "./mcp.ts";
import { modeAvailability } from "./modes.ts";
import type { ModeConstraints } from "./modes.ts";
import type { PermissionRequest, PermissionSuggestion, SuggestionFacts } from "./types.ts";

/**
 * Ustawienia tworzenia propozycji uprawnień. Pola określają liczbę słów przedrostka reguły polecenia,
 * zbiór poleceń wymagających dokładnego dopasowania, zbiór narzędzi edycji, ograniczenie do reguł
 * zarządzanych oraz ograniczenia trybów.
 */
interface SuggestionSettings {
  prefixWords: number;
  exactCommands: ReadonlySet<string>;
  editTools: ReadonlySet<string>;
  managedRulesOnly: boolean;
  modes: ModeConstraints;
}

/** Nazwa narzędzia bez wzorca i bez znaków składni reguł. */
const PLAIN_TOOL = /^[A-Za-z0-9_.-]+$/;

const PLAIN_COMMAND = /^[A-Za-z0-9_.+/-]+$/;

/** Postać podpolecenia; flaga, ścieżka ani liczba nie wchodzą do przedrostka reguły. */
const SUBCOMMAND = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** Tekst, który jako specyfikator znaczyłby więcej niż dokładne polecenie. */
const WIDENING_TEXT = /[*\\]|^domain:/;

const LINE_BREAK = /[\r\n]/;

/** Nazwa rodziny reguł odczytu ścieżek; stała protokołu. */
const READ_RULE_FAMILY = "Read";

const GLOB_SYNTAX = /[*?[\]{}\\]/;

const PLAIN_HOST = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/;

/**
 * Buduje ustawienia tworzenia propozycji uprawnień na podstawie grupy konfiguracji PERMISSION oraz
 * przekazanych ograniczeń.
 *
 * @param env źródło zmiennych konfiguracji.
 * @param managedRulesOnly Znacznik ograniczenia propozycji do reguł zarządzanych.
 * @param modes Zestaw ograniczeń trybów.
 * @returns Ustawienia tworzenia propozycji uprawnień.
 */
function suggestionSettingsFromConfig(
  env: EnvSource,
  managedRulesOnly: boolean,
  modes: ModeConstraints,
): SuggestionSettings {
  const values = readGroup(PERMISSION, env);
  const words = Math.floor(values.SUGGESTION_PREFIX_WORDS);
  return {
    prefixWords: words >= 1 ? words : PERMISSION.members.SUGGESTION_PREFIX_WORDS.fallback,
    exactCommands: new Set(values.SUGGESTION_EXACT_COMMANDS),
    editTools: new Set(values.EDIT_TOOLS),
    managedRulesOnly,
    modes,
  };
}

function baseName(word: string): string {
  return word.slice(word.lastIndexOf("/") + 1);
}

/** Przedrostek z poleceniem uruchamiającym inne polecenia albo ze słowem innym niż podpolecenie nie powstaje. */
function isPrefixable(head: readonly string[], exactCommands: ReadonlySet<string>): boolean {
  const [name, ...rest] = head;
  if (name === undefined || !PLAIN_COMMAND.test(name)) return false;
  if (head.some((word) => exactCommands.has(word) || exactCommands.has(baseName(word)))) return false;
  return rest.every((word) => SUBCOMMAND.test(word));
}

function commandSpecifier(text: string, settings: SuggestionSettings): string | undefined {
  const words = text.split(/\s+/);
  const count = settings.prefixWords;
  if (Number.isInteger(count) && count >= 1 && words.length > count) {
    const head = words.slice(0, count);
    if (isPrefixable(head, settings.exactCommands)) return `${head.join(" ")} *`;
  }
  return WIDENING_TEXT.test(text) ? undefined : text;
}

/** Reguła powstaje tylko dla jednego polecenia prostego w jednym wierszu z pełnym rozbiorem. */
function commandContent(facts: SuggestionFacts, settings: SuggestionSettings): string | undefined {
  const [only, ...others] = facts.commands ?? [];
  if (only === undefined || others.length > 0) return undefined;
  if (facts.commandsComplete !== true || only.allowEligible !== true) return undefined;
  const text = only.text.trim();
  return text.length === 0 || LINE_BREAK.test(text) ? undefined : commandSpecifier(text, settings);
}

function domainContent(request: PermissionRequest, facts: SuggestionFacts): string | undefined {
  if (request.sideEffects !== "network" || facts.host === undefined) return undefined;
  return PLAIN_HOST.test(facts.host) ? `domain:${facts.host}` : undefined;
}

function ruleSuggestion(
  request: PermissionRequest,
  facts: SuggestionFacts,
  settings: SuggestionSettings,
): PermissionSuggestion | undefined {
  const tool = request.tool;
  if (settings.managedRulesOnly || typeof tool !== "string" || !PLAIN_TOOL.test(tool)) return undefined;
  if (parseMcpToolName(tool) !== undefined) return undefined;
  const content = facts.commands !== undefined ? commandContent(facts, settings) : domainContent(request, facts);
  if (content === undefined) return undefined;
  return { type: "addRules", rules: [{ tool, content }], behavior: "allow", destination: "local" };
}

/** Katalog nadrzędny ścieżki spoza zakresu; korzeń systemu plików nie jest proponowany. */
function outsideDirectory(facts: SuggestionFacts): string | undefined {
  const path = facts.outsidePath;
  if (path === undefined || path.length === 0 || path.includes("\0")) return undefined;
  if (!isAbsolute(path) && !isAbsolute(facts.cwd)) return undefined;
  const parent = dirname(resolve(facts.cwd, path));
  return parent === parse(parent).root ? undefined : parent;
}

/** Dostęp nieustalony jest traktowany jak zapis. */
function writesOutside(request: PermissionRequest, facts: SuggestionFacts): boolean {
  const entries = (facts.paths ?? []).filter((entry) => entry.path === facts.outsidePath);
  if (entries.length > 0) return entries.some((entry) => entry.access === "write");
  return request.sideEffects !== "read";
}

/** Zapis poza zakresem daje katalog roboczy sesji, a odczyt węższą regułę ścieżki od korzenia systemu plików. */
function pathSuggestion(
  request: PermissionRequest,
  facts: SuggestionFacts,
  settings: SuggestionSettings,
): PermissionSuggestion | undefined {
  const directory = outsideDirectory(facts);
  if (directory === undefined) return undefined;
  if (writesOutside(request, facts)) return { type: "addDirectories", directories: [directory], destination: "session" };
  if (settings.managedRulesOnly || !directory.startsWith("/") || GLOB_SYNTAX.test(directory)) return undefined;
  const rule = { tool: READ_RULE_FAMILY, content: `/${directory}/**` };
  return { type: "addRules", rules: [rule], behavior: "allow", destination: "session" };
}

function modeSuggestion(
  request: PermissionRequest,
  facts: SuggestionFacts,
  settings: SuggestionSettings,
): PermissionSuggestion | undefined {
  if (facts.mode !== "default" || facts.outsidePath !== undefined) return undefined;
  if (!settings.editTools.has(request.tool)) return undefined;
  if (facts.paths?.some((entry) => entry.access === "write") !== true) return undefined;
  if (!modeAvailability("acceptEdits", settings.modes).available) return undefined;
  return { type: "setMode", mode: "acceptEdits", destination: "session" };
}

/**
 * Tworzy listę propozycji uprawnień dla żądania wymagającego pytania, rozważając kolejno regułę
 * polecenia albo domeny, regułę ścieżki oraz zmianę trybu. W trybie planowania lista jest pusta.
 *
 * @param request Żądanie uprawnień.
 * @param facts Fakty żądania wykorzystywane przy tworzeniu propozycji.
 * @param settings Ustawienia tworzenia propozycji uprawnień.
 * @returns Lista propozycji uprawnień.
 */
function suggestFor(
  request: PermissionRequest,
  facts: SuggestionFacts,
  settings: SuggestionSettings,
): PermissionSuggestion[] {
  if (facts.mode === "plan") return [];
  const candidates = [
    ruleSuggestion(request, facts, settings),
    pathSuggestion(request, facts, settings),
    modeSuggestion(request, facts, settings),
  ];
  return candidates.filter((entry): entry is PermissionSuggestion => entry !== undefined);
}

export { suggestionSettingsFromConfig, suggestFor };
export type { SuggestionSettings };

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
