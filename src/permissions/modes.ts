// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł trybów uprawnień. Odpowiada za rozpoznanie trybu wybranego przez operatora
// oraz za reguły, które z trybu wynikają: pominięcie bramki, automatyczną akceptację
// edycji i pominięcie potwierdzenia.

// --- Dozwolone tryby i rozpoznanie wartości ---
type PermissionMode = "default" | "acceptEdits" | "dontAsk" | "bypassPermissions";

const PERMISSION_MODES: readonly PermissionMode[] = ["default", "acceptEdits", "dontAsk", "bypassPermissions"];

function isPermissionMode(value: string): value is PermissionMode {
  return (PERMISSION_MODES as readonly string[]).includes(value);
}

function toPermissionMode(value: string, fallback: PermissionMode = "default"): PermissionMode {
  return isPermissionMode(value) ? value : fallback;
}

// --- Reguły wynikające z trybu ---
function bypassActive(mode: PermissionMode, isBypassAvailable: boolean, forRemoteExecution: boolean): boolean {
  return mode === "bypassPermissions" && isBypassAvailable && !forRemoteExecution;
}

function autoAcceptsEdits(mode: PermissionMode): boolean {
  return mode === "acceptEdits";
}

function skipsConfirmation(mode: PermissionMode): boolean {
  return mode === "dontAsk" || mode === "bypassPermissions";
}

export { PERMISSION_MODES, isPermissionMode, toPermissionMode, bypassActive, autoAcceptsEdits, skipsConfirmation };
export type { PermissionMode };
