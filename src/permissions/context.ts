// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: context (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł składa stan uprawnień sesji oraz kontekst bramki z grupy PERMISSION, warstw
//   ustawień i danych hosta, obejmując reguły, tryb wraz z aliasem i dostępnością, katalogi robocze,
//   klasyfikator, tryb automatyczny oraz politykę serwerów MCP.
// Zależności: moduł korzysta z funkcji modułu node:os, z funkcji memberName i readGroup modułu config,
//   z funkcji err i ok oraz typu Result sektora współdzielonego, a także z funkcji i typów pozostałych
//   modułów sektora uprawnień.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { homedir } from "node:os";
import { memberName, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { createAutoModeController, autoModeSettingsFromConfig } from "./auto-mode.ts";
import { classifierSettingsFromConfig, createSafetyClassifier } from "./classifier.ts";
import type { SafetyClassifier } from "./classifier.ts";
import { loadClassifierPrompt } from "./classifier-prompt.ts";
import { acceptEditsOptionsFromConfig } from "./command.ts";
import type { PermissionDecision } from "./decision.ts";
import { createDirectoryScope, createDirectorySet, toPathScopeCheck } from "./directory-scope.ts";
import { constraintsOf, evaluate } from "./gate.ts";
import type { GateContext } from "./gate.ts";
import { PERMISSION } from "./keys.ts";
import { resolveMcpPolicy, validateModeOverride } from "./mcp.ts";
import { effectiveMode, isPermissionMode, modeAvailability, narrowMode, parseExternalMode } from "./modes.ts";
import type { ExternalPermissionMode, ModeConstraints, PermissionMode } from "./modes.ts";
import { createPathResolver } from "./path-resolve.ts";
import { createRuleStore } from "./rule-store.ts";
import { ruleCodec } from "./rule-syntax.ts";
import { CLI_DENY_LABEL, FLAG_TEXT_LABEL, UNTRUSTED_PROJECT_NOTE, loadPermissionSettings } from "./settings-loader.ts";
import type { CliPermissionInput } from "./settings-loader.ts";
import { MANAGED_SOURCE_VARIABLE, layerRoot, nodeFileSystem, settingsLocations } from "./settings-sources.ts";
import type { SourceInput } from "./settings-sources.ts";
import { createCommandAnalyzer, shellLimitsFromConfig } from "./shell-parser.ts";
import { isProtectedPath } from "./shell-paths.ts";
import { suggestionSettingsFromConfig } from "./suggestions.ts";
import { createToolPathResolver } from "./tool-paths.ts";
import { applyUpdates, parseWireUpdates } from "./updates.ts";
import type {
  AppliedUpdates,
  ClassifierContext,
  ClassifierModelPort,
  DirectoryError,
  DirectoryScope,
  DirectorySet,
  EffectiveSettings,
  FileSystemPort,
  PathResolver,
  PathScopeCheck,
  PermissionHookPort,
  PermissionPolicy,
  PermissionRequest,
  PermissionUpdate,
  RuleStore,
  SettingsDiagnostic,
  SettingsPersistence,
  UpdateError,
  UpdateOrigin,
  UpdateTargets,
  WorkingDirectory,
} from "./types.ts";

/**
 * Dane hosta bramki uprawnień obejmujące katalogi, opcje wiersza polecenia oraz porty. Opcje
 * ustawień niosą ścieżkę pliku albo tekst JSON. Pole `trustedEnv` dostarcza środowisko bez wartości z
 * plików projektu; po jego podaniu grupa PERMISSION jest odczytywana wyłącznie z niego.
 */
interface GateHost {
  cwd: string;
  home: string;
  trustedEnv?: EnvSource;
  projectRoot?: string;
  fs?: FileSystemPort;
  settingsFlag?: string;
  managedSettingsFlag?: string;
  cli?: CliPermissionInput;
  addDirectories?: readonly string[];
  forRemoteExecution?: boolean;
  promptAvailable?: boolean;
  classifierPort?: ClassifierModelPort;
  hook?: PermissionHookPort;
  classifierContext?: () => ClassifierContext;
}

/** Kod błędu zmiany trybu uprawnień: wartość niepoprawna, tryb wewnętrzny albo tryb niedostępny. */
type ModeChangeCode = "invalid" | "internal" | "unavailable";

/**
 * Błąd zmiany trybu uprawnień. Pole `code` wskazuje rodzaj błędu, a pole `message` niesie jego opis.
 */
interface ModeChangeError {
  code: ModeChangeCode;
  message: string;
}

/**
 * Stan uprawnień jednej sesji. Pole `context` udostępnia żywe pola `mode` i `rules`, a pozostałe pola
 * i metody udostępniają ustawienia, magazyn reguł, katalogi robocze, zmianę trybu, aktualizacje
 * uprawnień oraz ocenę żądania.
 */
interface PermissionRuntime {
  context: GateContext;
  settings: EffectiveSettings;
  store: RuleStore & SettingsPersistence;
  directories: DirectorySet;
  notes: readonly string[];
  mode(): PermissionMode;
  constraints(): ModeConstraints;
  setMode(value: string): Result<ExternalPermissionMode, ModeChangeError>;
  leavePlan(): PermissionMode;
  addDirectory(path: string): Result<WorkingDirectory, DirectoryError>;
  setMcpOverride(server: string, mode: string | null): Result<void, UpdateError>;
  parseUpdates(wire: unknown): Result<PermissionUpdate[], UpdateError>;
  applyUpdates(updates: readonly PermissionUpdate[], origin: UpdateOrigin): Result<AppliedUpdates, UpdateError>;
  evaluate(request: PermissionRequest): Promise<PermissionDecision>;
}

interface FlagSources {
  env: EnvSource;
  text: string | undefined;
  managedText: string | undefined;
  fault: boolean;
  notes: string[];
}

interface LoadedSettings {
  settings: EffectiveSettings;
  policy: PermissionPolicy;
  source: SourceInput;
  notes: string[];
}

/** Tryb sesji i tryb sprzed wejścia w plan. */
interface ModeState {
  current: PermissionMode;
  beforePlan: PermissionMode | undefined;
}

const JSON_OPEN = "{";
const RESTRICTIVE_RULE_KEY = /^permissions\.(deny|ask)\[/;

const unavailablePort: ClassifierModelPort = {
  complete: async () => err({ code: "unavailable", message: "no classifier model port is configured" }),
};

/**
 * Tworzy dane hosta bez opcji, przyjmując katalog roboczy procesu oraz katalog domowy odczytany ze
 * środowiska.
 *
 * @param env źródło zmiennych środowiskowych.
 * @param cwd Katalog roboczy; domyślnie katalog roboczy procesu.
 * @returns Dane hosta bramki uprawnień bez opcji.
 */
function defaultGateHost(env: EnvSource, cwd: string = process.cwd()): GateHost {
  return { cwd, home: env["HOME"] ?? homedir() };
}

/** Flaga --settings jako tekst warstwy flag, a --managed-settings jako tekst albo wskazanie pliku warstwy polityki. */
function flagSources(env: EnvSource, host: GateHost, fs: FileSystemPort, resolver: PathResolver): FlagSources {
  const sources: FlagSources = { env, text: undefined, managedText: undefined, fault: false, notes: [] };
  const managed = host.managedSettingsFlag?.trim();
  if (managed !== undefined && managed !== "") {
    if (managed.startsWith(JSON_OPEN)) sources.managedText = managed;
    else sources.env = { ...env, [memberName("PERMISSION", "MANAGED_SETTINGS_PATH")]: managed };
  }
  const settings = host.settingsFlag?.trim();
  if (settings === undefined || settings === "") return sources;
  if (settings.startsWith(JSON_OPEN)) return { ...sources, text: settings };
  const read = fs.readText(resolver.normalize(settings));
  if (read.ok) return { ...sources, text: read.value };
  sources.notes.push(`cannot read the --settings file ${settings}: ${read.error.message}; automatic approvals are off`);
  return { ...sources, fault: true };
}

/** Błąd całego tekstu --settings, reguły odmowy albo pytania z niego oraz reguły --disallowedTools zamyka bramkę. */
function explicitFault(diagnostics: readonly SettingsDiagnostic[]): boolean {
  return diagnostics.some((entry) => {
    if (entry.severity !== "error" || entry.layer !== "flag") return false;
    if (entry.path === CLI_DENY_LABEL) return true;
    return entry.path === FLAG_TEXT_LABEL && (entry.key === "" || RESTRICTIVE_RULE_KEY.test(entry.key));
  });
}

/** Komunikaty dla operatora: błędy ustawień, wpisy pominięte w projekcie spoza katalogów zaufanych i zamknięcie zgód automatycznych. */
function settingsNotes(settings: EffectiveSettings, policy: PermissionPolicy): string[] {
  const errors = settings.diagnostics.filter((entry) => entry.severity === "error" || entry.message === UNTRUSTED_PROJECT_NOTE);
  const notes = errors.map((entry) => `${entry.path}${entry.key === "" ? "" : ` ${entry.key}`}: ${entry.message}`);
  if (policy.policyFault) notes.push("permission settings could not be applied in full; automatic approvals are off");
  return notes;
}

function canonicalDirectory(path: string, fs: FileSystemPort): string {
  const real = fs.realPath(path);
  return real.ok ? real.value : path;
}

/** Katalogi z ustawień są liczone od korzenia swojej warstwy, a z flagi --add-dir od katalogu sesji. */
function fillDirectories(directories: DirectorySet, settings: EffectiveSettings, host: GateHost, source: SourceInput, resolver: PathResolver): string[] {
  const notes: string[] = [];
  const locations = settingsLocations(source);
  for (const entry of settings.additionalDirectories) {
    const added = directories.add(resolver.normalize(entry.path, layerRoot(entry.source, source, locations)), entry.source);
    if (!added.ok) notes.push(`additional directory ${entry.path} (${entry.source}) was skipped: ${added.error.message}`);
  }
  for (const path of host.addDirectories ?? []) {
    const added = directories.add(resolver.normalize(path), "cliArg");
    if (!added.ok) notes.push(`--add-dir ${path} was skipped: ${added.error.message}`);
  }
  if (directories.list().length === 0) notes.push("the session directory could not be resolved; every path is outside the working directories");
  return notes;
}

/** Klasyfikator włączony bez portu modelu albo bez treści polecenia daje tylko werdykty niedokończone. */
function buildClassifier(env: EnvSource, host: GateHost, fs: FileSystemPort, notes: string[]): { classifier: SafetyClassifier; scope: "auto" | "all" } {
  const settings = classifierSettingsFromConfig(env);
  if (!settings.enabled) return { classifier: createSafetyClassifier(settings, unavailablePort, ""), scope: settings.scope };
  const prompt = loadClassifierPrompt(settings.promptPath, fs);
  if (!prompt.ok) notes.push(`cannot read the classifier prompt: ${prompt.error.message}; the safety check stays incomplete`);
  if (host.classifierPort === undefined) notes.push("the safety classifier is enabled but no model port is configured; the safety check stays incomplete");
  const classifier = createSafetyClassifier(settings, host.classifierPort ?? unavailablePort, prompt.ok ? prompt.value : "");
  return { classifier, scope: settings.scope };
}

/** Klucze grupy ustawione plikiem projektu nie obowiązują; operator dostaje ich wykaz. */
function ignoredKeys(env: EnvSource, trusted: EnvSource): string[] {
  const names = [...Object.keys(PERMISSION.members).map((member) => memberName(PERMISSION.group, member)), MANAGED_SOURCE_VARIABLE];
  const ignored = names.filter((name) => env[name] !== undefined && env[name] !== trusted[name]);
  return ignored.length === 0 ? [] : [`permission keys set by project settings files are ignored: ${ignored.join(", ")}`];
}

/** Wpisy nazwa=narzędzie; wpis o innym zapisie jest pomijany z komunikatem. */
function toolAliases(entries: readonly string[], notes: string[]): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const entry of entries) {
    const parts = entry.split("=").map((part) => part.trim());
    const [alias = "", tool = ""] = parts;
    if (parts.length === 2 && alias !== "" && tool !== "") aliases.set(alias, tool);
    else notes.push(`invalid tool alias entry ${JSON.stringify(entry)}; it is ignored`);
  }
  return aliases;
}

