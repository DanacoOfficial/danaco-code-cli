// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/permissions/types.ts
// Responsibility:   moduł gromadzi typy wspólne sektora uprawnień, obejmujące reguły, żądanie, aktualizacje, ustawienia oraz interfejsy i porty łączące moduły sektora z bramką; moduł nie zawiera logiki wykonywalnej.
// Dependencies:     moduł korzysta z typu Result sektora współdzielonego oraz z typów trybów modułu modes.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { ExternalPermissionMode, ModeConstraints, PermissionMode } from "./modes.ts";

/** To źródło reguły uprawnień wskazujące warstwę ustawień, argument wiersza polecenia albo sesję. */
type RuleSource = "user" | "project" | "local" | "flag" | "managed" | "cliArg" | "session";

/** To skutek reguły uprawnień: zezwolenie, odmowa albo pytanie. */
type RuleEffect = "allow" | "deny" | "ask";

/**
 * To wartość reguły obejmująca wzorzec nazwy narzędzia oraz specyfikator po zdjęciu znaków ucieczki.
 */
interface RuleValue {
  tool: string;
  content?: string;
}

/**
 * To reguła uprawnień rozszerzająca wartość reguły o jej źródło, skutek oraz opcjonalny korzeń źródła
 * ustawień wykorzystywany jako kotwica „/” specyfikatora ścieżki.
 */
interface PermissionRule extends RuleValue {
  source: RuleSource;
  effect: RuleEffect;
  root?: string;
}

/** To rodzaj skutku ubocznego wywołania: odczyt, zapis, wykonanie albo dostęp sieciowy. */
type SideEffectKind = "read" | "write" | "exec" | "network";

/**
 * To żądanie uprawnień. Pole `tool` zawiera nazwę narzędzia, pole `input` jego wejście, a pola
 * opcjonalne wskazują serwer MCP, polecenie, treść oraz rodzaj skutku ubocznego.
 */
interface PermissionRequest {
  tool: string;
  input: unknown;
  mcpServer?: string;
  command?: string;
  content?: string;
  sideEffects?: SideEffectKind;
}

/** To rodzaj dostępu do ścieżki: odczyt albo zapis. */
type PathAccess = "read" | "write";

/** To kanoniczna ścieżka żądania wraz z rodzajem dostępu. */
interface SubjectPath {
  path: string;
  access: PathAccess;
}

/**
 * To polecenie składowe podmiotu żądania. Pole `allowEligible` o wartości fałsz wyklucza dopasowanie
 * zezwolenia, a pole `inner` niesie zapisy polecenia opakowanego widoczne dla reguł odmowy i pytania.
 */
interface SubjectCommand {
  text: string;
  allowEligible: boolean;
  inner?: readonly string[];
}

/**
 * Fakty żądania, do których dopasowywane są reguły, obejmujące nazwę narzędzia, polecenia składowe,
 * kompletność rozbioru, ścieżki, host oraz treść.
 */
interface RuleSubject {
  tool: string;
  commands?: readonly SubjectCommand[];
  commandsComplete?: boolean;
  paths?: readonly SubjectPath[];
  host?: string;
  content?: string;
}

/**
 * To środowisko dopasowania reguł obejmujące katalog roboczy, katalog domowy oraz funkcję
 * rozwiązywania ścieżek stosowaną przy kanonizacji kotwic specyfikatorów.
 */
interface MatchEnvironment {
  cwd: string;
  home: string;
  resolver: PathResolver;
}

/** To wynik dopasowania reguł obejmujący skutek, dopasowaną regułę oraz jej źródło. */
interface RuleVerdict {
  effect: RuleEffect;
  rule: PermissionRule;
  source: RuleSource;
}

/** To kod błędu składni reguły wskazujący rodzaj niepoprawnego zapisu. */
type RuleSyntaxErrorCode =
  | "empty"
  | "malformed"
  | "missing-tool"
  | "invalid-tool"
  | "empty-content"
  | "mcp-content"
  | "wildcard-tool";

/**
 * To błąd składni reguły. Pole `code` wskazuje rodzaj błędu, pole `message` jego opis, a pole `text`
 * zapis reguły, którego dotyczy błąd.
 */
interface RuleSyntaxError {
  code: RuleSyntaxErrorCode;
  message: string;
  text: string;
}

