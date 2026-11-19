// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Hook sekretów (zdarzenia `SessionStart` i `SubagentStart`, grupa ACCESS): wnosi do kontekstu
// zasadę przechowywania sekretów i ścieżki wykazów bez wartości. Port skryptu serwera.

import { join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { answered, failed, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookMessages } from "../messages.ts";
import { ruleSkipped } from "../skipped.ts";

const SECRETS_HOOK_NAME = "danaco-secrets-hook";

const SECRETS = defineGroup("SECRETS", {
  DIRECTORY: { kind: "string", fallback: "/etc/danaco/secrets" },
  SHORT_INDEX: { kind: "string", fallback: "key-index-short.md" },
  FULL_INDEX: { kind: "string", fallback: "key-index.md" },
});

/** Zwraca tekst zasady dla modelu, bez banera. */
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

/** Uruchamia hook; zdarzenie bez nazwy jest startem sesji, pominięty hook nie daje treści. */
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
