// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł hooka sekretów (zdarzenia `SessionStart` i `SubagentStart`, grupa ACCESS). Odpowiada za
// wniesienie do kontekstu każdej sesji i każdego agenta zasady przechowywania sekretów wraz ze
// ścieżkami wykazów bez wartości. Port `access/danaco-secrets-hook` serwera.

import { join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { answered, failed, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookMessages } from "../messages.ts";
import { ruleSkipped } from "../skipped.ts";

// --- Nazwa hooka i położenie sekretów ---
/** Nazwa hooka na liście hooków pomijanych. */
const SECRETS_HOOK_NAME = "danaco-secrets-hook";

/** Grupa zmiennych SECRETS: katalog sekretów i nazwy wykazów bez wartości (zwięzłego i pełnego). */
const SECRETS = defineGroup("SECRETS", {
  DIRECTORY: { kind: "string", fallback: "/etc/danaco/secrets" },
  SHORT_INDEX: { kind: "string", fallback: "key-index-short.md" },
  FULL_INDEX: { kind: "string", fallback: "key-index.md" },
});

// --- Zasada i uruchomienie hooka ---
/** Zwraca zasadę przechowywania sekretów z wykazami bez wartości (tekst dla modelu, bez banera). */
function secretsRuleText(messages: HookMessages, env: EnvSource): string {
  const values = readGroup(SECRETS, env);
  return messages.notice(
    "secrets_hook.rule",
    {
      directory: values.DIRECTORY,
      index: join(values.DIRECTORY, values.SHORT_INDEX),
      full_index: join(values.DIRECTORY, values.FULL_INDEX),
    },
    false,
  );
}

/**
 * Uruchamia hook sekretów: zdarzenie bez nazwy jest startem sesji, pominięty hook nie daje treści,
 * w pozostałych przypadkach zasada trafia do kontekstu. Usterka kończy się komunikatem błędu.
 */
function secretsHook(event: unknown, messages: HookMessages, env: EnvSource): HookRun {
  try {
    if (typeof event !== "object" || event === null || Array.isArray(event)) throw new TypeError("event is not an object");
    const named = (event as Record<string, unknown>)["hook_event_name"];
    const name = named ? String(named) : "SessionStart";
    if (ruleSkipped(SECRETS_HOOK_NAME, name, env)) return passed();
    return answered({ hookSpecificOutput: { hookEventName: name, additionalContext: secretsRuleText(messages, env) } });
  } catch (error) {
    return failed(messages, "secrets_hook.hook_error", error);
  }
}

export { SECRETS, SECRETS_HOOK_NAME, secretsRuleText, secretsHook };
