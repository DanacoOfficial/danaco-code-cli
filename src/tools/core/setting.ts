// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł hierarchii ustawień narzędzi. Odpowiada za wartość efektywną parametru: pole wywołania,
// zmienna obszaru `DANACO_TOOLS_<OBSZAR>_<PARAM>`, zmienna rdzenia `DANACO_TOOLS_CORE_<PARAM>`,
// wartość domyślna; wartość nieczytelna jest odnotowywana w dzienniku bez ujawniania jej treści.
// Nazwy zmiennych powstają wyłącznie w module grup konfiguracji.

import { audit } from "./audit.ts";
import { defineGroup, groupNames, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";
import type { CoreRuntime } from "./environment.ts";

// --- Rodzaje wartości i ich odczyt z tekstu ---
/** Rodzaj wartości ustawienia. */
type SettingKind = "str" | "int" | "float" | "bool" | "list";

/** Słowa uznawane za prawdę. */
const TRUE_WORDS = ["1", "true", "yes", "tak", "on"];
/** Słowa uznawane za fałsz. */
const FALSE_WORDS = ["0", "false", "no", "nie", "off"];

/** Zamienia tekst na wartość logiczną; inne słowo jest błędem. */
function parseBool(raw: string): boolean {
  const lower = raw.toLowerCase();
  if (TRUE_WORDS.includes(lower)) return true;
  if (FALSE_WORDS.includes(lower)) return false;
  throw new Error("unreadable boolean");
}

/** Dzieli tekst na listę po przecinkach, dwukropkach i białych znakach; puste pozycje pomija. */
function parseList(raw: string): string[] {
  return raw.split(/[,:\s]+/).map((item) => item.trim()).filter((item) => item.length > 0);
}

/**
 * Zamienia tekst zmiennej na wartość danego rodzaju; liczby nieczytelne i wartości spoza
 * `choices` są błędem, który hierarchia traktuje jako przejście do następnego poziomu.
 */
function parseSetting(raw: string, kind: SettingKind, choices?: readonly string[]): unknown {
  const text = raw.trim();
  switch (kind) {
    case "int": {
      if (!/^[+-]?\d+$/.test(text)) throw new Error("unreadable integer");
      return Number.parseInt(text, 10);
    }
    case "float": {
      const parsed = Number(text);
      if (!Number.isFinite(parsed) || text === "") throw new Error("unreadable number");
      return parsed;
    }
    case "bool":
      return parseBool(text);
    case "list":
      return parseList(text);
    case "str":
      if (choices !== undefined && choices.length > 0 && !choices.includes(text)) throw new Error("value outside choices");
      return text;
  }
}

// --- Wartość efektywna ustawienia ---
/** Nazwa obszaru rdzenia, ostatniego poziomu hierarchii przed wartością domyślną. */
const CORE_AREA = "CORE";

/**
 * Czyta surową wartość zmiennej `DANACO_TOOLS_<OBSZAR>_<PARAM>` przez jednoczłonową grupę
 * `TOOLS_<OBSZAR>`; zwraca nazwę zmiennej i wartość albo `undefined`, gdy zmiennej brak.
 */
function areaVariable(env: EnvSource, area: string, param: string): { name: string; raw: string | undefined } {
  const key = param.toUpperCase();
  const group = defineGroup("TOOLS_" + area.toUpperCase(), { [key]: { kind: "optional" } });
  return { name: groupNames(group)[1] ?? group.head, raw: readGroup(group, env)[key] };
}

/**
 * Wartość efektywna: pole wywołania (różne od `null`, `undefined` i `""`), potem
 * `DANACO_TOOLS_<OBSZAR>_<PARAM>`, potem `DANACO_TOOLS_CORE_<PARAM>`, potem wartość domyślna.
 * Pusta zmienna jest pomijana; nieczytelna zapisuje zdarzenie `setting_invalid` i idzie dalej.
 */
function setting<T>(
  area: string,
  param: string,
  callValue: unknown,
  fallback: T,
  kind: SettingKind,
  choices: readonly string[] | undefined,
  runtime: CoreRuntime,
): T {
  if (callValue !== null && callValue !== undefined && callValue !== "") return callValue as T;
  const areas = [...new Set([area.toUpperCase(), CORE_AREA])];
  for (const candidate of areas) {
    const { name, raw } = areaVariable(runtime.env, candidate, param);
    if (raw === undefined || !raw.trim()) continue;
    try {
      return parseSetting(raw, kind, choices) as T;
    } catch {
      audit({ event: "setting_invalid", variable: name, kind }, runtime);
    }
  }
  return fallback;
}

export { setting, parseSetting };
export type { SettingKind };
