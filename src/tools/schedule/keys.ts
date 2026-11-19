// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Klucze konfiguracji podsystemu harmonogramu: grupa SCHEDULE (granice terminu i długości tekstu).

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";

const SCHEDULE = defineGroup("SCHEDULE", {
  MAX_AHEAD_S: { kind: "number", fallback: 604800 },
  MIN_AHEAD_S: { kind: "number", fallback: 1 },
  PROMPT_MAX: { kind: "number", fallback: 4000 },
  REASON_MAX: { kind: "number", fallback: 2000 },
  EVENT_MAX: { kind: "number", fallback: 200 },
});

interface ScheduleConfig {
  readonly minAheadS: number;
  readonly maxAheadS: number;
  readonly promptMax: number;
  readonly reasonMax: number;
  readonly eventMax: number;
}

function resolveScheduleConfig(env: EnvSource): ScheduleConfig {
  const values = readGroup(SCHEDULE, env);
  const minAheadS = Math.max(1, Math.floor(values.MIN_AHEAD_S));
  const maxAheadS = Math.max(minAheadS, Math.floor(values.MAX_AHEAD_S));
  return {
    minAheadS,
    maxAheadS,
    promptMax: Math.max(1, Math.floor(values.PROMPT_MAX)),
    reasonMax: Math.max(1, Math.floor(values.REASON_MAX)),
    eventMax: Math.max(1, Math.floor(values.EVENT_MAX)),
  };
}

export { SCHEDULE, resolveScheduleConfig };
export type { ScheduleConfig };
