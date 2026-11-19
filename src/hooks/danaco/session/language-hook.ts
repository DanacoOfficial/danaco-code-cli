// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Hook języka (grupa SESSION): wymóg języka polskiego z przypomnieniem wad kodowania (bez listy
// `forbidden-terms.tsv`) przy starcie sesji i podagenta oraz przypomnienie po użyciu narzędzia, raz
// na sesję. Port `danaco-language-hook`.

import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "../../../shared/atomic-write.ts";
import type { EnvSource } from "../../../config/index.ts";
import { answered, failed, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookMessages } from "../messages.ts";
import { pythonJson } from "../../../shared/python-json.ts";
import { ruleSkipped } from "../skipped.ts";
import { safeName } from "../state.ts";

const LANGUAGE_HOOK_NAME = "danaco-language-hook";
const REMINDER_DIRECTORY = "language";

/** Czy przypomnienie nie było jeszcze wydane w sesji; zapisuje stan wydania. */
function reminderDue(sessionId: string, stateDirectory: string): boolean {
  if (!sessionId) return true;
  const directory = join(stateDirectory, REMINDER_DIRECTORY);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stateFile = join(directory, safeName(sessionId) + ".json");
  let state: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(stateFile, "utf8"));
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) state = parsed as Record<string, unknown>;
  } catch {
    state = {};
  }
  const issued = Boolean(state["reminded"]);
  state["reminded"] = true;
  writeFileAtomicSync(stateFile, pythonJson(state, false, true), { temporary: stateFile + "." + process.pid });
  return !issued;
}

interface LanguageHookDeps {
  messages: HookMessages;
  env: EnvSource;
  stateDirectory: string;
  defectReminder?: string;
}

/** Uruchamia hook; pominięty hook nie daje treści, usterka kończy się komunikatem błędu. */
function languageHook(event: unknown, deps: LanguageHookDeps): HookRun {
  try {
    if (typeof event !== "object" || event === null || Array.isArray(event)) throw new TypeError("event is not an object");
    const record = event as Record<string, unknown>;
    const name = record["hook_event_name"] ? String(record["hook_event_name"]) : "SessionStart";
    if (ruleSkipped(LANGUAGE_HOOK_NAME, name, deps.env)) return passed();
    let context: string;
    if (name === "PostToolUse") {
      if (!reminderDue(record["session_id"] ? String(record["session_id"]) : "", deps.stateDirectory)) return passed();
      context = deps.messages.notice("language_hook.reminder", {}, false);
    } else {
      const reminder = deps.defectReminder ?? "";
      context = deps.messages.notice("language_hook.requirement", {}, false) + (reminder ? "\n\n" + reminder : "");
    }
    return answered({ hookSpecificOutput: { hookEventName: name, additionalContext: context } });
  } catch (error) {
    return failed(deps.messages, "language_hook.hook_error", error);
  }
}

export { LANGUAGE_HOOK_NAME, reminderDue, languageHook };
export type { LanguageHookDeps };
