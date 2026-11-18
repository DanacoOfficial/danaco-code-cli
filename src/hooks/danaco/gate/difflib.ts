// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł porównania tekstów jak `difflib` Pythona 3.14. Odpowiada za SequenceMatcher (śmieci,
// elementy popularne, najdłuższe dopasowanie, bloki i operacje, miary podobieństwa) oraz za liczbę
// wierszy oznaczonych `+ ` i `- ` w wyniku `difflib.ndiff` z oknem dopasowania wierszy podobnych.

import { pythonSplitLines } from "../python-format.ts";

// --- SequenceMatcher ---
/** Blok dopasowania: początek w a, początek w b i długość. */
type MatchBlock = [number, number, number];

/** Operacja przekształcenia a w b: rodzaj i zakresy w obu ciągach. */
type Opcode = [string, number, number, number, number];

/** Porównanie ciągów elementów tekstowych jak difflib.SequenceMatcher z autojunk. */
class SequenceMatcher {
  #a: string[] = [];
  #b: string[] = [];
  #b2j = new Map<string, number[]>();
  #junk = new Set<string>();
  #fullCount: Map<string, number> | null = null;
  readonly #isJunk: ((element: string) => boolean) | null;
  readonly #autojunk: boolean;

  /** Tworzy porównanie z funkcją śmieci (albo bez niej), ciągami a oraz b i opcją `autojunk`. */
  constructor(isJunk: ((element: string) => boolean) | null, a: string[] = [], b: string[] = [], autojunk = true) {
    this.#isJunk = isJunk;
    this.#autojunk = autojunk;
    this.setSeq1(a);
    this.setSeq2(b);
  }

  /** Ustawia ciąg a. */
  setSeq1(a: string[]): void {
    this.#a = a;
  }

