// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { IsolationStatus } from "./isolation.ts";
import type { Clock } from "./clock.ts";
import type { CoreSettings, EnvSource } from "./settings.ts";

type JsonSchemaType = "string" | "number" | "integer" | "boolean" | "array" | "object" | "null";

interface JsonSchemaProperty {
  type?: JsonSchemaType | JsonSchemaType[];
  description?: string;
  enum?: readonly (string | number | boolean | null)[];
  default?: unknown;
  minimum?: number;
  exclusiveMinimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
  examples?: unknown[];
}

interface JsonSchemaObject {
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

type SideEffects = "read" | "write" | "exec" | "network";

interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/** Która część wyniku zostaje w kontekście po ucięciu. */
type KeepMode = "head" | "tail" | "both";

/** Doręczanie zdarzeń zadania: wszystkie, wyłącznie wynik błędny albo żadne; plik wyniku powstaje zawsze. */
type DeliveryMode = "all" | "error" | "none";

/** Rola wywołania nadawana wyłącznie przez kod Code CLI w `Executor.submit`; wejście narzędzia jej nie niesie. */
/** `operator` nadaje wyłącznie kod Code CLI dla poleceń Operatora; `assistant` to wąskie upoważnienie wywołań asystenta bocznego. */
type CallRole = "operator" | "assistant";

interface ToolResult {
  text: string;
  data?: unknown;
  isError?: boolean;
  view?: unknown;
  keep?: KeepMode;
  /** `true` pomija zdarzenie `result` tego wywołania; wynik pozostaje w pliku sesji i w rekordzie zadania. */
  silent?: boolean;
  /** Kod wyjścia i sygnał do rekordu zadania; domyślnie z ostatniego procesu zadania. */
  exitCode?: number | null;
  signal?: string | null;
}

interface PermissionRequest {
  tool: string;
  sideEffects: SideEffects;
  input: Record<string, unknown>;
  target?: string;
}

interface PermissionDecision {
  behavior: "allow" | "ask" | "deny";
  reason?: string;
  updatedInput?: Record<string, unknown>;
}

interface SpawnRequest {
  argv: string[];
  cwd?: string;
  env?: EnvSource;
  stdin?: string;
  timeoutMs?: number;
  captureChars?: number;
  /** Dodatkowy sygnał zatrzymania samego procesu; zadanie trwa dalej, a wynik ma `stopped: true`. */
  signal?: AbortSignal;
  onLine?: (stream: "stdout" | "stderr", line: string) => void;
  /** Wywoływane po starcie procesu; uchwyt pozwala pisać na wejście procesu aż do jego końca. */
  onStart?: (handle: SpawnHandle) => void;
  /**
   * Proces zadania kończy się dopiero z ostatnim procesem, który odłączył się od grupy startowej (`nohup … &`,
   * `setsid -f`, `disown`): zadanie pozostaje czynne, podlega limitowi czasu i zatrzymaniu, a zdarzenie końca
   * przychodzi po zakończeniu pracy w tle.
   */
  lingering?: boolean;
  /** Uruchomienie z katalogami stanu Operatora niedostępnymi, gdy izolacja działa (`context.isolation`). */
  isolate?: boolean;
}

/** Uchwyt działającego procesu zadania: zapis na wejście bez oczekiwania. */
interface SpawnHandle {
  pid: number;
  write(text: string): boolean;
  end(): void;
}

interface SpawnOutcome {
  pid: number;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  stopped: boolean;
  stdout: string;
  stderr: string;
  stdoutPath: string;
  stderrPath: string;
  stdoutChars: number;
  stderrChars: number;
  durationMs: number;
  /** Czas od końca procesu startowego do końca procesów odłączonych; brak, gdy takich procesów nie było. */
  lingeredMs?: number;
  /** `true`, gdy proces działał w izolacji od katalogów stanu Operatora. */
  isolated?: boolean;
}

type WorkState = "queued" | "running" | "done" | "error" | "stopped" | "lost";

interface WorkRecord {
  id: string;
  tool: string;
  command: string | null;
  state: WorkState;
  priority: number;
  host: number;
  acceptedAt: number;
  startedAt: number | null;
  endedAt: number | null;
  pids: number[];
  timer: boolean;
  note: string;
  resultPath: string;
  chars: number;
  inputHash: string;
  /** Pola poniżej rdzeń wypełnia zawsze; są opcjonalne dla zgodności z rekordami sprzed ich dodania. */
  exitCode?: number | null;
  signal?: string | null;
  /** Znacznik zlecającego z `ExecutorOptions.origin`; pusty, gdy go nie podano. */
  origin?: string;
  role?: CallRole | null;
  /** Narzędzie asystenta, w którego imieniu przyjęto wywołanie z rolą `assistant`; puste w pozostałych. */
  actor?: string;
  /** Pula równoległości; pusty napis oznacza limit wspólny. */
  pool?: string;
  control?: boolean;
  delivery?: DeliveryMode;
  /** Czy zdarzenie `result` trafiło do kanału; `null` przed zakończeniem. */
  delivered?: boolean | null;
}

interface StopOutcome {
  id: string;
  found: boolean;
  stopping: boolean;
  state: WorkState | null;
}

/** Wgląd w rejestr zadań w tle dla narzędzi sterujących; nie zawiera oczekiwania. */
interface WorkControl {
  list(): WorkRecord[];
  get(id: string): WorkRecord | undefined;
  stop(id: string, reason?: string): StopOutcome;
}

/** Opis reguł strażnicy do pokazania Operatorowi; bez wartości sekretów. */
interface GuardRules {
  roots: string[];
  segments: string[];
  names: string[];
  trees: string[];
  prefixes: string[];
  repositorySegments: string[];
  external: boolean;
}

interface PathGuard {
  rules(): GuardRules;
  check(op: string, path: unknown, cwd?: string): string;
  isProtected(path: unknown, cwd?: string): boolean;
  partition(paths: Iterable<string>, cwd?: string): [string[], number];
  exclusionGlobs(root: string): string[];
}

interface SessionAccess {
  dir: string;
  id: string;
  /** Katalog obszaru programu w katalogu sesji; tworzony przy pierwszym użyciu. */
  area(program: string): string;
  /** Ścieżka bezwzględna w katalogu sesji; wyjście poza katalog, także dowiązaniem, jest błędem. */
  path(...segments: string[]): string;
  write(relative: string, text: string): string;
}

type ServiceCapture = "all" | "stderr" | "none";

interface ServiceProcessRequest {
  name: string;
  argv: string[];
  cwd?: string;
  env?: EnvSource;
  /** Strumienie zapisywane do plików sesji; domyślnie `stderr`. */
  capture?: ServiceCapture;
  /** Uruchomienie w izolacji od katalogów stanu Operatora, gdy samosprawdzenie ją potwierdziło. */
  isolate?: boolean;
  /** Zatrzymanie po tylu ms bez wejścia i wyjścia; domyślnie bez limitu. */
  idleMs?: number;
}

type ServiceProcessState = "running" | "exited" | "stopped" | "failed" | "lost";

interface ServiceProcessRecord {
  name: string;
  program: string;
  pid: number;
  host: number;
  state: ServiceProcessState;
  startedAt: number;
  endedAt: number | null;
  exitCode: number | null;
  signal: string | null;
  tool: string;
  work: string;
  stdoutPath: string;
  stderrPath: string;
  reason: string;
  /** Znacznik startu procesu z systemu; chroni przed sygnałem do obcego procesu o tym samym PID. */
  stamp: string;
}

interface ServiceListener {
  data?(stream: "stdout" | "stderr", chunk: Uint8Array): void;
  line?(stream: "stdout" | "stderr", line: string): void;
  exit?(record: ServiceProcessRecord): void;
}

/** Uchwyt procesu usługowego; żadna metoda nie czeka na proces. */
interface ServiceProcess {
  readonly name: string;
  readonly pid: number;
  info(): ServiceProcessRecord;
  write(data: string | Uint8Array): boolean;
  closeInput(): void;
  /** Zwraca funkcję wyrejestrowania odbiorcy. */
  subscribe(listener: ServiceListener): () => void;
  stop(reason?: string): void;
}

/** Procesy usługowe sesji: żyją dłużej niż zadanie, kończą się najpóźniej z sesją. */
interface ServiceProcesses {
  start(request: ServiceProcessRequest): ServiceProcess;
  get(name: string): ServiceProcess | undefined;
  list(): ServiceProcessRecord[];
  stop(name: string, reason?: string): boolean;
}

interface DeferredRequest {
  name: string;
  delayMs: number;
  /** Okres powtórzeń w ms; bez niego zadanie jest jednorazowe. */
  everyMs?: number;
  runs?: number;
  tool: string;
  input: Record<string, unknown>;
  delivery?: DeliveryMode;
}

interface DeferredRecord {
  name: string;
  tool: string;
  input: Record<string, unknown>;
  dueAt: number;
  everyMs: number | null;
  runsLeft: number | null;
  delivery: DeliveryMode;
  host: number;
  setBy: string;
  work: string;
  fired: number;
  lastWork: string | null;
  lastError: string | null;
  /** Sygnał okresowy Code CLI: uruchomienie zgłasza nazwę odbiorcom wykonawcy zamiast wywołania narzędzia. */
  signal?: boolean;
}

/** Sygnał okresowy ustawiany wyłącznie przez kod Code CLI (`executor.setSignal`). */
interface SignalRequest {
  name: string;
  delayMs: number;
  everyMs: number;
}

/** Zadania odroczone i okresowe na zegarze rdzenia; uruchomienie jest zwykłym wywołaniem narzędzia w tle. */
interface DeferredControl {
  set(request: DeferredRequest): DeferredRecord;
  cancel(name: string): boolean;
  get(name: string): DeferredRecord | undefined;
  list(): DeferredRecord[];
}

interface NoticeRequest {
  text: string;
  topic?: string;
  data?: unknown;
}

interface ToolContext {
  env: EnvSource;
  clock: Clock;
  signal: AbortSignal;
  cwd: string;
  settings: CoreSettings;
  session: SessionAccess;
  call: { id: string; tool: string; command: string | null; role: CallRole | null; actor?: string };
  guard: PathGuard;
  work: WorkControl;
  processes: ServiceProcesses;
  deferred: DeferredControl;
  /** Zmienia doręczanie zdarzeń tego wywołania; nie tworzy drogi oczekiwania. */
  delivery(mode: DeliveryMode): void;
  timer(change: { thresholdMs?: number; intervalMs?: number }): void;
  /** Wysyła zdarzenie `notice` powiązane z wywołaniem. */
  notify(notice: NoticeRequest): void;
  emit(note: string): void;
  permission(request: PermissionRequest): Promise<PermissionDecision>;
  audit(event: Record<string, unknown>): void;
  spawn(request: SpawnRequest): Promise<SpawnOutcome>;
  /** Wynik samosprawdzenia izolacji procesów potomnych. */
  isolation(): Promise<IsolationStatus>;
  service<T>(name: string): T;
}

/**
 * Interfejs zależny od wywołania: `context.service` zwraca wynik `bind` dla kontekstu narzędzia,
 * które o niego prosi. Pozwala integratorowi podłączyć interfejs programu wymagający kontekstu.
 */
class ContextualService<T> {
  readonly bind: (context: ToolContext) => T;

