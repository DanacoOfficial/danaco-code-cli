// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: settings-loader (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł ładuje ustawienia uprawnień, odczytując pliki warstw przez port systemu
//   plików, waliduje je, scala warstwy i ustala tryb domyślny; usterka polityki, całego pliku albo
//   reguły odmowy lub pytania zamyka bramkę uprawnień.
// Zależności: moduł korzysta z funkcji modułu node:path, z funkcji memberName i readGroup modułu
//   config, z funkcji err i ok oraz typu Result sektora współdzielonego, z grupy PERMISSION, z funkcji
//   trybów modułu modes, z walidacji schematu, z funkcji źródeł ustawień oraz z typów ustawień modułu
//   types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { isAbsolute, join, resolve, sep } from "node:path";
import { memberName, readGroup } from "../config/index.ts";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { PERMISSION } from "./keys.ts";
import { modeAvailability, parseExternalMode } from "./modes.ts";
import type { ExternalPermissionMode, ModeConstraints } from "./modes.ts";
import { validateSettingsFile } from "./settings-schema.ts";
import { guarded, layerRoot, managedPointer, settingsLocations } from "./settings-sources.ts";
import type { SettingsLocations, SourceInput } from "./settings-sources.ts";
import type {
  AutoModeRules,
  DefaultModeSource,
  EffectiveSettings,
  FileSystemPort,
  LayerDirectory,
  McpLayerLists,
  PermissionPolicy,
  PermissionRule,
  PermissionSettingsFile,
  RuleCodec,
  RuleEffect,
  RuleSource,
  RuleValue,
  ScopePolicy,
  SettingsDiagnostic,
  SettingsLayer,
} from "./types.ts";

/**
 * Wartości opcji wiersza polecenia dotyczących uprawnień: tryb uprawnień, lista narzędzi dozwolonych
 * oraz lista narzędzi zabronionych.
 */
interface CliPermissionInput {
  mode?: string;
  allow?: readonly string[];
  deny?: readonly string[];
}

/**
 * Dane wejściowe ładowania ustawień. Pole `flagSettingsText` zawiera tekst JSON opcji ustawień, pole
 * `managedSettingsText` tekst JSON opcji ustawień zarządzanych; oba są scalane po plikach warstwy.
 * Pola `fs`, `codec` i `cli` dostarczają port systemu plików, kodek reguł oraz wartości opcji
 * uprawnień.
 */
interface LoadInput extends SourceInput {
  fs: FileSystemPort;
  codec: RuleCodec;
  flagSettingsText?: string;
  managedSettingsText?: string;
  cli?: CliPermissionInput;
}

/** Zwalidowany dokument warstwy: plik, dokładka albo tekst flagi. */
interface LayerDocument {
  layer: SettingsLayer;
  path: string;
  settings: PermissionSettingsFile;
}

interface LoadState {
  documents: LayerDocument[];
  diagnostics: SettingsDiagnostic[];
  policyFault: boolean;
  projectTrusted: boolean;
}

interface ModeChoice {
  mode: ExternalPermissionMode;
  source: DefaultModeSource;
  layer: SettingsLayer;
  path: string;
}

type ServerListKey = "allowedMcpServers" | "deniedMcpServers";

const RULE_EFFECTS: readonly RuleEffect[] = ["allow", "deny", "ask"];

/** Kolejność reguł i list w wyniku: od polityki do użytkownika. */
const RESULT_LAYER_ORDER: readonly SettingsLayer[] = ["managed", "flag", "local", "project", "user"];

/** Warstwy plikowe poniżej zmiennej środowiska w wyborze trybu domyślnego. */
const MODE_LAYERS_BELOW_ENV: readonly SettingsLayer[] = ["local", "project", "user"];

/** Diagnostyka wartości spoza plików (flagi, zmienna) jest przypisana warstwie flag. */
const LAUNCH_LAYER: SettingsLayer = "flag";

