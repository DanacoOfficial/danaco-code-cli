// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wynik hooka: treść, tekst błędów i kod wyjścia.

import type { HookMessages, HookOutput } from "./messages.ts";

/** Wynik uruchomienia hooka. */
interface HookRun {
  exitCode: number;
  output?: HookOutput;
  stderr?: string;
  variables?: Record<string, string | null>;
}

function passed(): HookRun {
  return { exitCode: 0 };
}

function answered(output: HookOutput): HookRun {
  return { exitCode: 0, output };
}

function pythonRepr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  const escaped = text
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t")
    .replaceAll(quote, "\\" + quote);
  return quote + escaped + quote;
}

/** Opisuje błąd jak `repr(wyjątek)` na serwerze. */
function errorRepr(error: unknown): string {
  if (error instanceof Error) return error.name + "(" + pythonRepr(error.message) + ")";
  return "Error(" + pythonRepr(String(error)) + ")";
}

/** Zwraca usterkę hooka: kod 0 i komunikat błędu. */
function failed(messages: HookMessages, key: string, error: unknown): HookRun {
  return { exitCode: 0, stderr: messages.notice(key, { error: errorRepr(error) }, false) };
}

export { passed, answered, failed, errorRepr, pythonRepr };
export type { HookRun };
