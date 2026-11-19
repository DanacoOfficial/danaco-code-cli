// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typy wspólne sektora uprawnień: reguły, żądanie, aktualizacje, ustawienia oraz interfejsy i porty
// łączące moduły sektora z bramką. Plik nie zawiera logiki.

import type { Result } from "../shared/index.ts";
import type { ExternalPermissionMode, ModeConstraints, PermissionMode } from "./modes.ts";

/** Źródło reguły: warstwa ustawień, argument wiersza poleceń albo sesja. */
type RuleSource = "user" | "project" | "local" | "flag" | "managed" | "cliArg" | "session";

type RuleEffect = "allow" | "deny" | "ask";

/** Wzorzec nazwy narzędzia i specyfikator po zdjęciu znaków ucieczki. */
interface RuleValue {
  tool: string;
  content?: string;
}

/** `root` to korzeń źródła ustawień dla kotwicy „/” specyfikatora ścieżki. */
interface PermissionRule extends RuleValue {
  source: RuleSource;
  effect: RuleEffect;
  root?: string;
}

type SideEffectKind = "read" | "write" | "exec" | "network";

interface PermissionRequest {
  tool: string;
  input: unknown;
  mcpServer?: string;
  command?: string;
  content?: string;
  sideEffects?: SideEffectKind;
}

type PathAccess = "read" | "write";

/** Ścieżka kanoniczna żądania z rodzajem dostępu. */
interface SubjectPath {
  path: string;
  access: PathAccess;
}

/** `allowEligible` równe false wyklucza dopasowanie zezwolenia; `inner` to zapisy polecenia opakowanego dla reguł odmowy i pytania. */
interface SubjectCommand {
  text: string;
  allowEligible: boolean;
  inner?: readonly string[];
}

/** Fakty żądania, do których dopasowywane są reguły. */
interface RuleSubject {
  tool: string;
  commands?: readonly SubjectCommand[];
  commandsComplete?: boolean;
  paths?: readonly SubjectPath[];
  host?: string;
  content?: string;
}

/** Kotwice specyfikatorów ścieżek i kanonizacja. */
interface MatchEnvironment {
  cwd: string;
  home: string;
  resolver: PathResolver;
}

interface RuleVerdict {
  effect: RuleEffect;
  rule: PermissionRule;
  source: RuleSource;
}

type RuleSyntaxErrorCode =
  | "empty"
  | "malformed"
  | "missing-tool"
  | "invalid-tool"
  | "empty-content"
  | "mcp-content"
  | "wildcard-tool";

interface RuleSyntaxError {
  code: RuleSyntaxErrorCode;
  message: string;
  text: string;
}

/** Rozbiór i zapis reguły przekazywany modułom, które czytają i utrwalają reguły. */
interface RuleCodec {
  parse(text: string, effect: RuleEffect): Result<RuleValue, RuleSyntaxError>;
  format(value: RuleValue): string;
}

type ShellConstruct =
  | "pipeline"
  | "list"
  | "background"
  | "subshell"
  | "group"
  | "commandSubstitution"
  | "processSubstitution"
  | "expansion"
  | "glob"
  | "redirect"
  | "heredoc"
  | "herestring"
  | "assignment"
  | "compound";

type RedirectKind = "file" | "descriptor" | "inline";

/** `access` występuje tylko dla celu będącego plikiem. */
interface ShellRedirect {
  operator: string;
  kind: RedirectKind;
  target: string;
  literal: boolean;
  descriptor?: number;
  access?: PathAccess;
}

interface ShellAssignment {
  name: string;
  value: string;
  literal: boolean;
}

/** `nested` oznacza pochodzenie z podstawienia albo podpowłoki. */
interface SimpleCommand {
  text: string;
  name: string;
  args: readonly string[];
  assignments: readonly ShellAssignment[];
  redirects: readonly ShellRedirect[];
  literal: boolean;
  nested: boolean;
}

type AnalysisStatus = "parsed" | "undetermined";

/** Stan `undetermined` nigdy nie oznacza polecenia bezpiecznego. */
interface CommandAnalysis {
  status: AnalysisStatus;
  commands: readonly SimpleCommand[];
  constructs: readonly ShellConstruct[];
  reason?: string;
}

interface CommandAnalyzer {
  analyze(command: string): CommandAnalysis;
}

type ScopeOutcome = "inside" | "ask" | "deny";

type PathScopeCheck = (path: string, access: PathAccess) => ScopeOutcome;

interface AcceptEditsOptions {
  safeCommands?: ReadonlySet<string>;
  writeCommands?: ReadonlySet<string>;
  safeRedirectTargets?: ReadonlySet<string>;
  blockedOptions?: ReadonlySet<string>;
  scope?: PathScopeCheck;
  analyzer?: CommandAnalyzer;
}