/**
 * Kodek reguł przekazywany modułom, które odczytują i utrwalają reguły; metoda `parse` rozbiera
 * zapis tekstowy, a metoda `format` zapisuje wartość reguły.
 */
interface RuleCodec {
  parse(text: string, effect: RuleEffect): Result<RuleValue, RuleSyntaxError>;
  format(value: RuleValue): string;
}

/** To rodzaj konstrukcji powłoki rozpoznanej podczas rozbioru polecenia. */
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

/** To rodzaj przekierowania: plik, deskryptor albo treść wbudowana. */
type RedirectKind = "file" | "descriptor" | "inline";

/**
 * To przekierowanie polecenia powłoki. Pole `access` występuje wyłącznie dla celu będącego plikiem, a
 * pole `descriptor` niesie numer deskryptora, gdy został podany.
 */
interface ShellRedirect {
  operator: string;
  kind: RedirectKind;
  target: string;
  literal: boolean;
  descriptor?: number;
  access?: PathAccess;
}

/**
 * To przypisanie zmiennej poprzedzające polecenie. Pole `literal` wskazuje, że wartość nie zależy od
 * rozwinięć powłoki.
 */
interface ShellAssignment {
  name: string;
  value: string;
  literal: boolean;
}

/**
 * To polecenie proste rozpoznane w rozbiorze. Pole `nested` oznacza pochodzenie z podstawienia albo
 * podpowłoki, a pole `literal` wskazuje polecenie niezależne od rozwinięć powłoki.
 */
interface SimpleCommand {
  text: string;
  name: string;
  args: readonly string[];
  assignments: readonly ShellAssignment[];
  redirects: readonly ShellRedirect[];
  literal: boolean;
  nested: boolean;
}

/** To stan analizy polecenia: rozbiór pełny albo nierozstrzygnięty. */
type AnalysisStatus = "parsed" | "undetermined";

/**
 * To wynik analizy polecenia powłoki. Stan „undetermined” nigdy nie oznacza polecenia bezpiecznego.
 */
interface CommandAnalysis {
  status: AnalysisStatus;
  commands: readonly SimpleCommand[];
  constructs: readonly ShellConstruct[];
  reason?: string;
}

/** To analizator poleceń powłoki udostępniający analizę pojedynczego polecenia. */
interface CommandAnalyzer {
  analyze(command: string): CommandAnalysis;
}

/** To rozstrzygnięcie zakresu ścieżki: wewnątrz zakresu, pytanie albo odmowa. */
type ScopeOutcome = "inside" | "ask" | "deny";

/** To funkcja kontroli zakresu ścieżki zwracająca rozstrzygnięcie zakresu dla ścieżki i rodzaju dostępu. */
type PathScopeCheck = (path: string, access: PathAccess) => ScopeOutcome;

/**
 * To opcje walidacji poleceń dla trybu akceptacji edycji, obejmujące zbiory poleceń bezpiecznych i
 * zapisujących, bezpieczne cele przekierowania, zablokowane opcje, funkcję kontroli zakresu oraz
 * analizator poleceń.
 */
interface AcceptEditsOptions {
  safeCommands?: ReadonlySet<string>;
  writeCommands?: ReadonlySet<string>;
  safeRedirectTargets?: ReadonlySet<string>;
  blockedOptions?: ReadonlySet<string>;
  scope?: PathScopeCheck;
  analyzer?: CommandAnalyzer;
}

/** To kod błędu rozwiązywania ścieżki: ścieżka pusta, niepoprawna albo nierozwiązywalna. */
type PathErrorCode = "empty" | "invalid" | "unresolvable";

/**
 * To błąd rozwiązywania ścieżki. Pole `code` wskazuje rodzaj błędu, pole `path` ścieżkę, a pole
 * `message` opis błędu.
 */
interface PathError {
  code: PathErrorCode;
  path: string;
  message: string;
}

/**
 * To funkcja rozwiązywania ścieżek. Metoda `normalize` normalizuje ścieżkę bez dostępu do dysku, a
 * metoda `canonicalize` kanonizuje ją z rozwiązaniem dowiązań.
 */
interface PathResolver {
  normalize(path: string, base?: string): string;
  canonicalize(path: string, base?: string): Result<string, PathError>;
}

