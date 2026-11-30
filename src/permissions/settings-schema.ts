// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: settings-schema (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł waliduje schemat pliku ustawień uprawnień, sprawdzając blok permissions
//   oraz klucze poziomu głównego i gromadząc diagnostykę; błąd o wadze error w warstwie zarządzanej
//   jest zgłaszany jako usterka polityki.
// Zależności: moduł korzysta z funkcji modułu node:path, z funkcji rozbioru trybu modułu modes oraz
//   z typów diagnostyki, serwerów MCP i pliku ustawień modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { isAbsolute, parse, resolve } from "node:path";
import { parseExternalMode } from "./modes.ts";
import type { ExternalPermissionMode } from "./modes.ts";
import type {
  DiagnosticSeverity,
  McpServerEntry,
  PermissionSettingsFile,
  PermissionsBlock,
  SettingsDiagnostic,
  SettingsLayer,
} from "./types.ts";

/**
 * Wynik walidacji jednego pliku ustawień. Pole `settings` zawiera odczytane ustawienia, pole
 * `diagnostics` zgromadzoną diagnostykę, a pole `fault` jest prawdziwe wyłącznie dla warstwy
 * zarządzanej, w której wystąpił błąd o wadze error.
 */
interface ValidatedSettings {
  settings: PermissionSettingsFile;
  diagnostics: SettingsDiagnostic[];
  fault: boolean;
}

interface Scan {
  layer: SettingsLayer;
  path: string;
  diagnostics: SettingsDiagnostic[];
}

type BlockReader = (scan: Scan, key: string, value: unknown, block: PermissionsBlock) => void;

type AutoModeSettings = NonNullable<PermissionSettingsFile["autoMode"]>;

const BLOCK = "permissions";
const DISABLE = "disable";
const AUTO_MODE_KEYS = ["allow", "deny", "environment"] as const;
const MANAGED_SWITCHES = ["allowManagedPermissionRulesOnly", "allowManagedMcpServersOnly"] as const;

/** Warstwy pod kontrolą operatora; plik projektu i plik lokalny projektu do nich nie należą. */
const OPERATOR_LAYERS: readonly SettingsLayer[] = ["user", "flag", "managed"];
const FLAG_LAYERS: readonly SettingsLayer[] = ["flag"];
const MANAGED_LAYERS: readonly SettingsLayer[] = ["managed"];

/** Pliki z katalogu projektu mogą pochodzić z repozytorium, więc nie ustawiają tych trybów jako domyślnych. */
const PROJECT_BARRED_MODES: readonly ExternalPermissionMode[] = ["bypassPermissions", "auto"];
const PROJECT_LAYERS: readonly SettingsLayer[] = ["project", "local"];

type ManagedSwitch = (typeof MANAGED_SWITCHES)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function report(scan: Scan, key: string, severity: DiagnosticSeverity, message: string): void {
  scan.diagnostics.push({ layer: scan.layer, path: scan.path, key, severity, message });
}

/** Klucz honorowany w części warstw jest w pozostałych pomijany z ostrzeżeniem. */
function honored(scan: Scan, key: string, layers: readonly SettingsLayer[]): boolean {
  if (layers.includes(scan.layer)) return true;
  report(scan, key, "warning", `ignored in ${scan.layer} settings; honored only in ${layers.join(", ")} settings`);
  return false;
}

function readStrings(scan: Scan, key: string, value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    report(scan, key, "error", "expected an array of strings");
    return undefined;
  }
  const items: string[] = [];
  value.forEach((item: unknown, index) => {
    if (typeof item === "string" && item.trim() !== "") items.push(item);
    else report(scan, `${key}[${index}]`, "error", "expected a non-empty string");
  });
  return items;
}

function readBoolean(scan: Scan, key: string, value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  report(scan, key, "error", "expected true or false");
  return undefined;
}

function readDisable(scan: Scan, key: string, value: unknown): "disable" | undefined {
  if (value === DISABLE) return DISABLE;
  report(scan, key, "error", `expected the value "${DISABLE}"`);
  return undefined;
}

function readDefaultMode(scan: Scan, key: string, value: unknown): ExternalPermissionMode | undefined {
  const mode = typeof value === "string" ? parseExternalMode(value) : undefined;
  if (mode === undefined) {
    report(scan, key, "error", 'expected an external permission mode or "manual"');
    return undefined;
  }
  if (PROJECT_LAYERS.includes(scan.layer) && PROJECT_BARRED_MODES.includes(mode)) {
    report(scan, key, "warning", `${mode} cannot be set as the default mode from ${scan.layer} settings`);
    return undefined;
  }
  return mode;
}