  constructor(bind: (context: ToolContext) => T) {
    this.bind = bind;
  }
}

function contextual<T>(bind: (context: ToolContext) => T): ContextualService<T> {
  return new ContextualService(bind);
}

interface CommandInfo {
  description: string;
  schema: JsonSchemaObject;
  sideEffects: SideEffects;
  /** Znaczniki polecenia mają pierwszeństwo przed znacznikami narzędzia. */
  control?: boolean;
  pool?: string;
  operator?: boolean;
}

interface CommandsInfo {
  parameter: string;
  fallback: string | null;
  entries: Record<string, CommandInfo>;
}

interface ToolDefinition<I extends Record<string, unknown> = Record<string, unknown>> {
  name: string;
  title?: string;
  description: string;
  inputSchema: JsonSchemaObject;
  sideEffects: SideEffects;
  annotations?: ToolAnnotations;
  commands?: CommandsInfo;
  /** Dodatkowa nazwa parametru limitu znaków zgodna z MCP (np. `max_output_chars`). */
  limitParameter?: string;
  keep?: KeepMode;
  masking?: boolean;
  /** Narzędzie sterujące: pomija kolejkę i limit równoległości, nadal działa w tle. */
  control?: boolean;
  /** Pula równoległości zadań długich; zadania puli nie zajmują limitu wspólnego. */
  pool?: string;
  /** Wymaga roli Operatora nadanej przez Code CLI. */
  operator?: boolean;
  run(input: I, context: ToolContext): Promise<ToolResult>;
}

class ToolError extends Error {
  readonly code: string;
  readonly hint: string;