/** To źródło katalogu roboczego: źródło reguły albo katalog roboczy sesji. */
type DirectorySource = RuleSource | "cwd";

/**
 * To katalog roboczy sesji. Pole `path` zawiera ścieżkę kanoniczną, pole `given` zapis podany przez
 * wywołującego, pole `source` źródło, a pole `asGiven` znacznik zachowania zapisu bez rozwiązywania
 * dowiązań.
 */
interface WorkingDirectory {
  path: string;
  given: string;
  source: DirectorySource;
  asGiven: boolean;
}

/** To kod błędu operacji na katalogu roboczym. */
type DirectoryErrorCode = "invalid" | "not-found" | "not-directory" | "read-only";

/** To błąd operacji na katalogu roboczym obejmujący kod, ścieżkę oraz opis błędu. */
interface DirectoryError {
  code: DirectoryErrorCode;
  path: string;
  message: string;
}

/**
 * To zbiór katalogów roboczych sesji udostępniający odczyt listy, dodawanie oraz usuwanie wpisów.
 */
interface DirectorySet {
  list(): readonly WorkingDirectory[];
  add(path: string, source: DirectorySource): Result<WorkingDirectory, DirectoryError>;
  remove(path: string, source: DirectorySource): Result<boolean, DirectoryError>;
}

/** To pochodzenie żądania zakresu: wejście narzędzia plikowego albo polecenie powłoki. */
type ScopeOrigin = "tool" | "shell";

/**
 * To rozstrzygnięcie zakresu ścieżki. Pole `firm` oznacza blokadę, której nie znosi reguła ani tryb, a
 * pozostałe pola niosą rozstrzygnięcie, ścieżkę, rodzaj dostępu oraz opcjonalne uzasadnienie.
 */
interface ScopeVerdict {
  outcome: ScopeOutcome;
  firm: boolean;
  path: string;
  access: PathAccess;
  reason?: string;
}

/** To funkcja rozstrzygania zakresu ścieżki dla operacji i pochodzenia żądania. */
interface DirectoryScope {
  check(path: string, access: PathAccess, origin?: ScopeOrigin): ScopeVerdict;
}

/**
 * To polityka zakresu katalogów roboczych obejmująca blokady odczytu i zapisu poza katalogami
 * roboczymi, wyjątki odczytu oraz katalogi zachowywane w zapisie bez rozwiązywania dowiązań.
 */
interface ScopePolicy {
  blockReads: boolean;
  blockWrites: boolean;
  exemptReadPaths: readonly string[];
  asGivenDirectories: readonly string[];
}

/**
 * To fakty ścieżek narzędzia. Pole `unresolved` oznacza, że ścieżek żądania nie ustalono w pełni, co
 * wynika z błędnego wpisu narzędzia, błędnego pola wejścia, błędu kanonizacji albo braku wymaganej
 * ścieżki zapisu.
 */
interface ToolPathFacts {
  paths: readonly SubjectPath[];
  unresolved: boolean;
}

/** To funkcja rozwiązywania ścieżek narzędzi. Brak wyniku oznacza narzędzie spoza odwzorowania. */
interface ToolPathResolver {
  resolve(request: PermissionRequest): ToolPathFacts | undefined;
}

/** To kod błędu systemu plików: brak wpisu, brak uprawnienia albo błąd wejścia-wyjścia. */
type FsErrorCode = "not-found" | "not-permitted" | "io";

/** To błąd operacji systemu plików obejmujący kod, ścieżkę oraz opis błędu. */
interface FsError {
  code: FsErrorCode;
  path: string;
  message: string;
}

/** To rodzaj wpisu systemu plików: plik, katalog albo inny. */
type FsEntryKind = "file" | "directory" | "other";

/**
 * To port systemu plików udostępniający odczyt i zapis plików oraz odczyt wpisów katalogu, ścieżki
 * rzeczywistej i rodzaju wpisu. Zapis jest atomowy i tworzy brakujące katalogi nadrzędne.
 */
interface FileSystemPort {
  readText(path: string): Result<string, FsError>;
  writeText(path: string, text: string): Result<void, FsError>;
  listDirectory(path: string): Result<readonly string[], FsError>;
  realPath(path: string): Result<string, FsError>;
  entryKind(path: string): Result<FsEntryKind, FsError>;
}

