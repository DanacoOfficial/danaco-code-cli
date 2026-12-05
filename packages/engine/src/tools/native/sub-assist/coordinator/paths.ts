// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/coordinator/paths.ts
// Responsibility:   Moduł paths.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { MainEvent } from "../guard/events.ts";
import type { RuleScope } from "../guard/guardian.ts";

/** Wynik kontroli polecenia terminala: dostęp pewny, możliwy (cel nieustalony statycznie) albo brak. */
type Touch = "certain" | "possible" | null;

const DYNAMIC = /[$`*?[]/;
const SESSION_VARIABLE = /\$\{?DANACO_SESSION\}?/g;
const QUOTES = /["']/g;
const SEPARATORS = /[\s=;|&<>(){},]+/;
const TERMINAL_TOOLS: readonly string[] = ["Bash", "PowerShell", "ProgramsRun"];
const VALUES_MAX = 200;

/** Ścieżka rzeczywista; dowiązania rozwiązuje najdłuższy istniejący przodek. */
function realOf(path: string): string {
  const tail: string[] = [];
  for (let current = resolve(path); ; ) {
    try {
      return join(realpathSync(current), ...tail);
    } catch {
      const parent = dirname(current);
      if (parent === current) return resolve(path);
      tail.unshift(basename(current));
      current = parent;
    }
  }
}

function within(root: string, path: string): boolean {
  return path === root || path.startsWith(root + "/");
}

/** Katalogi, względem których rozwiązywana jest ścieżka względna: katalog wywołania albo katalog sesji i jego obszar native. */
function basesOf(event: MainEvent, scope: RuleScope): string[] {
  if (event.cwd !== undefined && event.cwd !== "") return [event.cwd];
  const session = scope.sessionRoot ?? "";
  return session === "" ? [] : [session, join(session, "native")];
}

/** Ścieżka względna bez znanego katalogu wywołania liczy się, gdy prowadzi do istniejącego katalogu okna albo rejestru. */
function occupied(root: string, real: string): boolean {
  const first = real.slice(root.length + 1).split("/")[0] ?? "";
  return first !== "" && existsSync(join(root, first));
}

/** Czy ścieżka po rozwiązaniu odcinków `..`, ścieżek względnych i dowiązań leży w katalogu stanu asystentów. */
function insideState(path: string, event: MainEvent, scope: RuleScope): boolean {
  if (scope.stateRoot === "" || path === "") return false;
  const root = realOf(scope.stateRoot);
  if (isAbsolute(path)) return within(root, realOf(path));
  const known = event.cwd !== undefined && event.cwd !== "";
  return basesOf(event, scope).some((base) => {
    const real = realOf(resolve(base, path));
    return within(root, real) && (known || occupied(root, real));
  });
}

function strings(value: unknown, found: string[]): string[] {
  if (found.length >= VALUES_MAX) return found;
  if (typeof value === "string") found.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, found);
  else if (typeof value === "object" && value !== null) for (const item of Object.values(value)) strings(item, found);
  return found;
}

function isTerminal(event: MainEvent): boolean {
  return event.side_effects === "exec" || TERMINAL_TOOLS.includes(event.tool ?? "");
}

/** Słowo o celu nieustalonym statycznie: część stała prowadzi do katalogu stanu albo słowo wymienia go w poleceniu związanym z sesją. */
function possible(word: string, scope: RuleScope, sessionBound: boolean): boolean {
  const fixed = word.slice(0, word.search(DYNAMIC));
  const session = scope.sessionRoot ?? "";
  if (isAbsolute(fixed) && session !== "") {
    const prefix = realOf(fixed.endsWith("/") ? fixed : dirname(fixed));
    const root = realOf(scope.stateRoot);
    return within(realOf(session), prefix) && (within(prefix, root) || within(root, prefix));
  }
  return sessionBound && word.includes("sub-assist");
}

function touchOf(word: string, event: MainEvent, scope: RuleScope, sessionBound: boolean): Touch {
  if (!DYNAMIC.test(word)) return insideState(word, event, scope) ? "certain" : null;
  return possible(word, scope, sessionBound) ? "possible" : null;
}

/** Kontrola polecenia terminala: słowa polecenia jako ścieżki, po podstawieniu zmiennej katalogu sesji. */
function commandTouch(event: MainEvent, scope: RuleScope): Touch {
  if (!isTerminal(event) || scope.stateRoot === "") return null;
  const session = scope.sessionRoot ?? "";
  let found: Touch = null;
  for (const raw of strings(event.input ?? {}, [])) {
    const text = (session === "" ? raw : raw.replace(SESSION_VARIABLE, session)).replace(QUOTES, "");
    const sessionBound = (session !== "" && text.includes(session)) || (event.cwd !== undefined && session !== "" && within(realOf(session), realOf(event.cwd)));
    for (const word of text.split(SEPARATORS)) {
      const touch = word === "" ? null : touchOf(word, event, scope, sessionBound);
      if (touch === "certain") return touch;
      found = touch ?? found;
    }
  }
  return found;
}

export { realOf, insideState, commandTouch };
export type { Touch };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