  constructor(code: string, message: string, hint = "") {
    super(message);
    this.name = "ToolError";
    this.code = code;
    this.hint = hint;
  }
}

function errorText(error: unknown): string {
  if (error instanceof ToolError) return "ERR " + error.code + ": " + error.message + (error.hint === "" ? "" : " " + error.hint);
  return "ERR internal: " + (error instanceof Error ? error.message : String(error));
}

interface SchemaIssue {
  path: string;
  message: string;
}

function matchesType(value: unknown, type: JsonSchemaType): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "null":
      return value === null;
  }
}

function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function checkNumber(value: number, property: JsonSchemaProperty, path: string, issues: SchemaIssue[]): void {
  if (property.minimum !== undefined && value < property.minimum) issues.push({ path, message: "najmniej " + property.minimum });
  if (property.exclusiveMinimum !== undefined && value <= property.exclusiveMinimum) issues.push({ path, message: "więcej niż " + property.exclusiveMinimum });
  if (property.maximum !== undefined && value > property.maximum) issues.push({ path, message: "najwyżej " + property.maximum });
}

function checkString(value: string, property: JsonSchemaProperty, path: string, issues: SchemaIssue[]): void {
  if (property.minLength !== undefined && value.length < property.minLength) issues.push({ path, message: "co najmniej " + property.minLength + " zn." });
  if (property.maxLength !== undefined && value.length > property.maxLength) issues.push({ path, message: "najwyżej " + property.maxLength + " zn." });
  if (property.pattern !== undefined && !new RegExp(property.pattern).test(value)) issues.push({ path, message: "niezgodne ze wzorcem " + property.pattern });
}

