// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Limity transportu MCP z grupy PROGRAMS: czas połączenia, limit czasu wywołania i górny rozmiar wyniku z liczby tokenów.

import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { PROGRAMS } from "./keys.ts";
import { readProgramsMcp } from "./mcp-keys.ts";
import { coreSettings } from "../tools/core/settings.ts";
import type { TransportLimits } from "./transport-types.ts";

const MIN_OUTPUT_BYTES = 1;
const DEFAULT_CALL_TIMEOUT_MS = 60000;

function outputTokens(env: EnvSource): number {
  const mcp = readProgramsMcp(env).MAX_OUTPUT_TOKENS;
  if (Number.isFinite(mcp) && mcp > 0) return Math.trunc(mcp);
  const core = coreSettings(env).OUTPUT_TOKENS;
  return Number.isFinite(core) && core > 0 ? Math.trunc(core) : MIN_OUTPUT_BYTES;
}

function maxOutputBytes(env: EnvSource): number {
  const tokens = outputTokens(env);
  const perToken = coreSettings(env).CHARS_PER_TOKEN;
  const factor = Number.isFinite(perToken) && perToken > 0 ? perToken : 1;
  return Math.max(MIN_OUTPUT_BYTES, Math.trunc(tokens * factor));
}

function nonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

function positiveOr(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : fallback;
}

function buildTransportLimits(env: EnvSource): TransportLimits {
  const base = readGroup(PROGRAMS, env);
  return {
    connectTimeoutMs: nonNegative(base.CONNECT_TIMEOUT_MS),
    callTimeoutMs: positiveOr(base.CALL_TIMEOUT_MS, DEFAULT_CALL_TIMEOUT_MS),
    maxOutputBytes: maxOutputBytes(env),
  };
}

export { buildTransportLimits, maxOutputBytes, outputTokens };
