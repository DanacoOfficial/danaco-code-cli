// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: decision (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł definiuje kształt decyzji bramki uprawnień wraz z zachowaniem (zezwolenie,
//   pytanie, odmowa oraz przepuszczenie), powodem decyzji, propozycjami i aktualizacjami uprawnień,
//   a także udostępnia konstruktory tworzące poszczególne rodzaje decyzji i powodów.
// Zależności: moduł korzysta z typu trybu uprawnień modułu modes oraz z typów reguły, propozycji
//   i aktualizacji uprawnień modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { PermissionMode } from "./modes.ts";
import type { PermissionRule, PermissionSuggestion, PermissionUpdate } from "./types.ts";

/**
 * Zachowanie wynikające z rozstrzygnięcia bramki uprawnień. Wartość „allow” zezwala na wykonanie wywołania,
 * „ask” kieruje prośbę do Operatora, „deny” odrzuca wywołanie, a „passthrough” przekazuje rozstrzygnięcie
 * do dalszego rozpatrzenia bez rozstrzygnięcia w bieżącej warstwie.
 */
type PermissionBehavior = "allow" | "ask" | "deny" | "passthrough";

/** Rodzaj `scope` to zakres katalogów, `policy` to ustawienie polityki, `mcp` to serwer MCP. */
type PermissionReasonType = "mode" | "rule" | "hook" | "safetyCheck" | "scope" | "policy" | "mcp" | "default";

/**
 * Powód rozstrzygnięcia bramki uprawnień. Pole `type` wskazuje rodzaj źródła rozstrzygnięcia, pole `detail` niesie
 * opcjonalny opis tekstowy, pole `mode` uzupełnia tryb uprawnień dla rozstrzygnięć wynikających z trybu,
 * a pole `rule` wskazuje dopasowaną regułę dla rozstrzygnięć wynikających z reguły.
 */
interface PermissionReason {
  type: PermissionReasonType;
  detail?: string;
  mode?: PermissionMode;
  rule?: PermissionRule;
}

/** Pole `suggestions` niesie podpowiedzi tekstowe, a `permissionSuggestions` typowane sugestie. */
interface PermissionDecision {
  behavior: PermissionBehavior;
  reason: PermissionReason;
  updatedInput?: unknown;
  suggestions?: string[];
  permissionSuggestions?: PermissionSuggestion[];
  updatedPermissions?: PermissionUpdate[];
  suppressAlwaysAllowRule?: boolean;
  checkIncomplete?: boolean;
  blockedPath?: string;
  forwardToParent?: boolean;
}

/**
 * Zestaw opcji konstruktora rozstrzygnięcia o zachowaniu „ask”, odwzorowujący pola rozstrzygnięcia niosące
 * propozycje, znaczniki sterujące oraz wskazanie ścieżki zablokowanej i przekazania do rodzica.
 */
interface AskOptions {
  suggestions?: string[];
  permissionSuggestions?: PermissionSuggestion[];
  suppressAlwaysAllowRule?: boolean;
  checkIncomplete?: boolean;
  blockedPath?: string;
  forwardToParent?: boolean;
}

/**
 * Zestaw opcji konstruktora rozstrzygnięcia o zachowaniu „deny”, niosący propozycje tekstowe oraz
 * opcjonalne wskazanie ścieżki, której dotyczy odmowa.
 */
interface DenyOptions {
  suggestions?: string[];
  blockedPath?: string;
}

/**
 * Tworzy powód rozstrzygnięcia o wskazanym rodzaju i opcjonalnym opisie tekstowym.
 *
 * @param type Nazwa rodzaju źródła rozstrzygnięcia.
 * @param detail Opcjonalny opis uzupełniający powód.
 * @returns Powód rozstrzygnięcia bramki uprawnień.
 */
function reason(type: PermissionReasonType, detail?: string): PermissionReason {
  return detail === undefined ? { type } : { type, detail };
}

/**
 * Tworzy powód rozstrzygnięcia wynikającego z trybu uprawnień, uzupełniony o wskazanie trybu.
 *
 * @param mode Tryb uprawnień, z którego wynika rozstrzygnięcie.
 * @param detail Opcjonalny opis uzupełniający powód.
 * @returns Powód rozstrzygnięcia o rodzaju „mode”.
 */
function modeReason(mode: PermissionMode, detail?: string): PermissionReason {
  return { ...reason("mode", detail), mode };
}

/**
 * Tworzy powód rozstrzygnięcia wynikającego z dopasowanej reguły, uzupełniony o wskazanie reguły.
 *
 * @param rule Reguła uprawnień, z której wynika rozstrzygnięcie.
 * @param detail Opcjonalny opis uzupełniający powód.
 * @returns Powód rozstrzygnięcia o rodzaju „rule”.
 */
function ruleReason(rule: PermissionRule, detail?: string): PermissionReason {
  return { ...reason("rule", detail), rule };
}

/**
 * Tworzy rozstrzygnięcie zezwalające na wykonanie wywołania narzędzia.
 *
 * @param why Powód rozstrzygnięcia.
 * @param updatedInput Opcjonalne zmienione wejście narzędzia zastępujące wejście pierwotne.
 * @param updatedPermissions Opcjonalny zestaw aktualizacji uprawnień do zastosowania.
 * @returns Rozstrzygnięcie o zachowaniu „allow”.
 */
function allow(why: PermissionReason, updatedInput?: unknown, updatedPermissions?: PermissionUpdate[]): PermissionDecision {
  return {
    behavior: "allow",
    reason: why,
    ...(updatedInput !== undefined ? { updatedInput } : {}),
    ...(updatedPermissions !== undefined ? { updatedPermissions } : {}),
  };
}

/**
 * Tworzy rozstrzygnięcie kierujące prośbę o ocenę do Operatora.
 *
 * @param why Powód rozstrzygnięcia.
 * @param options Opcje rozstrzygnięcia niosące propozycje i znaczniki sterujące.
 * @returns Rozstrzygnięcie o zachowaniu „ask”.
 */
function ask(why: PermissionReason, options: AskOptions = {}): PermissionDecision {
  return { behavior: "ask", reason: why, ...options };
}

/**
 * Tworzy rozstrzygnięcie odrzucające wykonanie wywołania narzędzia.
 *
 * @param why Powód rozstrzygnięcia.
 * @param options Opcje rozstrzygnięcia niosące propozycje oraz wskazanie ścieżki zablokowanej.
 * @returns Rozstrzygnięcie o zachowaniu „deny”.
 */
function deny(why: PermissionReason, options: DenyOptions = {}): PermissionDecision {
  return { behavior: "deny", reason: why, ...options };
}

/**
 * Tworzy rozstrzygnięcie przepuszczające, które przekazuje ocenę do dalszej warstwy.
 *
 * @param why Powód rozstrzygnięcia.
 * @returns Rozstrzygnięcie o zachowaniu „passthrough”.
 */
function passthrough(why: PermissionReason): PermissionDecision {
  return { behavior: "passthrough", reason: why };
}

export { reason, modeReason, ruleReason, allow, ask, deny, passthrough };
export type {
  PermissionBehavior,
  PermissionReasonType,
  PermissionReason,
  PermissionDecision,
  AskOptions,
  DenyOptions,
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