function checkArray(value: unknown[], property: JsonSchemaProperty, path: string, issues: SchemaIssue[]): void {
  if (property.minItems !== undefined && value.length < property.minItems) issues.push({ path, message: "co najmniej " + property.minItems + " elem." });
  if (property.maxItems !== undefined && value.length > property.maxItems) issues.push({ path, message: "najwyżej " + property.maxItems + " elem." });
  const items = property.items;
  if (items !== undefined) value.forEach((item, index) => checkProperty(item, items, path + "[" + index + "]", issues));
}

function nestedSchema(property: JsonSchemaProperty): JsonSchemaObject {
  const schema: JsonSchemaObject = { type: "object", properties: property.properties ?? {} };
  if (property.required !== undefined) schema.required = property.required;
  if (property.additionalProperties !== undefined) schema.additionalProperties = property.additionalProperties;
  return schema;
}

function checkProperty(value: unknown, property: JsonSchemaProperty, path: string, issues: SchemaIssue[]): void {
  const types = property.type === undefined ? [] : Array.isArray(property.type) ? property.type : [property.type];
  if (types.length > 0 && !types.some((type) => matchesType(value, type))) {
    issues.push({ path, message: "oczekiwano " + types.join(" albo ") + ", otrzymano " + describeValue(value) });
    return;
  }
  if (property.enum !== undefined && !property.enum.includes(value as string | number | boolean | null))
    issues.push({ path, message: "dozwolone: " + property.enum.map((item) => String(item)).join(", ") });
  if (typeof value === "number") checkNumber(value, property, path, issues);
  else if (typeof value === "string") checkString(value, property, path, issues);
  else if (Array.isArray(value)) checkArray(value, property, path, issues);
  else if (typeof value === "object" && value !== null && property.properties !== undefined)
    checkObject(value as Record<string, unknown>, nestedSchema(property), path + ".", issues);
}