type PathErrorCode = "empty" | "invalid" | "unresolvable";

interface PathError {
  code: PathErrorCode;
  path: string;
  message: string;
}

/** Normalizacja bez dostępu do dysku i kanonizacja z rozwiązaniem dowiązań. */
interface PathResolver {
  normalize(path: string, base?: string): string;
  canonicalize(path: string, base?: string): Result<string, PathError>;
}

type DirectorySource = RuleSource | "cwd";

/** Ścieżka kanoniczna, zapis podany przez wywołującego i źródło. */
interface WorkingDirectory {
  path: string;
  given: string;
  source: DirectorySource;
  asGiven: boolean;
}

type DirectoryErrorCode = "invalid" | "not-found" | "not-directory" | "read-only";

interface DirectoryError {
  code: DirectoryErrorCode;
  path: string;
  message: string;
}

interface DirectorySet {
  list(): readonly WorkingDirectory[];
  add(path: string, source: DirectorySource): Result<WorkingDirectory, DirectoryError>;
  remove(path: string, source: DirectorySource): Result<boolean, DirectoryError>;
}

/** Wejście narzędzia plikowego albo polecenie powłoki. */
type ScopeOrigin = "tool" | "shell";

/** `firm` oznacza blokadę, której nie znosi reguła ani tryb. */
interface ScopeVerdict {
  outcome: ScopeOutcome;
  firm: boolean;
  path: string;
  access: PathAccess;
  reason?: string;
}

interface DirectoryScope {
  check(path: string, access: PathAccess, origin?: ScopeOrigin): ScopeVerdict;
}

interface ScopePolicy {
  blockReads: boolean;
  blockWrites: boolean;
  exemptReadPaths: readonly string[];
  asGivenDirectories: readonly string[];
}

/** `unresolved` oznacza, że ścieżek żądania nie ustalono w pełni: błędny wpis narzędzia, błędne pole wejścia, błąd kanonizacji albo brak wymaganej ścieżki zapisu. */
interface ToolPathFacts {
  paths: readonly SubjectPath[];
  unresolved: boolean;
}

/** Brak wyniku oznacza narzędzie spoza mapy. */
interface ToolPathResolver {
  resolve(request: PermissionRequest): ToolPathFacts | undefined;
}

type FsErrorCode = "not-found" | "not-permitted" | "io";

interface FsError {
  code: FsErrorCode;
  path: string;
  message: string;
}

type FsEntryKind = "file" | "directory" | "other";

/** Zapis jest atomowy i tworzy brakujące katalogi nadrzędne. */
interface FileSystemPort {
  readText(path: string): Result<string, FsError>;
  writeText(path: string, text: string): Result<void, FsError>;
  listDirectory(path: string): Result<readonly string[], FsError>;
  realPath(path: string): Result<string, FsError>;
  entryKind(path: string): Result<FsEntryKind, FsError>;
}

interface ClassifierModelRequest {
  model: string;
  system: string;
  prompt: string;
  maxTokens: number;
}

type ClassifierPortErrorCode = "timeout" | "aborted" | "unavailable" | "failed";

interface ClassifierPortError {
  code: ClassifierPortErrorCode;
  message: string;
}

/** Zwraca surowy tekst odpowiedzi modelu. */
interface ClassifierModelPort {
  complete(request: ClassifierModelRequest, signal: AbortSignal): Promise<Result<string, ClassifierPortError>>;
}

/** Wiadomość operatora albo wywołanie narzędzia przez model. */
type ClassifierTurn = { kind: "operator"; text: string } | { kind: "toolCall"; tool: string; input: unknown };

interface AutoModeRules {
  allow: readonly string[];
  deny: readonly string[];
  environment: readonly string[];
}

interface ClassifierContext {
  transcript?: readonly ClassifierTurn[];
  rules?: AutoModeRules;
  cwd?: string;
  signal?: AbortSignal;
}

/** Liczniki odmów trybu auto: kolejnych i łącznych. */
interface DenialState {
  consecutive: number;
  total: number;
}

interface AutoModeFacts {
  acceptEditsWouldAllow: boolean;
}

type AutoModeOutcome = "allow" | "deny" | "ask";

/** `checkIncomplete` oznacza kontrolę, która się nie zakończyła. */
interface AutoModeDecision {
  outcome: AutoModeOutcome;
  reason: string;
  viaClassifier: boolean;
  checkIncomplete?: boolean;
  hints?: string[];
}

