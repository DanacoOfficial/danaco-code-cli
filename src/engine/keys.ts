// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zmienne grupy ENGINE sterujące pętlą rozmowy (model, limity, prompt bazowy, katalog sesji).

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

const ENGINE = defineGroup("ENGINE", {
  // Skrót modelu po stronie klienta; bramę 127.0.0.1:18480 mapuje przedrostek klienta na dostawcę.
  // Surowe nazwy modeli dostawcy nie występują w kodzie.
  MODEL: { kind: "string", fallback: "danaco-haiku-4-5" },
  MAX_TOKENS: { kind: "number", fallback: 8192 },
  MAX_TURNS: { kind: "number", fallback: 50 },
  SYSTEM_PROMPT: {
    kind: "string",
    fallback:
      "You are Danaco Agent, the coding agent of Danaco Code. Use the available tools to inspect and change " +
      "files and run commands. Every built-in tool call returns at once with a work-N receipt and runs in the " +
      "background; its result is delivered into the conversation automatically, so never poll, wait or sleep " +
      "for a result: continue with other work or end the turn. A delivered result holds up to 1000 characters " +
      "by default and the full result is kept in a file in the session directory. The full schema and skill of " +
      "a tool are delivered on its first call. Answer concisely and report what you did.",
  },
  SESSION_DIR: { kind: "optional" },
  SESSIONS_ROOT: { kind: "optional" },
  TRANSCRIPT_FILE: { kind: "string", fallback: "transcript.jsonl" },
  RESUME_PROMPT: { kind: "string", fallback: "Continue from where you left off." },
  RESUME_INTERRUPTED_TURN: { kind: "boolean", fallback: false },
  // Wartość ujemna albo nieliczbowa daje limit godzinny, dlatego zmienna jest czytana jako tekst.
  RESUME_INTERRUPTED_TURN_MAX_AGE_MS: { kind: "string", fallback: "0" },
  REWIND_REQUEST_MAX_AGE_MS: { kind: "number", fallback: 1800000 },
  // Dziennik żądań: zdarzenia tury (JSONL w katalogu sesji) do odtworzenia kosztu i przebiegu.
  JOURNAL_FILE: { kind: "string", fallback: "events.jsonl" },
  JOURNAL_BACKEND: { kind: "string", fallback: "jsonl" },
  TOOL_RESULT_MAX_CHARS: { kind: "number", fallback: 100000 },
  DELIVERY_BATCH_EVENTS: { kind: "number", fallback: 40 },
  DELIVERY_BATCH_CHARS: { kind: "number", fallback: 60000 },
  DELIVERY_QUEUE_EVENTS: { kind: "number", fallback: 400 },
  DELIVERY_WAKE_DELAY_MS: { kind: "number", fallback: 200 },
  AUTO_COMPACT_TOKENS: { kind: "number", fallback: 750000 },
  COMPACT_MAX_TOKENS: { kind: "number", fallback: 16000 },
  COMPACT_PROMPT: {
    kind: "string",
    fallback:
      "Summarize the conversation so far for continuing the work in a fresh context. Keep the operator's goals " +
      "and instructions, decisions made, files read or changed with their paths, commands run and their results, " +
      "open problems and the exact next step. Write it as plain prose and lists, without inventing anything.",
  },
});

interface EngineKeys {
  model: string;
  maxTokens: number;
  maxTurns: number;
  systemPrompt: string;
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
  autoCompactTokens: number;
  compactMaxTokens: number;
  compactPrompt: string;
}

const DEFAULT_TRANSCRIPT_FILE = "transcript.jsonl";
const INTERRUPTED_TURN_FALLBACK_MS = 3600000;

/** Nazwa pliku bez katalogu z rozszerzeniem `.jsonl`; inna wartość daje nazwę domyślną. */
function transcriptFileName(value: string): string {
  return value.endsWith(".jsonl") && !value.includes("/") && value !== ".jsonl" ? value : DEFAULT_TRANSCRIPT_FILE;
}

/** `0` oznacza brak limitu; wartość ujemna albo nieliczbowa daje limit godzinny. */
function interruptedTurnMaxAge(value: string): number {
  const parsed = Number(value.trim() === "" ? "0" : value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : INTERRUPTED_TURN_FALLBACK_MS;
}

function readEngineKeys(env: EnvSource): EngineKeys {
  const values = readGroup(ENGINE, env);
  return {
    model: values.MODEL,
    maxTokens: values.MAX_TOKENS,
    maxTurns: values.MAX_TURNS,
    systemPrompt: values.SYSTEM_PROMPT,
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
    autoCompactTokens: values.AUTO_COMPACT_TOKENS,
    compactMaxTokens: values.COMPACT_MAX_TOKENS,
    compactPrompt: values.COMPACT_PROMPT,
  };
}

export { ENGINE, readEngineKeys };
export type { EngineKeys };