/** Zapis do ścieżki chronionej nie przechodzi kontroli zakresu poleceń, więc nie dostaje zgody automatycznej. */
function commandScope(scope: DirectoryScope, resolver: PathResolver, names: ReadonlySet<string>): PathScopeCheck {
  const check = toPathScopeCheck(scope, "shell");
  return (path, access) => {
    const outcome = check(path, access);
    if (outcome !== "inside" || access !== "write") return outcome;
    const canonical = resolver.canonicalize(path);
    return canonical.ok && !isProtectedPath(canonical.value, names) ? "inside" : "ask";
  };
}

function modeError(code: ModeChangeCode, message: string): Result<never, ModeChangeError> {
  return err({ code, message });
}

/** Wejście w plan zapamiętuje tryb poprzedni; inny tryb go zapomina. */
function enterMode(state: ModeState, mode: PermissionMode): void {
  if (mode === "plan" && state.current !== "plan") state.beforePlan = state.current;
  if (mode !== "plan") state.beforePlan = undefined;
  state.current = mode;
}

function changeMode(state: ModeState, value: string, constraints: ModeConstraints): Result<ExternalPermissionMode, ModeChangeError> {
  const mode = parseExternalMode(value);
  if (mode === undefined) {
    const internal = isPermissionMode(value.trim());
    return modeError(internal ? "internal" : "invalid", internal ? `mode ${value.trim()} is internal` : `unknown permission mode ${JSON.stringify(value)}`);
  }
  const availability = modeAvailability(mode, constraints);
  if (!availability.available) return modeError("unavailable", availability.reason);
  enterMode(state, mode);
  return ok(mode);
}