const DROPIN_SUFFIX = ".json";
const HIDDEN_PREFIX = ".";
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
/** Etykieta diagnostyczna źródła ustawień podanych tekstem opcji ustawień. */
const FLAG_TEXT_LABEL = "--settings";
const MANAGED_TEXT_LABEL = "--managed-settings";
const CLI_MODE_LABEL = "--permission-mode";
const CLI_ALLOW_LABEL = "--allowedTools";
/** Etykieta diagnostyczna źródła listy narzędzi zabronionych podanej opcją wiersza polecenia. */
const CLI_DENY_LABEL = "--disallowedTools";
const MODE_KEY = "permissions.defaultMode";

/** Klucze, których utrata znosi odmowę, pytanie albo blokadę ustawioną przez operatora. */
const RESTRICTIVE_BLOCK_KEYS = "deny|ask|disableBypassPermissionsMode|disableAutoMode|denyInsteadOfPrompting|block(Reads|Writes)OutsideWorkingDirectories";
const RESTRICTIVE_KEY = new RegExp(`^(permissions|permissions\\.(${RESTRICTIVE_BLOCK_KEYS})|deniedMcpServers|disableAutoMode)(\\[|$)`);

/** Warstwy z katalogu projektu i tryby, których projekt spoza katalogów zaufanych nie ustawia. */
const PROJECT_LAYERS: readonly SettingsLayer[] = ["project", "local"];
const GRANTING_MODES: readonly ExternalPermissionMode[] = ["acceptEdits", "auto", "bypassPermissions"];
/** Komunikat diagnostyczny o pominięciu ustawień projektu spoza katalogów zaufanych. */
const UNTRUSTED_PROJECT_NOTE = `ignored: the project directory is not listed in ${memberName(PERMISSION.group, "TRUSTED_PROJECT_ROOTS")}`;

function unique(items: readonly string[]): string[] {
  return [...new Set(items)];
}

/** Pliki z katalogu projektu nie są ochroną operatora, więc ich błędy są tylko diagnostyką. */
function closesGate(layer: SettingsLayer, key: string): boolean {
  if (layer === "managed") return true;
  return !PROJECT_LAYERS.includes(layer) && (key === "" || RESTRICTIVE_KEY.test(key));
}

/** Usterką zamykającą jest błąd warstwy managed oraz błąd całego pliku albo wpisu zacieśniającego w warstwach user i flag. */
function fail(state: LoadState, layer: SettingsLayer, path: string, message: string, key = ""): void {
  state.diagnostics.push({ layer, path, key, severity: "error", message });
  if (closesGate(layer, key)) state.policyFault = true;
}

/** Porównanie na ścieżkach rzeczywistych; wpis względny nie daje zaufania. */
function isProjectTrusted(input: LoadInput, roots: readonly string[]): boolean {
  const real = (path: string): string => {
    const resolved = guarded(path, () => input.fs.realPath(path));
    return resolved.ok ? resolved.value : resolve(path);
  };
  const project = real(input.projectRoot ?? input.cwd);
  return roots.filter((root) => isAbsolute(root)).some((root) => {
    const trusted = real(root);
    return project === trusted || project.startsWith(trusted.endsWith(sep) ? trusted : `${trusted}${sep}`);
  });
}

function grantKeys(settings: PermissionSettingsFile): string[] {
  const block = settings.permissions ?? {};
  const keys: string[] = [];
  if ((block.allow ?? []).length > 0) keys.push("permissions.allow");
  if ((block.additionalDirectories ?? []).length > 0) keys.push("permissions.additionalDirectories");
  if (block.defaultMode !== undefined && GRANTING_MODES.includes(block.defaultMode)) keys.push(MODE_KEY);
  if (settings.allowedMcpServers !== undefined) keys.push("allowedMcpServers");
  return keys;
}

