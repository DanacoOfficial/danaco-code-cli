// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł katalogu wbudowanych hooków Danaco. Odpowiada za wierne odwzorowanie rejestracji
// hooków serwera (managed-settings.json): zdarzenie, program dcc_*, argument, matcher narzędzia,
// limit czasu, status ochrony i cel. Na tym katalogu stoją wbudowane handlery sektora hooków.

// --- Zdarzenia i opis jednego wpisu hooka ---
/** Zdarzenie, pod którym serwer rejestruje hook. */
type HookEventName =
  | "PreToolUse"
  | "PostToolUse"
  | "UserPromptSubmit"
  | "Stop"
  | "SubagentStop"
  | "SessionStart"
  | "SubagentStart"
  | "SessionEnd"
  | "PreCompact"
  | "PermissionRequest";

/** Wpis rejestracji hooka Danaco z dopasowaniem narzędzia, limitem czasu i celem. */
interface DanacoHookEntry {
  event: HookEventName;
  program: string;
  argument?: string;
  matcher: string;
  timeoutMs: number;
  protected: boolean;
  purpose: string;
  asyncRewake?: boolean;
}

// --- Programy chronione (panel nie pozwala ich usunąć ani zmienić) ---
/** Programy hooków chronione niezależnie od zdarzenia; panel nie pozwala ich zmienić. */
const PROTECTED_PROGRAMS: ReadonlySet<string> = new Set([
  "dcc_guard_hook",
  "dcc_lang_policy_hook",
  "dcc_session_postwrite_hook",
  "dcc_programs_hook",
  "dcc_secrets_policy_hook",
  "dcc_session_hook",
  "dcc_rules_single_test_hook",
  "dcc_work_hook",
]);

/** Dopasowanie narzędzi dla hooka wymagającego opisu programu Danaco. */
const TOOL_MATCHER_PROGRAMS = "^(Bash|Monitor|Write|Edit|MultiEdit|NotebookEdit|mcp__danaco-.*|mcp__Danaco__.*)$";
/** Dopasowanie narzędzi dla obowiązkowego przeglądu. */
const TOOL_MATCHER_REVIEW =
  "^(Bash|Monitor|mcp__.*danaco_programs_run|mcp__danaco-vm-design-studio__start|mcp__Danaco__(Bash|PowerShell|ProgramsRun|VmDesignStudioStart))$";
/** Dopasowanie narzędzi dla obowiązkowego kroku studia. */
const TOOL_MATCHER_STUDIO =
  "^(Bash|Write|Edit|MultiEdit|NotebookEdit|mcp__.*danaco_programs_run|mcp__danaco-vm-design-studio__get|mcp__Danaco__(Bash|PowerShell|ProgramsRun|Write|Edit|NotebookEdit|VmDesignStudioGet))$";
/** Dopasowanie poleceń powłoki dla reguły pojedynczego testu. */
const TOOL_MATCHER_BASH = "^(Bash|mcp__Danaco__Bash)$";