/** Warstwy ustawień razem z flagami hosta; usterka jawnie wskazanych ustawień liczy się jak usterka polityki. */
function loadSettings(env: EnvSource, host: GateHost, fs: FileSystemPort, cwd: string, resolver: PathResolver): LoadedSettings {
  const flags = flagSources(env, host, fs, resolver);
  const source: SourceInput = { env: flags.env, cwd, home: host.home, ...(host.projectRoot !== undefined ? { projectRoot: host.projectRoot } : {}) };
  const settings = loadPermissionSettings({
    ...source,
    fs,
    codec: ruleCodec,
    ...(flags.text !== undefined ? { flagSettingsText: flags.text } : {}),
    ...(flags.managedText !== undefined ? { managedSettingsText: flags.managedText } : {}),
    ...(host.cli !== undefined ? { cli: host.cli } : {}),
  });
  const policyFault = settings.policy.policyFault || flags.fault || explicitFault(settings.diagnostics);
  const policy: PermissionPolicy = { ...settings.policy, policyFault };
  return { settings, policy, source, notes: [...flags.notes, ...settingsNotes(settings, policy)] };
}

/** Wyjście z planu przywraca tryb sprzed wejścia, o ile jest nadal dostępny. */
function leavePlanMode(state: ModeState, constraints: ModeConstraints): PermissionMode {
  if (state.current === "plan") enterMode(state, effectiveMode(state.beforePlan ?? "default", constraints));
  return state.current;
}

