// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: registry (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi rejestr definicji narzędzi natywnych z kontrolą nazw i zakazem
//   powtórzeń, waliduje wejście wywołania względem schematu narzędzia lub wybranego polecenia,
//   dodaje do schematu wspólny parametr limitu znaków oraz składa definicje narzędzi w postać
//   przekazywaną w żądaniu interfejsu programowego, usuwając z niej powtórzenia opisów pól.
// Zależności: klasa błędu narzędzia oraz funkcje walidacji i wyboru polecenia z modułu kontraktu,
//   kontrola nazw programów i narzędzi z modułu nazewnictwa oraz nazwa wspólnego parametru limitu z
//   modułu wyniku.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, issuesText, selectedCommand, validateInput } from "./contract.ts";
import type { JsonSchemaObject, JsonSchemaProperty, ToolDefinition } from "./contract.ts";
import { programProblems, toolProblems } from "./naming.ts";
import { LIMIT_PARAMETER } from "./result.ts";

/** Definicja narzędzia w postaci przekazywanej w żądaniu interfejsu programowego: nazwa, opis i schemat wejścia. */
interface WireTool {
  name: string;
  description: string;
  input_schema: JsonSchemaObject;
}

/** Wynik walidacji wywołania: wybrane polecenie (albo jego brak) oraz zweryfikowana mapa wejścia. */
interface ValidatedCall {
  command: string | null;
  input: Record<string, unknown>;
}

function limitProperty(fallback: number): JsonSchemaProperty {
  return { type: "integer", minimum: 0, description: "Limit znaków wyniku w kontekście; pełny wynik zawsze w pliku sesji. Domyślnie " + fallback + "." };
}

/** Dodaje do schematu wspólny parametr limitu znaków, o ile narzędzie go nie deklaruje. */
function withLimit(schema: JsonSchemaObject, fallback: number): JsonSchemaObject {
  if (LIMIT_PARAMETER in schema.properties) return schema;
  return { ...schema, properties: { ...schema.properties, [LIMIT_PARAMETER]: limitProperty(fallback) } };
}

function commandSchema(tool: ToolDefinition, command: string | null): JsonSchemaObject {
  if (tool.commands === undefined || command === null) return tool.inputSchema;
  const entry = tool.commands.entries[command];
  if (entry === undefined) throw new ToolError("invalid_argument", tool.commands.parameter + ": dozwolone: " + Object.keys(tool.commands.entries).join(", "));
  return entry.schema;
}

/** Waliduje wejście względem schematu narzędzia albo wybranego polecenia; naruszenie zgłasza `invalid_argument`. */
function validateCall(tool: ToolDefinition, input: unknown, limitFallback: number): ValidatedCall {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new ToolError("invalid_argument", "wejście musi być obiektem");
  const record = input as Record<string, unknown>;
  const command = selectedCommand(tool, record);
  if (tool.commands !== undefined && command === null) throw new ToolError("invalid_argument", tool.commands.parameter + ": wymagane");
  const issues = validateInput(withLimit(commandSchema(tool, command), limitFallback), record);
  if (issues.length > 0) throw new ToolError("invalid_argument", issuesText(issues));
  return { command, input: record };
}

const SAME_MEANING = " Pola pozycji o nazwach parametrów narzędzia mają to samo znaczenie.";

type SchemaNode = Record<string, unknown>;

const isNode = (value: unknown): value is SchemaNode => typeof value === "object" && value !== null && !Array.isArray(value);

/** Pozycja listy bez opisów pól, które powtarzają opis parametru narzędzia o tej samej nazwie; `null`, gdy nic nie powtarza. */
function trimmedItems(property: SchemaNode, top: SchemaNode): SchemaNode | null {
  const items = property["items"];
  const inner = isNode(items) ? items["properties"] : undefined;
  if (!isNode(items) || !isNode(inner)) return null;
  let dropped = 0;
  const trimmed: SchemaNode = {};
  for (const [name, value] of Object.entries(inner)) {
    const outer = top[name];
    const same = isNode(value) && isNode(outer) && typeof value["description"] === "string" && value["description"] === outer["description"];
    if (same) dropped += 1;
    trimmed[name] = same ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== "description")) : value;
  }
  return dropped === 0 ? null : { ...property, description: String(property["description"] ?? "") + SAME_MEANING, items: { ...items, properties: trimmed } };
}

