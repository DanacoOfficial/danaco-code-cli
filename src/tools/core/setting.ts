// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wartość efektywna parametru narzędzia: pole wywołania, zmienna obszaru, zmienna rdzenia, wartość domyślna.

import { audit } from "./audit.ts";
import { defineGroup, groupNames, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";
import type { CoreRuntime } from "./environment.ts";

type SettingKind = "str" | "int" | "float" | "bool" | "list";

const TRUE_WORDS = ["1", "true", "yes", "tak", "on"];
const FALSE_WORDS = ["0", "false", "no", "nie", "off"];

function parseBool(raw: string): boolean {
  const lower = raw.toLowerCase();
  if (TRUE_WORDS.includes(lower)) return true;
  if (FALSE_WORDS.includes(lower)) return false;
  throw new Error("unreadable boolean");
}

/** Dzieli tekst po przecinkach, dwukropkach i białych znakach. */
function parseList(raw: string): string[] {
  return raw.split(/[,:\s]+/).map((item) => item.trim()).filter((item) => item.length > 0);
}

/** Zamienia tekst na wartość danego rodzaju; wartość nieczytelna albo spoza `choices` jest błędem. */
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

const CORE_AREA = "CORE";

/** Czyta zmienną `DANACO_TOOLS_<OBSZAR>_<PARAM>`; zwraca nazwę i wartość albo `undefined`. */
function areaVariable(env: EnvSource, area: string, param: string): { name: string; raw: string | undefined } {
  const key = param.toUpperCase();
  const group = defineGroup("TOOLS_" + area.toUpperCase(), { [key]: { kind: "optional" } });
  return { name: groupNames(group)[1] ?? group.head, raw: readGroup(group, env)[key] };
}

/** Wartość efektywna; pusta zmienna jest pomijana, a nieczytelna zapisuje zdarzenie `setting_invalid`. */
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
