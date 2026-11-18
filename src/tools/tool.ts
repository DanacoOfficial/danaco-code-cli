// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kontraktu narzędzia wbudowanego. Odpowiada za definicję narzędzia (nazwa, opis,
// schemat wejścia JSON Schema, skutki uboczne, wykonanie), wynik jako model widoku
// z danymi i tekstem zapasowym, kontekst wywołania, walidację wejścia według schematu,
// błąd narzędzia z kodem, rejestr narzędzi oraz postać definicji wysyłaną w żądaniu API.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import type { Config, EnvSource } from "../config/index.ts";
import type { ViewModel } from "../view/index.ts";

// --- JSON Schema wejścia narzędzia (podzbiór używany przez silnik i upstream) ---
/** Typ wartości dopuszczany w schemacie wejścia; tablica typów oznacza alternatywę. */
type JsonSchemaType = "string" | "number" | "integer" | "boolean" | "array" | "object" | "null";

/**
 * Pojedyncze pole schematu wejścia. Pola liczbowe mogą nieść zakres, tekstowe długość i wzorzec,
 * tablice schemat elementu, obiekty zagnieżdżone właściwości. Opis jest zdaniem dla modelu.
 */
interface JsonSchemaProperty {
  type?: JsonSchemaType | JsonSchemaType[];
  description?: string;
  enum?: readonly (string | number | boolean | null)[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
  examples?: unknown[];
}

/** Schemat obiektu wejścia narzędzia: właściwości, pola wymagane i zgoda na pola nieznane. */
interface JsonSchemaObject {
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

// --- Definicja narzędzia, wynik i kontekst wykonania ---
/** Rodzaj skutków ubocznych narzędzia; steruje bramką uprawnień i oznaczeniem w widoku. */
type SideEffects = "read" | "write" | "exec" | "network";

/** Wskazówki MCP o zachowaniu narzędzia przekazywane dalej bez interpretacji. */
interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/**
 * Wynik narzędzia. Widok jest obowiązkowy i trafia do operatora; dane strukturalne są dla
 * innych modułów, tekst zapasowy dla modelu, gdy powierzchnia nie renderuje widoku. Błąd
 * wykonania oznacza `isError`, a widok wtedy opisuje błąd.
 */
interface ToolResult {
  view: ViewModel;
  data?: unknown;
  text?: string;
  isError?: boolean;
}

/** Prośba o zgodę na działanie narzędzia kierowana do bramki uprawnień. */
interface PermissionRequest {
  tool: string;
  sideEffects: SideEffects;
  input: Record<string, unknown>;
  target?: string;
}

/** Decyzja bramki uprawnień: zgoda, pytanie do operatora albo odmowa z powodem. */
interface PermissionDecision {
  behavior: "allow" | "ask" | "deny";
  reason?: string;
  updatedInput?: Record<string, unknown>;
}

/**
 * Kontekst jednego wywołania. Daje narzędziu konfigurację, wstrzyknięte środowisko (jedyne
 * źródło zmiennych dla narzędzi), zegar, sygnał anulowania, katalog roboczy i sesję, kanał
 * widoków częściowych (postęp) oraz bramkę uprawnień.
 */
interface ToolContext {
  config: Config;
  env: EnvSource;
  clock: Clock;
  signal: AbortSignal;
  cwd: string;
  session: { dir: string; id: string };
  emit(view: ViewModel): void;
  permission(request: PermissionRequest): Promise<PermissionDecision>;
}

/**
 * Definicja narzędzia wbudowanego. Nazwa jest unikalna w rejestrze (PascalCase, jak w
 * pierwowzorze MCP), schemat wejścia idzie 1:1 do żądania API, `run` dostaje wejście już
 * zwalidowane i zwraca wynik z widokiem.
 */
interface ToolDefinition<I extends Record<string, unknown> = Record<string, unknown>> {
  name: string;
  title?: string;
  description: string;
  inputSchema: JsonSchemaObject;
  sideEffects: SideEffects;
  annotations?: ToolAnnotations;
  run(input: I, context: ToolContext): Promise<ToolResult>;
}

// --- Błąd narzędzia z kodem i podpowiedzią dla modelu ---
/**
 * Błąd zgłaszany przez narzędzie: kod maszynowy (np. not_found, invalid_argument,
 * protected_path), komunikat i podpowiedź, jak poprawić wywołanie.
 */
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

// --- Walidacja wejścia według schematu ---
/** Jedno naruszenie schematu: ścieżka pola i komunikat po angielsku. */
interface SchemaIssue {
  path: string;
  message: string;
}

/** Sprawdza, czy wartość odpowiada jednemu z dopuszczonych typów JSON Schema. */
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

/**
 * Sprawdza pojedynczą wartość względem pola schematu: typ, wyliczenie, zakres liczby,
 * długość i wzorzec tekstu, elementy tablicy oraz rekurencyjnie obiekt zagnieżdżony.
 */
function checkProperty(value: unknown, property: JsonSchemaProperty, path: string, issues: SchemaIssue[]): void {
  const types = property.type === undefined ? [] : Array.isArray(property.type) ? property.type : [property.type];
  if (types.length > 0 && !types.some((type) => matchesType(value, type))) {
    issues.push({ path, message: "expected " + types.join(" or ") + ", received " + describe(value) });
    return;
  }
  if (property.enum !== undefined && !property.enum.includes(value as string | number | boolean | null))
    issues.push({ path, message: "must be one of " + property.enum.map((item) => JSON.stringify(item)).join(", ") });
  if (typeof value === "number") {
    if (property.minimum !== undefined && value < property.minimum) issues.push({ path, message: "must be at least " + property.minimum });
    if (property.maximum !== undefined && value > property.maximum) issues.push({ path, message: "must be at most " + property.maximum });
  }
  if (typeof value === "string") {
    if (property.minLength !== undefined && value.length < property.minLength) issues.push({ path, message: "must have at least " + property.minLength + " characters" });
    if (property.maxLength !== undefined && value.length > property.maxLength) issues.push({ path, message: "must have at most " + property.maxLength + " characters" });
    if (property.pattern !== undefined && !new RegExp(property.pattern).test(value)) issues.push({ path, message: "must match pattern " + property.pattern });
  }
  if (Array.isArray(value) && property.items !== undefined)
    value.forEach((item, index) => checkProperty(item, property.items!, path + "[" + index + "]", issues));
  if (typeof value === "object" && value !== null && !Array.isArray(value) && property.properties !== undefined)
    checkObject(value as Record<string, unknown>, { type: "object", properties: property.properties, ...(property.required !== undefined ? { required: property.required } : {}), ...(property.additionalProperties !== undefined ? { additionalProperties: property.additionalProperties } : {}) }, path === "" ? "" : path + ".", issues);
}

/** Sprawdza obiekt: pola wymagane, pola nieznane przy zakazie i każdą znaną właściwość. */
function checkObject(input: Record<string, unknown>, schema: JsonSchemaObject, prefix: string, issues: SchemaIssue[]): void {
  for (const name of schema.required ?? [])
    if (input[name] === undefined) issues.push({ path: prefix + name, message: "is required" });
  if (schema.additionalProperties === false)
    for (const name of Object.keys(input)) if (!(name in schema.properties)) issues.push({ path: prefix + name, message: "is not a known field" });
  for (const [name, property] of Object.entries(schema.properties)) {
    const value = input[name];
    if (value === undefined) continue;
    checkProperty(value, property, prefix + name, issues);
  }
}

/** Krótki opis typu wartości do komunikatu o błędzie. */
function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

/**
 * Waliduje wejście narzędzia względem schematu. Wejście niebędące obiektem jest błędem; wynik
 * zawiera listę wszystkich naruszeń, nie tylko pierwszego, żeby model poprawił wywołanie raz.
 */
function validateInput(schema: JsonSchemaObject, input: unknown): Result<Record<string, unknown>, SchemaIssue[]> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return err([{ path: "", message: "input must be an object" }]);
  const issues: SchemaIssue[] = [];
  checkObject(input as Record<string, unknown>, schema, "", issues);
  return issues.length === 0 ? ok(input as Record<string, unknown>) : err(issues);
}

// --- Postać definicji w żądaniu API i rejestr narzędzi ---
/** Definicja narzędzia w polu `tools` żądania API; schemat idzie bez zmian. */
interface WireTool {
  name: string;
  description: string;
  input_schema: JsonSchemaObject;
}

/** Zamienia definicję narzędzia na postać wysyłaną w żądaniu API. */
function toolToWire(tool: ToolDefinition): WireTool {
  return { name: tool.name, description: tool.description, input_schema: tool.inputSchema };
}

/**
 * Rejestr narzędzi wbudowanych. Nazwa jest kluczem; rejestracja powtórzonej nazwy jest błędem,
 * bo pierwowzór traktuje kolizję nazw jako błąd budowy serwera.
 */
class ToolRegistry {
  readonly #tools = new Map<string, ToolDefinition>();

