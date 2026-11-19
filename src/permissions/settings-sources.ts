// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Położenie plików warstw ustawień uprawnień, korzenie źródeł reguł oraz port systemu plików na
// dysku z zapisem atomowym.

import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { err, ok, writeFileAtomicSync } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { PERMISSION } from "./keys.ts";
import type { FileSystemPort, FsEntryKind, FsError, FsErrorCode, RuleSource } from "./types.ts";

/** `projectRoot` domyślnie równa się `cwd`. */
interface SourceInput {
  env: EnvSource;
  cwd: string;
  home: string;
  projectRoot?: string;
}

/** Pliki warstw; brak `managed` oznacza brak warstwy polityki. */
interface SettingsLocations {
  user: string;
  project: string;
  local: string;
  flag?: string;
  managed?: string;
  managedDropInDir?: string;
}

/** Zmienna launchera ze ścieżką pliku ustawień zarządzanych sesji. */
const MANAGED_SOURCE_VARIABLE = "DANACO_MANAGED_SOURCE";

const NOT_FOUND_CODES: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);
const NOT_PERMITTED_CODES: ReadonlySet<string> = new Set(["EACCES", "EPERM"]);
const ACCESS_BITS = 0o777;

/** Klucz MANAGED_SETTINGS_PATH, a bez niego zmienna launchera. */
function managedPointer(env: EnvSource): string | undefined {
  const configured = readGroup(PERMISSION, env).MANAGED_SETTINGS_PATH;
  if (configured !== undefined) return configured;
  const source = env[MANAGED_SOURCE_VARIABLE]?.trim();
  return source === undefined || source === "" ? undefined : source;
}

/** Względne wskazanie polityki nie daje położenia, bo zależałoby od katalogu roboczego. */
function settingsLocations(input: SourceInput): SettingsLocations {
  const values = readGroup(PERMISSION, input.env);
  const projectDirectory = join(input.projectRoot ?? input.cwd, values.SETTINGS_DIR_NAME);
  const locations: SettingsLocations = {
    user: join(input.home, values.SETTINGS_DIR_NAME, values.SETTINGS_FILE),
    project: join(projectDirectory, values.SETTINGS_FILE),
    local: join(projectDirectory, values.LOCAL_SETTINGS_FILE),
  };
  if (values.RULES_PATH !== undefined) locations.flag = resolve(input.cwd, values.RULES_PATH);
  const pointer = managedPointer(input.env);
  if (pointer !== undefined && isAbsolute(pointer)) {
    locations.managed = resolve(pointer);
    locations.managedDropInDir = join(dirname(locations.managed), values.MANAGED_DROPIN_DIR_NAME);
  }
  return locations;
}

/** Korzeń źródła dla kotwicy „/” specyfikatora ścieżki. */
function layerRoot(layer: RuleSource, input: SourceInput, locations: SettingsLocations): string {
  if (layer === "user") return input.home;
  if (layer === "project" || layer === "local") return input.projectRoot ?? input.cwd;
  if (layer === "managed" && locations.managed !== undefined) return dirname(locations.managed);
  return input.cwd;
}

function errorCode(cause: unknown): FsErrorCode {
  const code = typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "";
  if (NOT_FOUND_CODES.has(code)) return "not-found";
  return NOT_PERMITTED_CODES.has(code) ? "not-permitted" : "io";
}

function attempt<T>(path: string, action: () => T): Result<T, FsError> {
  try {
    return ok(action());
  } catch (cause) {
    return err({ code: errorCode(cause), path, message: cause instanceof Error ? cause.message : String(cause) });
  }
}

/** Wyjątek portu staje się błędem `io`. */
function guarded<T>(path: string, action: () => Result<T, FsError>): Result<T, FsError> {
  try {
    return action();
  } catch (cause) {
    return err({ code: "io", path, message: cause instanceof Error ? cause.message : String(cause) });
  }
}

/** Kolejka nazwana albo urządzenie zawiesiłyby odczyt, więc są odrzucane. */
function readRegularFile(path: string): string {
  if (!statSync(path).isFile()) throw new Error(`not a regular file: ${path}`);
  return readFileSync(path, "utf8");
}

function existingMode(path: string): number | undefined {
  try {
    return statSync(path).mode & ACCESS_BITS;
  } catch {
    return undefined;
  }
}

/** Zapis atomowy zastępuje plik nowym, więc tryb dostępu jest przenoszony. */
function writeTextAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const mode = existingMode(path);
  writeFileAtomicSync(path, text, mode === undefined ? {} : { mode });
}

function entryKindOf(path: string): FsEntryKind {
  const stats = lstatSync(path);
  if (stats.isFile()) return "file";
  return stats.isDirectory() ? "directory" : "other";
}

/** Jedyna implementacja portu systemu plików na dysku. */
const nodeFileSystem: FileSystemPort = {
  readText: (path) => attempt(path, () => readRegularFile(path)),
  writeText: (path, text) => attempt(path, () => writeTextAtomic(path, text)),
  listDirectory: (path) => attempt(path, () => readdirSync(path)),
  realPath: (path) => attempt(path, () => realpathSync(path)),
  entryKind: (path) => attempt(path, () => entryKindOf(path)),
};

export { MANAGED_SOURCE_VARIABLE, managedPointer, settingsLocations, layerRoot, guarded, nodeFileSystem };
export type { SourceInput, SettingsLocations };
