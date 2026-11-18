// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów podsystemu vm. Odpowiada za kształt środowiska wykonania narzędzi pul, jednego
// wywołania operacji oraz wyniku obsługi operacji przekazywanego fabryce narzędzi.

import type { EnvSource } from "../../config/index.ts";
import type { ToolContext } from "../tool.ts";
import type { VmSettings } from "./config.ts";
import type { Operation, Pool } from "./names.ts";
import type { Input } from "./arguments.ts";

// --- Środowisko wykonania i wywołanie ---
/** Środowisko podsystemu: ustawienia grupy TOOLS_VM i źródło zmiennych środowiska procesu. */
interface VmRuntime {
  settings: VmSettings;
  env: EnvSource;
}

/** Jedno wywołanie operacji puli: pula, operacja, wejście, kontekst narzędzia i środowisko. */
interface Call {
  pool: Pool;
  operation: Operation;
  input: Input;
  ctx: ToolContext;
  runtime: VmRuntime;
}

// --- Wynik klienta i obsługi operacji ---
/** Wynik polecenia klienta danaco-vm: kod wyjścia i połączone stdout ze stderr. */
interface ClientResult {
  code: number;
  output: string;
}

/** Obraz zrzutu ekranu dołączany do wyniku, gdy mieści się w limicie bajtów. */
interface ImageAttachment {
  mimeType: string;
  base64: string;
}

/**
 * Wynik obsługi operacji: tekst dla modelu, znacznik błędu, kod wyjścia klienta oraz opcjonalnie
 * ścieżka zrzutu i obraz (screenshot) albo wiersze dziennika (logcat).
 */
interface Outcome {
  text: string;
  failed: boolean;
  exitCode: number;
  screenshotPath?: string;
  image?: ImageAttachment;
  lines?: string[];
}

/** Obsługa jednej operacji puli. */
type Handler = (call: Call) => Promise<Outcome>;

export type { VmRuntime, Call, ClientResult, ImageAttachment, Outcome, Handler };