interface AutoModeController {
  decide(request: PermissionRequest, facts: AutoModeFacts, context?: ClassifierContext): Promise<AutoModeDecision>;
  recordOperatorDecision(approved: boolean): void;
  denials(): DenialState;
}

type SettingsLayer = "user" | "project" | "local" | "flag" | "managed";

interface McpServerEntry {
  serverName: string;
}

/** Blok `permissions` pliku ustawień po walidacji. */
interface PermissionsBlock {
  allow?: string[];
  deny?: string[];
  ask?: string[];
  defaultMode?: ExternalPermissionMode;
  additionalDirectories?: string[];
  disableBypassPermissionsMode?: "disable";
  disableAutoMode?: "disable";
  denyInsteadOfPrompting?: boolean;
  blockReadsOutsideWorkingDirectories?: boolean;
  blockWritesOutsideWorkingDirectories?: boolean;
  blockReadsExemptPaths?: string[];
  workingDirectoriesAsGiven?: string[];
  mcpPermissionModeOverrides?: Record<string, ExternalPermissionMode>;
}

interface PermissionSettingsFile {
  permissions?: PermissionsBlock;
  allowManagedPermissionRulesOnly?: boolean;
  allowManagedMcpServersOnly?: boolean;
  allowedMcpServers?: McpServerEntry[];
  deniedMcpServers?: McpServerEntry[];
  disableAutoMode?: "disable";
  autoMode?: { allow?: string[]; deny?: string[]; environment?: string[] };
}

type DiagnosticSeverity = "warning" | "error";

interface SettingsDiagnostic {
  layer: SettingsLayer;
  path: string;
  key: string;
  severity: DiagnosticSeverity;
  message: string;
}

/** `policyFault` oznacza błąd warstwy polityki i wyklucza zezwolenia. */
interface PermissionPolicy {
  bypassDisabled: boolean;
  autoDisabled: boolean;
  denyInsteadOfPrompting: boolean;
  managedRulesOnly: boolean;
  managedMcpServersOnly: boolean;
  policyFault: boolean;
}

/** Brak `allowed` oznacza brak listy dozwolonych serwerów. */
interface McpServerPolicy {
  denied: readonly string[];
  modeOverrides: Readonly<Record<string, ExternalPermissionMode>>;
  allowed?: readonly string[];
}

type DefaultModeSource = SettingsLayer | "cliArg" | "env" | "fallback";

/** Listy serwerów MCP jednej warstwy ustawień. */
interface McpLayerLists {
  layer: SettingsLayer;
  allowed?: readonly string[];
  denied?: readonly string[];
}

interface LayerDirectory {
  path: string;
  source: SettingsLayer;
}

interface EffectiveSettings {
  defaultMode: ExternalPermissionMode;
  defaultModeSource: DefaultModeSource;
  rules: readonly PermissionRule[];
  additionalDirectories: readonly LayerDirectory[];
  policy: PermissionPolicy;
  scope: ScopePolicy;
  mcpLayers: readonly McpLayerLists[];
  mcpModeOverrides: Readonly<Record<string, ExternalPermissionMode>>;
  autoMode: AutoModeRules;
  diagnostics: readonly SettingsDiagnostic[];
}

type UpdateDestination = "session" | "local" | "project" | "user";

type PersistedDestination = Exclude<UpdateDestination, "session">;

type RuleStoreErrorCode = "read-only" | "invalid-rule" | "write-failed";

interface RuleStoreError {
  code: RuleStoreErrorCode;
  message: string;
}

/** `active` uwzględnia allowManagedPermissionRulesOnly. */
interface RuleStore {
  all(): readonly PermissionRule[];
  active(): readonly PermissionRule[];
  add(destination: UpdateDestination, effect: RuleEffect, rules: readonly RuleValue[]): Result<void, RuleStoreError>;
  replace(destination: UpdateDestination, effect: RuleEffect, rules: readonly RuleValue[]): Result<void, RuleStoreError>;
  remove(destination: UpdateDestination, effect: RuleEffect, rules: readonly RuleValue[]): Result<void, RuleStoreError>;
}

type DirectoryChange = "add" | "remove";

/** Utrwalanie trybu domyślnego i katalogów w pliku warstwy docelowej. */
interface SettingsPersistence {
  saveDefaultMode(destination: PersistedDestination, mode: ExternalPermissionMode): Result<void, RuleStoreError>;
  saveDirectories(destination: PersistedDestination, directories: readonly string[], change: DirectoryChange): Result<void, RuleStoreError>;
}

