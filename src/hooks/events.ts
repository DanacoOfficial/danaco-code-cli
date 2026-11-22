// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: zdarzenia cyklu życia hooków (sektor hooków Danaco Code).
// Odpowiedzialność: moduł definiuje zamknięty zbiór nazw zdarzeń cyklu życia Code CLI, na które
//   reagują hooki, listę tych zdarzeń w kolejności deklaracji oraz predykat rozpoznający poprawną
//   nazwę zdarzenia.
// Zależności: brak zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Zamknięty zbiór nazw zdarzeń cyklu życia Code CLI, na które reagują hooki. */
type HookEvent =
  | "PreToolUse"
  | "PostToolUse"
  | "PostToolUseFailure"
  | "PostToolBatch"
  | "UserPromptSubmit"
  | "SessionStart"
  | "SessionEnd"
  | "Stop"
  | "SubagentStop"
  | "SubagentStart"
  | "StopFailure"
  | "PermissionRequest"
  | "PreCompact"
  | "PostCompact"
  | "Notification"
  | "InstructionsLoaded"
  | "CwdChanged"
  | "FileChanged"
  | "DirectoryAdded"
  | "MessageDisplay";

/** Lista wszystkich nazw zdarzeń hooków w kolejności deklaracji. */
const HOOK_EVENTS: readonly HookEvent[] = [
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PostToolBatch",
  "UserPromptSubmit",
  "SessionStart",
  "SessionEnd",
  "Stop",
  "SubagentStop",
  "SubagentStart",
  "StopFailure",
  "PermissionRequest",
  "PreCompact",
  "PostCompact",
  "Notification",
  "InstructionsLoaded",
  "CwdChanged",
  "FileChanged",
  "DirectoryAdded",
  "MessageDisplay",
];

/** Sprawdza, czy podany tekst jest poprawną nazwą zdarzenia hooka. */
function isHookEvent(value: string): value is HookEvent {
  return (HOOK_EVENTS as readonly string[]).includes(value);
}

export { HOOK_EVENTS, isHookEvent };
export type { HookEvent };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
