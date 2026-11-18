// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Tryby uprawnień wybierane przez operatora i wynikające z nich reguły: pominięcie bramki,
// automatyczna akceptacja edycji i pominięcie potwierdzenia.

/** Tryb uprawnień wybrany przez operatora, sterujący zachowaniem bramki. */
type PermissionMode = "default" | "acceptEdits" | "dontAsk" | "bypassPermissions";

/** Lista wszystkich trybów uprawnień, do walidacji nazwy i iteracji. */
const PERMISSION_MODES: readonly PermissionMode[] = ["default", "acceptEdits", "dontAsk", "bypassPermissions"];

function isPermissionMode(value: string): value is PermissionMode {
  return (PERMISSION_MODES as readonly string[]).includes(value);
}

/** Zwraca tryb z łańcucha albo wartość zastępczą, gdy łańcuch nie jest trybem. */
function toPermissionMode(value: string, fallback: PermissionMode = "default"): PermissionMode {
  return isPermissionMode(value) ? value : fallback;
}

/** Czy bramkę należy pominąć: tryb bypass, dostępny i poza wykonaniem zdalnym. */
function bypassActive(mode: PermissionMode, isBypassAvailable: boolean, forRemoteExecution: boolean): boolean {
  return mode === "bypassPermissions" && isBypassAvailable && !forRemoteExecution;
}

/** Czy tryb automatycznie przyjmuje narzędzia edycji (tryb acceptEdits). */
function autoAcceptsEdits(mode: PermissionMode): boolean {
  return mode === "acceptEdits";
}

/** Czy tryb pomija pytanie o potwierdzenie (dontAsk albo bypass). */
function skipsConfirmation(mode: PermissionMode): boolean {
  return mode === "dontAsk" || mode === "bypassPermissions";
}

export { PERMISSION_MODES, isPermissionMode, toPermissionMode, bypassActive, autoAcceptsEdits, skipsConfirmation };
export type { PermissionMode };