  /** Ustawia ciąg b i buduje indeks jego elementów bez śmieci i elementów popularnych. */
  setSeq2(b: string[]): void {
    this.#b = b;
    this.#fullCount = null;
    const b2j = new Map<string, number[]>();
    b.forEach((element, index) => {
      const list = b2j.get(element);
      if (list === undefined) b2j.set(element, [index]);
      else list.push(index);
    });
    this.#junk = new Set();
    if (this.#isJunk !== null) {
      for (const element of b2j.keys()) if (this.#isJunk(element)) this.#junk.add(element);
      for (const element of this.#junk) b2j.delete(element);
    }
    const length = b.length;
    if (this.#autojunk && length >= 200) {
      const limit = Math.floor(length / 100) + 1;
      const popular = [...b2j.entries()].filter(([, list]) => list.length > limit).map(([element]) => element);
      for (const element of popular) b2j.delete(element);
    }
    this.#b2j = b2j;
  }

  /** Najdłuższy blok dopasowania w zakresach a[alo:ahi] i b[blo:bhi]. */
  findLongestMatch(alo: number, ahi: number, blo: number, bhi: number): MatchBlock {
    const a = this.#a;
    const b = this.#b;
    const junk = this.#junk;
    let bestI = alo;
    let bestJ = blo;
    let bestSize = 0;
    let j2len = new Map<number, number>();
    for (let i = alo; i < ahi; i++) {
      const next = new Map<number, number>();
      for (const j of this.#b2j.get(a[i] as string) ?? []) {
        if (j < blo) continue;
        if (j >= bhi) break;
        const k = (j2len.get(j - 1) ?? 0) + 1;
        next.set(j, k);
        if (k > bestSize) {
          bestI = i - k + 1;
          bestJ = j - k + 1;
          bestSize = k;
        }
      }
      j2len = next;
    }
    const extend = (wantJunk: boolean): void => {
      while (bestI > alo && bestJ > blo && junk.has(b[bestJ - 1] as string) === wantJunk
        && a[bestI - 1] === b[bestJ - 1]) {
        bestI--;
        bestJ--;
        bestSize++;
      }
      while (bestI + bestSize < ahi && bestJ + bestSize < bhi && junk.has(b[bestJ + bestSize] as string) === wantJunk
        && a[bestI + bestSize] === b[bestJ + bestSize]) {
        bestSize++;
      }
    };
    extend(false);
    extend(true);
    return [bestI, bestJ, bestSize];
  }

  /** Bloki dopasowania posortowane, ze scalonymi blokami przyległymi i blokiem końcowym. */
  matchingBlocks(): MatchBlock[] {
    const la = this.#a.length;
    const lb = this.#b.length;
    const queue: [number, number, number, number][] = [[0, la, 0, lb]];
    const blocks: MatchBlock[] = [];
    while (queue.length > 0) {
      const [alo, ahi, blo, bhi] = queue.pop() as [number, number, number, number];
      const block = this.findLongestMatch(alo, ahi, blo, bhi);
      const [i, j, k] = block;
      if (k) {
        blocks.push(block);
        if (alo < i && blo < j) queue.push([alo, i, blo, j]);
        if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
      }
    }
    blocks.sort((left, right) => left[0] - right[0] || left[1] - right[1] || left[2] - right[2]);
    let [i1, j1, k1] = [0, 0, 0];
    const result: MatchBlock[] = [];
    for (const [i2, j2, k2] of blocks) {
      if (i1 + k1 === i2 && j1 + k1 === j2) k1 += k2;
      else {
        if (k1) result.push([i1, j1, k1]);
        [i1, j1, k1] = [i2, j2, k2];
      }
    }
    if (k1) result.push([i1, j1, k1]);
    result.push([la, lb, 0]);
    return result;
  }

  /** Operacje przekształcenia a w b: replace, delete, insert i equal. */
  opcodes(): Opcode[] {
    let i = 0;
    let j = 0;
    const answer: Opcode[] = [];
    for (const [ai, bj, size] of this.matchingBlocks()) {
      let tag = "";
      if (i < ai && j < bj) tag = "replace";
      else if (i < ai) tag = "delete";
      else if (j < bj) tag = "insert";
      if (tag) answer.push([tag, i, ai, j, bj]);
      i = ai + size;
      j = bj + size;
      if (size) answer.push(["equal", ai, i, bj, j]);
    }
    return answer;
  }

  /** Miara podobieństwa 2*M/T. */
  ratio(): number {
    const matches = this.matchingBlocks().reduce((sum, block) => sum + block[2], 0);
    return calculatedRatio(matches, this.#a.length + this.#b.length);
  }

  /** Górne oszacowanie podobieństwa z liczności elementów. */
  quickRatio(): number {
    if (this.#fullCount === null) {
      this.#fullCount = new Map();
      for (const element of this.#b) this.#fullCount.set(element, (this.#fullCount.get(element) ?? 0) + 1);
    }
    const available = new Map<string, number>();
    let matches = 0;
    for (const element of this.#a) {
      const count = available.has(element) ? (available.get(element) as number) : (this.#fullCount.get(element) ?? 0);
      available.set(element, count - 1);
      if (count > 0) matches++;
    }
    return calculatedRatio(matches, this.#a.length + this.#b.length);
  }

  /** Najszybsze górne oszacowanie podobieństwa z długości ciągów. */
  realQuickRatio(): number {
    const la = this.#a.length;
    const lb = this.#b.length;
    return calculatedRatio(Math.min(la, lb), la + lb);
  }
}

/** Miara podobieństwa z liczby dopasowań i łącznej długości; puste ciągi dają 1.0. */
function calculatedRatio(matches: number, length: number): number {
  return length ? (2.0 * matches) / length : 1.0;
}

// --- ndiff ---
/** Znak śmieci przy porównaniu znaków wierszy (spacja i tabulator). */
function isCharacterJunk(character: string): boolean {
  return character === " " || character === "\t";
}

/**
 * Liczba wierszy `+ ` i `- ` w zastąpieniu zakresów wierszy podobnych (Differ._fancy_replace 3.14).
 */
function fancyReplaceCount(a: string[], alo: number, ahi: number, b: string[], blo: number, bhi: number): number {
  const cutoff = 0.74999;
  const window = 10;
  const cruncher = new SequenceMatcher(isCharacterJunk);
  let count = 0;
  let dumpI = alo;
  let dumpJ = blo;
  for (let j = blo; j < bhi; j++) {
    cruncher.setSeq2(Array.from(b[j] as string));
    const equivalent = alo + (j - blo);
    const from = Math.max(equivalent - window, dumpI);
    const to = Math.min(equivalent + window + 1, ahi);
    if (from >= to) break;
    let bestRatio = cutoff;
    let bestI: number | null = null;
    for (let i = from; i < to; i++) {
      cruncher.setSeq1(Array.from(a[i] as string));
      if (cruncher.realQuickRatio() > bestRatio && cruncher.quickRatio() > bestRatio && cruncher.ratio() > bestRatio) {
        bestI = i;
        bestRatio = cruncher.ratio();
      }
    }
    if (bestI === null) continue;
    count += (bestI - dumpI) + (j - dumpJ);
    if (a[bestI] !== b[j]) count += 2;
    dumpI = bestI + 1;
    dumpJ = j + 1;
  }
  return count + (ahi - dumpI) + (bhi - dumpJ);
}

/**
 * Liczba wierszy z przedrostkiem `+ ` albo `- ` w difflib.ndiff(stary.splitlines(),
 * nowy.splitlines()).
 */
function changedRows(previous: string, current: string): number {
  const a = pythonSplitLines(previous);
  const b = pythonSplitLines(current);
  let count = 0;
  for (const [tag, alo, ahi, blo, bhi] of new SequenceMatcher(null, a, b).opcodes()) {
    if (tag === "replace") count += fancyReplaceCount(a, alo, ahi, b, blo, bhi);
    else if (tag === "delete") count += ahi - alo;
    else if (tag === "insert") count += bhi - blo;
  }
  return count;
}

export { SequenceMatcher, changedRows };