/** Wpis wyjątku od blokady odczytu musi być jawną ścieżką bezwzględną poniżej korzenia. */
function exemptPathDefect(path: string): string | undefined {
  if (path !== path.trim()) return "has leading or trailing whitespace";
  if (path.startsWith("~")) return "must not start with ~";
  if (!isAbsolute(path)) return "is not an absolute path";
  if (path.split(/[\\/]/).includes("..")) return "contains a .. segment";
  if (resolve(path) === parse(path).root) return "is the file system root";
  return undefined;
}

function asGivenDefect(path: string): string | undefined {
  return isAbsolute(path) && resolve(path) === path ? undefined : "is not a normalized absolute path";
}

function readPaths(scan: Scan, key: string, value: unknown, defect: (path: string) => string | undefined): string[] | undefined {
  const items = readStrings(scan, key, value);
  if (items === undefined) return undefined;
  return items.filter((item) => {
    const found = defect(item);
    if (found !== undefined) report(scan, key, "error", `entry ${JSON.stringify(item)} ${found}`);
    return found === undefined;
  });
}

function readModeOverrides(scan: Scan, key: string, value: unknown): Record<string, ExternalPermissionMode> | undefined {
  if (!isRecord(value)) {
    report(scan, key, "error", "expected an object mapping a server name to a permission mode");
    return undefined;
  }
  const entries: [string, ExternalPermissionMode][] = [];
  for (const [server, raw] of Object.entries(value)) {
    const mode = typeof raw === "string" ? parseExternalMode(raw) : undefined;
    if (server.trim() !== "" && mode !== undefined) entries.push([server, mode]);
    else report(scan, `${key}.${server}`, "error", "expected a server name mapped to an external permission mode");
  }
  return Object.fromEntries(entries);
}

/** Lista odmów zachowuje nazwę z wpisu o błędnej postaci, aby usterka zapisu nie zdjęła odmowy. */
function readServers(scan: Scan, key: string, value: unknown, keepNamedOnDefect: boolean): McpServerEntry[] | undefined {
  if (!Array.isArray(value)) {
    report(scan, key, "error", "expected an array of { serverName } entries");
    return undefined;
  }
  const entries: McpServerEntry[] = [];
  value.forEach((item: unknown, index) => {
    const name = isRecord(item) ? item["serverName"] : undefined;
    const named = typeof name === "string" && name.trim() !== "";
    const exact = named && isRecord(item) && Object.keys(item).length === 1;
    if (!exact) report(scan, `${key}[${index}]`, "error", "expected an entry of the form { serverName }");
    if (typeof name === "string" && named && (exact || keepNamedOnDefect)) entries.push({ serverName: name });
  });
  return entries;
}

function readAutoMode(scan: Scan, value: unknown): AutoModeSettings | undefined {
  if (!isRecord(value)) {
    report(scan, "autoMode", "error", "expected an object");
    return undefined;
  }
  const result: AutoModeSettings = {};
  for (const key of AUTO_MODE_KEYS) {
    if (!Object.hasOwn(value, key)) continue;
    const items = readStrings(scan, `autoMode.${key}`, value[key]);
    if (items !== undefined) result[key] = items;
  }
  return result;
}

/** Przełącznik polityki: wartość true z dowolnego miejsca pliku wygrywa. */
function readManagedSwitch(scan: Scan, path: string, key: ManagedSwitch, value: unknown, settings: PermissionSettingsFile): void {
  if (!honored(scan, path, MANAGED_LAYERS)) return;
  const flag = readBoolean(scan, path, value);
  if (flag !== undefined) settings[key] = settings[key] === true || flag;
}

function put<K extends keyof PermissionsBlock>(block: PermissionsBlock, key: K, value: NonNullable<PermissionsBlock[K]> | undefined): void {
  if (value !== undefined) block[key] = value;
}

const BLOCK_READERS: Readonly<Record<string, BlockReader>> = {
  allow: (scan, key, value, block) => put(block, "allow", readStrings(scan, key, value)),
  deny: (scan, key, value, block) => put(block, "deny", readStrings(scan, key, value)),
  ask: (scan, key, value, block) => put(block, "ask", readStrings(scan, key, value)),
  defaultMode: (scan, key, value, block) => put(block, "defaultMode", readDefaultMode(scan, key, value)),
  additionalDirectories: (scan, key, value, block) => put(block, "additionalDirectories", readStrings(scan, key, value)),
  disableBypassPermissionsMode: (scan, key, value, block) => put(block, "disableBypassPermissionsMode", readDisable(scan, key, value)),
  disableAutoMode: (scan, key, value, block) => put(block, "disableAutoMode", readDisable(scan, key, value)),
  denyInsteadOfPrompting: (scan, key, value, block) => {
    if (honored(scan, key, OPERATOR_LAYERS)) put(block, "denyInsteadOfPrompting", readBoolean(scan, key, value));
  },
  blockReadsOutsideWorkingDirectories: (scan, key, value, block) =>
    put(block, "blockReadsOutsideWorkingDirectories", readBoolean(scan, key, value)),
  blockWritesOutsideWorkingDirectories: (scan, key, value, block) =>
    put(block, "blockWritesOutsideWorkingDirectories", readBoolean(scan, key, value)),
  blockReadsExemptPaths: (scan, key, value, block) => {
    if (honored(scan, key, FLAG_LAYERS)) put(block, "blockReadsExemptPaths", readPaths(scan, key, value, exemptPathDefect));
  },
  workingDirectoriesAsGiven: (scan, key, value, block) => {
    if (honored(scan, key, FLAG_LAYERS)) put(block, "workingDirectoriesAsGiven", readPaths(scan, key, value, asGivenDefect));
  },
  mcpPermissionModeOverrides: (scan, key, value, block) => put(block, "mcpPermissionModeOverrides", readModeOverrides(scan, key, value)),
};

