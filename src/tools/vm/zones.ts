// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Przydział maszyn profilu z pliku DANACO_ASSIGNMENT, czytanego przy każdym pytaniu.

import { readFileSync } from "node:fs";
import type { EnvSource } from "../../config/index.ts";

const ASSIGNMENT_VARIABLE = "DANACO_ASSIGNMENT";

/** Czyta sekcję `vms` przydziału: `"all"` (wszystkie pule), `"none"` (żadna pula, także przy błędnym pliku) albo zbiór nazw stref z `zones`. */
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

/** Pule z `pools` objęte przydziałem, w kolejności `pools`; nazwa grupy z `groups` obejmuje wszystkie jej pule. */
function allowedPools<P extends string>(env: EnvSource, pools: readonly P[], groups?: Record<string, readonly string[]>): P[] {
  const assignment = readAssignment(env);
  if (assignment === "all") return [...pools];
  if (assignment === "none") return [];
  const wanted = new Set(assignment);
  for (const [name, members] of Object.entries(groups ?? {})) if (wanted.has(name.toLowerCase())) for (const member of members) wanted.add(member);
  return pools.filter((pool) => wanted.has(pool));
}

function isAllowed<P extends string>(env: EnvSource, pool: P, pools: readonly P[]): boolean {
  return allowedPools(env, pools).includes(pool);
}

export { ASSIGNMENT_VARIABLE, allowedPools, isAllowed };