/** Wartość `null` zdejmuje nadpisanie trybu serwera MCP. */
function overrideMode(overrides: Record<string, ExternalPermissionMode>, server: string, mode: string | null): Result<void, UpdateError> {
  const checked = validateModeOverride(mode);
  if (!checked.ok) return checked;
  if (checked.value === undefined) delete overrides[server];
  else Object.defineProperty(overrides, server, { value: checked.value, enumerable: true, writable: true, configurable: true });
  return ok(undefined);
}

/**
 * Buduje stan uprawnień sesji. Usterka warstwy polityki albo jawnie wskazanych ustawień wyłącza
 * zgody automatyczne. Parametr pełnego środowiska służy wyłącznie do wykazu kluczy pominiętych;
 * ustawienia pochodzą z pola `trustedEnv` hosta, a w razie jego braku z pełnego środowiska.
 *
 * @param full Pełne środowisko zmiennych wykorzystywane do wykazu kluczy pominiętych.
 * @param host Dane hosta bramki uprawnień.
 * @returns Stan uprawnień sesji.
 */
function createPermissionRuntime(full: EnvSource, host: GateHost = defaultGateHost(full)): PermissionRuntime {
  const env = host.trustedEnv ?? full;
  const values = readGroup(PERMISSION, env);
  const fs = host.fs ?? nodeFileSystem;
  const cwd = canonicalDirectory(host.cwd, fs);
  const resolver = createPathResolver({ cwd, home: host.home, fs });
  const { settings, policy, source, notes: loadNotes } = loadSettings(env, host, fs, cwd, resolver);
  const directories = createDirectorySet({ cwd, resolver, fs, asGiven: settings.scope.asGivenDirectories });
  const notes = [...ignoredKeys(full, env), ...loadNotes, ...fillDirectories(directories, settings, host, source, resolver)];
  const scope = createDirectoryScope({ directories, policy: settings.scope, resolver });
  const paths = createToolPathResolver(values.TOOL_PATHS, resolver);
  for (const entry of paths.invalid) notes.push(`invalid tool path entry ${JSON.stringify(entry)}; paths of this tool stay unresolved`);
  const analyzer = createCommandAnalyzer(shellLimitsFromConfig(env));
  const protectedPaths = new Set(values.PROTECTED_PATHS);
  const aliases = toolAliases(values.TOOL_ALIASES, notes);
  const locations = settingsLocations(source);
  const roots = { session: cwd, local: layerRoot("local", source, locations), project: layerRoot("project", source, locations), user: layerRoot("user", source, locations) };
  const store = createRuleStore({ rules: settings.rules, managedRulesOnly: policy.managedRulesOnly, locations, fs, codec: ruleCodec, roots });
  const built = buildClassifier(env, host, fs, notes);
  const forRemoteExecution = host.forRemoteExecution ?? false;
  const fixed: ModeConstraints = {
    bypassDisabled: policy.bypassDisabled,
    bypassAvailable: values.BYPASS_AVAILABLE,
    forRemoteExecution,
    autoDisabled: policy.autoDisabled,
    classifierEnabled: built.classifier.enabled,
  };
  const state: ModeState = { current: effectiveMode(settings.defaultMode, fixed), beforePlan: undefined };
  const overrides: Record<string, ExternalPermissionMode> = { ...settings.mcpModeOverrides };
  const mcp = { ...resolveMcpPolicy(settings.mcpLayers, policy.managedMcpServersOnly, {}), modeOverrides: overrides };
  const updateTargets: UpdateTargets = { rules: store, directories, persistence: store, setMode: (mode) => enterMode(state, mode) };
  const context: GateContext = {
    get mode() {
      return state.current;
    },
    get rules() {
      return store.active();
    },
    isBypassAvailable: values.BYPASS_AVAILABLE,
    forRemoteExecution,
    alwaysAllow: values.ALWAYS_ALLOW,
    editTools: new Set(values.EDIT_TOOLS),
    classifier: built.classifier,
    policy,
    scopePolicy: settings.scope,
    scope,
    toolPaths: paths.resolver,
    analyzer,
    matchEnvironment: { cwd, home: host.home, resolver },
    mcp,
    autoMode: createAutoModeController(autoModeSettingsFromConfig(env), built.classifier),
    classifierScope: built.scope,
    shellTools: new Set(values.SHELL_TOOLS),
    shellCwdFields: values.SHELL_CWD_FIELDS,
    commandWrappers: new Set(values.COMMAND_WRAPPERS),
    protectedPaths,
    toolAliases: aliases,
    planAllowedTools: new Set(values.PLAN_ALLOWED_TOOLS),
    acceptEdits: { ...acceptEditsOptionsFromConfig(env, commandScope(scope, resolver, protectedPaths)), analyzer },
    suggestions: suggestionSettingsFromConfig(env, policy.managedRulesOnly, fixed),
    promptAvailable: host.promptAvailable ?? true,
    classifierContext: host.classifierContext ?? (() => ({ cwd, rules: settings.autoMode })),
    updateTargets,
    ...(host.hook !== undefined ? { hook: host.hook } : {}),
  };
  return {
    context,
    settings,
    store,
    directories,
    notes,
    mode: () => state.current,
    constraints: () => constraintsOf(context),
    setMode: (value) => changeMode(state, value, constraintsOf(context)),
    leavePlan: () => leavePlanMode(state, constraintsOf(context)),
    addDirectory: (path) => directories.add(resolver.normalize(path), "session"),
    setMcpOverride: (server, mode) => overrideMode(overrides, server, mode),
    parseUpdates: (wire) => parseWireUpdates(wire, values.UPDATE_MAX_ITEMS),
    applyUpdates: (updates, origin) =>
      applyUpdates(updates, updateTargets, { modes: constraintsOf(context), managedRulesOnly: policy.managedRulesOnly, origin }),
    evaluate: (request) => evaluate(request, context),
  };
}

