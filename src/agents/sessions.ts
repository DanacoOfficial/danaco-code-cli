// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rodzaje sesji i schematy ich identyfikatorów. Rodzaj sesji ustalamy po kształcie identyfikatora,
// a rodzaj bieżącej sesji odczytujemy z grupy zmiennych DANACO_SESSION.

import { readSessionConfig } from "./keys.ts";
import type { EnvSource } from "../config/index.ts";

type SessionKind = "interactive" | "bg" | "bridge" | "job" | "nested" | "neighbor";

interface IdPattern {
  kind: string;
  pattern: RegExp;
}

const ID_PATTERNS: IdPattern[] = [
  { kind: "agent", pattern: /^agent-a[0-9a-f]{16}$/ },
  { kind: "agent", pattern: /^agent-a[0-9a-f]{7}$/ },
  { kind: "workflow", pattern: /^wf_[0-9a-f]{8}-[0-9a-f]{3}-\d+$/ },
  { kind: "workflow", pattern: /^wf-\d+$/ },
  { kind: "bridge", pattern: /^bridge-[A-Za-z0-9_]+(-[A-Za-z0-9_]+)*$/ },
  { kind: "job", pattern: /^job-[a-zA-Z0-9._-]{1,55}-[0-9a-f]{8}$/ },
  { kind: "bg", pattern: /^bg-[a-zA-Z0-9._-]{1,55}-[0-9a-f]{8}$/ },
];

function classifyId(id: string): string | undefined {
  for (const entry of ID_PATTERNS) if (entry.pattern.test(id)) return entry.kind;
  return undefined;
}

function isKnownId(id: string): boolean {
  return classifyId(id) !== undefined;
}

/** Nieznana wartość w grupie DANACO_SESSION oznacza sesję interaktywną. */
function detectSessionKind(env?: EnvSource): SessionKind {
  const kind = readSessionConfig(env).KIND.trim();
  const known = ["bg", "bridge", "job", "nested", "neighbor"];
  return known.includes(kind) ? (kind as SessionKind) : "interactive";
}

export { ID_PATTERNS, classifyId, isKnownId, detectSessionKind };
export type { SessionKind, IdPattern };
