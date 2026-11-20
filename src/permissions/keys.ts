// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: keys (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł definiuje grupę zmiennych konfiguracji PERMISSION wraz z wartościami
//   domyślnymi, obejmującą tryb domyślny, lokalizacje plików ustawień, klasyfikację narzędzi i ich
//   ścieżek, reguły walidacji poleceń powłoki, parametry klasyfikatora bezpieczeństwa oraz parametry
//   trybu automatycznego i propozycji uprawnień.
// Zależności: moduł korzysta z funkcji defineGroup modułu config.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup } from "../config/index.ts";

/**
 * Definicja grupy zmiennych konfiguracji PERMISSION wraz z wartością domyślną każdej zmiennej. Lista
 * REMOTE_TOOLS wskazuje narzędzia, których wykonanie podąża za celem sesji; przy celu zdalnym ich działania
 * są klasyfikowane jako sieciowe (REMOTE_AS_NETWORK) z hostem celu. Lista NETWORK_COMMANDS wskazuje programy
 * powłoki łączące się z hostem zdalnym, a CLASSIFIER_TARGET_CONTEXT włącza opis celu w zapytaniu klasyfikatora. Wpis
 * listy TOOL_PATHS ma postać „nazwa_narzędzia=dostęp:pole|pole”, wpis listy
 * ACCEPT_EDITS_BLOCKED_OPTIONS postać „polecenie:opcja”, a wpis listy TOOL_ALIASES postać
 * „nazwa=narzędzie”. Grupa obejmuje tryb domyślny, lokalizacje plików ustawień, zbiory narzędzi i ich
 * ścieżek, reguły walidacji poleceń powłoki, parametry klasyfikatora bezpieczeństwa oraz parametry
 * trybu automatycznego i propozycji uprawnień.
 */
