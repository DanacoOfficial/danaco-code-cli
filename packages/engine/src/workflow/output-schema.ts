// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/workflow/output-schema.ts
// Responsibility:   moduł kontroluje rozmiar schematu wyjścia względem budżetu węzłów i znaków przed uruchomieniem agenta oraz wymusza strukturalną postać wyniku przez wyłuskanie obiektu JSON z odpowiedzi agenta i sprawdzenie go względem schematu, zwracając strukturę albo błąd z powodami.
// Dependencies:     moduł korzysta z klasy DanacoError oraz funkcji err i ok modułu shared, typu Result modułu shared, a także z typu OutputSchema modułu agents/shared-types.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { DanacoError, err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { OutputSchema } from "../agents/shared-types.ts";

/** Limity schematu wyjścia: górne ograniczenie liczby znaków oraz liczby węzłów. */
interface SchemaLimits {
  maxChars: number;
  maxNodes: number;
}

/** Domyślny budżet węzłów schematu stosowany, gdy wywołujący nie poda własnego limitu. */
const DEFAULT_NODE_BUDGET = 2000;

/** Stan pomiaru schematu: bieżąca liczba zliczonych węzłów oraz znaków. */
interface MeasureState {
  nodes: number;
  chars: number;
}

function measure(value: unknown, limits: SchemaLimits, state: MeasureState, seen: Set<object>): void {
  state.nodes += 1;
  if (state.nodes > limits.maxNodes)
    throw new DanacoError("workflow_output_schema_nodes", "output schema expansion exceeds the node budget");
  if (typeof value === "string") state.chars += value.length;
  else if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") state.chars += String(value).length;
  if (state.chars > limits.maxChars)
    throw new DanacoError("workflow_output_schema_size", "output schema too large to classify");
  if (Array.isArray(value)) {
    for (const item of value) measure(item, limits, state, seen);
    return;
  }
  if (value !== null && typeof value === "object") {
    if (seen.has(value)) return;
    seen.add(value);
    for (const [key, nested] of Object.entries(value)) {
      state.chars += key.length;
      measure(nested, limits, state, seen);
    }
  }
}

/**
 * Sprawdza, czy schemat mieści się w budżecie znaków i węzłów.
 *
 * @param schema Schemat wyjścia poddawany pomiarowi.
 * @param limits Limity liczby znaków i węzłów.
 * @returns Wynik pomyślny, gdy schemat mieści się w limitach, albo błąd, gdy jest zbyt duży lub nieklasyfikowalny;
 * błąd blokuje uruchomienie agenta.
 */
function validateOutputSchema(schema: OutputSchema, limits: SchemaLimits): Result<void, DanacoError> {
  try {
    measure(schema.schema, limits, { nodes: 0, chars: 0 }, new Set<object>());
    return ok(undefined);
  } catch (failure) {
    if (failure instanceof DanacoError) return err(failure);
    return err(new DanacoError("workflow_output_schema_invalid", "output schema could not be classified"));
  }
}

function stripFence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  const withoutOpen = trimmed.replace(/^```[a-zA-Z0-9_-]*\n?/, "");
  return withoutOpen.replace(/\n?```$/, "").trim();
}

/**
 * Wyławia pierwszy obiekt JSON z tekstu odpowiedzi, uwzględniając obramowanie blokiem kodu.
 *
 * @param text Tekst odpowiedzi agenta.
 * @returns Zdekodowana wartość JSON albo undefined, gdy tekst nie zawiera poprawnego obiektu JSON.
 */
function extractJson(text: string): unknown {
  const body = stripFence(text);
  try {
    return JSON.parse(body);
  } catch {
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start < 0 || end <= start) return undefined;
    try {
      return JSON.parse(body.slice(start, end + 1));
    } catch {
      return undefined;
    }
  }
}

function typeName(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value === "number" && Number.isInteger(value) ? "integer" : typeof value;
}

function typeMatches(value: unknown, expected: string): boolean {
  if (expected === "integer") return typeof value === "number" && Number.isInteger(value);
  if (expected === "number") return typeof value === "number" && Number.isFinite(value);
  if (expected === "array") return Array.isArray(value);
  if (expected === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
  return typeName(value) === expected;
}

function schemaField(schema: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const properties = schema["properties"];
  if (properties === null || typeof properties !== "object") return undefined;
  const field = (properties as Record<string, unknown>)[key];
  return field !== null && typeof field === "object" ? (field as Record<string, unknown>) : undefined;
}

function violations(value: unknown, schema: Record<string, unknown>, strict: boolean): string[] {
  const issues: string[] = [];
  if (value === null || typeof value !== "object" || Array.isArray(value)) return ["result is not a JSON object"];
  const object = value as Record<string, unknown>;
  const required = Array.isArray(schema["required"]) ? (schema["required"] as unknown[]) : [];
  for (const key of required) if (typeof key === "string" && !(key in object)) issues.push("missing required field " + key);
  for (const [key, present] of Object.entries(object)) {
    const field = schemaField(schema, key);
    if (field === undefined) {
      if (strict) issues.push("unexpected field " + key);
      continue;
    }
    const expected = field["type"];
    if (typeof expected === "string" && !typeMatches(present, expected))
      issues.push("field " + key + " must be " + expected + ", got " + typeName(present));
  }
  return issues;
}

/**
 * Parsuje odpowiedź agenta i sprawdza ją względem schematu wyjścia.
 *
 * @param text Tekst odpowiedzi agenta.
 * @param schema Schemat wyjścia, względem którego sprawdzana jest odpowiedź.
 * @returns Wynik pomyślny ze strukturą zgodną ze schematem albo błąd, gdy odpowiedź nie jest poprawnym
 * JSON-em bądź narusza schemat; przy błędzie powody naruszeń są dołączone do komunikatu.
 */
function enforceOutputSchema(text: string, schema: OutputSchema): Result<unknown, DanacoError> {
  const parsed = extractJson(text);
  if (parsed === undefined)
    return err(new DanacoError("workflow_output_not_json", "agent output is not valid JSON for the requested schema"));
  const issues = violations(parsed, schema.schema, schema.strict === true);
  if (issues.length > 0)
    return err(new DanacoError("workflow_output_schema_violation", "agent output violates the schema: " + issues.join("; ")));
  return ok(parsed);
}

export { DEFAULT_NODE_BUDGET, enforceOutputSchema, extractJson, validateOutputSchema };
export type { SchemaLimits };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