  register(tool: ToolDefinition): Result<void, ToolError> {
    if (this.#tools.has(tool.name)) return err(new ToolError("duplicate_tool", "tool " + tool.name + " is already registered"));
    this.#tools.set(tool.name, tool);
    return ok(undefined);
  }

  get(name: string): ToolDefinition | undefined {
    return this.#tools.get(name);
  }

  names(): string[] {
    return [...this.#tools.keys()].sort();
  }

  list(): ToolDefinition[] {
    return this.names().map((name) => this.#tools.get(name)!);
  }

  wire(): WireTool[] {
    return this.list().map(toolToWire);
  }

  /**
   * Waliduje wejście i uruchamia narzędzie; nieznana nazwa i naruszenia schematu wracają jako
   * błąd narzędzia bez wywołania `run`.
   */
  async call(name: string, input: unknown, context: ToolContext): Promise<Result<ToolResult, ToolError>> {
    const tool = this.#tools.get(name);
    if (tool === undefined) return err(new ToolError("unknown_tool", "tool " + name + " is not registered"));
    const validated = validateInput(tool.inputSchema, input);
    if (!validated.ok)
      return err(new ToolError("invalid_argument", validated.error.map((issue) => (issue.path ? issue.path + " " : "") + issue.message).join("; ")));
    try {
      return ok(await tool.run(validated.value, context));
    } catch (failure) {
      if (failure instanceof ToolError) return err(failure);
      return err(new ToolError("tool_failed", failure instanceof Error ? failure.message : String(failure)));
    }
  }
}

export { ToolError, ToolRegistry, toolToWire, validateInput };
export type {
  JsonSchemaObject,
  JsonSchemaProperty,
  JsonSchemaType,
  PermissionDecision,
  PermissionRequest,
  SchemaIssue,
  SideEffects,
  ToolAnnotations,
  ToolContext,
  ToolDefinition,
  ToolResult,
  WireTool,
};