/** Plik projektu spoza katalogów zaufanych zacieśnia, ale nie przyznaje: bez reguł zezwolenia, katalogów, trybu ze zgodami i listy dozwolonych serwerów. */
function withoutGrants(state: LoadState, layer: SettingsLayer, path: string, settings: PermissionSettingsFile): PermissionSettingsFile {
  const dropped = grantKeys(settings);
  if (dropped.length === 0) return settings;
  for (const key of dropped) state.diagnostics.push({ layer, path, key, severity: "warning", message: UNTRUSTED_PROJECT_NOTE });
  const { allowedMcpServers: _servers, permissions, ...rest } = settings;
  if (permissions === undefined) return rest;
  const { allow: _allow, additionalDirectories: _directories, defaultMode, ...kept } = permissions;
  const keepsMode = defaultMode !== undefined && !GRANTING_MODES.includes(defaultMode);
  return { ...rest, permissions: keepsMode ? { ...kept, defaultMode } : kept };
}

function loadText(state: LoadState, layer: SettingsLayer, path: string, text: string, limit: number): void {
  if (Buffer.byteLength(text, "utf8") > limit) {
    fail(state, layer, path, `the settings file is larger than ${limit} bytes`);
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text);
  } catch {
    fail(state, layer, path, "the settings file is not valid JSON");
    return;
  }
  const checked = validateSettingsFile(parsed, layer, path);
  state.diagnostics.push(...checked.diagnostics);
  const lost = checked.diagnostics.some((entry) => entry.severity === "error" && closesGate(layer, entry.key));
  state.policyFault ||= checked.fault || lost;
  const untrusted = PROJECT_LAYERS.includes(layer) && !state.projectTrusted;
  state.documents.push({ layer, path, settings: untrusted ? withoutGrants(state, layer, path, checked.settings) : checked.settings });
}

/** `listed` oznacza plik znany z listy katalogu; jego brak przy odczycie jest błędem. Wynik false oznacza brak pliku. */
function loadFile(input: LoadInput, state: LoadState, layer: SettingsLayer, path: string, limit: number, listed = false): boolean {
  const read = guarded(path, () => input.fs.readText(path));
  if (read.ok) loadText(state, layer, path, read.value, limit);
  else if (read.error.code !== "not-found" || listed) fail(state, layer, path, `cannot read the settings file: ${read.error.message}`);
  return read.ok || read.error.code !== "not-found";
}

function dropInNames(input: LoadInput, state: LoadState, directory: string): string[] {
  const entries = guarded(directory, () => input.fs.listDirectory(directory));
  if (!entries.ok) {
    const message = `cannot list the managed drop-in directory: ${entries.error.message}`;
    if (entries.error.code !== "not-found") fail(state, "managed", directory, message);
    return [];
  }
  return entries.value.filter((name) => name.endsWith(DROPIN_SUFFIX) && !name.startsWith(HIDDEN_PREFIX)).sort();
}

/** Wskazanie polityki, pod którym nie ma ani pliku, ani dokładek, jest usterką: brak polityki nie może znosić jej ograniczeń. */
function loadManaged(input: LoadInput, locations: SettingsLocations, state: LoadState, limit: number): void {
  const pointer = managedPointer(input.env);
  if (pointer !== undefined && !isAbsolute(pointer)) {
    fail(state, "managed", pointer, "the managed settings path must be absolute");
    return;
  }
  const directory = locations.managedDropInDir;
  if (locations.managed === undefined || directory === undefined) return;
  const present = loadFile(input, state, "managed", locations.managed, limit);
  const names = dropInNames(input, state, directory);
  if (!present && names.length === 0) fail(state, "managed", locations.managed, "the managed settings file does not exist and no drop-in file stands in for it");
  for (const name of names) loadFile(input, state, "managed", join(directory, name), limit, true);
}

/** Dokumenty trafiają do stanu w rosnącej precedencji: user, project, local, flag, managed. */
function loadLayers(input: LoadInput, locations: SettingsLocations, state: LoadState, limit: number): void {
  if (isAbsolute(input.home)) loadFile(input, state, "user", locations.user, limit);
  else fail(state, "user", locations.user, "the home directory is not an absolute path; user settings are not loaded");
  loadFile(input, state, "project", locations.project, limit);
  loadFile(input, state, "local", locations.local, limit);
  if (locations.flag !== undefined) loadFile(input, state, "flag", locations.flag, limit);
  if (input.flagSettingsText !== undefined) loadText(state, "flag", FLAG_TEXT_LABEL, input.flagSettingsText, limit);
  loadManaged(input, locations, state, limit);
  if (input.managedSettingsText !== undefined) loadText(state, "managed", MANAGED_TEXT_LABEL, input.managedSettingsText, limit);
}

