// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: guards/index (sektor guardów hooków Danaco Code).
// Odpowiedzialność: moduł agreguje publiczny interfejs guardów serwera oraz hooka hasła i
//   udostępnia pojedynczy punkt importu dla warstwy hooków. Moduł nie zawiera własnej logiki
//   i pełni wyłącznie rolę zbiorczego interfejsu ponownego eksportu.
// Zależności: moduły guardów z tego samego katalogu (accounts-guard, computer-access-guard,
//   config-guard, delete-guard, disk-guard, rm-target-guard, secrets-guard, guard, modules,
//   password, password-socket, session-marker oraz transcript).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

export { bindAccounts, GUARD_ACCOUNTS } from "./accounts-guard.ts";
export type { AccountsDeps, GuardAccountsPort } from "./accounts-guard.ts";
export { bindComputerAccessGuard, GUARD_COMPUTER } from "./computer-access-guard.ts";
export { bindConfigGuard, GUARD_CONFIG } from "./config-guard.ts";
export { bindDeleteGuard } from "./delete-guard.ts";
export { bindDiskGuard, diskGuardHook } from "./disk-guard.ts";
export { bindRmTargetGuard } from "./rm-target-guard.ts";
export { bindSecretsGuard, secretsGuardHook } from "./secrets-guard.ts";
export type { GuardSystem } from "./secrets-guard.ts";
export { guardHook, guardMain, recognize } from "./guard.ts";
export type { GuardContext, GuardModules } from "./guard.ts";
export { bannerMessages, bindGuardModules } from "./modules.ts";
export type { ComposedGuards, ModulesDeps } from "./modules.ts";
export { passwordContext, passwordMain, runCommand, PASSWORD } from "./password.ts";
export type { PasswordContext } from "./password.ts";
export { descriptorConnection, fileUserDirectory, invokeSocket, passwordSocketMain, socketService } from "./password-socket.ts";
export { SESSION_MARKER, deadMarkers, loggerSyslog, sessionMarkerContext } from "./session-marker.ts";
export type { SessionMarkerContext } from "./session-marker.ts";
export { cleanFile, cleanInBackground, originByPromptId, spawnDetachedProcess, transcriptMain } from "./transcript.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
