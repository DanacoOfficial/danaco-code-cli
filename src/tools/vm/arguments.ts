// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Odczyt pól wejścia narzędzi vm i kontrola ścieżek serwera.

import type { EnvSource } from "../../config/index.ts";
import { ToolError } from "../tool.ts";
import { checkServerPath } from "./guard.ts";

/** Wejście narzędzia: dowolne pola. */
type Input = Record<string, unknown>;

function invalid(message: string, hint = ""): ToolError {
  return new ToolError("invalid_argument", message, hint);
}

/** Tekst: brak daje `""` (błąd, gdy wymagany); zły typ albo ponad `high` znaków to błąd. */
function textArg(input: Input, name: string, high: number, required = false): string {
  const value = input[name];
  if (value === undefined || value === null || value === "") {
    if (required) throw invalid("field " + name + " is required");
    return "";
  }
  if (typeof value !== "string") throw invalid("field " + name + " must be a string");
  if (value.length > high) throw invalid("field " + name + " may have at most " + high + " characters; got " + value.length);
  return value;
}

/** Liczba całkowita z zakresu `low`–`high` (także napis z cyframi); brak daje `fallback`. */
function intArg(input: Input, name: string, fallback: number | null, low: number, high: number): number | null {
  let value = name in input ? input[name] : fallback;
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) value = Number.parseInt(value.trim(), 10);
  if (typeof value === "boolean" || typeof value !== "number" || !Number.isInteger(value) || value < low || value > high) {
    throw invalid("field " + name + " must be an integer from " + low + " to " + high);
  }
  return value;
}

function boolArg(input: Input, name: string, fallback = false): boolean {
  const value = name in input ? input[name] : fallback;
  if (typeof value !== "boolean") throw invalid("field " + name + " must be true or false");
  return value;
}

/** Ścieżka przekazywana klientowi: niepusty napis niezaczynający się od `-`. */
function pathArg(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") throw invalid("field " + name + " must contain non-empty strings");
  if (value.startsWith("-")) throw invalid("field " + name + ": a path must not start with „-”");
  return value;
}

/** Ścieżka serwera: `pathArg` z kontrolą ścieżek chronionych; `operation` nie zmienia kontroli. */
function serverPath(value: unknown, name: string, operation: "read" | "write", env: EnvSource, cwd: string): string {
  const path = pathArg(value, name);
  return checkServerPath(path, name, env, cwd);
}

export { invalid, textArg, intArg, boolArg, pathArg, serverPath };
export type { Input };
