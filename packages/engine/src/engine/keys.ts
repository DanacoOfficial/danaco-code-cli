// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/keys.ts
// Responsibility:   moduł definiuje grupę zmiennych środowiskowych ENGINE oraz odczytuje je do znormalizowanej struktury sterującej pętlą rozmowy, obejmującej wybór modelu, limity tokenów i tur, prompt bazowy, katalog sesji, parametry wznawiania tur oraz parametry doręczania i kompakcji.
// Dependencies:     moduł korzysta z funkcji defineGroup i readGroup oraz z typu EnvSource modułu config.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineGroup, readGroup } from "@danaco-code-cli/config/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";

/**
 * Stała dotyczy: definicja grupy zmiennych środowiskowych ENGINE wraz z wartością domyślną każdej zmiennej.
 * Grupa obejmuje wybór modelu po stronie klienta, limity tokenów i tur, prompt bazowy, lokalizację
 * sesji, parametry wznawiania przerwanej tury oraz parametry dziennika żądań, doręczeń i kompakcji.
 */
const ENGINE = defineGroup("ENGINE", {
  // Skrót modelu po stronie klienta; przedrostek klienta mapuje interfejs danaco-code na nazwę własną. Adres
  // interfejsu pochodzi z modułu api/endpoint. Surowe nazwy modeli dostawcy nie występują w kodzie.
  MODEL: { kind: "string", fallback: "danaco-haiku-4-5" },
  MAX_TOKENS: { kind: "number", fallback: 8192 },
  MAX_TURNS: { kind: "number", fallback: 50 },
  SYSTEM_PROMPT: {
    kind: "string",
    fallback:
      "You are Danaco Agent, the coding agent of Danaco Code. Use the available tools to inspect and change " +
      "files and run commands. Answer concisely and report what you did.",
  },
  // Instrukcja obsługi narzędzi jest osobną funkcją silnika: flagi --system-prompt i --append-system-prompt
  // jej nie zmieniają, a silnik dokłada ją do każdego żądania za promptem systemowym.
  TOOL_PROMPT: {
    kind: "string",
    fallback:
      "Every built-in tool call returns at once with a work-N receipt and runs in the background; its result is " +
      "delivered into the conversation automatically, so never poll, wait or sleep for a result: continue with " +
      "other work or end the turn. A delivered result holds up to 1000 characters by default and the full result " +
      "is kept in a file in the session directory. The full schema and skill of a tool are delivered on its first call.",
  },
  SESSION_DIR: { kind: "optional" },
  SESSIONS_ROOT: { kind: "optional" },
  TRANSCRIPT_FILE: { kind: "string", fallback: "transcript.jsonl" },
  RESUME_PROMPT: { kind: "string", fallback: "Continue from where you left off." },
  RESUME_INTERRUPTED_TURN: { kind: "boolean", fallback: false },
  // Wartość ujemna albo nieliczbowa daje limit godzinny, dlatego zmienna jest czytana jako tekst.
  RESUME_INTERRUPTED_TURN_MAX_AGE_MS: { kind: "string", fallback: "0" },
  REWIND_REQUEST_MAX_AGE_MS: { kind: "number", fallback: 1800000 },
  // Pole dotyczy: dziennik żądań: zdarzenia tury (JSONL w katalogu sesji) do odtworzenia kosztu i przebiegu.
  JOURNAL_FILE: { kind: "string", fallback: "events.jsonl" },
  JOURNAL_BACKEND: { kind: "string", fallback: "jsonl" },
  TOOL_RESULT_MAX_CHARS: { kind: "number", fallback: 100000 },
  DELIVERY_BATCH_EVENTS: { kind: "number", fallback: 40 },
  DELIVERY_BATCH_CHARS: { kind: "number", fallback: 60000 },
  DELIVERY_QUEUE_EVENTS: { kind: "number", fallback: 400 },
  DELIVERY_WAKE_DELAY_MS: { kind: "number", fallback: 200 },
  COMPACT_MAX_TOKENS: { kind: "number", fallback: 16000 },
  // Pusta wartość oznacza treść główną promptu streszczenia z pierwowzoru.
  COMPACT_PROMPT: { kind: "string", fallback: "" },
});

