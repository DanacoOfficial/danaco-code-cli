// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł hooka języka (zdarzenia `SessionStart`, `SubagentStart` i `PostToolUse`, grupa SESSION).
// Odpowiada za wniesienie do kontekstu wymogu języka polskiego z listą określeń zakazanych oraz za
// jednorazowe w sesji przypomnienie po użyciu narzędzia. Port `session/danaco-language-hook`
// serwera; katalog stanu hooków i nazwę hosta podaje wywołujący.

import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import { writeFileAtomicSync } from "../../../shared/atomic-write.ts";
import type { EnvSource } from "../../../config/index.ts";
import { answered, failed, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookMessages } from "../messages.ts";
import { pythonSplitLines, pythonStrip } from "../python-format.ts";
import { pythonJson } from "../../../shared/python-json.ts";
import { ruleSkipped } from "../skipped.ts";
import { safeName } from "../state.ts";

// --- Nazwy i położenie listy określeń zakazanych ---
/** Nazwa hooka na liście hooków pomijanych. */
const LANGUAGE_HOOK_NAME = "danaco-language-hook";

/** Nazwa dostawcy; wiersze listy z tą nazwą we frazie nie trafiają do kontekstu. */
const PROVIDER = "cla" + "ude";

/** Podkatalog katalogu stanu hooków z plikami wydanych przypomnień. */
const REMINDER_DIRECTORY = "language";

/** Uwaga w wierszu listy, która kwalifikuje go do kontekstu. */
const PLAN_NOTE = "plan 8.6";

/** Grupa zmiennych CONFIG: `DANACO_CONFIG_ROOT` wskazuje repozytorium Danaco Config serwera. */
const CONFIG = defineGroup("CONFIG", {
  ROOT: { kind: "optional" },
});

/** Zwraca katalog repozytorium Danaco Config: wskazany zmienną albo `/<host>/danaco-config`. */
function repositoryRoot(env: EnvSource, hostName: string): string {
  return readGroup(CONFIG, env).ROOT || "/" + (hostName.split(".")[0] ?? "") + "/danaco-config";
}

// --- Określenia zakazane i przypomnienie ---
/**
 * Zwraca komunikat z określeniami zakazanymi z pliku `forbidden-terms.tsv`: wiersze z uwagą planu
 * i zasięgiem `text` albo `any`, bez fraz z nazwą dostawcy. Brak pliku albo wierszy daje pusty
 * napis.
 */
function forbiddenHint(messages: HookMessages, root: string): string {
  let text: string;
  try {
    text = readFileSync(join(root, "danaco-server-config", "rules", "forbidden-terms.tsv"), "utf8");
  } catch {
    return "";
  }
  const rows = pythonSplitLines(text)
    .filter((row) => pythonStrip(row) !== "" && !row.startsWith("#"))
    .map((row) => row.split("\t"));
  const items: [string, string][] = [];
  for (const row of rows) {
    const [phrases = "", replacement = "", scope = "", note = ""] = row;
    if (row.length > 3 && note.includes(PLAN_NOTE) && (scope === "text" || scope === "any") && !phrases.includes(PROVIDER))
      items.push(messages.parts("language_hook.forbidden_item", { phrases, replacement }));
  }
  if (items.length === 0) return "";
  return messages.notice(
    "language_hook.forbidden_terms",
    { items_en: items.map(([english]) => english).join("; "), items_pl: items.map(([, polish]) => polish).join("; ") },
    false,
  );
}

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
/** Zależności hooka języka: komunikaty, środowisko, katalog stanu hooków i nazwa hosta. */
interface LanguageHookDeps {
  messages: HookMessages;
  env: EnvSource;
  stateDirectory: string;
  hostName: string;
}

/**
 * Uruchamia hook języka: pominięty hook nie daje treści; po użyciu narzędzia wydaje przypomnienie
 * raz na sesję, a na starcie sesji i podagenta wnosi wymóg języka z określeniami zakazanymi.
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
      const hint = forbiddenHint(deps.messages, repositoryRoot(deps.env, deps.hostName));
      context = deps.messages.notice("language_hook.requirement", {}, false) + (hint ? "\n\n" + hint : "");
    }
    return answered({ hookSpecificOutput: { hookEventName: name, additionalContext: context } });
  } catch (error) {
    return failed(deps.messages, "language_hook.hook_error", error);
  }
}

export { CONFIG, LANGUAGE_HOOK_NAME, repositoryRoot, forbiddenHint, reminderDue, languageHook };
export type { LanguageHookDeps };
