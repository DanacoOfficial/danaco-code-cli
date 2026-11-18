// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł guardu celu rm (wołany przez guard narzędzi, grupa GUARD). Odpowiada za zawrócenie do
// modelu
// polecenia `rm` albo `rmdir` z celem, którego nie da się ustalić bez wykonania: podstawienia,
// samej zmiennej, symbolu wieloznacznego przy zmiennej, `~`, `..` albo po `cd`. Model zapisuje
// wtedy
// cel pełną dosłowną ścieżką. Port `guards/rm_target_guard.py` serwera.

import { lastPart, properCommand, pyMatch, pyRe, segments, withoutHeredoc } from "./secrets-guard.ts";
import type { GuardContext } from "./secrets-guard.ts";

// --- Polecenia i wzorce celu ---
/** Polecenia usuwające. */
const REMOVING: ReadonlySet<string> = new Set(["rm", "rmdir"]);
/** Polecenia zmieniające katalog bieżący. */
const DIRECTORY_CHANGING: ReadonlySet<string> = new Set(["cd", "pushd", "popd"]);
/** Symbol wieloznaczny w celu. */
const WILDCARD = pyRe(String.raw`[*?\[]`);
/** Cel złożony wyłącznie ze zmiennej. */
const VARIABLE_ONLY = pyRe(String.raw`^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/*$`);
/** Podstawienie polecenia w argumentach `rm`. */
const RM_PLACEHOLDER = pyRe(String.raw`(^|[\s;&|(])(?:\S*/)?(?:rm|rmdir)\s[^\n;&|]*(\$\(|` + "`)");
/** Człon `..` w ścieżce. */
const PARENT_PART = pyRe(String.raw`(^|/)\.\.(/|$)`);
/** Wstępny test obecności `rm` albo `rmdir` w poleceniu. */
const RM_PRESENT = pyRe(String.raw`(^|[\s;&|(/])(rm|rmdir)(\s|$)`);

/** Kontekst guardu celu rm: komunikaty i środowisko (zmienna `TMPDIR`). */
type RmTargetContext = Pick<GuardContext, "messages" | "env">;

// --- Ocena celu i polecenia ---
/** Zwraca powód, dla którego cel nie jest rozstrzygalny statycznie, albo `null`. */
function targetReason(target: string, afterCd: boolean, context: RmTargetContext): string | null {
  const bare = target.replaceAll('"', "").replaceAll("'", "");
  const wildcard = WILDCARD.test(bare);
  const msg = (key: string): string => context.messages.text(key);
  if (pyMatch(VARIABLE_ONLY, bare)) return msg("guard.rm_target.variable_only");
  if (bare.includes("$") && wildcard) return msg("guard.rm_target.variable_wildcard");
  if (bare.startsWith("~") && wildcard) return msg("guard.rm_target.home_wildcard");
  if (wildcard && PARENT_PART.test(bare)) return msg("guard.rm_target.parent_wildcard");
  if (wildcard && afterCd && !bare.startsWith("/")) return msg("guard.rm_target.relative_after_cd");
  return null;
}

/** Składa pełny komunikat odmowy z podpowiedzią katalogu tymczasowego. */
function rmTargetMessage(detail: string, context: RmTargetContext): string {
  const tmp = context.env["TMPDIR"] ?? "";
  const tmpHint = tmp ? context.messages.text("guard.rm_target.tmp_hint", { path: tmp }) : "";
  return context.messages.text("guard.rm_target.message", { detail, tmp_hint: tmpHint });
}

/** Zwraca powód odrzucenia polecenia albo `null`, gdy usuwanie (o ile jest) ma cel dosłowny. */
function evaluate(command: string, context: RmTargetContext): string | null {
  const text = withoutHeredoc(command);
  if (!RM_PRESENT.test(text)) return null;
  if (RM_PLACEHOLDER.test(text)) return rmTargetMessage(context.messages.text("guard.rm_target.substitution"), context);
  let afterCd = false;
  for (const words of segments(text)) {
    const proper = properCommand(words);
    if (proper.length === 0) continue;
    const name = lastPart(proper[0] ?? "");
    if (DIRECTORY_CHANGING.has(name)) {
      afterCd = true;
      continue;
    }
    if (!REMOVING.has(name)) continue;
    let optionsEnded = false;
    for (const argument of proper.slice(1)) {
      if (argument === "--" && !optionsEnded) {
        optionsEnded = true;
        continue;
      }
      if (argument.startsWith("-") && !optionsEnded) continue;
      const reason = targetReason(argument, afterCd, context);
      if (reason) return rmTargetMessage(context.messages.text("guard.rm_target.detail", { reason, argument }), context);
    }
  }
  return null;
}

/** Wiąże ocenę polecenia z komunikatami i środowiskiem. */
function bindRmTargetGuard(context: RmTargetContext): { evaluate(command: string): string | null } {
  return { evaluate: (command) => evaluate(command, context) };
}

export { REMOVING, DIRECTORY_CHANGING, targetReason, rmTargetMessage, evaluate, bindRmTargetGuard };
export type { RmTargetContext };
