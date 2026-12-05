// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/memory/search.ts
// Responsibility:   Moduł search.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: memory/search — wyszukiwanie pełnotekstowe w pamięci.
 *
 * Odpowiedzialność: moduł udostępnia indeks wyszukiwania w probabilistycznym modelu rankingowym Okapi za abstrakcyjnym
 * interfejsem retrievera, co pozwala w przyszłości zastąpić go wyszukiwaniem wektorowym bez zmiany
 * punktów wywołania. Indeks obsługuje dodawanie i usuwanie dokumentów, zapytania z rankingiem
 * trafień oraz wyznaczanie fragmentów podświetlonych wokół dopasowanych tokenów.
 *
 * Zależności: moduł nie korzysta z innych modułów produktu ani z bibliotek zewnętrznych.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

/**
 * Dokument indeksu wyszukiwania: identyfikator, tekst oraz opcjonalne pola nazwane.
 */
interface SearchDocument {
  readonly id: string;
  readonly text: string;
  readonly fields?: Readonly<Record<string, string>>;
}

/**
 * To trafienie wyszukiwania: identyfikator dokumentu, wynik rankingowy oraz fragmenty z wyróżnieniem.
 */
interface SearchHit {
  readonly id: string;
  readonly score: number;
  readonly highlights: readonly string[];
}

/**
 * To abstrakcja indeksu wyszukiwania udostępniająca dodawanie i usuwanie dokumentów, wyszukiwanie
 * oraz liczbę dokumentów w indeksie.
 */
interface Retriever {
  add(document: SearchDocument): void;
  remove(id: string): boolean;
  search(query: string, limit?: number): readonly SearchHit[];
  readonly size: number;
}

/**
 * To parametry rankingu Okapi: współczynnik nasycenia częstości terminu oraz współczynnik normalizacji długości.
 */
interface Bm25Params {
  readonly k1: number;
  readonly b: number;
}

/** To wartości literaturowe: k1 = 1.2, b = 0.75. */
const DEFAULT_BM25: Bm25Params = { k1: 1.2, b: 0.75 };

/**
 * To domyślna największa liczba trafień zwracanych przez wyszukiwanie.
 */
const DEFAULT_LIMIT = 10;
/**
 * To liczba znaków kontekstu po obu stronach dopasowania we fragmencie z wyróżnieniem.
 */
const SNIPPET_RADIUS = 40;

/**
 * Dzieli tekst na terminy złożone z liter i cyfr, sprowadzone do małych liter.
 *
 * @param text Tekst do podziału.
 * @returns Lista terminów; dla tekstu bez liter i cyfr lista pusta.
 */
function tokenize(text: string): readonly string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Dodanie dokumentu o istniejącym identyfikatorze zastępuje poprzedni. */
class Bm25Index implements Retriever {
  readonly #params: Bm25Params;
  readonly #documents = new Map<string, SearchDocument>();
  readonly #lengths = new Map<string, number>();
  readonly #postings = new Map<string, Map<string, number>>();

  constructor(params: Bm25Params = DEFAULT_BM25) {
    this.#params = params;
  }

  get size(): number {
    return this.#documents.size;
  }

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

/**
 * Token trafienia jest ujmowany w podwójne gwiazdki, a przycięte brzegi oznaczane wielokropkiem.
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
