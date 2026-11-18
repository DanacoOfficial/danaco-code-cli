// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł przydziału maszyn profilu. Odpowiada za odczyt sekcji `vms` pliku wskazanego zmienną
// DANACO_ASSIGNMENT i wyznaczenie pul objętych przydziałem; plik jest czytany przy każdym pytaniu.

import { readFileSync } from "node:fs";
import type { EnvSource } from "../../config/index.ts";

// --- Nazwa zmiennej pliku przydziału ---
/** Zmienna środowiska z plikiem przydziału profilu (programy i maszyny). */
const ASSIGNMENT_VARIABLE = "DANACO_ASSIGNMENT";

// --- Odczyt sekcji vms ---
/**
 * Czyta plik przydziału i zwraca sekcję `vms` albo znacznik: `"all"` (brak zmiennej, brak sekcji
 * albo `all: true` — wszystkie pule), `"none"` (plik nieczytelny, niepoprawny JSON, sekcja albo
 * jej pola złego typu — żadna pula) lub zbiór nazw stref z `zones`.
 */
function readAssignment(env: EnvSource): "all" | "none" | Set<string> {
  const path = env[ASSIGNMENT_VARIABLE];
  if (path === undefined || path === "") return "all";
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return "none";
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return "none";
  const section = (data as Record<string, unknown>)["vms"];
  if (section === undefined || section === null) return "all";
  if (typeof section !== "object" || Array.isArray(section)) return "none";
  const record = section as Record<string, unknown>;
  const everything = record["all"] ?? false;
  const zones = record["zones"] ?? [];
  if (typeof everything !== "boolean" || !Array.isArray(zones) || !zones.every((zone) => typeof zone === "string")) return "none";
  if (everything) return "all";
  return new Set((zones as string[]).map((zone) => zone.trim().toLowerCase()));
}

// --- Pule objęte przydziałem ---
/**
 * Zwraca pule z `pools` objęte przydziałem maszyn profilu w kolejności `pools`. Nazwa grupy pul
 * z `groups` (np. `design-studio`) w przydziale obejmuje wszystkie pule tej grupy.
 */
function allowedPools<P extends string>(env: EnvSource, pools: readonly P[], groups?: Record<string, readonly string[]>): P[] {
  const assignment = readAssignment(env);
  if (assignment === "all") return [...pools];
  if (assignment === "none") return [];
  const wanted = new Set(assignment);
  for (const [name, members] of Object.entries(groups ?? {})) if (wanted.has(name.toLowerCase())) for (const member of members) wanted.add(member);
  return pools.filter((pool) => wanted.has(pool));
}

/** Czy pula należy do przydziału maszyn profilu. */
function isAllowed<P extends string>(env: EnvSource, pool: P, pools: readonly P[]): boolean {
  return allowedPools(env, pools).includes(pool);
}

export { ASSIGNMENT_VARIABLE, allowedPools, isAllowed };
