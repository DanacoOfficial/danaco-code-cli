// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zdarzenia cyklu pracy silnika, na które mogą reagować hooki, i rozpoznawanie ich nazw.

/** Zdarzenie cyklu pracy silnika, na które może zareagować hook. */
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
  | "Notification"
  | "InstructionsLoaded"
  | "CwdChanged"
  | "FileChanged"
  | "DirectoryAdded"
  | "MessageDisplay";

/** Lista wszystkich zdarzeń hooków, do walidacji nazwy i iteracji po zdarzeniach. */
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
  "Notification",
  "InstructionsLoaded",
  "CwdChanged",
  "FileChanged",
  "DirectoryAdded",
  "MessageDisplay",
];

function isHookEvent(value: string): value is HookEvent {
  return (HOOK_EVENTS as readonly string[]).includes(value);
}

export { HOOK_EVENTS, isHookEvent };
export type { HookEvent };
