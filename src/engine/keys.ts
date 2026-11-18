// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień silnika. Odpowiada za zmienne grupy ENGINE sterujące pętlą rozmowy: model,
// limit tokenów odpowiedzi, limit tur, prompt bazowy, katalog sesji i próg kompaktacji kontekstu.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

// --- Grupa ENGINE ---
/** Zmienne pętli rozmowy; zmienna główna grupy to `DANACO_CODE_CLI_ENGINE`. */
const ENGINE = defineGroup("ENGINE", {
  MODEL: { kind: "string", fallback: "claude-haiku-4-5" },
  MAX_TOKENS: { kind: "number", fallback: 8192 },
  MAX_TURNS: { kind: "number", fallback: 50 },
  SYSTEM_PROMPT: {
    kind: "string",
    fallback:
      "You are Danaco Agent, the coding agent of Danaco Code. Use the available tools to inspect and change " +
      "files and run commands. Answer concisely and report what you did.",
  },
  SESSION_DIR: { kind: "optional" },
  SESSIONS_ROOT: { kind: "optional" },
  TRANSCRIPT_FILE: { kind: "string", fallback: "history.json" },
  TOOL_RESULT_MAX_CHARS: { kind: "number", fallback: 100000 },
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

/** Odczytane ustawienia pętli rozmowy. */
interface EngineKeys {
  model: string;
  maxTokens: number;
  maxTurns: number;
  systemPrompt: string;
  sessionDir: string | undefined;
  sessionsRoot: string | undefined;
  transcriptFile: string;
  toolResultMaxChars: number;
  autoCompactTokens: number;
  compactMaxTokens: number;
  compactPrompt: string;
}

/** Czyta ustawienia pętli z podanego środowiska. */
function readEngineKeys(env: EnvSource): EngineKeys {
  const values = readGroup(ENGINE, env);
  return {
    model: values.MODEL,
    maxTokens: values.MAX_TOKENS,
    maxTurns: values.MAX_TURNS,
    systemPrompt: values.SYSTEM_PROMPT,
    sessionDir: values.SESSION_DIR,
    sessionsRoot: values.SESSIONS_ROOT,
    transcriptFile: values.TRANSCRIPT_FILE,
    toolResultMaxChars: values.TOOL_RESULT_MAX_CHARS,
    autoCompactTokens: values.AUTO_COMPACT_TOKENS,
    compactMaxTokens: values.COMPACT_MAX_TOKENS,
    compactPrompt: values.COMPACT_PROMPT,
  };
}

export { ENGINE, readEngineKeys };
export type { EngineKeys };
