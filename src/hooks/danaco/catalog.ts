// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł katalogu wbudowanych hooków Danaco. Odpowiada za odwzorowanie rejestracji hooków serwera
// (managed-settings.json): zdarzenie, program, argument, wzorzec narzędzia, limit czasu i ochrona.
// Cel wpisu jest podany tylko tam, gdzie opisuje go konfiguracja serwera (protected-hooks.json).

// --- Zdarzenia i opis jednego wpisu hooka ---
/** Zdarzenie, pod którym serwer rejestruje hook. */
type HookEventName =
  | "PreToolUse"
  | "PermissionRequest"
  | "SessionStart"
  | "SubagentStart"
  | "UserPromptSubmit"
  | "Stop"
  | "SubagentStop"
  | "StopFailure"
  | "PreCompact"
  | "SessionEnd"
  | "CwdChanged"
  | "PostToolUse"
  | "PostToolUseFailure";

/**
 * Wpis rejestracji hooka Danaco. Wzorzec `null`, pusty i `*` oznaczają wszystkie narzędzia.
 * Pole `purpose` występuje wyłącznie przy wpisach, których cel dokumentuje konfiguracja serwera.
 */
interface DanacoHookEntry {
  event: HookEventName;
  program: string;
  argument?: string;
  matcher: string | null;
  timeoutMs: number;
  protected: boolean;
  purpose?: string;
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

// --- Wzorce narzędzi używane w rejestracjach ---
/** Wzorzec narzędzi przepisany dosłownie z konfiguracji serwera. */
const MATCHER_1 =
  "^(Bash|Monitor|Write|Edit|MultiEdit|NotebookEdit|mcp__danaco-.*|mcp__Danaco__.*)$";
/** Wzorzec narzędzi przepisany dosłownie z konfiguracji serwera. */
const MATCHER_2 =
  "^(Bash|Monitor|mcp__.*danaco_programs_run|mcp__danaco-vm-design-studio__start|mcp__Danaco__(Bash|PowerShell|ProgramsRun|VmDesignStudioStart))$";
/** Wzorzec narzędzi przepisany dosłownie z konfiguracji serwera. */
const MATCHER_3 =
  "^(Bash|Write|Edit|MultiEdit|NotebookEdit|mcp__.*danaco_programs_run|mcp__danaco-vm-design-studio__get|mcp__Danaco__(Bash|PowerShell|ProgramsRun|Write|Edit|NotebookEdit|VmDesignStudioGet))$";
/** Wzorzec narzędzi przepisany dosłownie z konfiguracji serwera. */
const MATCHER_4 =
  "^(Bash|mcp__Danaco__Bash)$";
/** Wzorzec narzędzi przepisany dosłownie z konfiguracji serwera. */
const MATCHER_5 =
  "^(Write|Edit|MultiEdit|NotebookEdit|Bash|mcp__danaco-files-mcp__danaco_(write|edit)|mcp__Danaco__(Write|Edit|NotebookEdit|Bash))$";
/** Wzorzec narzędzi przepisany dosłownie z konfiguracji serwera. */
const MATCHER_6 =
  "^(mcp__.*danaco-programs-mcp__(danaco_programs_describe|danaco_vm_catalog)|mcp__Danaco__(ProgramsDescribe|VmCatalog))$";
/** Wzorzec narzędzi przepisany dosłownie z konfiguracji serwera. */
const MATCHER_7 =
  "^(Read|mcp__danaco-files-mcp__danaco_read|mcp__Danaco__Read)$";

// --- Pełny katalog hooków Danaco w kolejności rejestracji serwera ---
/** Katalog rejestracji hooków Danaco, wygenerowany z konfiguracji zarządzanej serwera. */
const DANACO_HOOKS: readonly DanacoHookEntry[] = [
  { event: "PreToolUse", program: "dcc_guard_hook", argument: "tool", matcher: "*", timeoutMs: 15000, protected: true, purpose: "Guards deletion, writes to configuration, secrets, the system disk and the CronCreate gate." },
  { event: "PreToolUse", program: "dcc_work_hook", argument: "tool", matcher: "*", timeoutMs: 15000, protected: true, purpose: "Enforces the work modes and locks set by Danaco Official." },
  { event: "PreToolUse", program: "dcc_session_postwrite_hook", argument: "before", matcher: "*", timeoutMs: 10000, protected: true, purpose: "Naming repair mode: until the file is fixed only read tools and writing the named file are allowed." },
  { event: "PreToolUse", program: "dcc_programs_hook", argument: "before", matcher: MATCHER_1, timeoutMs: 10000, protected: true, purpose: "Requires reading the description of a Danaco program before it is used." },
  { event: "PreToolUse", program: "dcc_review_mandatory_hook", argument: "before", matcher: MATCHER_2, timeoutMs: 5000, protected: false },
  { event: "PreToolUse", program: "dcc_studio_mandatory_hook", argument: "before", matcher: MATCHER_3, timeoutMs: 20000, protected: false },
  { event: "PreToolUse", program: "dcc_rules_single_test_hook", argument: "before", matcher: MATCHER_4, timeoutMs: 30000, protected: true, purpose: "Does not allow repeating the same test on unchanged code." },
  { event: "PermissionRequest", program: "dcc_permission_autogrant_hook", matcher: "*", timeoutMs: 10000, protected: false },
  { event: "SessionStart", program: "dcc_lang_policy_hook", matcher: "", timeoutMs: 10000, protected: true, purpose: "Polish language requirement and the list of forbidden terms." },
  { event: "SessionStart", program: "dcc_session_hook", argument: "SessionStart", matcher: "", timeoutMs: 30000, protected: true, purpose: "Session directories and session takeover." },
  { event: "SessionStart", program: "dcc_work_hook", argument: "session", matcher: "", timeoutMs: 10000, protected: true, purpose: "Session work modes set by Danaco Official." },
  { event: "SessionStart", program: "dcc_secrets_policy_hook", matcher: "", timeoutMs: 10000, protected: true, purpose: "List of available keys without their values." },
  { event: "SubagentStart", program: "dcc_lang_policy_hook", matcher: "", timeoutMs: 10000, protected: true, purpose: "Polish language requirement for subagents." },
  { event: "SubagentStart", program: "dcc_session_hook", argument: "SubagentStart", matcher: "", timeoutMs: 30000, protected: true, purpose: "Session directories and session takeover when a subagent starts." },
  { event: "SubagentStart", program: "dcc_secrets_policy_hook", matcher: "", timeoutMs: 10000, protected: true, purpose: "List of available keys without values for subagents." },
  { event: "UserPromptSubmit", program: "dcc_guard_hook", argument: "prompt", matcher: null, timeoutMs: 40000, protected: true, purpose: "Danaco Official password commands and the authenticated session context." },
  { event: "UserPromptSubmit", program: "dcc_session_hook", argument: "UserPromptSubmit", matcher: null, timeoutMs: 30000, protected: true },
  { event: "UserPromptSubmit", program: "dcc_work_hook", argument: "prompt", matcher: null, timeoutMs: 45000, protected: true, purpose: "Work mode and lock commands of Danaco Official." },
  { event: "Stop", program: "dcc_request_agent", matcher: null, timeoutMs: 10000, protected: false },
  { event: "Stop", program: "dcc_compliance_agent", matcher: null, timeoutMs: 10000, protected: false },
  { event: "Stop", program: "dcc_brevity_agent", matcher: null, timeoutMs: 10000, protected: false },
  { event: "Stop", program: "dcc_session_hook", argument: "Stop", matcher: null, timeoutMs: 30000, protected: true },
  { event: "Stop", program: "dcc_work_hook", argument: "stop", matcher: null, timeoutMs: 15000, protected: true, purpose: "Continuous work and closing work with proof." },
  { event: "Stop", program: "dcc_work_hook", argument: "czuwaj", matcher: null, timeoutMs: 86400000, protected: true, purpose: "Continuous work and closing work with proof.", asyncRewake: true },
  { event: "SubagentStop", program: "dcc_work_hook", argument: "stop", matcher: "*", timeoutMs: 15000, protected: true, purpose: "Closing work with proof for subagents and background agents." },
  { event: "StopFailure", program: "dcc_session_hook", argument: "StopFailure", matcher: null, timeoutMs: 30000, protected: true },
  { event: "PreCompact", program: "dcc_session_hook", argument: "PreCompact", matcher: "", timeoutMs: 30000, protected: true },
  { event: "SessionEnd", program: "dcc_session_hook", argument: "SessionEnd", matcher: "", timeoutMs: 30000, protected: true },
  { event: "CwdChanged", program: "dcc_session_cwd_change_hook", matcher: "", timeoutMs: 10000, protected: false },
  { event: "PostToolUse", program: "dcc_lang_policy_hook", matcher: "*", timeoutMs: 5000, protected: true, purpose: "Polish language requirement after a tool is used." },
  { event: "PostToolUse", program: "dcc_work_hook", argument: "rules", matcher: "*", timeoutMs: 10000, protected: true },
  { event: "PostToolUse", program: "dcc_session_postwrite_hook", argument: "after", matcher: MATCHER_5, timeoutMs: 10000, protected: true, purpose: "Discipline and naming validators after a file write." },
  { event: "PostToolUse", program: "dcc_programs_hook", argument: "after", matcher: MATCHER_6, timeoutMs: 10000, protected: true },
  { event: "PostToolUse", program: "dcc_review_mandatory_hook", argument: "after", matcher: MATCHER_7, timeoutMs: 10000, protected: false },
  { event: "PostToolUse", program: "dcc_studio_mandatory_hook", argument: "after", matcher: MATCHER_7, timeoutMs: 20000, protected: false },
  { event: "PostToolUse", program: "dcc_rules_single_test_hook", argument: "after", matcher: MATCHER_4, timeoutMs: 15000, protected: true },
  { event: "PostToolUseFailure", program: "dcc_rules_single_test_hook", argument: "after-failure", matcher: MATCHER_4, timeoutMs: 15000, protected: true },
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