/**
 * Schemat do żądania API bez powtórzeń: pozycja listy wsadowej (`edits`, `files`, `tasks`) o polach nazwanych jak
 * parametry narzędzia zachowuje typy i ograniczenia, a opis pola zostaje raz, przy parametrze. Walidacja wejścia
 * korzysta ze schematu pełnego.
 */
function compactItems(schema: JsonSchemaObject): JsonSchemaObject {
  const top = schema.properties as SchemaNode;
  const properties: SchemaNode = {};
  for (const [name, value] of Object.entries(top)) properties[name] = (isNode(value) ? trimmedItems(value, top) : null) ?? value;
  return { ...schema, properties } as JsonSchemaObject;
}

/** Rejestr narzędzi: nazwa jest kluczem, a rejestracja przechodzi kontrolę nazw. */
class ToolRegistry {
  readonly #tools = new Map<string, ToolDefinition>();
  readonly #programs = new Map<string, string>();

  /**
   * Rejestruje definicję narzędzia pod jej nazwą, wiążąc ją z programem źródłowym.
   *
   * @param program Nazwa programu dostarczającego narzędzie.
   * @param tool Definicja rejestrowanego narzędzia.
   * @throws ToolError o kodzie `naming_violation`, gdy nazwa programu lub narzędzia narusza reguły
   *   nazewnictwa, oraz o kodzie `duplicate_tool`, gdy narzędzie o tej nazwie jest już zarejestrowane.
   */
  register(program: string, tool: ToolDefinition): void {
    const problems = [...programProblems(program), ...toolProblems(tool)];
    if (problems.length > 0) throw new ToolError("naming_violation", problems.join("; "));
    if (this.#tools.has(tool.name)) throw new ToolError("duplicate_tool", "narzędzie " + tool.name + " jest już zarejestrowane w programie " + this.#programs.get(tool.name));
    this.#tools.set(tool.name, tool);
    this.#programs.set(tool.name, program);
  }

  /** Rejestruje kolejno wszystkie definicje narzędzi pochodzące z jednego programu. */
  registerAll(program: string, tools: readonly ToolDefinition[]): void {
    for (const tool of tools) this.register(program, tool);
  }

  /** Zwraca definicję narzędzia o podanej nazwie albo `undefined`, gdy narzędzie nie jest zarejestrowane. */
  get(name: string): ToolDefinition | undefined {
    return this.#tools.get(name);
  }

  /** Zwraca nazwę programu, który dostarczył narzędzie o podanej nazwie, albo `undefined`. */
  program(name: string): string | undefined {
    return this.#programs.get(name);
  }

  /** Zwraca posortowaną rosnąco listę nazw zarejestrowanych narzędzi. */
  names(): string[] {
    return [...this.#tools.keys()].sort();
  }

  /** Zwraca definicje wszystkich zarejestrowanych narzędzi uporządkowane według nazwy. */
  list(): ToolDefinition[] {
    return this.names().flatMap((name) => this.#tools.get(name) ?? []);
  }

  /** Grupuje definicje zarejestrowanych narzędzi według programu źródłowego. */
  byProgram(): Record<string, ToolDefinition[]> {
    const groups: Record<string, ToolDefinition[]> = {};
    for (const tool of this.list()) (groups[this.#programs.get(tool.name) ?? ""] ??= []).push(tool);
    return groups;
  }

  /** Definicje do pola `tools` żądania API, ze wspólnym parametrem limitu znaków. */
  wire(limitFallback: number): WireTool[] {
    return this.list().map((tool) => ({ name: tool.name, description: tool.description, input_schema: compactItems(withLimit(tool.inputSchema, limitFallback)) }));
  }
}

export { ToolRegistry, validateCall, withLimit, compactItems };
export type { WireTool, ValidatedCall };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
