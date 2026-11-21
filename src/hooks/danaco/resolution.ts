// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Składanie finalnej listy hooków z katalogu: aliasy nazw i argumentów, usunięcie powtórzeń i
// pominięcie programów wskazanych przez operatora. Odwzorowuje reguły renderera profilu.

import { DANACO_HOOKS } from "./catalog.ts";
import type { DanacoHookEntry, HookEventName } from "./catalog.ts";

/** Stała dotyczy: nazwy wdrożeniowe `dcc_*` na obowiązujące `danaco-*`. */
const HOOK_PROGRAM_ALIASES: Readonly<Record<string, string>> = {
  dcc_secrets_policy_hook: "danaco-secrets-hook",
  dcc_permission_autogrant_hook: "danaco-approval-hook",
  dcc_work_hook: "danaco-work-hook",
  dcc_studio_mandatory_hook: "danaco-required-studio-hook",
  dcc_review_mandatory_hook: "danaco-required-review-hook",
  dcc_programs_hook: "danaco-programs-hook",
  dcc_session_hook: "danaco-session-hook",
  dcc_lang_policy_hook: "danaco-language-hook",
  dcc_session_cwd_change_hook: "danaco-directory-hook",
  dcc_session_postwrite_hook: "danaco-post-write-hook",
  dcc_rules_single_test_hook: "danaco-single-test-hook",
};

const HOOK_ARGUMENT_ALIASES: Readonly<Record<string, string>> = {
  "po-bledzie": "after-failure",
  przed: "before",
  po: "after",
  narzedzie: "tool",
  sesja: "session",
  obserwuj: "observe",
  reguly: "rules",
};

/** Zdarzenia, w których program pozostaje mimo pominięcia. */
const SKIPPED_KEEP_EVENTS: readonly HookEventName[] = ["SessionStart", "SubagentStart"];

/** Stała dotyczy: sufiks wpisu pominięcia dotyczącego tylko tekstu zasady, a nie rejestracji. */
const RULE_SUFFIX = ":rule";

function canonicalProgram(name: string): string {
  const base = name.split("/").pop() ?? name;
  return HOOK_PROGRAM_ALIASES[base] ?? base;
}

function argumentAlias(argument: string): string {
  return HOOK_ARGUMENT_ALIASES[argument] ?? argument;
}

/** Funkcja dotyczy: klucz rejestracji: zdarzenie, wzorzec (`null`, pusty i `*` równoważne), program, argument. */
function hookKey(entry: DanacoHookEntry): string {
  const matcher = entry.matcher === null || entry.matcher === "*" ? "" : entry.matcher;
  const argument = entry.argument === undefined ? "" : argumentAlias(entry.argument);
  return [entry.event, matcher, canonicalProgram(entry.program), argument].join("|");
}

function deduplicate(entries: readonly DanacoHookEntry[]): DanacoHookEntry[] {
  const seen = new Set<string>();
  const result: DanacoHookEntry[] = [];
  for (const entry of entries) {
    const key = hookKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(entry);
  }
  return result;
}

function removeSkipped(entries: readonly DanacoHookEntry[], skipped: readonly string[]): DanacoHookEntry[] {
  const removed = new Set(
    skipped.filter((name) => !name.endsWith(RULE_SUFFIX)).map((name) => canonicalProgram(name)),
  );
  return entries.filter(
    (entry) => !removed.has(canonicalProgram(entry.program)) || SKIPPED_KEEP_EVENTS.includes(entry.event),
  );
}

/** Funkcja dotyczy: finalna lista hooków: bez powtórzeń i bez programów pominiętych przez operatora. */
function resolveDanacoHooks(skipped: readonly string[] = []): DanacoHookEntry[] {
  return removeSkipped(deduplicate(DANACO_HOOKS), skipped);
}

export {
  HOOK_PROGRAM_ALIASES,
  HOOK_ARGUMENT_ALIASES,
  SKIPPED_KEEP_EVENTS,
  RULE_SUFFIX,
  canonicalProgram,
  argumentAlias,
  hookKey,
  deduplicate,
  removeSkipped,
  resolveDanacoHooks,
};
