// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: command (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł waliduje polecenia powłoki dla trybu akceptacji edycji oraz rozpoznaje
//   polecenia tylko do odczytu dla trybu planowania, wykonując rozbiór polecenia, odczyt list poleceń
//   z konfiguracji oraz kontrolę argumentów i przekierowań.
// Zależności: moduł korzysta z funkcji readGroup modułu config, z grupy PERMISSION, z funkcji
//   budujących analizator poleceń modułu shell-parser, z funkcji oraz profilu bezpieczeństwa modułu
//   shell-safety, a także z typów modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { PERMISSION } from "./keys.ts";
import { createCommandAnalyzer, shellLimitsFromConfig } from "./shell-parser.ts";
import { DEFAULT_BLOCKED_OPTIONS, assessCommand, lexicalScope } from "./shell-safety.ts";
import type { SafetyProfile } from "./shell-safety.ts";
import type { AcceptEditsOptions, PathScopeCheck } from "./types.ts";

const SEPARATORS = /\s*(?:&&|\|\||[;|]|\n)\s*/;

const SIMPLE_ARGUMENT = /^['"]?[\w./~@=:+-]+['"]?$/;

/**
 * Buduje zestaw opcji walidacji poleceń dla trybu akceptacji edycji na podstawie grupy konfiguracji
 * PERMISSION. Bez przekazanej funkcji zakresu stosowana jest kontrola leksykalna.
 *
 * @param env źródło zmiennych konfiguracji.
 * @param scope Opcjonalna funkcja kontroli zakresu ścieżek.
 * @returns Zestaw opcji walidacji poleceń dla trybu akceptacji edycji.
 */
function acceptEditsOptionsFromConfig(env: EnvSource, scope?: PathScopeCheck): AcceptEditsOptions {
  const values = readGroup(PERMISSION, env);
  const options: AcceptEditsOptions = {
    safeCommands: new Set(values.ACCEPT_EDITS_COMMANDS),
    writeCommands: new Set(values.ACCEPT_EDITS_WRITE_COMMANDS),
    safeRedirectTargets: new Set(values.SAFE_REDIRECT_TARGETS),
    blockedOptions: new Set(values.ACCEPT_EDITS_BLOCKED_OPTIONS),
    analyzer: createCommandAnalyzer(shellLimitsFromConfig(env)),
  };
  if (scope !== undefined) options.scope = scope;
  return options;
}

const DEFAULT_OPTIONS = acceptEditsOptionsFromConfig({});
const DEFAULT_ANALYZER = createCommandAnalyzer(shellLimitsFromConfig({}));
const BLOCKED_OPTIONS: ReadonlySet<string> = new Set(DEFAULT_BLOCKED_OPTIONS);
const EMPTY: ReadonlySet<string> = new Set();

/** Zbiór nazw poleceń uznawanych za bezpieczne w domyślnym zestawie opcji walidacji. */
const AUTO_EDIT_SAFE: ReadonlySet<string> = DEFAULT_OPTIONS.safeCommands ?? EMPTY;

function profileOf(options: AcceptEditsOptions, readOnly: boolean): SafetyProfile {
  return {
    safeCommands: options.safeCommands ?? AUTO_EDIT_SAFE,
    writeCommands: options.writeCommands ?? DEFAULT_OPTIONS.writeCommands ?? EMPTY,
    safeRedirectTargets: options.safeRedirectTargets ?? DEFAULT_OPTIONS.safeRedirectTargets ?? EMPTY,
    blockedOptions: options.blockedOptions ?? BLOCKED_OPTIONS,
    scope: options.scope ?? lexicalScope,
    readOnly,
  };
}

/** Błąd portu rozbioru albo zakresu oznacza brak zgody, nigdy zgodę. */
function isSafe(command: string, options: AcceptEditsOptions, readOnly: boolean): boolean {
  try {
    const analysis = (options.analyzer ?? DEFAULT_ANALYZER).analyze(command);
    return assessCommand(analysis, profileOf(options, readOnly)).safe;
  } catch {
    return false;
  }
}

/**
 * Waliduje polecenie powłoki dla trybu akceptacji edycji, zwracając zezwolenie wyłącznie dla
 * polecenia rozebranego w całości i bezpiecznego w zakresie; w pozostałych przypadkach żądanie jest
 * przepuszczane do dalszej oceny.
 *
 * @param command Treść polecenia powłoki.
 * @param options Opcje walidacji polecenia.
 * @returns Wartość „allow” dla polecenia bezpiecznego albo „passthrough” w pozostałych przypadkach.
 */
function validateForAcceptEdits(command: string, options: AcceptEditsOptions = {}): "allow" | "passthrough" {
  return isSafe(command, options, false) ? "allow" : "passthrough";
}

/**
 * Ustala, czy polecenie powłoki jest poleceniem tylko do odczytu, to znaczy nie zawiera poleceń
 * zapisu ani przekierowania zapisu poza cele uznane za bezpieczne.
 *
 * @param command Treść polecenia powłoki.
 * @param options Opcje walidacji polecenia.
 * @returns Wartość logiczna „prawda”, gdy polecenie jest poleceniem tylko do odczytu.
 */
function isReadOnlyCommand(command: string, options: AcceptEditsOptions = {}): boolean {
  return isSafe(command, options, true);
}

/**
 * Dzieli złożone polecenie powłoki na segmenty rozdzielone operatorami sekwencji i potoku oraz usuwa
 * segmenty puste.
 *
 * @param command Treść polecenia powłoki.
 * @returns Lista niepustych segmentów polecenia.
 */
function splitCommands(command: string): string[] {
  return command
    .split(SEPARATORS)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

/**
 * Zwraca nazwę polecenia będącą pierwszym członem segmentu.
 *
 * @param segment Segment polecenia powłoki.
 * @returns Nazwa polecenia albo pusty łańcuch, gdy segment nie zawiera członu.
 */
function baseCommand(segment: string): string {
  const [head] = segment.split(/\s+/);
  return head ?? "";
}

/**
 * Ustala, czy wszystkie argumenty segmentu są argumentami prostymi, to znaczy złożonymi wyłącznie ze
 * znaków dopuszczonych dla prostego argumentu.
 *
 * @param segment Segment polecenia powłoki.
 * @returns Wartość logiczna „prawda”, gdy wszystkie argumenty są proste.
 */
function touchIsSimple(segment: string): boolean {
  const parts = segment.split(/\s+/).slice(1);
  return parts.every((part) => SIMPLE_ARGUMENT.test(part));
}

export {
  AUTO_EDIT_SAFE,
  splitCommands,
  baseCommand,
  touchIsSimple,
  validateForAcceptEdits,
  isReadOnlyCommand,
  acceptEditsOptionsFromConfig,
};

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
