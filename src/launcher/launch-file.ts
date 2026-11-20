// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/launch-file (odczyt i walidacja pliku uruchomienia profilu).
// Odpowiedzialność: moduł odczytuje plik uruchomienia profilu wraz z jego pluginem oraz waliduje go
//   przed startem sesji: sprawdza zgodność ze schematem, sumy kontrolne sekcji i pluginu zapisane
//   przez generator profili oraz reguły konfiguracji systemowej, ponieważ plik uruchomienia jest
//   jedynym źródłem konfiguracji sesji.
// Zależności: moduł korzysta z modułów json oraz keys sektora launcher, ze schematu pliku
//   uruchomienia, z operacji systemu plików, funkcji skrótu oraz funkcji łączenia i relatywizacji
//   ścieżek biblioteki standardowej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  constants,
} from "node:fs";
import { createHash } from "node:crypto";
import { join, relative } from "node:path";
import { LaunchError, isObject, parseJson, schemaErrors, sectionDigest } from "./json.ts";
import type { Json, Schema } from "./json.ts";
import LAUNCH_SCHEMA from "./launch-schema.json" with { type: "json" };
import { readLauncherConfig } from "./keys.ts";

const SCHEMA_VERSION = 1;
const LAUNCH_FILE_NAME = "launch.json";
const PLUGIN_DIRECTORY = "plugin";
const TOP_LEVEL_KEYS = [
  "schema_version",
  "profile",
  "account",
  "mode",
  "stage",
  "program",
  "arguments",
  "environment",
  "unset_environment",
  "isolation",
  "scope",
  "sudo",
  "application",
  "settings",
  "mcp_servers",
  "system_prompt",
  "managed_settings",
  "documentation",
  "unit",
  "fingerprint",
] as const;
const SECTION_KEYS = TOP_LEVEL_KEYS.filter(
  (key) => key !== "schema_version" && key !== "fingerprint",
);
const MODE_FULL = "full";
const MODE_OVERLAY = "overlay";
const STAGES = ["production", "staging"] as const;
const INVOCATION_APPLICATION = "application";
const INVOCATION_TERMINAL = "terminal";
const INVOCATION_SERVICE = "service";

const SETTINGS_FILE = "settings.json";
const MCP_FILE = "mcp.json";
const SYSTEM_PROMPT_FILE = "system-prompt.conf";
const MANAGED_SETTINGS_FILE = "managed-settings.json";
const SESSION_DIR_MARK = "<session-dir>";
const HOME_MARK = "<home>";
const MARK = /<[a-z][a-z-]*>/g;
const LAUNCH_MARKS: readonly string[] = [SESSION_DIR_MARK, HOME_MARK];

const SYSTEM_PROMPT_FLAG = "--system-prompt-file";
const PROHIBITED_PROMPT_FLAGS: readonly string[] = [
  "--append-system-prompt",
  "--append-system-prompt-file",
  "--system-prompt",
  "--append-subagent-system-prompt",
  "--append-subagent-system-prompt-file",
];
const SETTING_SOURCES_FLAG = "--setting-sources";

// Nazwy zmiennych wywołania API pochodzą z kontraktu pliku uruchomienia, dlatego zostają bez zmian.
const GATEWAY_VARIABLES: readonly string[] = [
  "DANACO_AUTH_API_URL",
  "DANACO_OAUTH_BASE_URL",
  "DANACO_AUTH_TOKEN",
];
const LAUNCHER_VARIABLES: readonly string[] = [
  "PATH",
  "HOME",
  "USER",
  "TERM",
  "LANG",
  "TMPDIR",
  "DANACO_ACCOUNT_CONFIG_DIR",
  "DANACO_MANAGED_SOURCE",
  "DANACO_PROFILE",
  "DANACO_CODE_SESSIONS_ID",
  "DANACO_SESSION_ROLE",
  "DANACO_PARENT_SESSION",
  "DANACO_PARENT_SCOPE",
  "DANACO_PROJECT_HOME",
  ...GATEWAY_VARIABLES,
];

/** Opis uruchomienia profilu jako słownik sekcji pliku uruchomienia. */
type Launch = Record<string, Json>;

/**
 * Oblicza sumy kontrolne wszystkich obecnych sekcji pliku uruchomienia.
 *
 * @param launch Opis uruchomienia profilu, z którego liczone są sumy sekcji.
 * @returns Słownik odwzorowujący nazwę sekcji na jej sumę kontrolną zapisaną szesnastkowo.
 */
function sectionDigests(launch: Launch): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of SECTION_KEYS) if (key in launch) result[key] = sectionDigest(launch[key]);
  return result;
}

/** Suma pluginu obejmuje posortowane ścieżki względne i sumy treści, bo tak liczy ją render. */
function pluginFilesDigest(files: Record<string, Uint8Array>): string {
  const total = createHash("sha256");
  for (const name of Object.keys(files).sort()) {
    const inner = createHash("sha256")
      .update(files[name] as Uint8Array)
      .digest();
    total.update(Buffer.concat([Buffer.from(name, "utf8"), Buffer.from([0]), inner]));
  }
  return total.digest("hex");
}

