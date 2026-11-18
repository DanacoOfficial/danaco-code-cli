// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wbudowany handler straży Danaco (odpowiednik `danaco-guard-hook`): cel usuwania musi być pełną
// dosłowną ścieżką bezwzględną, bez zmiennych, podstawień i poprzedzającego `cd`. Zachowanie
// odtworzono z obserwowanego kontraktu, nie z kodu usługi.

import { allow, deny } from "./outcome.ts";
import type { DanacoHookOutcome } from "./outcome.ts";

/** Polecenia usuwania objęte strażą celu. */
const DELETE_COMMANDS: ReadonlySet<string> = new Set(["rm", "rmdir"]);

/** Czy argument jest pełną dosłowną ścieżką bezwzględną bez zmiennych, podstawień i wzorców. */
function isLiteralAbsolutePath(argument: string): boolean {
  if (!argument.startsWith("/")) return false;
  if (argument.includes("..")) return false;
  return !/[$`*?~]/.test(argument);
}

function baseOf(segment: string): string {
  return segment.trim().split(/\s+/)[0] ?? "";
}

/**
 * Odmawia usuwania, gdy polecenie poprzedza `cd`, brak jest celu albo którykolwiek cel nie jest
 * pełną dosłowną ścieżką bezwzględną. Polecenia bez członu usuwania przechodzą.
 */
function deleteGuard(command: string): DanacoHookOutcome {
  const segments = command.split(/&&|\|\||[;|]/).map((segment) => segment.trim());
  const deleteSegments = segments.filter((segment) => DELETE_COMMANDS.has(baseOf(segment)));
  if (deleteSegments.length === 0) return allow();
  const base = baseOf(deleteSegments[0] ?? "");
  if (segments.some((segment) => /^cd(\s|$)/.test(segment)))
    return deny(`[DANACO_ACCESS_NOTICE] Call of \`${base}\` rejected: no \`cd\` before the deletion.`, "cd before delete");
  for (const segment of deleteSegments) {
    const targets = segment.split(/\s+/).slice(1).filter((part) => !part.startsWith("-"));
    if (targets.length === 0)
      return deny(`[DANACO_ACCESS_NOTICE] Call of \`${base}\` rejected: a deletion target is required.`, "no target");
    for (const target of targets) {
      if (!isLiteralAbsolutePath(target)) {
        const notice =
          `[DANACO_ACCESS_NOTICE] Call of \`${base}\` rejected by the deletion target guard. ` +
          "Required: a full literal absolute path, with no variables or substitutions in the target.";
        return deny(notice, "non-literal deletion target");
      }
    }
  }
  return allow();
}

export { DELETE_COMMANDS, isLiteralAbsolutePath, deleteGuard };
