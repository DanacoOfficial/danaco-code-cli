// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import type { ClientResult, VmClient } from "./client.ts";
import { CLIENT_FLAGS, STUDIO_PROFILES } from "./names.ts";
import type { Operation, Pool } from "./names.ts";
import type { VmSettings } from "./settings.ts";

type Input = Record<string, unknown>;

/** Jedno wywołanie narzędzia puli: pula, operacja, wejście po walidacji schematu, klient i sesja maszyny. */
interface Call {
  pool: Pool;
  operation: Operation;
  tool: string;
  input: Input;
  context: ToolContext;
  settings: VmSettings;
  client: VmClient;
  vmSession: string;
}

const SESSION_VARIABLE = "DANACO_CODE_CLI_SESSION_ID";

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

function clientValue(value: string, name: string): string {
  if (value.trim() === "") throw invalid("Pole " + name + " nie może być puste.");
  if (value.startsWith("-")) throw invalid("Pole " + name + ": wartość nie może zaczynać się od „-”.");
  return value;
}

/** Ścieżka po stronie serwera po kontroli strażnicy: `read` dla źródła wysyłki, `write` dla celu zapisu. */
function serverPath(context: ToolContext, operation: "read" | "write", value: string, name: string): string {
  return context.guard.check(operation, clientValue(value, name), context.cwd);
}

/** Sesja maszyny: pole `vm_session`, a bez niego początek identyfikatora sesji Code CLI. */
function vmSessionOf(input: Input, context: ToolContext, settings: VmSettings): string {
  const given = textOf(input, "vm_session");
  if (given !== "") return clientValue(given, "vm_session");
  const session = (context.env[SESSION_VARIABLE] ?? "").trim() || context.session.id;
  return session.slice(0, settings.numbers.SESSION_CHARS);
}

/** Argumenty profilu sandboxa dla puli studia; pozostałe pule nie mają profilu w poleceniach. */
function studioProfile(call: Call): string[] {
  const profile = call.pool === "design-studio" ? textOf(call.input, "profile") : "";
  const value = STUDIO_PROFILES[profile];
  return value === undefined ? [] : [CLIENT_FLAGS.profile, value];
}

/** Profil sandboxa wywołania w puli studia, składnik klucza stanu maszyny; w pozostałych pulach pusty. */
function profileOf(call: Call): string {
  return call.pool === "design-studio" ? textOf(call.input, "profile") : "";
}

/** Wywołuje klienta dla puli i sesji wywołania; wiersze postępu trafiają do notatki zadania. */
function runClient(call: Call, operation: string[], timeoutS: number, onOutput?: (line: string) => void): Promise<ClientResult> {
  return call.client.run(call.context, {
    pool: call.pool,
    vmSession: call.vmSession,
    operation,
    timeoutS,
    onProgress: (text) => call.context.emit(text.slice(0, 200)),
    ...(onOutput === undefined ? {} : { onOutput }),
  });
}

export { SESSION_VARIABLE, invalid, textOf, flagOf, numberOf, listOf, clientValue, serverPath, vmSessionOf, studioProfile, profileOf, runClient };
export type { Call, Input };