function walk(directory: string, root: string, files: Record<string, Uint8Array>): void {
  for (const entry of readdirSync(directory).sort()) {
    const path = join(directory, entry);
    const info = lstatSync(path);
    if (info.isSymbolicLink()) {
      throw new LaunchError(
        `The profile plugin contains the symbolic link ` +
          `${path}. The plugin may contain only regular files.`,
      );
    }
    if (info.isDirectory()) walk(path, root, files);
    else if (info.isFile()) files[relative(root, path).split("\\").join("/")] = readFileSync(path);
  }
}

/**
 * Wczytuje zawartość katalogu pluginu profilu do mapy ścieżek względnych na treść plików.
 *
 * @param directory Ścieżka katalogu pluginu profilu.
 * @returns Mapa ścieżek względnych na zawartość plików; pusta mapa, gdy katalog nie istnieje.
 * @throws LaunchError, gdy plugin zawiera dowiązanie symboliczne zamiast wyłącznie plików zwykłych.
 */
function readPluginDirectory(directory: string): Record<string, Uint8Array> {
  try {
    if (!lstatSync(directory).isDirectory()) return {};
  } catch {
    return {};
  }
  const files: Record<string, Uint8Array> = {};
  walk(directory, directory, files);
  return files;
}

/**
 * Serializuje opis uruchomienia profilu do postaci tekstowej JSON w ustalonej kolejności kluczy.
 *
 * @param launch Opis uruchomienia profilu poddawany serializacji.
 * @returns Bufor bajtów zawierający tekst JSON z sekcjami w kolejności kanonicznej.
 */
function dumpLaunch(launch: Launch): Buffer {
  const ordered: Launch = {};
  for (const key of TOP_LEVEL_KEYS) if (key in launch) ordered[key] = launch[key] as Json;
  return Buffer.from(`${JSON.stringify(ordered, null, 2)}\n`, "utf8");
}

/**
 * Plik czyta się bez podążania za dowiązaniem symbolicznym. Przy `requireRoot` musi należeć do
 * roota i mieć prawa 0600, bo zawiera konfigurację, której konto sesji nie może podmienić.
 */
