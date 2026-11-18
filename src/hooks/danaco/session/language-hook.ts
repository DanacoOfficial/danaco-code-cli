// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł hooka języka (zdarzenia `SessionStart`, `SubagentStart` i `PostToolUse`, grupa SESSION).
// Odpowiada za wniesienie do kontekstu wymogu języka polskiego wraz z przypomnieniem wad kodowania
// modelu oraz za jednorazowe w sesji przypomnienie po użyciu narzędzia. Port `session/danaco-
// language-hook` serwera, z decyzją operatora: lista określeń zakazanych (`forbidden-terms.tsv`)
// nie jest czytana ani wnoszona, bo nic poza wadami kodowania nie podlega tej warstwie.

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

// --- Nazwa hooka i katalog przypomnień ---
/** Nazwa hooka na liście hooków pomijanych. */
const LANGUAGE_HOOK_NAME = "danaco-language-hook";

/** Podkatalog katalogu stanu hooków z plikami wydanych przypomnień. */
const REMINDER_DIRECTORY = "language";

// --- Przypomnienie o języku ---
/**
 * Czy przypomnienie o języku nie było jeszcze wydane w tej sesji; wydanie zapisuje stan w pliku
 * sesji w katalogu stanu hooków. Bez identyfikatora sesji przypomnienie jest zawsze należne.
 */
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

// --- Uruchomienie hooka ---
/**
 * Zależności hooka języka: komunikaty, środowisko, katalog stanu hooków i opcjonalny tekst
 * przypomnienia wad kodowania dołączany do wymogu języka.
 */
interface LanguageHookDeps {
  messages: HookMessages;
  env: EnvSource;
  stateDirectory: string;
  defectReminder?: string;
}

/**
 * Uruchamia hook języka: pominięty hook nie daje treści; po użyciu narzędzia wydaje przypomnienie
 * raz na sesję, a na starcie sesji i podagenta wnosi wymóg języka z przypomnieniem wad kodowania.
 * Usterka kończy się komunikatem błędu.
 */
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