function parseRule(codec: RuleCodec, text: string, effect: RuleEffect): Result<RuleValue, string> {
  try {
    const parsed = codec.parse(text, effect);
    return parsed.ok ? ok(parsed.value) : err(parsed.error.message);
  } catch (cause) {
    return err(cause instanceof Error ? cause.message : String(cause));
  }
}

/** Reguła o błędnym zapisie jest pomijana z diagnostyką; pozostałe reguły listy zostają. */
function parseRules(
  input: LoadInput,
  state: LoadState,
  texts: readonly string[],
  effect: RuleEffect,
  origin: { layer: SettingsLayer; path: string; key: string; source: RuleSource; root: string },
): PermissionRule[] {
  const rules: PermissionRule[] = [];
  texts.forEach((text, index) => {
    const parsed = parseRule(input.codec, text, effect);
    const key = `${origin.key}[${index}]`;
    if (parsed.ok) rules.push({ ...parsed.value, source: origin.source, effect, root: origin.root });
    else fail(state, origin.layer, origin.path, `invalid ${effect} rule ${JSON.stringify(text)}: ${parsed.error}`, key);
  });
  return rules;
}

function layerRules(input: LoadInput, locations: SettingsLocations, state: LoadState, layer: SettingsLayer): PermissionRule[] {
  const root = layerRoot(layer, input, locations);
  const rules: PermissionRule[] = [];
  for (const document of state.documents.filter((entry) => entry.layer === layer)) {
    for (const effect of RULE_EFFECTS) {
      const texts = document.settings.permissions?.[effect] ?? [];
      const origin = { layer, path: document.path, key: `permissions.${effect}`, source: layer, root };
      rules.push(...parseRules(input, state, texts, effect, origin));
    }
  }
  return rules;
}

function cliRules(input: LoadInput, state: LoadState): PermissionRule[] {
  const root = input.cwd;
  const allow = { layer: LAUNCH_LAYER, path: CLI_ALLOW_LABEL, key: CLI_ALLOW_LABEL, source: "cliArg" as const, root };
  const deny = { layer: LAUNCH_LAYER, path: CLI_DENY_LABEL, key: CLI_DENY_LABEL, source: "cliArg" as const, root };
  return [
    ...parseRules(input, state, input.cli?.allow ?? [], "allow", allow),
    ...parseRules(input, state, input.cli?.deny ?? [], "deny", deny),
  ];
}

function collectRules(input: LoadInput, locations: SettingsLocations, state: LoadState): PermissionRule[] {
  const rules = RESULT_LAYER_ORDER.flatMap((layer) => layerRules(input, locations, state, layer));
  return [...rules, ...cliRules(input, state)];
}

/** Klucze zacieśniające działają z dowolnej honorowanej warstwy; przełączniki polityki tylko z managed. */
function buildPolicy(state: LoadState, denyFromEnvironment: boolean): PermissionPolicy {
  const files = state.documents.map((document) => document.settings);
  const managed = state.documents.filter((document) => document.layer === "managed").map((document) => document.settings);
  return {
    bypassDisabled: files.some((file) => file.permissions?.disableBypassPermissionsMode === "disable"),
    autoDisabled: files.some((file) => file.disableAutoMode === "disable" || file.permissions?.disableAutoMode === "disable"),
    denyInsteadOfPrompting: denyFromEnvironment || files.some((file) => file.permissions?.denyInsteadOfPrompting === true),
    managedRulesOnly: managed.some((file) => file.allowManagedPermissionRulesOnly === true),
    managedMcpServersOnly: managed.some((file) => file.allowManagedMcpServersOnly === true),
    policyFault: state.policyFault,
  };
}

