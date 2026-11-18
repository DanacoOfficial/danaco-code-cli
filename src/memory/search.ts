// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyszukiwania w pamięci. Odpowiada za tokenizację tekstu z pełnym Unicode, indeks
// odwrócony z rankingiem BM25, podświetlenie trafień oraz interfejs retrievera, pod który można
// podłączyć w przyszłości wyszukiwanie wektorowe bez zmiany wywołujących.

// --- Dokument, wynik i interfejs retrievera ---
/**
 * Dokument indeksowany: identyfikator, tekst i opcjonalne pola dodatkowe do filtrowania.
 */
interface SearchDocument {
  readonly id: string;
  readonly text: string;
  readonly fields?: Readonly<Record<string, string>>;
}

/**
 * Trafienie: dokument, wynik rankingu i fragmenty tekstu z podświetlonymi tokenami.
 */
interface SearchHit {
  readonly id: string;
  readonly score: number;
  readonly highlights: readonly string[];
}

/**
 * Wspólny interfejs retrieverów: leksykalnego (BM25) i przyszłego wektorowego.
 */
interface Retriever {
  add(document: SearchDocument): void;
  remove(id: string): boolean;
  search(query: string, limit?: number): readonly SearchHit[];
  readonly size: number;
}

/**
 * Parametry BM25 z domyślnymi wartościami literaturowymi; eksportowane, żeby operator mógł je
 * zmienić bez edycji kodu.
 */
interface Bm25Params {
  readonly k1: number;
  readonly b: number;
}

/**
 * Domyślne parametry BM25: k1 = 1.2, b = 0.75.
 */
const DEFAULT_BM25: Bm25Params = { k1: 1.2, b: 0.75 };

/**
 * Domyślna liczba wyników i długość fragmentu podświetlenia w znakach.
 */
const DEFAULT_LIMIT = 10;
const SNIPPET_RADIUS = 40;

// --- Tokenizacja ---
/**
 * Dzieli tekst na tokeny liter i cyfr dowolnego alfabetu, sprowadzone do małych liter; znaki
 * interpunkcyjne i białe są separatorami.
 */
function tokenize(text: string): readonly string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

// --- Indeks BM25 ---
/**
 * Retriever leksykalny z rankingiem BM25 nad indeksem odwróconym. Dodanie dokumentu o istniejącym
 * identyfikatorze zastępuje poprzedni; wyszukiwanie zwraca wyniki posortowane malejąco.
 */
class Bm25Index implements Retriever {
  readonly #params: Bm25Params;
  readonly #documents = new Map<string, SearchDocument>();
  readonly #lengths = new Map<string, number>();
  readonly #postings = new Map<string, Map<string, number>>();

  constructor(params: Bm25Params = DEFAULT_BM25) {
    this.#params = params;
  }

  /**
   * Liczba dokumentów w indeksie.
   */
  get size(): number {
    return this.#documents.size;
  }

  /**
   * Dodaje albo zastępuje dokument i aktualizuje indeks odwrócony.
   */
  add(document: SearchDocument): void {
    this.remove(document.id);
    const tokens = tokenize(document.text);
    this.#documents.set(document.id, document);
    this.#lengths.set(document.id, tokens.length);
    for (const token of tokens) {
      const posting = this.#postings.get(token) ?? new Map<string, number>();
      posting.set(document.id, (posting.get(document.id) ?? 0) + 1);
      this.#postings.set(token, posting);
    }
  }

  /**
   * Usuwa dokument i jego wpisy z indeksu odwróconego; zwraca, czy dokument istniał.
   */
  remove(id: string): boolean {
    if (!this.#documents.has(id)) return false;
    this.#documents.delete(id);
    this.#lengths.delete(id);
    for (const [token, posting] of this.#postings) {
      posting.delete(id);
      if (posting.size === 0) this.#postings.delete(token);
    }
    return true;
  }

  /**
   * Szuka dokumentów dla zapytania: BM25 po tokenach zapytania, wyniki posortowane malejąco,
   * ograniczone do limitu; puste zapytanie daje pustą listę.
   */
  search(query: string, limit = DEFAULT_LIMIT): readonly SearchHit[] {
    const terms = [...new Set(tokenize(query))];
    if (terms.length === 0 || this.#documents.size === 0) return [];
    const total = this.#documents.size;
    let lengthSum = 0;
    for (const length of this.#lengths.values()) lengthSum += length;
    const average = lengthSum / total;
    const scores = new Map<string, number>();
    for (const term of terms) {
      const posting = this.#postings.get(term);
      if (!posting) continue;
      const idf = Math.log(1 + (total - posting.size + 0.5) / (posting.size + 0.5));
      for (const [id, frequency] of posting) {
        const length = this.#lengths.get(id) ?? 0;
        const denominator = frequency + this.#params.k1 * (1 - this.#params.b + (this.#params.b * length) / (average || 1));
        scores.set(id, (scores.get(id) ?? 0) + idf * ((frequency * (this.#params.k1 + 1)) / denominator));
      }
    }
    return [...scores.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([id, score]) => ({ id, score, highlights: highlight(this.#documents.get(id)?.text ?? "", terms) }));
  }
}

// --- Podświetlenie trafień ---
/**
 * Buduje fragmenty tekstu wokół pierwszego wystąpienia każdego tokenu zapytania, z tokenem
 * ujętym w podwójne gwiazdki; fragmenty są przycinane do promienia i oznaczone wielokropkiem.
 */
function highlight(text: string, terms: readonly string[]): readonly string[] {
  const lower = text.toLowerCase();
  const snippets: string[] = [];
  for (const term of terms) {
    const at = lower.indexOf(term);
    if (at === -1) continue;
    const start = Math.max(0, at - SNIPPET_RADIUS);
    const end = Math.min(text.length, at + term.length + SNIPPET_RADIUS);
    const marked = text.slice(start, at) + "**" + text.slice(at, at + term.length) + "**" + text.slice(at + term.length, end);
    snippets.push((start > 0 ? "…" : "") + marked + (end < text.length ? "…" : ""));
  }
  return snippets;
}

export { tokenize, Bm25Index, highlight, DEFAULT_BM25, DEFAULT_LIMIT, SNIPPET_RADIUS };
export type { SearchDocument, SearchHit, Retriever, Bm25Params };
