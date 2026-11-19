// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { EnvSource } from "../../core/index.ts";

const PREFIX = "DANACO_TOOLS_AGENTS_DEBUG_";

/** Ustawienia Operatora; agent nie ma parametru, który je zmienia. */
interface DebugSettings {
  pageLines: number;
  pageChars: number;
  contextChars: number;
  maxParallel: number;
  stallNotice: number;
}

const DEFAULTS: DebugSettings = { pageLines: 2000, pageChars: 200_000, contextChars: 600_000, maxParallel: 4, stallNotice: 10 };

const MINIMUM: DebugSettings = { pageLines: 1, pageChars: 200, contextChars: 2000, maxParallel: 1, stallNotice: 1 };

const NAMES: Readonly<Record<keyof DebugSettings, string>> = { pageLines: "PAGE_LINES", pageChars: "PAGE_CHARS", contextChars: "CONTEXT_CHARS", maxParallel: "MAX_PARALLEL", stallNotice: "STALL_NOTICE" };

function readNumber(env: EnvSource, key: keyof DebugSettings): number {
  const raw = env[PREFIX + NAMES[key]];
  const value = raw === undefined ? Number.NaN : Number(raw);
  return Number.isInteger(value) && value >= MINIMUM[key] ? value : DEFAULTS[key];
}

function readSettings(env: EnvSource): DebugSettings {
  return {
    pageLines: readNumber(env, "pageLines"),
    pageChars: readNumber(env, "pageChars"),
    contextChars: readNumber(env, "contextChars"),
    maxParallel: readNumber(env, "maxParallel"),
    stallNotice: readNumber(env, "stallNotice"),
  };
}

export { readSettings, DEFAULTS };
export type { DebugSettings };
