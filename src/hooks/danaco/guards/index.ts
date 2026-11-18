// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zbiorczy guardów serwera i hasła Danaco Official. Udostępnia hook guardów, składanie
// guardów pomocniczych, moduły hasła, znacznika sesji, gniazda i transkryptu oraz wiązania
// pozostałych guardów (konfiguracji, sekretów, dysku, dostępu do komputera, celu rm, kasowania, kont).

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
