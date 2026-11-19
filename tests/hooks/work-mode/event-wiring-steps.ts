// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Scenariusz porównania z pierwowzorem: kolejne zdarzenia jednej sesji oraz normalizacja wyniku.

interface Step {
  readonly name: string;
  readonly mode: string;
  readonly event: Record<string, unknown>;
}

/** Znacznik katalogu sandboxu w zdarzeniach; test podmienia go na rzeczywisty katalog. */
const ROOT_MARK = "<ROOT>";

const SESSION = "sess0001-aaaa-bbbb";

function base(name: string, mode: string, hook: string, extra: Record<string, unknown>): Step {
  return {
    name,
    mode,
    event: { hook_event_name: hook, session_id: SESSION, cwd: `${ROOT_MARK}/cwd`, transcript_path: `${ROOT_MARK}/cwd/t.jsonl`, ...extra },
  };
}

function buildSteps(): Step[] {
  return [
    base("session start", "sesja", "SessionStart", { source: "startup" }),
    base("plain message", "prompt", "UserPromptSubmit", { prompt: "zwykła wiadomość bez polecenia" }),
    base("work on", "prompt", "UserPromptSubmit", { prompt: "/guard-work-on przeprowadź zadanie testowe" }),
    base("modes view", "prompt", "UserPromptSubmit", { prompt: "/mode" }),
    base("shell lock off", "prompt", "UserPromptSubmit", { prompt: "/mode-shell-off" }),
    base("goal set", "prompt", "UserPromptSubmit", { prompt: "/guard-goal cel testowy sesji" }),
    base("limit on", "prompt", "UserPromptSubmit", { prompt: "/guard-limit-on 5" }),
    base("read-only on", "prompt", "UserPromptSubmit", { prompt: "/guard-readonly-on" }),
    base("report view", "prompt", "UserPromptSubmit", { prompt: "/ses-report" }),
    base("sessions list", "prompt", "UserPromptSubmit", { prompt: "/sessions-list" }),
    base("team list", "prompt", "UserPromptSubmit", { prompt: "/ses-team-list" }),
    base("debugger on", "prompt", "UserPromptSubmit", { prompt: "/sup-debugger-on" }),
    base("tool list", "narzedzie", "PreToolUse", { tool_name: "Bash", tool_input: { command: "ls -la" } }),
    base("tool forbidden", "narzedzie", "PreToolUse", { tool_name: "Bash", tool_input: { command: "rm -rf /tmp/zasoby" } }),
    base("tool read", "narzedzie", "PreToolUse", { tool_name: "Read", tool_input: { file_path: `${ROOT_MARK}/cwd/plik.txt` } }),
    base("tool write", "narzedzie", "PreToolUse", { tool_name: "Write", tool_input: { file_path: `${ROOT_MARK}/cwd/plik.txt`, content: "x" } }),
    base("stop turn", "stop", "Stop", { stop_hook_active: false, last_assistant_message: "Gotowe." }),
    base("status view", "prompt", "UserPromptSubmit", { prompt: "/ses-status" }),
    base("work off", "prompt", "UserPromptSubmit", { prompt: "/guard-work-off" }),
    base("stop after work", "stop", "Stop", { stop_hook_active: false, last_assistant_message: "Koniec." }),
    base("unknown mode", "nieznany", "UserPromptSubmit", { prompt: "x" }),
    base("rules mode", "reguly", "UserPromptSubmit", { prompt: "x" }),
  ];
}

function resolveEvent(event: Record<string, unknown>, root: string): Record<string, unknown> {
  return JSON.parse(JSON.stringify(event).replaceAll(ROOT_MARK, root)) as Record<string, unknown>;
}

/** Zastępuje wartości zmienne między uruchomieniami: katalog sandboxu, czasy, epoki i podpisy. */
function normalize(text: string, root: string): string {
  return text
    .replaceAll(root, "<ROOT>")
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:[+-]\d\d:\d\d|Z)?/gu, "<TS>")
    .replace(/\b1[67]\d{8}(?:\.\d+)?\b/gu, "<EPOCH>")
    .replace(/\b[0-9a-f]{64}\b/gu, "<SIG>")
    .replace(/\b[0-9a-f]{16}\b/gu, "<HASH>");
}

export { ROOT_MARK, SESSION, buildSteps, normalize, resolveEvent };
export type { Step };