const PERMISSION = defineGroup("PERMISSION", {
  MODE_DEFAULT: { kind: "string", fallback: "default" },
  RULES_PATH: { kind: "optional" },
  ALWAYS_ALLOW: { kind: "list", fallback: [] },
  CLASSIFIER_ENABLED: { kind: "boolean", fallback: false },
  BYPASS_AVAILABLE: { kind: "boolean", fallback: false },
  DENY_INSTEAD_OF_PROMPTING: { kind: "boolean", fallback: false },
  SETTINGS_DIR_NAME: { kind: "string", fallback: ".danaco" },
  SETTINGS_FILE: { kind: "string", fallback: "settings.json" },
  LOCAL_SETTINGS_FILE: { kind: "string", fallback: "settings.local.json" },
  MANAGED_SETTINGS_PATH: { kind: "optional" },
  MANAGED_DROPIN_DIR_NAME: { kind: "string", fallback: "managed-settings.d" },
  SETTINGS_MAX_BYTES: { kind: "number", fallback: 1048576 },
  TRUSTED_PROJECT_ROOTS: { kind: "list", fallback: [] },
  PROTECTED_PATHS: {
    kind: "list",
    fallback: [
      ".git", ".danaco", ".vscode", ".idea", ".husky", ".cargo", ".devcontainer", ".yarn", ".mvn", ".gitconfig", ".gitmodules",
      ".bashrc", ".bash_profile", ".zshrc", ".zprofile", ".profile",
    ],
  },
  EDIT_TOOLS: { kind: "list", fallback: ["Write", "Edit", "MultiEdit", "NotebookEdit"] },
  SHELL_TOOLS: { kind: "list", fallback: ["Bash"] },
  SHELL_CWD_FIELDS: { kind: "list", fallback: ["cwd"] },
  COMMAND_WRAPPERS: {
    kind: "list",
    fallback: [
      "sh", "bash", "zsh", "dash", "env", "sudo", "doas", "su", "xargs", "eval", "exec", "command", "builtin", "nohup", "time", "timeout",
      "nice", "ionice", "stdbuf", "setsid", "watch", "strace",
    ],
  },
  TOOL_ALIASES: { kind: "list", fallback: ["WebFetch=Fetch", "WebSearch=SearchWeb", "Glob=SearchFile", "Grep=SearchContent", "Jobs=Work"] },
  TOOL_PATHS: {
    kind: "list",
    fallback: [
      "Read=read:file_path|paths",
      "SearchContent=read:path|paths",
      "SearchFile=read:path|pattern",
      "Stat=read:paths",
      "Write=write:file_path|path|paths",
      "Write=read:content_from",
      "Edit=write:file_path|path|paths",
      "MultiEdit=write:file_path|path",
      "NotebookEdit=write:file_path|notebook_path|path|paths",
      "Delete=write:paths",
      "SearchCode=read:path",
      "Bash=read:cwd|stdin_file",
      "PowerShell=read:cwd",
      "MediaRead=read:file_path",
      "Bash=write?:save_to",
      "GitStatus=read:repo",
      "GitDiff=read:repo",
      "GitLog=read:repo",
      "GitShow=read:repo",
      "GitBranch=write?:repo",
      "GitCommit=write?:repo",
      "GitStage=write?:repo",
      "GitCheckpoint=write?:repo",
      "GitReview=read:repo",
      "Lsp=read:file|root",
    ],
  },
  REMOTE_TOOLS: {
    kind: "list",
    fallback: [
      "Bash", "Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "Delete", "SearchFile", "SearchContent", "Stat",
      "GitStatus", "GitDiff", "GitLog", "GitShow", "GitBranch", "GitCommit", "GitStage", "GitCheckpoint", "GitReview",
    ],
  },
  REMOTE_AS_NETWORK: { kind: "boolean", fallback: true },
  NETWORK_COMMANDS: { kind: "list", fallback: ["ssh", "scp", "sftp", "rsync", "sshfs", "mosh"] },
  CLASSIFIER_TARGET_CONTEXT: { kind: "boolean", fallback: true },
  PLAN_ALLOWED_TOOLS: { kind: "list", fallback: ["ExitPlanMode", "AskUserQuestion", "TaskCreate", "TaskUpdate"] },
  ACCEPT_EDITS_COMMANDS: {
    kind: "list",
    fallback: ["cat", "ls", "pwd", "echo", "grep", "rg", "head", "tail", "wc", "which", "true", "test", "touch"],
  },
  ACCEPT_EDITS_WRITE_COMMANDS: { kind: "list", fallback: ["touch"] },
  ACCEPT_EDITS_BLOCKED_OPTIONS: { kind: "list", fallback: ["rg:--pre", "rg:--hostname-bin", "test:-v", "test:-R"] },
  SAFE_REDIRECT_TARGETS: { kind: "list", fallback: ["/dev/null"] },
  COMMAND_MAX_CHARS: { kind: "number", fallback: 32768 },
  COMMAND_MAX_DEPTH: { kind: "number", fallback: 16 },
  CLASSIFIER_SCOPE: { kind: "string", fallback: "auto" },
  CLASSIFIER_MODEL: { kind: "string", fallback: "" },
  CLASSIFIER_TIMEOUT_MS: { kind: "number", fallback: 15000 },
  CLASSIFIER_MAX_TOKENS: { kind: "number", fallback: 1024 },
  CLASSIFIER_CONTEXT_ITEMS: { kind: "number", fallback: 20 },
  CLASSIFIER_CONTEXT_CHARS: { kind: "number", fallback: 12000 },
  CLASSIFIER_PROMPT_PATH: { kind: "optional" },
  AUTO_SAFE_TOOLS: {
    kind: "list",
    fallback: ["TaskCreate", "TaskUpdate", "TaskGet", "TaskList", "AskUserQuestion", "ExitPlanMode"],
  },
  AUTO_MAX_CONSECUTIVE_DENIALS: { kind: "number", fallback: 3 },
  AUTO_MAX_TOTAL_DENIALS: { kind: "number", fallback: 20 },
  SUGGESTION_PREFIX_WORDS: { kind: "number", fallback: 2 },
  UPDATE_MAX_ITEMS: { kind: "number", fallback: 4096 },
  SUGGESTION_EXACT_COMMANDS: {
    kind: "list",
    fallback: [
      "sh", "bash", "zsh", "env", "sudo", "doas", "su", "xargs", "eval", "exec", "command", "nohup", "time", "timeout",
      "nice", "ssh", "watch", "strace", "python", "python3", "node", "bun", "perl", "ruby",
    ],
  },
});

export { PERMISSION };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