function buildScope(state: LoadState): ScopePolicy {
  const blocks = state.documents.map((document) => document.settings.permissions ?? {});
  const flagBlocks = state.documents.filter((document) => document.layer === "flag").map((document) => document.settings.permissions ?? {});
  return {
    blockReads: blocks.some((block) => block.blockReadsOutsideWorkingDirectories === true),
    blockWrites: blocks.some((block) => block.blockWritesOutsideWorkingDirectories === true),
    exemptReadPaths: unique(flagBlocks.flatMap((block) => block.blockReadsExemptPaths ?? [])),
    asGivenDirectories: unique(flagBlocks.flatMap((block) => block.workingDirectoriesAsGiven ?? [])),
  };
}

function documentsOf(state: LoadState, layer: SettingsLayer): LayerDocument[] {
  return state.documents.filter((document) => document.layer === layer);
}

function buildDirectories(state: LoadState): LayerDirectory[] {
  return RESULT_LAYER_ORDER.flatMap((layer) => {
    const paths = documentsOf(state, layer).flatMap((document) => document.settings.permissions?.additionalDirectories ?? []);
    return unique(paths).map((path) => ({ path, source: layer }));
  });
}

/** Pusta lista dozwolonych serwerów różni się od braku listy, więc brak klucza daje brak pola. */
function serverNames(documents: readonly LayerDocument[], key: ServerListKey): string[] | undefined {
  const lists = documents.flatMap((document) => (document.settings[key] === undefined ? [] : [document.settings[key]]));
  if (lists.length === 0) return undefined;
  return unique(lists.flatMap((list) => list.map((entry) => entry.serverName)));
}

function buildMcpLayers(state: LoadState): McpLayerLists[] {
  const layers: McpLayerLists[] = [];
  for (const layer of RESULT_LAYER_ORDER) {
    const documents = documentsOf(state, layer);
    const allowed = serverNames(documents, "allowedMcpServers");
    const denied = serverNames(documents, "deniedMcpServers");
    if (allowed === undefined && denied === undefined) continue;
    layers.push({ layer, ...(allowed !== undefined ? { allowed } : {}), ...(denied !== undefined ? { denied } : {}) });
  }
  return layers;
}

/** Wpis serwera z wyższej warstwy nadpisuje wpis z niższej. */
function buildModeOverrides(state: LoadState): Record<string, ExternalPermissionMode> {
  const merged = new Map<string, ExternalPermissionMode>();
  for (const document of state.documents) {
    for (const [server, mode] of Object.entries(document.settings.permissions?.mcpPermissionModeOverrides ?? {})) merged.set(server, mode);
  }
  return Object.fromEntries(merged);
}

function buildAutoMode(state: LoadState): AutoModeRules {
  const sections = state.documents.map((document) => document.settings.autoMode ?? {});
  return {
    allow: unique(sections.flatMap((section) => section.allow ?? [])),
    deny: unique(sections.flatMap((section) => section.deny ?? [])),
    environment: unique(sections.flatMap((section) => section.environment ?? [])),
  };
}

function layerMode(state: LoadState, layer: SettingsLayer): ModeChoice | undefined {
  let choice: ModeChoice | undefined;
  for (const document of documentsOf(state, layer)) {
    const mode = document.settings.permissions?.defaultMode;
    if (mode !== undefined) choice = { mode, source: layer, layer, path: document.path };
  }
  return choice;
}

/** Wartość spoza plików: błędna jest pomijana z diagnostyką i wybór przechodzi dalej. */
function launchMode(state: LoadState, value: string | undefined, source: DefaultModeSource, label: string): ModeChoice | undefined {
  if (value === undefined) return undefined;
  const mode = parseExternalMode(value);
  if (mode !== undefined) return { mode, source, layer: LAUNCH_LAYER, path: label };
  fail(state, LAUNCH_LAYER, label, `${JSON.stringify(value)} is not an external permission mode`, MODE_KEY);
  return undefined;
}

