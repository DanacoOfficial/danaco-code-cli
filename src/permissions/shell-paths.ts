// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: shell-paths (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł wyodrębnia ścieżki z argumentów polecenia powłoki, odnosi ścieżki względne
//   do katalogu polecenia oraz rozpoznaje ścieżki zawierające człon należący do zbioru nazw
//   chronionych.
// Zależności: moduł korzysta z funkcji optionValues i patternBase modułu shell-safety oraz z typu
//   analizy polecenia modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { optionValues, patternBase } from "./shell-safety.ts";
import type { CommandAnalysis } from "./types.ts";

/**
 * Operand polecenia powłoki rozpoznany jako potencjalna ścieżka. Pole `raw` zawiera postać surową,
 * pole `path` postać odniesioną do katalogu polecenia, pole `hidden` znacznik niemożności ustalenia
 * celu przed uruchomieniem, pole `pattern` znacznik wzorca nazw, a pole `pathLike` znacznik postaci
 * przypominającej ścieżkę.
 */
interface ShellOperand {
  raw: string;
  path: string;
  hidden: boolean;
  pattern: boolean;
  pathLike: boolean;
}

const EXPANSION = /^=|[$`{]/;
const PATTERN = /[*?[]/;
const SEPARATOR = "/";
const HOME = "~";
const PARENT = "..";
const OPTION = "-";

function looksLikePath(value: string): boolean {
  return value.includes(SEPARATOR) || value.startsWith(HOME) || value === PARENT;
}

/**
 * Odnosi ścieżkę względną do katalogu polecenia; ścieżka bezwzględna oraz ścieżka rozpoczynająca się
 * od katalogu domowego pozostają bez zmiany.
 *
 * @param path Ścieżka operandu.
 * @param base Katalog polecenia albo wartość undefined.
 * @returns Ścieżka odniesiona do katalogu polecenia.
 */
function anchorPath(path: string, base: string | undefined): string {
  if (base === undefined || path.startsWith(SEPARATOR) || path.startsWith(HOME)) return path;
  return base.endsWith(SEPARATOR) ? `${base}${path}` : `${base}${SEPARATOR}${path}`;
}

function candidates(argument: string): string[] {
  return argument.startsWith(OPTION) ? optionValues(argument) : [argument];
}

function operandOf(raw: string, base: string | undefined): ShellOperand {
  const pathLike = looksLikePath(raw);
  const at = raw.search(PATTERN);
  const pattern = at !== -1;
  const hidden = EXPANSION.test(raw) || (pattern && raw.slice(at).split(SEPARATOR).includes(PARENT));
  return { raw, path: hidden ? raw : anchorPath(patternBase(raw, at), base), hidden, pattern, pathLike };
}

/**
 * Wyznacza listę operandów polecenia powłoki na podstawie analizy polecenia, obejmując argumenty
 * poleceń wraz z wartościami opcji i pomijając powtórzenia.
 *
 * @param analysis Wynik analizy polecenia powłoki.
 * @param base Katalog polecenia albo wartość undefined.
 * @returns Lista rozpoznanych operandów polecenia.
 */
function shellOperands(analysis: CommandAnalysis, base: string | undefined): ShellOperand[] {
  const texts = analysis.commands.flatMap((simple) => simple.args.flatMap(candidates)).filter((text) => text !== "");
  return [...new Set(texts)].map((text) => operandOf(text, base));
}

/**
 * Ustala katalog polecenia na podstawie pierwszego niepustego pola z podanej listy pól wejścia.
 *
 * @param input Wejście wywołania narzędzia.
 * @param fields Lista nazw pól przeszukiwanych w kolejności.
 * @returns Katalog polecenia albo wartość undefined, gdy żadne pole nie niesie wartości.
 */
function shellBase(input: unknown, fields: readonly string[]): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const record = input as Record<string, unknown>;
  for (const field of fields) {
    const value = Object.hasOwn(record, field) ? record[field] : undefined;
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return undefined;
}

/**
 * Sprawdza, czy ścieżka zawiera człon o nazwie należącej do zbioru nazw chronionych.
 *
 * @param path Ścieżka poddawana sprawdzeniu.
 * @param names Zbiór nazw członów uznawanych za chronione.
 * @returns Wartość logiczna „prawda”, gdy ścieżka zawiera chroniony człon.
 */
function isProtectedPath(path: string, names: ReadonlySet<string>): boolean {
  return path.split(SEPARATOR).some((segment) => names.has(segment));
}

export { anchorPath, shellOperands, shellBase, isProtectedPath };
export type { ShellOperand };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