function readLaunchFile(path: string, requireRoot = true): Launch {
  let descriptor: number;
  try {
    descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new LaunchError(`Cannot read the file ${path}: ${reason}.`);
  }
  let data: Buffer;
  try {
    const info = fstatSync(descriptor);
    if (!info.isFile()) throw new LaunchError(`The file ${path} is not a regular file.`);
    if (requireRoot && (info.uid !== 0 || (info.mode & 0o077) !== 0)) {
      throw new LaunchError(`The file ${path} must belong to root and have mode 0600.`);
    }
    data = readFileSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
  return parseJson(data, path) as Launch;
}

/**
 * Składa podpowiedź wskazującą polecenie ponownego wygenerowania profilu.
 *
 * @param profile Identyfikator profilu w postaci `<projekt>/<profil>` albo wartość pominięta.
 * @returns Tekst podpowiedzi z poleceniem ponownego wygenerowania profilu.
 */
function renderHint(profile: string | undefined): string {
  return (
    `Run the required render: danaco-code-cli-admin ` +
    `render ${profile || "<project>/<profile>"}.`
  );
}

/**
 * Wyodrębnia nazwę flagi z tokenu argumentu, odcinając wartość dołączoną po znaku równości.
 *
 * @param token Token argumentu, z którego wyodrębniana jest nazwa flagi.
 * @returns Nazwa flagi bez dołączonej wartości.
 */
function flagName(token: string): string {
  return token.startsWith("--") ? (token.split("=", 1)[0] as string) : token;
}

// Konfiguracja systemowa i dokumentacja zawierają dowolny tekst, w którym nawiasy kątowe nie są
// znacznikami.
function* strings(value: unknown, key = ""): Generator<string> {
  if (key === "system_prompt" || key === "documentation") return;
  if (typeof value === "string") yield value;
  else if (Array.isArray(value)) for (const item of value) yield* strings(item);
  else if (isObject(value))
    for (const [child, item] of Object.entries(value)) yield* strings(item, child);
}

function checkFingerprint(
  launch: Launch,
  plugin: Record<string, Uint8Array> | undefined,
  hint: string,
): void {
  const fingerprint = launch.fingerprint as { sections: Record<string, string>; plugin: string };
  const expected = sectionDigests(launch);
  const changed = Object.keys(expected)
    .filter((key) => fingerprint.sections[key] !== expected[key])
    .sort();
  const missing = Object.keys(fingerprint.sections)
    .filter((key) => !(key in expected))
    .sort();
  if (changed.length > 0 || missing.length > 0) {
    throw new LaunchError(
      `The section sums do not match the fingerprint field: ` +
        `${[...changed, ...missing].join(", ")}. ${hint}`,
    );
  }
  if (plugin !== undefined && pluginFilesDigest(plugin) !== fingerprint.plugin) {
    throw new LaunchError(
      `The profile plugin does not match the fingerprint.plugin field. ${hint}`,
    );
  }
}

function checkProfileRules(launch: Launch, hint: string): void {
  const program = launch.program as string;
  const stage = /-(production|staging)$/.exec(program)?.[1];
  if (stage !== launch.stage) {
    throw new LaunchError(
      `The program ${program} does not correspond to the stage ${String(launch.stage)}. ${hint}`,
    );
  }
  const application = launch.application as { enforced_flags: Record<string, Json> };
  const flags = [
    ...(launch.arguments as string[]).map(flagName),
    ...Object.keys(application.enforced_flags),
  ];
  const prohibited = [
    ...new Set(flags.filter((flag) => PROHIBITED_PROMPT_FLAGS.includes(flag))),
  ].sort();
  if (prohibited.length > 0) {
    throw new LaunchError(
      `The profile supplies the system configuration with the flags ${prohibited.join(", ")}. ` +
        `The system configuration is supplied only by the flag ${SYSTEM_PROMPT_FLAG}. ${hint}`,
    );
  }
  if (!flags.includes(SYSTEM_PROMPT_FLAG)) {
    throw new LaunchError(`The profile does not contain the flag ${SYSTEM_PROMPT_FLAG}. ${hint}`);
  }
  if (!flags.includes(SETTING_SOURCES_FLAG)) {
    throw new LaunchError(
      `The profile does not contain the flag ${SETTING_SOURCES_FLAG} with an empty value. ${hint}`,
    );
  }
  const environment = Object.keys(launch.environment as Record<string, string>);
  const computed = environment.filter((name) => LAUNCHER_VARIABLES.includes(name)).sort();
  if (computed.length > 0) {
    throw new LaunchError(
      `The environment section contains variables computed ` +
        `by the launcher: ${computed.join(", ")}. ${hint}`,
    );
  }
  const unset = launch.unset_environment as string[];
  const both = environment.filter((name) => unset.includes(name)).sort();
  if (both.length > 0)
    throw new LaunchError(`The variables ${both.join(", ")} are both set and removed. ${hint}`);
  const marks = new Set<string>();
  for (const text of strings(launch)) for (const mark of text.match(MARK) ?? []) marks.add(mark);
  const unknown = [...marks].filter((mark) => !LAUNCH_MARKS.includes(mark)).sort();
  if (unknown.length > 0) {
    throw new LaunchError(
      `The launch file contains unsubstituted marks ${unknown.join(", ")}. ${hint}`,
    );
  }
}

/** Kolejność kontroli i liczba cytowanych błędów schematu odpowiadają launcherowi w Pythonie. */
function validateLaunch(
  launch: unknown,
  profile?: string,
  options: { schema?: Schema; pluginFiles?: Record<string, Uint8Array>; errorsShown?: number } = {},
): Launch {
  const hint = renderHint(profile);
  if (!isObject(launch) || !("schema_version" in launch)) {
    throw new LaunchError(`The launch file does not contain the schema_version field. ${hint}`);
  }
  const first = Object.keys(launch)[0];
  if (launch.schema_version !== SCHEMA_VERSION || first !== "schema_version") {
    throw new LaunchError(
      `The launch file has schema_version ` +
        `${JSON.stringify(launch.schema_version)}, and the launcher accepts ` +
        `the value ${SCHEMA_VERSION} written as the first key. ${hint}`,
    );
  }
  const errors = schemaErrors(launch, options.schema ?? (LAUNCH_SCHEMA as Schema));
  if (errors.length > 0) {
    const shown = errors
      .slice(0, options.errorsShown ?? readLauncherConfig({}).SCHEMA_ERRORS_SHOWN)
      .join("; ");
    throw new LaunchError(`The launch file does not match the schema: ${shown}. ${hint}`);
  }
  const checked = launch as Launch;
  if (profile !== undefined && checked.profile !== profile) {
    throw new LaunchError(
      `The profile field ${String(checked.profile)} does ` +
        `not match the profile directory ${profile}. ${hint}`,
    );
  }
  checkFingerprint(checked, options.pluginFiles, hint);
  checkProfileRules(checked, hint);
  return checked;
}

export {
  SCHEMA_VERSION,
  LAUNCH_FILE_NAME,
  PLUGIN_DIRECTORY,
  TOP_LEVEL_KEYS,
  SECTION_KEYS,
  MODE_FULL,
  MODE_OVERLAY,
  STAGES,
  INVOCATION_APPLICATION,
  INVOCATION_TERMINAL,
  INVOCATION_SERVICE,
  SETTINGS_FILE,
  MCP_FILE,
  SYSTEM_PROMPT_FILE,
  MANAGED_SETTINGS_FILE,
  SESSION_DIR_MARK,
  HOME_MARK,
  LAUNCH_MARKS,
  SYSTEM_PROMPT_FLAG,
  PROHIBITED_PROMPT_FLAGS,
  SETTING_SOURCES_FLAG,
  GATEWAY_VARIABLES,
  LAUNCHER_VARIABLES,
  LAUNCH_SCHEMA,
  sectionDigests,
  pluginFilesDigest,
  readPluginDirectory,
  dumpLaunch,
  readLaunchFile,
  renderHint,
  flagName,
  validateLaunch,
};
export type { Launch };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
