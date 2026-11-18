// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyniku uruchomienia hooka Danaco. Odpowiada za wspólną postać tego, co hook serwera oddaje
// procesowi: treść wypisaną na standardowe wyjście, tekst na wyjście błędów i kod wyjścia. Usterka
// hooka kończy się kodem 0 i komunikatem błędu, tak jak na serwerze.

import type { HookMessages, HookOutput } from "./messages.ts";

// --- Wynik uruchomienia ---
/** Wynik uruchomienia hooka: kod wyjścia, opcjonalna treść dla klienta i opcjonalny tekst błędu. */
interface HookRun {
  exitCode: number;
  output?: HookOutput;
  stderr?: string;
}

/** Zwraca wynik bez treści: hook nie ma nic do przekazania. */
function passed(): HookRun {
  return { exitCode: 0 };
}

/** Zwraca wynik z treścią dla klienta. */
function answered(output: HookOutput): HookRun {
  return { exitCode: 0, output };
}

// --- Opis błędu ---
/** Zapisuje napis jak `repr` Pythona: w apostrofach, a przy apostrofie w treści w cudzysłowie. */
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

/** Opisuje błąd w postaci `Nazwa('komunikat')`, odpowiadającej `repr(wyjątek)` na serwerze. */
function errorRepr(error: unknown): string {
  if (error instanceof Error) return error.name + "(" + pythonRepr(error.message) + ")";
  return "Error(" + pythonRepr(String(error)) + ")";
}

/** Zwraca wynik usterki hooka: kod 0 i komunikat błędu z katalogu komunikatów na wyjściu błędów. */
function failed(messages: HookMessages, key: string, error: unknown): HookRun {
  return { exitCode: 0, stderr: messages.notice(key, { error: errorRepr(error) }, false) };
}

export { passed, answered, failed, errorRepr, pythonRepr };
export type { HookRun };