function checkObject(input: Record<string, unknown>, schema: JsonSchemaObject, prefix: string, issues: SchemaIssue[]): void {
  for (const name of schema.required ?? []) if (input[name] === undefined) issues.push({ path: prefix + name, message: "wymagane" });
  if (schema.additionalProperties === false)
    for (const name of Object.keys(input)) if (!(name in schema.properties)) issues.push({ path: prefix + name, message: "nieznane pole" });
  for (const [name, property] of Object.entries(schema.properties)) {
    const value = input[name];
    if (value !== undefined) checkProperty(value, property, prefix + name, issues);
  }
}

/** Zwraca wszystkie naruszenia schematu; pusta lista oznacza wejście poprawne. */
function validateInput(schema: JsonSchemaObject, input: unknown): SchemaIssue[] {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return [{ path: "", message: "wejście musi być obiektem" }];
  const issues: SchemaIssue[] = [];
  checkObject(input as Record<string, unknown>, schema, "", issues);
  return issues;
}

/** Najdłuższa nazwa pola z wejścia powtarzana w komunikacie walidacji. */
const ISSUE_PATH_LIMIT = 80;
/** Najwięcej naruszeń wymienianych w jednym komunikacie; pozostałe podaje licznik. */
const ISSUES_LISTED = 12;

function issuesText(issues: SchemaIssue[]): string {
  const path = (value: string): string => (value.length <= ISSUE_PATH_LIMIT ? value : value.slice(0, ISSUE_PATH_LIMIT - 1) + "…");
  const listed = issues.slice(0, ISSUES_LISTED).map((issue) => (issue.path === "" ? "" : path(issue.path) + ": ") + issue.message);
  if (issues.length > ISSUES_LISTED) listed.push("oraz " + (issues.length - ISSUES_LISTED) + " kolejnych naruszeń");
  return listed.join("; ");
}

