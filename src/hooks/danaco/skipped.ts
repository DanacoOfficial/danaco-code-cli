// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł hooków pomijanych w sesji. Odpowiada za odczyt listy `DANACO_SKIPPED_HOOKS` i regułę
// pominięcia hooka, który wnosi do kontekstu zasadę: profil, którego konfiguracja systemowa już
// ją zawiera, pomija hook wpisem z nazwą albo z nazwą i końcówką `:rule`; podagent zasadę dostaje.

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";

// --- Lista hooków pomijanych ---
/** Grupa zmiennych SKIPPED: `DANACO_SKIPPED_HOOKS` to lista nazw rozdzielonych przecinkami. */
const SKIPPED = defineGroup("SKIPPED", {
  HOOKS: { kind: "list", fallback: [] },
});

/** Zdarzenie startu podagenta; w nim hook z zasadą nie jest pomijany. */
const SUBAGENT_START = "SubagentStart";

/** Końcówka wpisu, który pomija samą zasadę hooka. */
const RULE_ENTRY_SUFFIX = ":rule";

/** Zwraca wpisy listy hooków pomijanych, bez białych znaków na końcach. */
function skippedEntries(env: EnvSource): string[] {
  return readGroup(SKIPPED, env).HOOKS;
}

/** Czy hook z zasadą jest pominięty: poza startem podagenta, przy nazwie albo wpisie `:rule`. */
function ruleSkipped(name: string, event: string, env: EnvSource): boolean {
  const entries = skippedEntries(env);
  return event !== SUBAGENT_START && (entries.includes(name) || entries.includes(name + RULE_ENTRY_SUFFIX));
}

export { SKIPPED, skippedEntries, ruleSkipped };