/**
 * Tworzy kontekst bramki z opcjonalnymi nadpisaniami. Kontekst jest migawką: pola `mode` i `rules`
 * przyjmują wartości z chwili wywołania.
 *
 * @param env źródło zmiennych środowiskowych.
 * @param overrides Nadpisania pól kontekstu bramki.
 * @param host Dane hosta bramki uprawnień.
 * @returns Kontekst bramki uprawnień.
 */
function gateContextFromConfig(env: EnvSource, overrides: Partial<GateContext> = {}, host: GateHost = defaultGateHost(env)): GateContext {
  return { ...createPermissionRuntime(env, host).context, ...overrides };
}

/**
 * Tworzy widok kontekstu bramki dla podagenta. Tryb zadeklarowany obowiązuje wyłącznie wtedy, gdy
 * nie poszerza trybu nadrzędnego.
 *
 * @param parent Kontekst bramki agenta nadrzędnego.
 * @param declared Tryb zadeklarowany przez podagenta.
 * @returns Widok kontekstu bramki dla podagenta.
 */
function subagentGateContext(parent: GateContext, declared: PermissionMode = "bubble"): GateContext {
  const view = Object.create(parent) as GateContext;
  Object.defineProperty(view, "mode", { get: () => narrowMode(declared, parent.mode) ?? parent.mode, enumerable: true });
  return view;
}

export { createPermissionRuntime, defaultGateHost, gateContextFromConfig, subagentGateContext };
export type { GateHost, ModeChangeCode, ModeChangeError, PermissionRuntime };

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
