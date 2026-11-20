// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import type { VmBackends, VmForm, VmResult } from "./backend.ts";
import type { FormChoice } from "./forms.ts";
import type { Operation, Pool } from "./names.ts";
import type { VmOperation, VmRequest } from "./requests.ts";
import type { VmSettings } from "./settings.ts";

type Input = Record<string, unknown>;

/** Wywołanie narzędzia puli przed wyborem formy: pula, operacja, wejście po walidacji schematu, backendy i sesja maszyny. */
interface CallBase {
  pool: Pool;
  operation: Operation;
  tool: string;
  input: Input;
  context: ToolContext;
  settings: VmSettings;
  vmSession: string;
  backends: VmBackends;
}

interface Call extends CallBase {
  form: VmForm;
  choice: FormChoice;
}

const SESSION_VARIABLE = "DANACO_CODE_CLI_SESSION_ID";
const NOTE_CHARS = 200;

function invalid(message: string, hint = ""): ToolError {
  return new ToolError("invalid_argument", message, hint);
}

function textOf(input: Input, name: string): string {
  const value = input[name];
  return typeof value === "string" ? value : "";
}

function flagOf(input: Input, name: string, fallback = false): boolean {
  const value = input[name];
  return typeof value === "boolean" ? value : fallback;
}

function numberOf(input: Input, name: string): number | null {
  const value = input[name];
  return typeof value === "number" ? value : null;
}

function listOf(input: Input, name: string): string[] {
  const value = input[name];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** Wartość pola przekazywana maszynie: niepusta i bez wiodącego „-”, które w maszynie czytano by jako opcję. */
function requestValue(value: string, name: string): string {
  if (value.trim() === "") throw invalid("Pole " + name + " nie może być puste.");
  if (value.startsWith("-")) throw invalid("Pole " + name + ": wartość nie może zaczynać się od „-”.");
  return value;
}

/** Ścieżka hosta Code CLI po kontroli strażnicy: `read` dla źródła wysyłki, `write` dla celu zapisu. */
function serverPath(context: ToolContext, operation: "read" | "write", value: string, name: string): string {
  return context.guard.check(operation, requestValue(value, name), context.cwd);
}

/** Sesja maszyny: pole `vm_session`, a bez niego początek identyfikatora sesji Code CLI. */
function vmSessionOf(input: Input, context: ToolContext, settings: VmSettings): string {
  const given = textOf(input, "vm_session");
  if (given !== "") return requestValue(given, "vm_session");
  const session = (context.env[SESSION_VARIABLE] ?? "").trim() || context.session.id;
  return session.slice(0, settings.numbers.SESSION_CHARS);
}

/** Profil sandboxa wywołania w puli studia, składnik klucza stanu maszyny; w pozostałych pulach pusty. */
function profileOf(call: Pick<CallBase, "pool" | "input">): string {
  return call.pool === "design-studio" ? textOf(call.input, "profile") : "";
}

function requestOf(call: Call, operation: VmOperation, timeoutS: number): VmRequest {
  return { environment: call.pool, vmSession: call.vmSession, profile: profileOf(call), timeoutS, operation };
}

/** Przekazuje żądanie backendowi formy wywołania; komunikaty postępu trafiają do notatki zadania. */
function dispatch(call: Call, operation: VmOperation, timeoutS: number, onOutput?: (line: string) => void): Promise<VmResult> {
  return call.backends[call.form].execute({
    request: requestOf(call, operation, timeoutS),
    context: call.context,
    settings: call.settings,
    progress: (text) => call.context.emit(text.slice(0, NOTE_CHARS)),
    ...(onOutput === undefined ? {} : { output: onOutput }),
  });
}

export { SESSION_VARIABLE, NOTE_CHARS, invalid, textOf, flagOf, numberOf, listOf, requestValue, serverPath, vmSessionOf, profileOf, requestOf, dispatch };
export type { CallBase, Call, Input };
