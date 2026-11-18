// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień silnika. Odpowiada za zmienne grupy ENGINE sterujące pętlą rozmowy: model,
// limit tokenów odpowiedzi, limit tur, prompt bazowy i katalog sesji.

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
  TOOL_RESULT_MAX_CHARS: { kind: "number", fallback: 100000 },
});

/** Odczytane ustawienia pętli rozmowy. */
interface EngineKeys {
  model: string;
  maxTokens: number;
  maxTurns: number;
  systemPrompt: string;
  sessionDir: string | undefined;
  toolResultMaxChars: number;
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
    toolResultMaxChars: values.TOOL_RESULT_MAX_CHARS,
  };
}

export { ENGINE, readEngineKeys };
export type { EngineKeys };