/**
 * Zapytanie modelu klasyfikatora obejmujące nazwę modelu, część systemową, treść zapytania oraz
 * limit tokenów.
 */
interface ClassifierModelRequest {
  model: string;
  system: string;
  prompt: string;
  maxTokens: number;
}

/** To kod błędu portu modelu klasyfikatora. */
type ClassifierPortErrorCode = "timeout" | "aborted" | "unavailable" | "failed";

/** To błąd portu modelu klasyfikatora obejmujący kod oraz opis błędu. */
interface ClassifierPortError {
  code: ClassifierPortErrorCode;
  message: string;
}

/** Port modelu klasyfikatora; metoda `complete` zwraca surowy tekst odpowiedzi modelu. */
interface ClassifierModelPort {
  complete(request: ClassifierModelRequest, signal: AbortSignal): Promise<Result<string, ClassifierPortError>>;
}

/** To wpis zapisu rozmowy: wiadomość Operatora albo wywołanie narzędzia przez model. */
type ClassifierTurn = { kind: "operator"; text: string } | { kind: "toolCall"; tool: string; input: unknown };

/** To reguły trybu automatycznego: listy wpisów zezwolenia, odmowy oraz środowiska. */
interface AutoModeRules {
  allow: readonly string[];
  deny: readonly string[];
  environment: readonly string[];
}

/**
 * To kontekst klasyfikacji obejmujący zapis rozmowy, reguły, katalog roboczy oraz sygnał przerwania.
 */
interface ClassifierContext {
  transcript?: readonly ClassifierTurn[];
  rules?: AutoModeRules;
  cwd?: string;
  signal?: AbortSignal;
}

/** To liczniki odmów trybu automatycznego: kolejnych oraz łącznych w sesji. */
interface DenialState {
  consecutive: number;
  total: number;
}

/** Fakty trybu automatycznego; pole wskazuje, czy działanie byłoby dozwolone w trybie akceptacji edycji. */
interface AutoModeFacts {
  acceptEditsWouldAllow: boolean;
}

/** To skutek oceny trybu automatycznego: zezwolenie, odmowa albo pytanie. */
type AutoModeOutcome = "allow" | "deny" | "ask";

/**
 * To rozstrzygnięcie trybu automatycznego. Pole `checkIncomplete` oznacza kontrolę, która się nie
 * zakończyła, a pozostałe pola niosą skutek, uzasadnienie, znacznik oceny klasyfikatorem oraz
 * opcjonalne podpowiedzi.
 */
interface AutoModeDecision {
  outcome: AutoModeOutcome;
  reason: string;
  viaClassifier: boolean;
  checkIncomplete?: boolean;
  hints?: string[];
}

/**
 * To kontroler trybu automatycznego udostępniający rozstrzyganie żądań, rejestrację rozstrzygnięcia
 * Operatora oraz odczyt liczników odmów.
 */
interface AutoModeController {
  decide(request: PermissionRequest, facts: AutoModeFacts, context?: ClassifierContext): Promise<AutoModeDecision>;
  recordOperatorDecision(approved: boolean): void;
  denials(): DenialState;
}

/** To warstwa ustawień uprawnień. */
type SettingsLayer = "user" | "project" | "local" | "flag" | "managed";

/** Wpis listy serwerów MCP obejmujący nazwę serwera. */
interface McpServerEntry {
  serverName: string;
}

/**
 * To blok `permissions` pliku ustawień po walidacji, gromadzący reguły, tryb domyślny, katalogi oraz
 * ustawienia blokad i wyjątków.
 */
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

/**
 * To zawartość pliku ustawień uprawnień po walidacji, obejmująca blok uprawnień, przełączniki polityki,
 * listy serwerów MCP oraz ustawienia trybu automatycznego.
 */
interface PermissionSettingsFile {
  permissions?: PermissionsBlock;
  allowManagedPermissionRulesOnly?: boolean;
  allowManagedMcpServersOnly?: boolean;
  allowedMcpServers?: McpServerEntry[];
  deniedMcpServers?: McpServerEntry[];
  disableAutoMode?: "disable";
  autoMode?: { allow?: string[]; deny?: string[]; environment?: string[] };
}

