// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: glob (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł dopasowuje ścieżkę do wzorca w stylu gitignore względem katalogu podstawy,
//   obsługując gwiazdkę, podwójną gwiazdkę, znak zapytania oraz klasy znaków; wzorzec nie jest
//   zamieniany na wyrażenie regularne.
// Zależności: moduł nie korzysta z innych modułów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

interface ClassRange {
  from: number;
  to: number;
}

/** Człon wzorca w obrębie jednego segmentu ścieżki. */
type Token =
  | { kind: "literal"; char: string }
  | { kind: "any" }
  | { kind: "star" }
  | { kind: "class"; negated: boolean; ranges: readonly ClassRange[] };

type SegmentPattern = { kind: "globstar" } | { kind: "segment"; tokens: readonly Token[] };

interface CompiledGlob {
  anchored: boolean;
  segments: readonly SegmentPattern[];
}

interface ParsedClass {
  token: Token;
  next: number;
}

const SEPARATOR = "/";
const ESCAPE = "\\";
const GLOBSTAR = "**";

function codeOf(char: string): number {
  return char.codePointAt(0) ?? -1;
}

/** Rozbiera klasę znaków; klasa niezamknięta daje brak wyniku. */
function parseClass(chars: readonly string[], start: number): ParsedClass | undefined {
  let index = start;
  const negated = chars[index] === "!" || chars[index] === "^";
  if (negated) index++;
  const ranges: ClassRange[] = [];
  for (let first = true; index < chars.length; first = false) {
    let char = chars[index] ?? "";
    if (char === "]" && !first) return { token: { kind: "class", negated, ranges }, next: index + 1 };
    if (char === ESCAPE && index + 1 < chars.length) {
      index++;
      char = chars[index] ?? "";
    }
    const end = chars[index + 2];
    if (chars[index + 1] === "-" && end !== undefined && end !== "]") {
      ranges.push({ from: codeOf(char), to: codeOf(end) });
      index += 3;
    } else {
      ranges.push({ from: codeOf(char), to: codeOf(char) });
      index++;
    }
  }
  return undefined;
}

/** Znak po odwrotnym ukośniku jest dosłowny. */
function tokenize(segment: string): Token[] {
  const chars = Array.from(segment);
  const tokens: Token[] = [];
  let index = 0;
  while (index < chars.length) {
    const char = chars[index] ?? "";
    const parsed = char === "[" ? parseClass(chars, index + 1) : undefined;
    if (parsed !== undefined) {
      tokens.push(parsed.token);
      index = parsed.next;
      continue;
    }
    if (char === ESCAPE && index + 1 < chars.length) {
      tokens.push({ kind: "literal", char: chars[index + 1] ?? "" });
      index += 2;
      continue;
    }
    if (char === "?") tokens.push({ kind: "any" });
    else if (char !== "*") tokens.push({ kind: "literal", char });
    else if (tokens[tokens.length - 1]?.kind !== "star") tokens.push({ kind: "star" });
    index++;
  }
  return tokens;
}

/** Rozbiera wzorzec: ukośnik wiodący albo wewnętrzny kotwiczy go w podstawie. */
function compile(pattern: string): CompiledGlob {
  const collapsed = pattern.replace(/\/{2,}/g, SEPARATOR).replace(/^(?:\.\/)+/, "");
  const trimmed = collapsed.endsWith(SEPARATOR) ? collapsed.slice(0, -1) : collapsed;
  const names = trimmed.split(SEPARATOR).filter((name) => name !== "" && name !== ".");
  const segments = names.map(
    (name): SegmentPattern => (name === GLOBSTAR ? { kind: "globstar" } : { kind: "segment", tokens: tokenize(name) }),
  );
  return { anchored: trimmed.includes(SEPARATOR), segments };
}

function accepts(token: Token, char: string): boolean {
  if (token.kind === "literal") return token.char === char;
  if (token.kind !== "class") return token.kind === "any";
  const code = codeOf(char);
  return token.ranges.some((range) => code >= range.from && code <= range.to) !== token.negated;
}

/** Dopasowuje cały segment ścieżki do członów wzorca. */
function matchSegment(tokens: readonly Token[], text: string): boolean {
  const chars = Array.from(text);
  let tokenIndex = 0;
  let charIndex = 0;
  let starToken = -1;
  let starChar = 0;
  while (charIndex < chars.length) {
    const token = tokens[tokenIndex];
    if (token?.kind === "star") {
      starToken = tokenIndex++;
      starChar = charIndex;
    } else if (token !== undefined && accepts(token, chars[charIndex] ?? "")) {
      tokenIndex++;
      charIndex++;
    } else if (starToken !== -1) {
      tokenIndex = starToken + 1;
      charIndex = ++starChar;
    } else return false;
  }
  while (tokens[tokenIndex]?.kind === "star") tokenIndex++;
  return tokenIndex === tokens.length;
}

/** Wyczerpanie wzorca na ścieżce albo na jej katalogu nadrzędnym jest dopasowaniem. */
function matchAnchored(pattern: readonly SegmentPattern[], target: readonly string[]): boolean {
  let reachable = new Set<number>([0]);
  for (const segment of pattern) {
    const next = new Set<number>();
    if (segment.kind === "globstar") {
      for (let step = Math.min(...reachable); step <= target.length; step++) next.add(step);
    } else {
      for (const position of reachable) {
        const name = target[position];
        if (name !== undefined && matchSegment(segment.tokens, name)) next.add(position + 1);
      }
    }
    if (next.size === 0) return false;
    reachable = next;
  }
  return true;
}

/** Segmenty ścieżki bezwzględnej po leksykalnym rozwiązaniu „.” i „..”. */
function absoluteSegments(path: string): string[] | undefined {
  if (!path.startsWith(SEPARATOR)) return undefined;
  const segments: string[] = [];
  for (const name of path.split(SEPARATOR)) {
    if (name === "..") segments.pop();
    else if (name !== "" && name !== ".") segments.push(name);
  }
  return segments;
}

/** Ścieżka spoza podstawy albo równa podstawie daje brak wyniku. */
function segmentsUnder(path: string, base: string): string[] | undefined {
  const target = absoluteSegments(path);
  const root = absoluteSegments(base);
  if (target === undefined || root === undefined || target.length <= root.length) return undefined;
  return root.every((name, index) => target[index] === name) ? target.slice(root.length) : undefined;
}

/**
 * Sprawdza, czy ścieżka bezwzględna pasuje do wzorca liczonego od katalogu podstawy. Wzorzec bez
 * ukośnika pasuje na dowolnej głębokości poniżej podstawy.
 *
 * @param pattern Wzorzec w stylu gitignore.
 * @param path Ścieżka bezwzględna poddawana dopasowaniu.
 * @param base Katalog podstawy, względem którego liczony jest wzorzec.
 * @returns Wartość logiczna „prawda”, gdy ścieżka pasuje do wzorca.
 */
function matchGlob(pattern: string, path: string, base: string): boolean {
  const target = segmentsUnder(path, base);
  if (target === undefined) return false;
  const glob = compile(pattern);
  const single = glob.segments[0];
  if (single === undefined) return false;
  if (glob.anchored) return matchAnchored(glob.segments, target);
  return single.kind === "globstar" || target.some((name) => matchSegment(single.tokens, name));
}

export { matchGlob };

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
