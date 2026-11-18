// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rozwiązywania rejestracji hooków Danaco. Odpowiada za złożenie finalnej listy hooków
// z katalogu: rozwinięcie aliasów nazw i argumentów, usunięcie powtórzeń oraz pominięcie
// programów wskazanych przez operatora. Odwzorowuje reguły renderera profilu 1:1.

import { DANACO_HOOKS } from "./catalog.ts";
import type { DanacoHookEntry, HookEventName } from "./catalog.ts";

// --- Aliasy nazw programów i argumentów oraz stałe pomijania ---
/** Mapa nazw wdrożeniowych `dcc_*` na nazwy obowiązujące `danaco-*` w kluczu rejestracji. */
const HOOK_PROGRAM_ALIASES: Readonly<Record<string, string>> = {
  dcc_guard_hook: "danaco-guard-hook",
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

/** Mapa dawnych polskich nazw argumentów programów hooków na odpowiedniki obowiązujące. */
const HOOK_ARGUMENT_ALIASES: Readonly<Record<string, string>> = {
  "po-bledzie": "after-failure",
  przed: "before",
  po: "after",
  narzedzie: "tool",
  sesja: "session",
  obserwuj: "observe",
  reguly: "rules",
};

/** Zdarzenia, w których program pozostaje mimo wpisu pominięcia (sam decyduje o działaniu). */
const SKIPPED_KEEP_EVENTS: readonly HookEventName[] = ["SessionStart", "SubagentStart"];

/** Sufiks wpisu pominięcia, który pomija jedynie tekst zasady, a nie samą rejestrację. */
const RULE_SUFFIX = ":rule";

/** Limit łańcucha Stop: po sześciu odmowach z rzędu siódme zdarzenie przerywa i wznawia turę. */
const STOP_BLOCK_CAP = 7;

/** Najwyższa liczba pętli Stop przed trwałym przerwaniem. */
const STOP_MAX_LOOPS = 3;

// --- Klucz rejestracji, deduplikacja i pominięcia ---
/** Zwraca nazwę programu bez katalogu, rozwijając alias `dcc_*` na nazwę `danaco-*`. */
function canonicalProgram(name: string): string {
  const base = name.split("/").pop() ?? name;
  return HOOK_PROGRAM_ALIASES[base] ?? base;
}

/** Rozwija dawną nazwę argumentu na odpowiednik obowiązujący. */
function argumentAlias(argument: string): string {
  return HOOK_ARGUMENT_ALIASES[argument] ?? argument;
}

/** Klucz rejestracji: zdarzenie, wzorzec (`null`, pusty i `*` równoważne), program, argument. */
function hookKey(entry: DanacoHookEntry): string {
  const matcher = entry.matcher === null || entry.matcher === "*" ? "" : entry.matcher;
  const argument = entry.argument === undefined ? "" : argumentAlias(entry.argument);
  return [entry.event, matcher, canonicalProgram(entry.program), argument].join("|");
}

/** Usuwa powtórzenia według klucza rejestracji, zostawiając pierwsze wystąpienie. */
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

/** Usuwa rejestracje programów pominiętych poza zdarzeniami zachowanymi; `:rule` nie usuwa. */
function removeSkipped(entries: readonly DanacoHookEntry[], skipped: readonly string[]): DanacoHookEntry[] {
  const removed = new Set(
    skipped.filter((name) => !name.endsWith(RULE_SUFFIX)).map((name) => canonicalProgram(name)),
  );
  return entries.filter(
    (entry) => !removed.has(canonicalProgram(entry.program)) || SKIPPED_KEEP_EVENTS.includes(entry.event),
  );
}

/** Finalna lista hooków: katalog bez powtórzeń i bez programów pominiętych przez operatora. */
function resolveDanacoHooks(skipped: readonly string[] = []): DanacoHookEntry[] {
  return removeSkipped(deduplicate(DANACO_HOOKS), skipped);
}

export {
  HOOK_PROGRAM_ALIASES,
  HOOK_ARGUMENT_ALIASES,
  SKIPPED_KEEP_EVENTS,
  RULE_SUFFIX,
  STOP_BLOCK_CAP,
  STOP_MAX_LOOPS,
  canonicalProgram,
  argumentAlias,
  hookKey,
  deduplicate,
  removeSkipped,
  resolveDanacoHooks,
};