/** To waga diagnostyki ustawień: ostrzeżenie albo błąd. */
type DiagnosticSeverity = "warning" | "error";

/** To wpis diagnostyki ustawień obejmujący warstwę, ścieżkę pliku, klucz, wagę oraz komunikat. */
interface SettingsDiagnostic {
  layer: SettingsLayer;
  path: string;
  key: string;
  severity: DiagnosticSeverity;
  message: string;
}

/**
 * To polityka uprawnień. Pole `policyFault` oznacza błąd warstwy polityki i wyklucza zezwolenia, a
 * pozostałe pola niosą przełączniki trybu obejścia, trybu automatycznego, odmowy zamiast pytania oraz
 * ograniczeń do zasobów zarządzanych.
 */
interface PermissionPolicy {
  bypassDisabled: boolean;
  autoDisabled: boolean;
  denyInsteadOfPrompting: boolean;
  managedRulesOnly: boolean;
  managedMcpServersOnly: boolean;
  policyFault: boolean;
}

/**
 * To polityka serwerów MCP. Brak pola `allowed` oznacza brak listy serwerów dozwolonych; pole `denied`
 * niesie listę serwerów zabronionych, a pole `modeOverrides` nadpisania trybu.
 */
interface McpServerPolicy {
  denied: readonly string[];
  modeOverrides: Readonly<Record<string, ExternalPermissionMode>>;
  allowed?: readonly string[];
}

/** To źródło trybu domyślnego: warstwa ustawień, argument wiersza polecenia, zmienna środowiskowa albo wartość zastępcza. */
type DefaultModeSource = SettingsLayer | "cliArg" | "env" | "fallback";

/** To listy serwerów MCP jednej warstwy ustawień: dozwolonych oraz zabronionych. */
interface McpLayerLists {
  layer: SettingsLayer;
  allowed?: readonly string[];
  denied?: readonly string[];
}

/** To katalog dodatkowy pochodzący ze wskazanej warstwy ustawień. */
interface LayerDirectory {
  path: string;
  source: SettingsLayer;
}

/**
 * To obowiązujące ustawienia uprawnień po scaleniu warstw, obejmujące tryb domyślny i jego źródło,
 * reguły, katalogi dodatkowe, politykę, zakres, warstwy serwerów MCP, nadpisania trybu, reguły trybu
 * automatycznego oraz diagnostykę.
 */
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

/** To miejsce docelowe aktualizacji: sesja albo warstwa zapisywalna ustawień. */
type UpdateDestination = "session" | "local" | "project" | "user";

/** To miejsce docelowe aktualizacji utrwalane w pliku ustawień, z pominięciem sesji. */
type PersistedDestination = Exclude<UpdateDestination, "session">;

/** To kod błędu magazynu reguł: tylko do odczytu, reguła niepoprawna albo niepowodzenie zapisu. */
type RuleStoreErrorCode = "read-only" | "invalid-rule" | "write-failed";

/** To błąd operacji magazynu reguł obejmujący kod oraz opis błędu. */
interface RuleStoreError {
  code: RuleStoreErrorCode;
  message: string;
}

/**
 * To magazyn reguł uprawnień. Metoda `active` uwzględnia ograniczenie do reguł zarządzanych, a
 * pozostałe metody udostępniają odczyt wszystkich reguł oraz dodawanie, zastępowanie i usuwanie
 * reguł.
 */
interface RuleStore {
  all(): readonly PermissionRule[];
  active(): readonly PermissionRule[];
  add(destination: UpdateDestination, effect: RuleEffect, rules: readonly RuleValue[]): Result<void, RuleStoreError>;
  replace(destination: UpdateDestination, effect: RuleEffect, rules: readonly RuleValue[]): Result<void, RuleStoreError>;
  remove(destination: UpdateDestination, effect: RuleEffect, rules: readonly RuleValue[]): Result<void, RuleStoreError>;
}

/** To rodzaj zmiany katalogów: dodanie albo usunięcie. */
type DirectoryChange = "add" | "remove";

/**
 * To utrwalanie ustawień obejmujące zapis trybu domyślnego oraz katalogów w pliku warstwy docelowej.
 */
interface SettingsPersistence {
  saveDefaultMode(destination: PersistedDestination, mode: ExternalPermissionMode): Result<void, RuleStoreError>;
  saveDirectories(destination: PersistedDestination, directories: readonly string[], change: DirectoryChange): Result<void, RuleStoreError>;
}

