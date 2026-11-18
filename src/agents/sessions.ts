// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rodzajów sesji i schematów identyfikatorów. Odpowiada za rozpoznanie typu bytu sesyjnego po
// identyfikatorze oraz za wykrycie rodzaju bieżącej sesji przez grupę DANACO_SESSION.

import { readSessionConfig } from "./keys.ts";
import type { EnvSource } from "../config/index.ts";

// --- Rodzaje sesji ---
/** Rodzaj sesji: interaktywna, w tle, mostek, zadanie, agent zagnieżdżony lub sąsiedni tor. */
type SessionKind = "interactive" | "bg" | "bridge" | "job" | "nested" | "neighbor";

// --- Schematy identyfikatorów ---
/** Para schematu identyfikatora: nazwa rodzaju i wzorzec dopasowania. */
interface IdPattern {
  kind: string;
  pattern: RegExp;
}

/** Wzorce identyfikatorów bytów sesyjnych rozpoznawanych przez silnik. */
const ID_PATTERNS: IdPattern[] = [
  { kind: "agent", pattern: /^agent-a[0-9a-f]{16}$/ },
  { kind: "agent", pattern: /^agent-a[0-9a-f]{7}$/ },
  { kind: "workflow", pattern: /^wf_[0-9a-f]{8}-[0-9a-f]{3}-\d+$/ },
  { kind: "workflow", pattern: /^wf-\d+$/ },
  { kind: "bridge", pattern: /^bridge-[A-Za-z0-9_]+(-[A-Za-z0-9_]+)*$/ },
  { kind: "job", pattern: /^job-[a-zA-Z0-9._-]{1,55}-[0-9a-f]{8}$/ },
  { kind: "bg", pattern: /^bg-[a-zA-Z0-9._-]{1,55}-[0-9a-f]{8}$/ },
];

/** Rozpoznaje rodzaj bytu po identyfikatorze; zwraca nazwę schematu albo undefined. */
function classifyId(id: string): string | undefined {
  for (const entry of ID_PATTERNS) if (entry.pattern.test(id)) return entry.kind;
  return undefined;
}

/** Zwraca, czy identyfikator pasuje do któregokolwiek znanego schematu. */
function isKnownId(id: string): boolean {
  return classifyId(id) !== undefined;
}

// --- Wykrycie rodzaju sesji ---
/** Wykrywa rodzaj bieżącej sesji z grupy DANACO_SESSION; nieznaną wartość daje interaktywną. */
function detectSessionKind(env?: EnvSource): SessionKind {
  const kind = readSessionConfig(env).KIND.trim();
  const known = ["bg", "bridge", "job", "nested", "neighbor"];
  return known.includes(kind) ? (kind as SessionKind) : "interactive";
}

export { ID_PATTERNS, classifyId, isKnownId, detectSessionKind };
export type { SessionKind, IdPattern };