function firstLayerMode(state: LoadState, layers: readonly SettingsLayer[]): ModeChoice | undefined {
  for (const layer of layers) {
    const choice = layerMode(state, layer);
    if (choice !== undefined) return choice;
  }
  return undefined;
}

/** O ustawieniu zmiennej rozstrzyga jej surowa wartość, a nie wartość domyślna klucza. */
function chooseMode(input: LoadInput, state: LoadState): ModeChoice {
  const variable = memberName(PERMISSION.group, "MODE_DEFAULT");
  const raw = input.env[variable];
  const fallback = parseExternalMode(PERMISSION.members.MODE_DEFAULT.fallback) ?? "default";
  return (
    launchMode(state, input.cli?.mode, "cliArg", CLI_MODE_LABEL) ??
    firstLayerMode(state, ["managed", "flag"]) ??
    launchMode(state, raw === "" ? undefined : raw, "env", variable) ??
    firstLayerMode(state, MODE_LAYERS_BELOW_ENV) ?? { mode: fallback, source: "fallback", layer: LAUNCH_LAYER, path: variable }
  );
}

/** Tryb niedostępny wybrany jako domyślny daje tryb default i diagnostykę z powodem. */
function resolveDefaultMode(input: LoadInput, state: LoadState, constraints: ModeConstraints): ModeChoice {
  const choice = chooseMode(input, state);
  const availability = modeAvailability(choice.mode, constraints);
  if (availability.available) return choice;
  const message = `${choice.mode} is not available as the default mode: ${availability.reason}; using default`;
  state.diagnostics.push({ layer: choice.layer, path: choice.path, key: MODE_KEY, severity: "warning", message });
  return { ...choice, mode: "default", source: "fallback" };
}

/**
 * Ładuje i scala wszystkie warstwy ustawień uprawnień, wyznaczając reguły, katalogi, politykę,
 * zakres, warstwy serwerów MCP, nadpisania trybu, ustawienia trybu automatycznego oraz tryb domyślny.
 * Funkcja nie zgłasza wyjątków ani nie zwraca błędu; usterki są odwzorowane w diagnostyce i polityce.
 *
 * @param input Dane wejściowe ładowania ustawień.
 * @returns Obowiązujące ustawienia uprawnień wraz z diagnostyką.
 */
function loadPermissionSettings(input: LoadInput): EffectiveSettings {
  const values = readGroup(PERMISSION, input.env);
  const locations = settingsLocations(input);
  const state: LoadState = { documents: [], diagnostics: [], policyFault: false, projectTrusted: isProjectTrusted(input, values.TRUSTED_PROJECT_ROOTS) };
  const limit = values.SETTINGS_MAX_BYTES > 0 ? values.SETTINGS_MAX_BYTES : PERMISSION.members.SETTINGS_MAX_BYTES.fallback;
  loadLayers(input, locations, state, limit);
  const rules = collectRules(input, locations, state);
  const policy = buildPolicy(state, values.DENY_INSTEAD_OF_PROMPTING);
  const choice = resolveDefaultMode(input, state, {
    bypassDisabled: policy.bypassDisabled,
    bypassAvailable: values.BYPASS_AVAILABLE,
    forRemoteExecution: false,
    autoDisabled: policy.autoDisabled,
    classifierEnabled: values.CLASSIFIER_ENABLED,
  });
  return {
    defaultMode: choice.mode,
    defaultModeSource: choice.source,
    rules,
    additionalDirectories: buildDirectories(state),
    policy,
    scope: buildScope(state),
    mcpLayers: buildMcpLayers(state),
    mcpModeOverrides: buildModeOverrides(state),
    autoMode: buildAutoMode(state),
    diagnostics: state.diagnostics,
  };
}

export { FLAG_TEXT_LABEL, CLI_DENY_LABEL, UNTRUSTED_PROJECT_NOTE, loadPermissionSettings };
export type { CliPermissionInput, LoadInput };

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
