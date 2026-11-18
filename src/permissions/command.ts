// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł walidacji poleceń dla trybu acceptEdits. Odpowiada za podział polecenia powłoki
// na człony i uznanie ich za bezpieczne do automatycznej akceptacji bez pytania operatora.

// --- Wzorce i zbiór poleceń bezpiecznych do automatycznej akceptacji ---
/** Rozdzielacze członów polecenia powłoki: &&, ||, średnik, potok i nowa linia. */
const SEPARATORS = /\s*(?:&&|\|\||[;|]|\n)\s*/;

/** Wzorzec prostego argumentu ścieżkowego bez podstawień powłoki. */
const SIMPLE_ARGUMENT = /^['"]?[\w./~@=:+-]+['"]?$/;

/** Zbiór poleceń uznanych za bezpieczne do automatycznej akceptacji w trybie acceptEdits. */
const AUTO_EDIT_SAFE: ReadonlySet<string> = new Set([
  "cat",
  "ls",
  "pwd",
  "echo",
  "grep",
  "rg",
  "head",
  "tail",
  "wc",
  "which",
  "true",
  "test",
  "touch",
]);

// --- Podział polecenia i walidacja członów ---
/** Dzieli polecenie na człony po rozdzielaczach powłoki i usuwa człony puste. */
function splitCommands(command: string): string[] {
  return command
    .split(SEPARATORS)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

/** Zwraca nazwę polecenia bazowego członu, czyli pierwszy człon przed białym znakiem. */
function baseCommand(segment: string): string {
  const [head] = segment.split(/\s+/);
  return head ?? "";
}

/** Czy wywołanie touch ma wyłącznie proste argumenty ścieżkowe. */
function touchIsSimple(segment: string): boolean {
  const parts = segment.split(/\s+/).slice(1);
  return parts.every((part) => SIMPLE_ARGUMENT.test(part));
}

/** Zwraca allow, gdy wszystkie człony są bezpieczne; w innym wypadku passthrough. */
function validateForAcceptEdits(command: string): "allow" | "passthrough" {
  const segments = splitCommands(command);
  if (segments.length === 0) return "passthrough";
  for (const segment of segments) {
    const base = baseCommand(segment);
    if (!AUTO_EDIT_SAFE.has(base)) return "passthrough";
    if (base === "touch" && !touchIsSimple(segment)) return "passthrough";
  }
  return "allow";
}

export { AUTO_EDIT_SAFE, splitCommands, baseCommand, touchIsSimple, validateForAcceptEdits };
