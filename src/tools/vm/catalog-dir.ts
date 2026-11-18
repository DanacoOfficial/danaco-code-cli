// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł położenia katalogu programów. Odpowiada za wybór katalogu z vms.json i skillami maszyn:
// zmienna CATALOG_DIR, katalog nexusa w trybie local albo kopia w pamięci podręcznej konta.

import { hostname } from "node:os";
import { join } from "node:path";
import { defineGroup, isGroupEnabled } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { homeDir } from "./guard.ts";
import type { VmRuntime } from "./types.ts";

// --- Nazwy plików katalogu ---
/** Plik wykazu maszyn w katalogu programów. */
const VMS_FILE = "vms.json";
/** Podkatalog skilli w katalogu programów. */
const SKILLS_DIR = "skills";
/** Podkatalog kopii katalogu programów w pamięci podręcznej konta. */
const CACHE_SUBDIR = join("danaco-programs", "catalog");

// --- Program Programs ---
/** Grupa programu Programs; jej zmienna główna wyłącza wzmianki i włącza własną kopię katalogu. */
const TOOLS_PROGRAMS = defineGroup("TOOLS_PROGRAMS", {});

/** Czy program Programs jest włączony; brak zmiennej głównej oznacza włączony. */
function programsEnabled(env: EnvSource): boolean {
  return isGroupEnabled(TOOLS_PROGRAMS, env, true);
}

// --- Tryb i katalog ---
/**
 * Czy katalog jest czytany lokalnie: tryb `CATALOG_MODE`, a bez niego porównanie nazwy hosta
 * z nexusem.
 */
function isLocal(runtime: VmRuntime): boolean {
  const mode = (runtime.settings.CATALOG_MODE ?? "").toLowerCase();
  if (mode !== "") return mode === "local";
  return hostname() === runtime.settings.NEXUS_HOST;
}

/**
 * Katalog programów: `CATALOG_DIR`, a bez niego katalog nexusa (local) albo kopia w
 * `$XDG_CACHE_HOME`/`~/.cache` (remote).
 */
function catalogDir(runtime: VmRuntime): string {
  const override = runtime.settings.CATALOG_DIR;
  if (override !== undefined && override !== "") return override;
  if (isLocal(runtime)) return runtime.settings.NEXUS_CATALOG;
  const cache = runtime.env["XDG_CACHE_HOME"] || join(homeDir(runtime.env), ".cache");
  return join(cache, CACHE_SUBDIR);
}

/** Plik SKILL.md skilla o podanym katalogu. */
function skillPath(runtime: VmRuntime, directory: string): string {
  return join(catalogDir(runtime), SKILLS_DIR, directory, "SKILL.md");
}

export { VMS_FILE, SKILLS_DIR, TOOLS_PROGRAMS, programsEnabled, isLocal, catalogDir, skillPath };
