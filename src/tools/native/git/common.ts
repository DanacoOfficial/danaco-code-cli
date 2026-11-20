// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ALARM_MARK } from "../safety/index.ts";
import type { JsonSchemaProperty, ToolResult } from "../core/index.ts";

type Input = Record<string, unknown>;

const REPO: Record<string, JsonSchemaProperty> = {
  repo: { type: "string", minLength: 1, description: "Katalog w repozytorium git (także podkatalog). Domyślnie katalog roboczy." },
};

const COMMON: Record<string, JsonSchemaProperty> = {
  verbosity: { type: "string", enum: ["quiet", "normal", "verbose"], description: "Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal." },
  format: { type: "string", enum: ["text", "json"], description: "Postać wyniku: text albo json (dane strukturalne). Domyślnie text." },
  fields: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 30, description: "Nazwy pól danych do zwrócenia; podanie pól daje wynik json zawężony do nich. Domyślnie brak (wynik według format)." },
};

const PATHS: Record<string, JsonSchemaProperty> = {
  paths: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 200, description: "Ścieżki zawężające wynik (względem repozytorium albo bezwzględne). Domyślnie całe repozytorium." },
};

const INTENDED: Record<string, JsonSchemaProperty> = {
  intended: { type: "array", items: { type: "string" }, maxItems: 500, description: "Elementy z alarmu potwierdzone jako zamierzone. Domyślnie brak." },
};

const PLAN: Record<string, JsonSchemaProperty> = {
  plan_id: { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu; wykonuje zaplanowaną operację. Domyślnie brak (podgląd)." },
};

function text(input: Input, name: string): string {
  const value = input[name];
  return typeof value === "string" ? value.trim() : "";
}

function flag(input: Input, name: string, fallback = false): boolean {
  const value = input[name];
  return typeof value === "boolean" ? value : fallback;
}

function integer(input: Input, name: string, fallback: number): number {
  const value = input[name];
  return typeof value === "number" && Number.isInteger(value) ? value : fallback;
}

function list(input: Input, name: string): string[] {
  const value = input[name];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}

function isVerbose(input: Input): boolean {
  return input["verbosity"] === "verbose";
}

function isQuiet(input: Input): boolean {
  return input["verbosity"] === "quiet";
}

function pick(data: Record<string, unknown>, fields: string[]): Record<string, unknown> {
  if (fields.length === 0) return data;
  return Object.fromEntries(Object.entries(data).filter(([key]) => fields.includes(key)));
}

/** Składa wynik narzędzia: tekst zwięzły albo JSON danych strukturalnych; parametr `fields` zawęża dane i sam wybiera postać JSON. */
function finish(input: Input, body: string, data: Record<string, unknown>, isError = false): ToolResult {
  const fields = list(input, "fields");
  const shown = input["format"] === "json" || fields.length > 0 ? JSON.stringify(pick(data, fields)) : body;
  return isError ? { text: shown, data, isError: true } : { text: shown, data };
}

/** Blok alarmu wstrzymującego operację; zaczyna się znacznikiem wspólnym warstwy bezpieczeństwa. */
function alarm(title: string, lines: string[], instruction: string): string {
  return [ALARM_MARK + ": " + title + " !!!", ...lines, instruction, "!!!"].join("\n");
}

/** Skraca wykaz do limitu i dopisuje liczbę pominiętych pozycji. */
function capped(items: string[], limit: number): string[] {
  return items.length <= limit ? items : [...items.slice(0, limit), "… +" + String(items.length - limit)];
}

function signed(added: number, removed: number): string {
  return "+" + String(added) + " -" + String(removed);
}

export { REPO, COMMON, PATHS, INTENDED, PLAN, text, flag, integer, list, isVerbose, isQuiet, finish, alarm, capped, signed };
export type { Input };
