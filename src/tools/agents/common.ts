// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wspólne elementy narzędzi podsystemu agentów.
// Odpowiedzialność: moduł dostarcza wspólne elementy narzędzi agentów: budowę środowiska wykonania
// z kontekstu wywołania, walidowany odczyt argumentów wejścia różnych typów, kontrolę uprawnień oraz
// wspólny schemat pola numeru agenta.
// Zależności: moduł korzysta z typu błędu i typów schematu narzędzia, z konfiguracji ustawień
// agentów, z typu źródła środowiska oraz z magazynu stanu i konta systemowego.

import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, JsonSchemaProperty, SideEffects, ToolContext } from "../tool.ts";
import { readAgentsSettings } from "./config.ts";
import type { AgentsSettings } from "./config.ts";
import type { EnvSource } from "../../config/index.ts";
import { AgentStore, systemAccount } from "./store.ts";

/** Środowisko wykonania narzędzi agentów: ustawienia podsystemu, magazyn stanu i źródło środowiska. */
interface AgentsRuntime {
  settings: AgentsSettings;
  store: AgentStore;
  env: EnvSource;
}

/**
 * Buduje środowisko wykonania narzędzi agentów na podstawie kontekstu wywołania: odczytuje
 * ustawienia podsystemu oraz tworzy magazyn stanu związany z sesją i kontem systemowym.
 *
 * @param context Kontekst wywołania narzędzia ze środowiskiem i sesją.
 * @returns Środowisko wykonania narzędzi agentów.
 */
function runtimeOf(context: ToolContext): AgentsRuntime {
  const settings = readAgentsSettings(context.env);
  return { settings, store: new AgentStore(settings, context.session.id, systemAccount(context.env)), env: context.env };
}

/**
 * Odczytuje argument tekstowy z wejścia, przycinając białe znaki i sprawdzając zakres długości. Dla
 * pola niewymaganego brak wartości daje napis pusty.
 *
 * @param input Obiekt wejścia narzędzia.
 * @param name Nazwa odczytywanego pola.
 * @param required Wartość logiczna wskazująca, czy pole jest wymagane.
 * @param low Minimalna dopuszczalna długość tekstu.
 * @param high Maksymalna dopuszczalna długość tekstu.
 * @returns Przycięty tekst albo napis pusty dla pola niewymaganego bez wartości.
 * @throws Błąd niepoprawnego argumentu, gdy pole wymagane jest nieobecne, nie jest tekstem albo długość wykracza poza zakres.
 */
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

/**
 * Odczytuje argument liczbowy z wejścia, sprawdzając typ, skończoność, warunek całkowitości i
 * zakres. Wartość domyślna równa wartości pustej czyni pole wymaganym.
 *
 * @param input Obiekt wejścia narzędzia.
 * @param name Nazwa odczytywanego pola.
 * @param fallback Wartość domyślna albo wartość pusta dla pola wymaganego.
 * @param low Minimalna dopuszczalna wartość.
 * @param high Maksymalna dopuszczalna wartość.
 * @param integer Wartość logiczna wymagająca liczby całkowitej; domyślnie prawda.
 * @returns Zweryfikowana wartość liczbowa.
 * @throws Błąd niepoprawnego argumentu, gdy pole wymagane jest nieobecne, nie jest liczbą właściwego typu albo wykracza poza zakres.
 */
function numberArgument(input: Record<string, unknown>, name: string, fallback: number | null, low: number, high: number, integer = true): number {
  const value = input[name] ?? fallback;
  if (value === null || value === undefined) throw new ToolError("invalid_argument", "Field " + name + " is required.");
  if (typeof value !== "number" || !Number.isFinite(value) || (integer && !Number.isInteger(value)))
    throw new ToolError("invalid_argument", "Field " + name + " must be " + (integer ? "an integer" : "a number") + " from " + String(low) + " to " + String(high) + ".");
  if (value < low || value > high)
    throw new ToolError("invalid_argument", "Field " + name + " must be within " + String(low) + " to " + String(high) + "; got " + String(value) + ".");
  return value;
}

/**
 * Odczytuje argument wyboru z wejścia, dopuszczając jedynie wartości z podanej listy. Brak wartości
 * oraz napis pusty dają wartość domyślną.
 *
 * @param input Obiekt wejścia narzędzia.
 * @param name Nazwa odczytywanego pola.
 * @param allowed Lista dopuszczalnych wartości.
 * @param fallback Wartość domyślna zwracana przy braku wartości.
 * @returns Wybrana wartość z listy albo wartość domyślna.
 * @throws Błąd niepoprawnego argumentu, gdy wartość nie należy do listy dopuszczalnych.
 */
