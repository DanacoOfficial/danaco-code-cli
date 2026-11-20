// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Odcisk ostatniego żądania toru w katalogu sesji, baza diagnozy chybień po wznowieniu (§7.6).

import { readFileSync, writeFileSync } from "node:fs";
import type { Ttl } from "./keys.ts";
import type { RequestFingerprint } from "./miss-diagnosis.ts";

interface LaneState {
  print: RequestFingerprint;
  read: number;
  at: number;
  ttl: Ttl;
}

const BASELINE_FILE = "cache-baseline.json";

function isLaneState(value: unknown): value is LaneState {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<LaneState>;
  const print = row.print as Partial<RequestFingerprint> | undefined;
  return (
    typeof row.read === "number" &&
    typeof row.at === "number" &&
    (row.ttl === "5m" || row.ttl === "1h") &&
    typeof print?.systemHash === "string" &&
    typeof print.toolsHash === "string" &&
    Array.isArray(print.messageHashes) &&
    Array.isArray(print.toolNames)
  );
}

/** Wpis w innym kształcie jest pomijany. */
function readBaseline(path: string): Map<string, LaneState> {
  const lanes = new Map<string, LaneState>();
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return lanes;
    for (const [lane, state] of Object.entries(parsed as Record<string, unknown>)) if (isLaneState(state)) lanes.set(lane, state);
  } catch {
    return lanes;
  }
  return lanes;
}

/** Błąd zapisu nie przerywa żądania. */
function writeBaseline(path: string, lanes: ReadonlyMap<string, LaneState>): boolean {
  try {
    writeFileSync(path, JSON.stringify(Object.fromEntries(lanes)), { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

export { BASELINE_FILE, readBaseline, writeBaseline };
export type { LaneState };
