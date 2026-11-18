// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wspólny narzędzi agentów. Odpowiada za ustawienia, magazyn i środowisko z kontekstu,
// odczyty argumentów, bramkę uprawnień oraz wspólny schemat pola `number`.

import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, JsonSchemaProperty, SideEffects, ToolContext } from "../tool.ts";
import { readAgentsSettings } from "./config.ts";
import type { AgentsSettings } from "./config.ts";
import type { EnvSource } from "../../config/index.ts";
import { AgentStore, systemAccount } from "./store.ts";

// --- Ustawienia i magazyn z kontekstu ---
/** Ustawienia, magazyn i środowisko wywołania. */
interface AgentsRuntime {
  settings: AgentsSettings;
  store: AgentStore;
  env: EnvSource;
}

/** Buduje ustawienia i magazyn ze środowiska kontekstu. */
function runtimeOf(context: ToolContext): AgentsRuntime {
  const settings = readAgentsSettings(context.env);
  return { settings, store: new AgentStore(settings, context.session.id, systemAccount(context.env)), env: context.env };
}

// --- Argumenty ---
/** Tekst po przycięciu; pusty dozwolony dla pola niewymaganego. */
function textArgument(input: Record<string, unknown>, name: string, required: boolean, low: number, high: number): string {
  const value = input[name];
  if (value === undefined || value === null || (typeof value === "string" && value.trim().length === 0 && !required)) {
    if (required) throw new ToolError("invalid_argument", "Field " + name + " is required.", "Provide " + name + " with " + String(low) + " to " + String(high) + " characters.");
    return "";
  }
  if (typeof value !== "string") throw new ToolError("invalid_argument", "Field " + name + " must be a string.");
  const trimmed = value.trim();
  if (trimmed.length < low || trimmed.length > high)
    throw new ToolError("invalid_argument", "Field " + name + " must have from " + String(low) + " to " + String(high) + " characters; got " + String(trimmed.length) + ".");
  return trimmed;
}

/** Liczba z zakresu; domyślna `null` czyni pole wymaganym. */
function numberArgument(input: Record<string, unknown>, name: string, fallback: number | null, low: number, high: number, integer = true): number {
  const value = input[name] ?? fallback;
  if (value === null || value === undefined) throw new ToolError("invalid_argument", "Field " + name + " is required.");
  if (typeof value !== "number" || !Number.isFinite(value) || (integer && !Number.isInteger(value)))
    throw new ToolError("invalid_argument", "Field " + name + " must be " + (integer ? "an integer" : "a number") + " from " + String(low) + " to " + String(high) + ".");
  if (value < low || value > high)
    throw new ToolError("invalid_argument", "Field " + name + " must be within " + String(low) + " to " + String(high) + "; got " + String(value) + ".");
  return value;
}

/** Wartość z listy; brak i pusty napis dają wartość domyślną. */
function choiceArgument(input: Record<string, unknown>, name: string, allowed: readonly string[], fallback: string): string {
  const value = input[name];
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !allowed.includes(value))
    throw new ToolError("invalid_argument", "Field " + name + " accepts only: " + allowed.join(", ") + "; got " + JSON.stringify(value) + ".");
  return value;
}

/** Wartość logiczna; brak daje `fallback` (także `null`). */
function booleanArgument(input: Record<string, unknown>, name: string, fallback: boolean | null): boolean | null {
  const value = input[name];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new ToolError("invalid_argument", "Field " + name + " must be true or false.");
  return value;
}

/** Numer agenta z pola `number` (1–NUMBER_MAX). */
function agentNumber(input: Record<string, unknown>, settings: AgentsSettings): number {
  return numberArgument(input, "number", null, 1, settings.NUMBER_MAX);
}

// --- Uprawnienia ---
/** Pyta bramkę uprawnień; brak zgody daje błąd `permission`. */
async function requirePermission(context: ToolContext, tool: string, sideEffects: SideEffects, input: Record<string, unknown>, target?: string): Promise<void> {
  const decision = await context.permission(target === undefined ? { tool, sideEffects, input } : { tool, sideEffects, input, target });
  if (decision.behavior === "allow") return;
  const reason = decision.reason ?? (decision.behavior === "ask" ? "operator confirmation is required" : "denied by permission gate");
  throw new ToolError("permission", "Tool " + tool + " was not permitted: " + reason + ".", "Ask the operator to allow " + tool + " and call it again.");
}

// --- Schematy ---
/** Pole `number` wspólne dla AgentResult, AgentSend i AgentStop. */
const NUMBER_PROPERTY: JsonSchemaProperty = {
  type: "integer",
  minimum: 1,
  description: "Agent number in this session from the start result or the list. Default: none (required).",
  examples: [3],
};

/** Płaski schemat wejścia z `required` i zakazem pól nieznanych. */
function flatSchema(properties: Record<string, JsonSchemaProperty>, required: string[] = []): JsonSchemaObject {
  return { type: "object", properties, required, additionalProperties: false };
}

export { NUMBER_PROPERTY, agentNumber, booleanArgument, choiceArgument, flatSchema, numberArgument, requirePermission, runtimeOf, textArgument };
export type { AgentsRuntime };
