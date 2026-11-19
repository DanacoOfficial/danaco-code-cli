// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wybór katalogu programów.

import { hostname } from "node:os";
import { join } from "node:path";
import { defineGroup, isGroupEnabled } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { homeDir } from "./guard.ts";
import type { VmRuntime } from "./types.ts";

const VMS_FILE = "vms.json";
const SKILLS_DIR = "skills";
const CACHE_SUBDIR = join("danaco-programs", "catalog");

/** Grupa Programs; zmienna główna wyłącza wzmianki. */
const TOOLS_PROGRAMS = defineGroup("TOOLS_PROGRAMS", {});

function programsEnabled(env: EnvSource): boolean {
  return isGroupEnabled(TOOLS_PROGRAMS, env, true);
}

/** Czy katalog jest czytany lokalnie (`CATALOG_MODE` albo nazwa hosta). */
function isLocal(runtime: VmRuntime): boolean {
  const mode = (runtime.settings.CATALOG_MODE ?? "").toLowerCase();
  if (mode !== "") return mode === "local";
  return hostname() === runtime.settings.NEXUS_HOST;
}

/** Katalog programów: `CATALOG_DIR`, nexus (local) albo kopia w pamięci podręcznej. */
function catalogDir(runtime: VmRuntime): string {
  const override = runtime.settings.CATALOG_DIR;
  if (override !== undefined && override !== "") return override;
  if (isLocal(runtime)) return runtime.settings.NEXUS_CATALOG;
  const cache = runtime.env["XDG_CACHE_HOME"] || join(homeDir(runtime.env), ".cache");
  return join(cache, CACHE_SUBDIR);
}

function skillPath(runtime: VmRuntime, directory: string): string {
  return join(catalogDir(runtime), SKILLS_DIR, directory, "SKILL.md");
}

export { VMS_FILE, SKILLS_DIR, TOOLS_PROGRAMS, programsEnabled, isLocal, catalogDir, skillPath };