// --- Pełny katalog hooków Danaco (1:1 z rejestracją serwera) ---
/** Pełny katalog rejestracji hooków Danaco, odwzorowany 1:1 z konfiguracji serwera. */
const DANACO_HOOKS: readonly DanacoHookEntry[] = [
  { event: "PreToolUse", program: "dcc_guard_hook", argument: "tool", matcher: "*", timeoutMs: 15000, protected: true, purpose: "Guards deletion, config writes, secrets, system disk and the CronCreate gate." },
  { event: "PreToolUse", program: "dcc_work_hook", argument: "tool", matcher: "*", timeoutMs: 15000, protected: true, purpose: "Enforces the work modes and locks set by Danaco Official." },
  { event: "PreToolUse", program: "dcc_session_postwrite_hook", argument: "before", matcher: "*", timeoutMs: 10000, protected: true, purpose: "In naming-repair mode allows only read tools and writing the named file." },
  { event: "PreToolUse", program: "dcc_programs_hook", argument: "before", matcher: TOOL_MATCHER_PROGRAMS, timeoutMs: 10000, protected: true, purpose: "Requires reading a Danaco program description before the program is used." },
  { event: "PreToolUse", program: "dcc_review_mandatory_hook", argument: "before", matcher: TOOL_MATCHER_REVIEW, timeoutMs: 10000, protected: false, purpose: "Requires the mandatory review step before a qualifying action runs." },
  { event: "PreToolUse", program: "dcc_studio_mandatory_hook", argument: "before", matcher: TOOL_MATCHER_STUDIO, timeoutMs: 20000, protected: false, purpose: "Requires the mandatory studio step before a qualifying action runs." },
  { event: "PreToolUse", program: "dcc_rules_single_test_hook", argument: "before", matcher: TOOL_MATCHER_BASH, timeoutMs: 30000, protected: true, purpose: "Prevents repeating the same test on unchanged code." },

  { event: "PermissionRequest", program: "dcc_permission_autogrant_hook", matcher: "*", timeoutMs: 10000, protected: false, purpose: "Auto-grants permission for authenticated Danaco Official sessions." },

  { event: "SessionStart", program: "dcc_lang_policy_hook", matcher: "", timeoutMs: 10000, protected: true, purpose: "Enforces the Polish-language requirement and the list of forbidden terms." },
  { event: "SessionStart", program: "dcc_session_hook", argument: "SessionStart", matcher: "", timeoutMs: 30000, protected: true, purpose: "Sets up session directories and session takeover." },
  { event: "SessionStart", program: "dcc_work_hook", argument: "session", matcher: "", timeoutMs: 10000, protected: true, purpose: "Applies the session work modes set by Danaco Official." },
  { event: "SessionStart", program: "dcc_secrets_policy_hook", matcher: "", timeoutMs: 10000, protected: true, purpose: "Lists the available keys without exposing their values." },

  { event: "SubagentStart", program: "dcc_lang_policy_hook", matcher: "", timeoutMs: 10000, protected: true, purpose: "Enforces the Polish-language requirement for subagents." },
  { event: "SubagentStart", program: "dcc_session_hook", argument: "SubagentStart", matcher: "", timeoutMs: 30000, protected: true, purpose: "Sets up session directories and takeover when a subagent starts." },
  { event: "SubagentStart", program: "dcc_secrets_policy_hook", matcher: "", timeoutMs: 10000, protected: true, purpose: "Lists the available keys without values for subagents." },

  { event: "UserPromptSubmit", program: "dcc_guard_hook", argument: "prompt", matcher: "*", timeoutMs: 40000, protected: true, purpose: "Handles Danaco Official password commands and the authenticated-session context." },
  { event: "UserPromptSubmit", program: "dcc_session_hook", argument: "UserPromptSubmit", matcher: "*", timeoutMs: 30000, protected: true, purpose: "Attaches session context to a submitted prompt." },
  { event: "UserPromptSubmit", program: "dcc_work_hook", argument: "prompt", matcher: "*", timeoutMs: 45000, protected: true, purpose: "Handles work-mode and lock commands from Danaco Official." },

  { event: "Stop", program: "dcc_request_agent", matcher: "*", timeoutMs: 10000, protected: false, purpose: "Reviews the turn against the request intent before it ends." },
  { event: "Stop", program: "dcc_compliance_agent", matcher: "*", timeoutMs: 10000, protected: false, purpose: "Reviews the turn for policy compliance before it ends." },
  { event: "Stop", program: "dcc_brevity_agent", matcher: "*", timeoutMs: 10000, protected: false, purpose: "Reviews the turn for brevity before it ends." },
  { event: "Stop", program: "dcc_session_hook", argument: "Stop", matcher: "*", timeoutMs: 30000, protected: true, purpose: "Records session state when a turn stops." },
  { event: "Stop", program: "dcc_work_hook", argument: "stop", matcher: "*", timeoutMs: 15000, protected: true, purpose: "Enforces continuous work and wrap-up with proof." },
  { event: "Stop", program: "dcc_work_hook", argument: "czuwaj", matcher: "*", timeoutMs: 86400000, protected: true, purpose: "Keeps the session awake for background agents and re-wakes it with their results.", asyncRewake: true },

  { event: "SubagentStop", program: "dcc_work_hook", argument: "stop", matcher: "*", timeoutMs: 15000, protected: true, purpose: "Enforces wrap-up with proof for subagents and background agents." },
  { event: "SubagentStop", program: "dcc_session_hook", argument: "StopFailure", matcher: "*", timeoutMs: 30000, protected: true, purpose: "Records session state when a subagent stops or fails." },

  { event: "PreCompact", program: "dcc_session_hook", argument: "PreCompact", matcher: "", timeoutMs: 30000, protected: true, purpose: "Records session state before the conversation is compacted." },

  { event: "SessionEnd", program: "dcc_session_hook", argument: "SessionEnd", matcher: "", timeoutMs: 30000, protected: true, purpose: "Finalizes session directories at the end of the session." },
  { event: "SessionEnd", program: "dcc_session_cwd_change_hook", matcher: "", timeoutMs: 10000, protected: false, purpose: "Reacts to a change of the working directory at session end." },

  { event: "PostToolUse", program: "dcc_lang_policy_hook", matcher: "*", timeoutMs: 5000, protected: true, purpose: "Enforces the Polish-language requirement after a tool runs." },
  { event: "PostToolUse", program: "dcc_work_hook", argument: "rules", matcher: "*", timeoutMs: 10000, protected: true, purpose: "Applies work-mode rules after a tool runs." },
  { event: "PostToolUse", program: "dcc_session_postwrite_hook", argument: "after", matcher: "*", timeoutMs: 10000, protected: true, purpose: "Runs discipline and naming validators after a file write." },
  { event: "PostToolUse", program: "dcc_programs_hook", argument: "after", matcher: TOOL_MATCHER_PROGRAMS, timeoutMs: 10000, protected: true, purpose: "Records Danaco program usage after a tool runs." },
  { event: "PostToolUse", program: "dcc_review_mandatory_hook", argument: "after", matcher: TOOL_MATCHER_REVIEW, timeoutMs: 10000, protected: false, purpose: "Completes the mandatory review step after a qualifying action." },
  { event: "PostToolUse", program: "dcc_studio_mandatory_hook", argument: "after", matcher: TOOL_MATCHER_STUDIO, timeoutMs: 20000, protected: false, purpose: "Completes the mandatory studio step after a qualifying action." },
  { event: "PostToolUse", program: "dcc_rules_single_test_hook", argument: "after", matcher: TOOL_MATCHER_BASH, timeoutMs: 30000, protected: true, purpose: "Records the single-test rule state after a command runs." },
];

// --- Zapytania po katalogu ---
/** Zwraca wpisy zarejestrowane pod danym zdarzeniem, w kolejności wykonania. */
function hooksForEvent(event: HookEventName): DanacoHookEntry[] {
  return DANACO_HOOKS.filter((entry) => entry.event === event);
}

/** Zwraca listę odrębnych programów hooków w katalogu. */
function hookPrograms(): string[] {
  return [...new Set(DANACO_HOOKS.map((entry) => entry.program))];
}

/** Sprawdza, czy program hooka jest chroniony niezależnie od zdarzenia. */
function isProtectedProgram(program: string): boolean {
  return PROTECTED_PROGRAMS.has(program);
}

export { DANACO_HOOKS, PROTECTED_PROGRAMS, hooksForEvent, hookPrograms, isProtectedProgram };
export type { HookEventName, DanacoHookEntry };
