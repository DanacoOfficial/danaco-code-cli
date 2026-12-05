// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/sessions.ts
// Responsibility:   moduł rozpoznaje rodzaj sesji na podstawie kształtu identyfikatora oraz wartości konfiguracji sesji odczytanej z grupy zmiennych konfiguracyjnych DANACO_SESSION.
// Dependencies:     odczyt konfiguracji sesji z modułu agents/keys; typ EnvSource z modułu config.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readSessionConfig } from "./keys.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";

/** Rodzaj sesji agenta rozpoznany przez moduł, od sesji interaktywnej po sesję sąsiednią. */
type SessionKind = "interactive" | "bg" | "bridge" | "job" | "nested" | "neighbor";

/** Para rodzaju identyfikatora oraz wyrażenia regularnego rozpoznającego ten rodzaj. */
interface IdPattern {
  kind: string;
  pattern: RegExp;
}

/** Tablica wzorców identyfikatorów stosowanych do klasyfikacji rodzaju identyfikatora sesji. */
const ID_PATTERNS: IdPattern[] = [
  { kind: "agent", pattern: /^agent-a[0-9a-f]{16}$/ },
  { kind: "agent", pattern: /^agent-a[0-9a-f]{7}$/ },
  { kind: "workflow", pattern: /^wf_[0-9a-f]{8}-[0-9a-f]{3}-\d+$/ },
  { kind: "workflow", pattern: /^wf-\d+$/ },
  { kind: "bridge", pattern: /^bridge-[A-Za-z0-9_]+(-[A-Za-z0-9_]+)*$/ },
  { kind: "job", pattern: /^job-[a-zA-Z0-9._-]{1,55}-[0-9a-f]{8}$/ },
  { kind: "bg", pattern: /^bg-[a-zA-Z0-9._-]{1,55}-[0-9a-f]{8}$/ },
];

/**
 * Klasyfikuje identyfikator według pierwszego pasującego wzorca.
 *
 * @param id Identyfikator podlegający klasyfikacji.
 * @returns Rodzaj identyfikatora lub wartość undefined, gdy żaden wzorzec nie pasuje.
 */
function classifyId(id: string): string | undefined {
  for (const entry of ID_PATTERNS) if (entry.pattern.test(id)) return entry.kind;
  return undefined;
}

/**
 * Sprawdza, czy identyfikator pasuje do któregokolwiek ze znanych wzorców.
 *
 * @param id Identyfikator podlegający sprawdzeniu.
 * @returns Wartość prawdziwa, gdy identyfikator jest rozpoznawany; w przeciwnym razie fałszywa.
 */
function isKnownId(id: string): boolean {
  return classifyId(id) !== undefined;
}

/**
 * Rozpoznaje rodzaj sesji na podstawie konfiguracji sesji; nieznana wartość oznacza sesję interaktywną.
 *
 * @param env Opcjonalne źródło zmiennych konfiguracyjnych, z którego odczytywana jest konfiguracja sesji.
 * @returns Rozpoznany rodzaj sesji; wartość "interactive", gdy konfiguracja nie wskazuje znanego rodzaju.
 */
function detectSessionKind(env?: EnvSource): SessionKind {
  const kind = readSessionConfig(env).KIND.trim();
  const known = ["bg", "bridge", "job", "nested", "neighbor"];
  return known.includes(kind) ? (kind as SessionKind) : "interactive";
}

export { ID_PATTERNS, classifyId, isKnownId, detectSessionKind };
export type { SessionKind, IdPattern };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
