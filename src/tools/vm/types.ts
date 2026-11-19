// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typy podsystemu vm.

import type { EnvSource } from "../../config/index.ts";
import type { ToolContext } from "../tool.ts";
import type { VmSettings } from "./config.ts";
import type { Operation, Pool } from "./names.ts";
import type { Input } from "./arguments.ts";

/** Ustawienia i środowisko. */
interface VmRuntime {
  settings: VmSettings;
  env: EnvSource;
}

/** Wywołanie operacji puli. */
interface Call {
  pool: Pool;
  operation: Operation;
  input: Input;
  ctx: ToolContext;
  runtime: VmRuntime;
}

interface ClientResult {
  code: number;
  output: string;
}

interface ImageAttachment {
  mimeType: string;
  base64: string;
}

/** Wynik obsługi operacji. */
interface Outcome {
  text: string;
  failed: boolean;
  exitCode: number;
  screenshotPath?: string;
  image?: ImageAttachment;
  lines?: string[];
}

type Handler = (call: Call) => Promise<Outcome>;

export type { VmRuntime, Call, ClientResult, ImageAttachment, Outcome, Handler };