function isManagedSwitch(key: string): key is ManagedSwitch {
  return (MANAGED_SWITCHES as readonly string[]).includes(key);
}

function readBlock(scan: Scan, raw: Record<string, unknown>, settings: PermissionSettingsFile): PermissionsBlock {
  const block: PermissionsBlock = {};
  for (const key of Object.keys(raw)) {
    const path = `${BLOCK}.${key}`;
    const reader = Object.hasOwn(BLOCK_READERS, key) ? BLOCK_READERS[key] : undefined;
    if (reader !== undefined) reader(scan, path, raw[key], block);
    else if (isManagedSwitch(key)) readManagedSwitch(scan, path, key, raw[key], settings);
    else report(scan, path, "warning", "unknown key, ignored");
  }
  return block;
}

function readServerLists(scan: Scan, raw: Record<string, unknown>, settings: PermissionSettingsFile): void {
  if (Object.hasOwn(raw, "allowedMcpServers")) {
    const allowed = readServers(scan, "allowedMcpServers", raw["allowedMcpServers"], false);
    if (allowed !== undefined) settings.allowedMcpServers = allowed;
  }
  if (Object.hasOwn(raw, "deniedMcpServers")) {
    const denied = readServers(scan, "deniedMcpServers", raw["deniedMcpServers"], true);
    if (denied !== undefined) settings.deniedMcpServers = denied;
  }
}

function readAutoKeys(scan: Scan, raw: Record<string, unknown>, settings: PermissionSettingsFile): void {
  if (Object.hasOwn(raw, "disableAutoMode")) {
    const disabled = readDisable(scan, "disableAutoMode", raw["disableAutoMode"]);
    if (disabled !== undefined) settings.disableAutoMode = disabled;
  }
  if (Object.hasOwn(raw, "autoMode") && honored(scan, "autoMode", OPERATOR_LAYERS)) {
    const autoMode = readAutoMode(scan, raw["autoMode"]);
    if (autoMode !== undefined) settings.autoMode = autoMode;
  }
}

function readDocument(scan: Scan, raw: Record<string, unknown>, settings: PermissionSettingsFile): void {
  for (const key of MANAGED_SWITCHES) {
    if (Object.hasOwn(raw, key)) readManagedSwitch(scan, key, key, raw[key], settings);
  }
  readServerLists(scan, raw, settings);
  readAutoKeys(scan, raw, settings);
  if (!Object.hasOwn(raw, BLOCK)) return;
  const block = raw[BLOCK];
  if (isRecord(block)) settings.permissions = readBlock(scan, block, settings);
  else report(scan, BLOCK, "error", "expected an object");
}

/**
 * Waliduje rozebrany plik ustawień uprawnień dla wskazanej warstwy. Klucze błędne oraz niehonorowane
 * w danej warstwie są pomijane, a diagnostyka jest gromadzona dla całego pliku.
 *
 * @param value Rozebrana zawartość pliku ustawień.
 * @param layer Warstwa ustawień, do której należy plik.
 * @param path Ścieżka pliku ustawień wykorzystywana w diagnostyce.
 * @returns Wynik walidacji obejmujący odczytane ustawienia, diagnostykę oraz znacznik usterki
 *   polityki.
 */
function validateSettingsFile(value: unknown, layer: SettingsLayer, path: string): ValidatedSettings {
  const scan: Scan = { layer, path, diagnostics: [] };
  const settings: PermissionSettingsFile = {};
  if (isRecord(value)) readDocument(scan, value, settings);
  else report(scan, "", "error", "the settings file must contain a JSON object");
  const fault = layer === "managed" && scan.diagnostics.some((entry) => entry.severity === "error");
  return { settings, diagnostics: scan.diagnostics, fault };
}

export { validateSettingsFile };
export type { ValidatedSettings };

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
