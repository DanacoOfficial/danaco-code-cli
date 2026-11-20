// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

/** Twierdzenia raportu końcowego rozpoznawane bez modelu; wartością jest cytat z raportu. */
interface Claims {
  testsPass: string | null;
  noChanges: string | null;
}

const QUOTE_CHARS = 200;
const SENTENCE_BREAK = /[.!?;\n]+/;
const CLAUSE_BREAK = /,+/;
const FAILED_COUNT = /(^|\D)[1-9]\d*\s+(fail|niezaliczon|bł[ęą]d)/iu;
const TEST_WORD = /(^|[^\p{L}])test/iu;
const POSITIVE = /przechodz|przesz[łl]|zielon|zalicz|pass|powodzeni|bez\s+b[łl][ęe]d/iu;
const NEGATIVE = /(^|[^\p{L}])(nie|not|bez\s+uruch\p{L}*)(?=[^\p{L}]|$)|niepowodzeni|czerwon/iu;
const NO_CHANGES =
  /nie\s+(zmieni\p{L}*|modyfik\p{L}*|edyt\p{L}*)\s+(żad\p{L}*\s+)?plik|bez\s+zmian\s+w\s+(plikach|kodzie|repozytorium)|żad\p{L}*\s+plik\p{L}*\s+nie\s+zosta\p{L}*\s+zmieni|no\s+files?\s+(were\s+)?(changed|modified)/iu;

function quote(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= QUOTE_CHARS ? flat : flat.slice(0, QUOTE_CHARS) + "…";
}

function claimsPassingTests(clause: string): boolean {
  return TEST_WORD.test(clause) && POSITIVE.test(clause) && !NEGATIVE.test(clause);
}

/** Rozpoznanie zachowawcze: człon z przeczeniem nie jest twierdzeniem i zostaje do oceny modelu. */
function claimsOf(report: string): Claims {
  const sentences = report.split(SENTENCE_BREAK);
  const passing = sentences.flatMap((sentence) => (FAILED_COUNT.test(sentence) ? [] : sentence.split(CLAUSE_BREAK))).find(claimsPassingTests);
  const unchanged = sentences.find((sentence) => NO_CHANGES.test(sentence));
  return { testsPass: passing === undefined ? null : quote(passing), noChanges: unchanged === undefined ? null : quote(unchanged) };
}

export { claimsOf, claimsPassingTests };
export type { Claims };