/** Aktualizacja uprawnień z decyzji operatora, hooka albo sugestii. */
type PermissionUpdate =
  | { type: "addRules"; rules: RuleValue[]; behavior: RuleEffect; destination: UpdateDestination }
  | { type: "replaceRules"; rules: RuleValue[]; behavior: RuleEffect; destination: UpdateDestination }
  | { type: "removeRules"; rules: RuleValue[]; behavior: RuleEffect; destination: UpdateDestination }
  | { type: "setMode"; mode: ExternalPermissionMode; destination: UpdateDestination }
  | { type: "addDirectories"; directories: string[]; destination: UpdateDestination }
  | { type: "removeDirectories"; directories: string[]; destination: UpdateDestination };

type PermissionSuggestion = PermissionUpdate;

/** Hook i sugestia podlegają ostrzejszej walidacji niż operator. */
type UpdateOrigin = "operator" | "hook" | "suggestion";

type UpdateErrorCode =
  | "invalid"
  | "internal-mode"
  | "mode-unavailable"
  | "managed-only"
  | "read-only"
  | "not-permitted"
  | "store-failed"
  | "directory-failed";

interface UpdateError {
  code: UpdateErrorCode;
  message: string;
  update?: PermissionUpdate;
}

interface UpdateConstraints {
  modes: ModeConstraints;
  managedRulesOnly: boolean;
  origin: UpdateOrigin;
}

interface UpdateTargets {
  rules: RuleStore;
  directories: DirectorySet;
  persistence: SettingsPersistence;
  setMode(mode: ExternalPermissionMode): void;
}

interface AppliedUpdates {
  applied: readonly PermissionUpdate[];
  mode?: ExternalPermissionMode;
}

interface SuggestionFacts {
  mode: PermissionMode;
  cwd: string;
  commands?: readonly SubjectCommand[];
  commandsComplete?: boolean;
  paths?: readonly SubjectPath[];
  outsidePath?: string;
  host?: string;
}

interface McpToolName {
  server: string;
  tool?: string;
}

type McpAccess = { allowed: true } | { allowed: false; reason: string };

interface HookPermissionOutcome {
  behavior: "allow" | "deny";
  reason: string;
  updatedInput?: Record<string, unknown>;
  updatedPermissions?: PermissionUpdate[];
}

/** Port hooka PermissionRequest dla decyzji „zapytaj”; `suggestions` to sugestie tego pytania. */
type PermissionHookPort = (
  request: PermissionRequest,
  signal?: AbortSignal,
  suggestions?: readonly PermissionSuggestion[],
) => Promise<HookPermissionOutcome | undefined>;

export type {
  RuleSource,
  RuleEffect,
  RuleValue,
  PermissionRule,
  SideEffectKind,
  PermissionRequest,
  PathAccess,
  SubjectPath,
  SubjectCommand,
  RuleSubject,
  MatchEnvironment,
  RuleVerdict,
  RuleSyntaxErrorCode,
  RuleSyntaxError,
  RuleCodec,
  ShellConstruct,
  RedirectKind,
  ShellRedirect,
  ShellAssignment,
  SimpleCommand,
  AnalysisStatus,
  CommandAnalysis,
  CommandAnalyzer,
  ScopeOutcome,
  PathScopeCheck,
  AcceptEditsOptions,
  PathErrorCode,
  PathError,
  PathResolver,
  DirectorySource,
  WorkingDirectory,
  DirectoryErrorCode,
  DirectoryError,
  DirectorySet,
  ScopeOrigin,
  ScopeVerdict,
  DirectoryScope,
  ScopePolicy,
  ToolPathFacts,
  ToolPathResolver,
  FsErrorCode,
  FsError,
  FsEntryKind,
  FileSystemPort,
  ClassifierModelRequest,
  ClassifierPortErrorCode,
  ClassifierPortError,
  ClassifierModelPort,
  ClassifierTurn,
  AutoModeRules,
  ClassifierContext,
  DenialState,
  AutoModeFacts,
  AutoModeOutcome,
  AutoModeDecision,
  AutoModeController,
  SettingsLayer,
  McpServerEntry,
  PermissionsBlock,
  PermissionSettingsFile,
  DiagnosticSeverity,
  SettingsDiagnostic,
  PermissionPolicy,
  McpServerPolicy,
  DefaultModeSource,
  McpLayerLists,
  LayerDirectory,
  EffectiveSettings,
  UpdateDestination,
  PersistedDestination,
  RuleStoreErrorCode,
  RuleStoreError,
  RuleStore,
  DirectoryChange,
  SettingsPersistence,
  PermissionUpdate,
  PermissionSuggestion,
  UpdateOrigin,
  UpdateErrorCode,
  UpdateError,
  UpdateConstraints,
  UpdateTargets,
  AppliedUpdates,
  SuggestionFacts,
  McpToolName,
  McpAccess,
  HookPermissionOutcome,
  PermissionHookPort,
};