/**
 * Aktualizacja uprawnień pochodząca z rozstrzygnięcia Operatora, z hooka albo z propozycji; warianty
 * obejmują zmianę reguł, trybu oraz katalogów roboczych.
 */
type PermissionUpdate =
  | { type: "addRules"; rules: RuleValue[]; behavior: RuleEffect; destination: UpdateDestination }
  | { type: "replaceRules"; rules: RuleValue[]; behavior: RuleEffect; destination: UpdateDestination }
  | { type: "removeRules"; rules: RuleValue[]; behavior: RuleEffect; destination: UpdateDestination }
  | { type: "setMode"; mode: ExternalPermissionMode; destination: UpdateDestination }
  | { type: "addDirectories"; directories: string[]; destination: UpdateDestination }
  | { type: "removeDirectories"; directories: string[]; destination: UpdateDestination };

/** To propozycja aktualizacji uprawnień o kształcie zgodnym z aktualizacją. */
type PermissionSuggestion = PermissionUpdate;

/** Pochodzenie aktualizacji; hook oraz propozycja podlegają ostrzejszej walidacji niż Operator. */
type UpdateOrigin = "operator" | "hook" | "suggestion";

/** To kod błędu aktualizacji uprawnień. */
type UpdateErrorCode =
  | "invalid"
  | "internal-mode"
  | "mode-unavailable"
  | "managed-only"
  | "read-only"
  | "not-permitted"
  | "store-failed"
  | "directory-failed";

/** Błąd aktualizacji uprawnień obejmujący kod, opis oraz opcjonalnie aktualizację, której dotyczy. */
interface UpdateError {
  code: UpdateErrorCode;
  message: string;
  update?: PermissionUpdate;
}

/**
 * To ograniczenia aktualizacji obejmujące ograniczenia trybów, ograniczenie do reguł zarządzanych oraz
 * pochodzenie aktualizacji.
 */
interface UpdateConstraints {
  modes: ModeConstraints;
  managedRulesOnly: boolean;
  origin: UpdateOrigin;
}

/**
 * To cele zastosowania aktualizacji obejmujące magazyn reguł, zbiór katalogów, utrwalanie ustawień oraz
 * funkcję zmiany trybu.
 */
interface UpdateTargets {
  rules: RuleStore;
  directories: DirectorySet;
  persistence: SettingsPersistence;
  setMode(mode: ExternalPermissionMode): void;
}

/**
 * To wynik zastosowania aktualizacji obejmujący listę zastosowanych aktualizacji oraz opcjonalnie
 * ustawiony tryb.
 */
interface AppliedUpdates {
  applied: readonly PermissionUpdate[];
  mode?: ExternalPermissionMode;
}

/**
 * To fakty żądania wykorzystywane przy tworzeniu propozycji uprawnień, obejmujące tryb, katalog roboczy,
 * polecenia składowe, kompletność rozbioru, ścieżki, ścieżkę poza zakresem oraz host.
 */
interface SuggestionFacts {
  mode: PermissionMode;
  cwd: string;
  commands?: readonly SubjectCommand[];
  commandsComplete?: boolean;
  paths?: readonly SubjectPath[];
  outsidePath?: string;
  host?: string;
}

/** Nazwa narzędzia MCP rozłożona na nazwę serwera oraz opcjonalną nazwę narzędzia. */
interface McpToolName {
  server: string;
  tool?: string;
}

/** To wynik oceny dostępu do serwera MCP: dopuszczenie albo odmowa z uzasadnieniem. */
type McpAccess = { allowed: true } | { allowed: false; reason: string };

/**
 * To wynik hooka żądania uprawnień obejmujący zachowanie, uzasadnienie oraz opcjonalnie zmienione
 * wejście i aktualizacje uprawnień.
 */
interface HookPermissionOutcome {
  behavior: "allow" | "deny";
  reason: string;
  updatedInput?: Record<string, unknown>;
  updatedPermissions?: PermissionUpdate[];
}

/**
 * Port hooka żądania uprawnień wywoływany dla rozstrzygnięcia „zapytaj”; parametr propozycji niesie
 * propozycje tego pytania.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