interface CommandSpec {
  description: string;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  sideEffects?: SideEffects;
  control?: boolean;
  pool?: string;
  operator?: boolean;
  run(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult>;
}

interface CommandToolSpec {
  name: string;
  title?: string;
  description: string;
  sideEffects: SideEffects;
  annotations?: ToolAnnotations;
  /** Nazwa parametru wyboru polecenia; domyślnie `action`, jak w MCP. */
  parameter?: string;
  defaultCommand?: string;
  shared?: Record<string, JsonSchemaProperty>;
  commands: Record<string, CommandSpec>;
  limitParameter?: string;
  keep?: KeepMode;
  masking?: boolean;
  control?: boolean;
  pool?: string;
  operator?: boolean;
}

function sameSchema(left: JsonSchemaProperty, right: JsonSchemaProperty): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function selectorProperty(spec: CommandToolSpec, names: string[]): JsonSchemaProperty {
  const listing = names.map((name) => name + " (" + (spec.commands[name]?.description ?? "") + ")").join("; ");
  const fallback = spec.defaultCommand === undefined ? "brak (wymagany)" : spec.defaultCommand;
  return { type: "string", enum: names, description: "Polecenie: " + listing + ". Domyślnie " + fallback + "." };
}

/** Składa schemat wspólny narzędzia; parametr o tej samej nazwie musi mieć w poleceniach ten sam schemat. */
function mergeCommandSchemas(spec: CommandToolSpec, parameter: string, names: string[]): JsonSchemaObject {
  const properties: Record<string, JsonSchemaProperty> = { [parameter]: selectorProperty(spec, names), ...(spec.shared ?? {}) };
  for (const name of names) {
    for (const [key, property] of Object.entries(spec.commands[name]?.properties ?? {})) {
      const present = properties[key];
      if (present !== undefined && !sameSchema(present, property))
        throw new ToolError("invalid_definition", spec.name + ": parametr " + key + " ma różne schematy w poleceniach");
      properties[key] = property;
    }
  }
  return { type: "object", properties, required: spec.defaultCommand === undefined ? [parameter] : [], additionalProperties: false };
}

function commandEntries(spec: CommandToolSpec, parameter: string, names: string[]): Record<string, CommandInfo> {
  const entries: Record<string, CommandInfo> = {};
  for (const name of names) {
    const command = spec.commands[name];
    if (command === undefined) continue;
    const info: CommandInfo = {
      description: command.description,
      sideEffects: command.sideEffects ?? spec.sideEffects,
      schema: {
        type: "object",
        properties: { [parameter]: { type: "string", enum: names }, ...(spec.shared ?? {}), ...(command.properties ?? {}) },
        required: command.required ?? [],
        additionalProperties: false,
      },
    };
    for (const key of ["control", "pool", "operator"] as const) if (command[key] !== undefined) Object.assign(info, { [key]: command[key] });
    entries[name] = info;
  }
  return entries;
}

/** Buduje narzędzie, którego operacje są poleceniami wybieranymi jednym parametrem. */
function defineCommandTool(spec: CommandToolSpec): ToolDefinition {
  const parameter = spec.parameter ?? "action";
  const names = Object.keys(spec.commands);
  if (names.length === 0) throw new ToolError("invalid_definition", spec.name + ": brak poleceń");
  if (spec.defaultCommand !== undefined && !names.includes(spec.defaultCommand))
    throw new ToolError("invalid_definition", spec.name + ": polecenie domyślne " + spec.defaultCommand + " nie istnieje");
  const tool: ToolDefinition = {
    name: spec.name,
    description: spec.description,
    sideEffects: spec.sideEffects,
    inputSchema: mergeCommandSchemas(spec, parameter, names),
    commands: { parameter, fallback: spec.defaultCommand ?? null, entries: commandEntries(spec, parameter, names) },
    run(input, context) {
      const command = spec.commands[context.call.command ?? ""];
      if (command === undefined) return Promise.reject(new ToolError("invalid_argument", "nieznane polecenie " + String(context.call.command)));
      return command.run(input, context);
    },
  };
  for (const key of ["title", "annotations", "limitParameter", "keep", "masking", "control", "pool", "operator"] as const)
    if (spec[key] !== undefined) Object.assign(tool, { [key]: spec[key] });
  return tool;
}

function defineTool<I extends Record<string, unknown>>(tool: ToolDefinition<I>): ToolDefinition {
  return tool as unknown as ToolDefinition;
}

/** Czy wywołanie ma rolę Operatora nadaną przez Code CLI. */
function hasOperatorRole(context: Pick<ToolContext, "call">): boolean {
  return context.call.role === "operator";
}

/** Zgłasza `ERR operator_required`, gdy wywołanie nie ma roli Operatora. */
function requireOperator(context: Pick<ToolContext, "call">, hint = ""): void {
  if (hasOperatorRole(context)) return;
  throw operatorRequired(context.call.tool, context.call.command, hint);
}

function operatorRequired(tool: string, command: string | null, hint = ""): ToolError {
  const subject = command === null ? "Narzędzie " + tool : "Polecenie " + command;
  return new ToolError("operator_required", subject + " wymaga roli Operatora.", hint);
}

/** Nazwa polecenia wybranego w wejściu albo `null` dla narzędzia bez poleceń. */
function selectedCommand(tool: ToolDefinition, input: Record<string, unknown>): string | null {
  if (tool.commands === undefined) return null;
  const chosen = input[tool.commands.parameter];
  return typeof chosen === "string" ? chosen : tool.commands.fallback;
}

export { ToolError, ContextualService, contextual, errorText, validateInput, issuesText, defineTool, defineCommandTool, selectedCommand, hasOperatorRole, requireOperator, operatorRequired };
export type {
  JsonSchemaType,
  JsonSchemaProperty,
  JsonSchemaObject,
  SideEffects,
  ToolAnnotations,
  KeepMode,
  DeliveryMode,
  CallRole,
  ToolResult,
  SpawnHandle,
  GuardRules,
  ServiceCapture,
  ServiceProcessRequest,
  ServiceProcessState,
  ServiceProcessRecord,
  ServiceListener,
  ServiceProcess,
  ServiceProcesses,
  DeferredRequest,
  DeferredRecord,
  SignalRequest,
  DeferredControl,
  NoticeRequest,
  PermissionRequest,
  PermissionDecision,
  SpawnRequest,
  SpawnOutcome,
  WorkState,
  WorkRecord,
  StopOutcome,
  WorkControl,
  PathGuard,
  SessionAccess,
  ToolContext,
  CommandInfo,
  CommandsInfo,
  ToolDefinition,
  SchemaIssue,
  CommandSpec,
  CommandToolSpec,
};
