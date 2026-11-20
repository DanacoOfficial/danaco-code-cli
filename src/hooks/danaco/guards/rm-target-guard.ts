// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: rm-target-guard (sektor guardów hooków Danaco Code).
// Odpowiedzialność: moduł stanowi guard celu polecenia usuwania, uruchamiany przez guard
//   narzędzi (grupa GUARD). Zawraca do modelu polecenie `rm` albo `rmdir`, którego celu nie da
//   się ustalić statycznie, bez wykonania (podstawienie, zmienna, symbol wieloznaczny przy
//   zmiennej, znak `~`, segment `..` albo cel zależny od wcześniejszego polecenia `cd`). W takiej
//   sytuacji model podaje cel pełną, dosłowną ścieżką.
// Zależności: wspólna warstwa guardów udostępniająca analizę poleceń powłoki oraz prymitywy
//   zgodności wyrażeń regularnych z Pythonem.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { lastPart, properCommand, pyMatch, pyRe, segments, withoutHeredoc } from "./secrets-guard.ts";
import type { GuardContext } from "./secrets-guard.ts";

const REMOVING: ReadonlySet<string> = new Set(["rm", "rmdir"]);
const DIRECTORY_CHANGING: ReadonlySet<string> = new Set(["cd", "pushd", "popd"]);
const WILDCARD = pyRe(String.raw`[*?\[]`);
const VARIABLE_ONLY = pyRe(String.raw`^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/*$`);
const RM_PLACEHOLDER = pyRe(String.raw`(^|[\s;&|(])(?:\S*/)?(?:rm|rmdir)\s[^\n;&|]*(\$\(|` + "`)");
const PARENT_PART = pyRe(String.raw`(^|/)\.\.(/|$)`);
/** Wstępny test obecności `rm` albo `rmdir` w poleceniu. */
const RM_PRESENT = pyRe(String.raw`(^|[\s;&|(/])(rm|rmdir)(\s|$)`);

type RmTargetContext = Pick<GuardContext, "messages" | "env">;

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

function bindRmTargetGuard(context: RmTargetContext): { evaluate(command: string): string | null } {
  return { evaluate: (command) => evaluate(command, context) };
}

export { REMOVING, DIRECTORY_CHANGING, targetReason, rmTargetMessage, evaluate, bindRmTargetGuard };
export type { RmTargetContext };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