function choiceArgument(input: Record<string, unknown>, name: string, allowed: readonly string[], fallback: string): string {
  const value = input[name];
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !allowed.includes(value))
    throw new ToolError("invalid_argument", "Field " + name + " accepts only: " + allowed.join(", ") + "; got " + JSON.stringify(value) + ".");
  return value;
}

/**
 * Odczytuje argument logiczny z wejścia. Brak wartości daje wartość domyślną, która może być
 * wartością pustą.
 *
 * @param input Obiekt wejścia narzędzia.
 * @param name Nazwa odczytywanego pola.
 * @param fallback Wartość domyślna zwracana przy braku wartości.
 * @returns Wartość logiczna albo wartość domyślna przy braku wartości.
 * @throws Błąd niepoprawnego argumentu, gdy wartość obecna nie jest wartością logiczną.
 */
function booleanArgument(input: Record<string, unknown>, name: string, fallback: boolean | null): boolean | null {
  const value = input[name];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new ToolError("invalid_argument", "Field " + name + " must be true or false.");
  return value;
}

/**
 * Odczytuje numer agenta z pola numeru, wymagając liczby całkowitej z zakresu od jednego do górnego
 * limitu numeru z ustawień.
 *
 * @param input Obiekt wejścia narzędzia.
 * @param settings Ustawienia podsystemu agentów z górnym limitem numeru.
 * @returns Numer agenta.
 * @throws Błąd niepoprawnego argumentu, gdy numer jest nieobecny albo wykracza poza dopuszczalny zakres.
 */
function agentNumber(input: Record<string, unknown>, settings: AgentsSettings): number {
  return numberArgument(input, "number", null, 1, settings.NUMBER_MAX);
}

/**
 * Odpytuje bramkę uprawnień o zgodę na użycie narzędzia. Odmowa zgody albo wymaganie
 * potwierdzenia operatora kończy się błędem uprawnienia.
 *
 * @param context Kontekst wywołania narzędzia z bramką uprawnień.
 * @param tool Nazwa narzędzia, dla którego sprawdzane jest uprawnienie.
 * @param sideEffects Rodzaj efektów ubocznych narzędzia.
 * @param input Obiekt wejścia narzędzia.
 * @param target Opcjonalny cel operacji przekazywany do bramki uprawnień.
 * @returns Obietnica rozwiązywana po uzyskaniu zgody.
 * @throws Błąd uprawnienia, gdy bramka odmówi zgody albo wymaga potwierdzenia operatora.
 */
async function requirePermission(context: ToolContext, tool: string, sideEffects: SideEffects, input: Record<string, unknown>, target?: string): Promise<void> {
  const decision = await context.permission(target === undefined ? { tool, sideEffects, input } : { tool, sideEffects, input, target });
  if (decision.behavior === "allow") return;
  const reason = decision.reason ?? (decision.behavior === "ask" ? "operator confirmation is required" : "denied by permission gate");
  throw new ToolError("permission", "Tool " + tool + " was not permitted: " + reason + ".", "Ask the operator to allow " + tool + " and call it again.");
}

/** Wspólny schemat pola numeru agenta wykorzystywany przez narzędzia AgentResult, AgentSend i AgentStop. */
const NUMBER_PROPERTY: JsonSchemaProperty = {
  type: "integer",
  minimum: 1,
  description: "Agent number in this session from the start result or the list. Default: none (required).",
  examples: [3],
};

/**
 * Buduje płaski schemat wejścia typu obiekt z listą pól wymaganych i zakazem pól nieznanych.
 *
 * @param properties Mapa właściwości schematu.
 * @param required Lista nazw pól wymaganych; domyślnie lista pusta.
 * @returns Schemat wejścia typu obiekt bez pól dodatkowych.
 */
function flatSchema(properties: Record<string, JsonSchemaProperty>, required: string[] = []): JsonSchemaObject {
  return { type: "object", properties, required, additionalProperties: false };
}

export { NUMBER_PROPERTY, agentNumber, booleanArgument, choiceArgument, flatSchema, numberArgument, requirePermission, runtimeOf, textArgument };
export type { AgentsRuntime };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