/**
 * Typ dotyczy: znormalizowany zestaw ustawień pętli rozmowy odczytany z grupy ENGINE. Pola liczbowe są już
 * ograniczone do wartości dopuszczalnych, a pola opcjonalne przyjmują wartość undefined w razie
 * braku odpowiedniej zmiennej środowiskowej.
 */
interface EngineKeys {
  model: string;
  maxTokens: number;
  maxTurns: number;
  systemPrompt: string;
  toolPrompt: string;
  sessionDir: string | undefined;
  sessionsRoot: string | undefined;
  transcriptFile: string;
  resumePrompt: string;
  resumeInterruptedTurn: boolean;
  resumeInterruptedTurnMaxAgeMs: number;
  rewindRequestMaxAgeMs: number;
  journalFile: string;
  journalBackend: string;
  toolResultMaxChars: number;
  deliveryBatchEvents: number;
  deliveryBatchChars: number;
  deliveryQueueEvents: number;
  deliveryWakeDelayMs: number;
  compactMaxTokens: number;
  compactPrompt: string;
}

const DEFAULT_TRANSCRIPT_FILE = "transcript.jsonl";
const INTERRUPTED_TURN_FALLBACK_MS = 3600000;

/**
 * Zwraca podaną nazwę, gdy jest ona nazwą pliku bez segmentu katalogu oraz ma rozszerzenie `.jsonl`;
 * w przeciwnym razie zwraca domyślną nazwę pliku transkryptu.
 */
function transcriptFileName(value: string): string {
  return value.endsWith(".jsonl") && !value.includes("/") && value !== ".jsonl" ? value : DEFAULT_TRANSCRIPT_FILE;
}

/**
 * Interpretuje wartość wieku przerwanej tury: wartość `0` oznacza brak limitu, natomiast wartość
 * ujemna albo nieliczbowa daje domyślny limit godzinny.
 */
function interruptedTurnMaxAge(value: string): number {
  const parsed = Number(value.trim() === "" ? "0" : value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : INTERRUPTED_TURN_FALLBACK_MS;
}

/**
 * Odczytuje grupę ENGINE z podanego źródła środowiska i zwraca znormalizowaną strukturę ustawień.
 * Wartości liczbowe są przycinane do dopuszczalnych zakresów, nazwa pliku transkryptu jest
 * weryfikowana, a wiek przerwanej tury jest interpretowany zgodnie z regułą limitu godzinnego.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są wartości grupy ENGINE.
 * @returns Struktura EngineKeys z ustawieniami sterującymi pętlą rozmowy.
 */
function readEngineKeys(env: EnvSource): EngineKeys {
  const values = readGroup(ENGINE, env);
  return {
    model: values.MODEL,
    maxTokens: values.MAX_TOKENS,
    maxTurns: values.MAX_TURNS,
    systemPrompt: values.SYSTEM_PROMPT,
    toolPrompt: values.TOOL_PROMPT,
    sessionDir: values.SESSION_DIR,
    sessionsRoot: values.SESSIONS_ROOT,
    transcriptFile: transcriptFileName(values.TRANSCRIPT_FILE),
    resumePrompt: values.RESUME_PROMPT,
    resumeInterruptedTurn: values.RESUME_INTERRUPTED_TURN,
    resumeInterruptedTurnMaxAgeMs: interruptedTurnMaxAge(values.RESUME_INTERRUPTED_TURN_MAX_AGE_MS),
    rewindRequestMaxAgeMs: Math.max(0, Math.trunc(values.REWIND_REQUEST_MAX_AGE_MS)),
    journalFile: values.JOURNAL_FILE,
    journalBackend: values.JOURNAL_BACKEND,
    toolResultMaxChars: values.TOOL_RESULT_MAX_CHARS,
    deliveryBatchEvents: Math.max(1, values.DELIVERY_BATCH_EVENTS),
    deliveryBatchChars: Math.max(1000, values.DELIVERY_BATCH_CHARS),
    deliveryQueueEvents: Math.max(1, values.DELIVERY_QUEUE_EVENTS),
    deliveryWakeDelayMs: Math.max(0, values.DELIVERY_WAKE_DELAY_MS),
    compactMaxTokens: values.COMPACT_MAX_TOKENS,
    compactPrompt: values.COMPACT_PROMPT,
  };
}

export { ENGINE, readEngineKeys };
export type { EngineKeys };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
