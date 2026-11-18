// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł różnic tekstu podsystemu files. Odpowiada za wiersze tekstu, bloki pasujące i operacje
// różnicy (odpowiednik SequenceMatcher) oraz diff unified z kontekstem.

// --- Wiersze i operacje różnicy ---
/** Wiersze tekstu bez końcowego pustego wiersza (podział po `\n`). */
function textLines(text: string): string[] {
  const parts = text.split("\n");
  if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
  return parts;
}

/** Najdłuższy wspólny podciąg wierszy między dwoma zakresami (algorytm difflib). */
function longestMatch(a: string[], b: string[], alo: number, ahi: number, blo: number, bhi: number): [number, number, number] {
  let best: [number, number, number] = [alo, blo, 0];
  let previous = new Map<number, number>();
  for (let i = alo; i < ahi; i++) {
    const current = new Map<number, number>();
    for (let j = blo; j < bhi; j++) {
      if (a[i] !== b[j]) continue;
      const length = (previous.get(j - 1) ?? 0) + 1;
      current.set(j, length);
      if (length > best[2]) best = [i - length + 1, j - length + 1, length];
    }
    previous = current;
  }
  return best;
}

/** Bloki pasujące między listami wierszy, posortowane; ostatni blok to wartownik. */
function matchingBlocks(a: string[], b: string[]): [number, number, number][] {
  const queue: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  const blocks: [number, number, number][] = [];
  while (queue.length > 0) {
    const [alo, ahi, blo, bhi] = queue.pop()!;
    const [i, j, k] = longestMatch(a, b, alo, ahi, blo, bhi);
    if (k === 0) continue;
    blocks.push([i, j, k]);
    if (alo < i && blo < j) queue.push([alo, i, blo, j]);
    if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
  }
  blocks.sort((x, y) => x[0] - y[0]);
  blocks.push([a.length, b.length, 0]);
  return blocks;
}

/** Operacje różnicy: `equal`, `replace`, `delete`, `insert` z zakresami w obu listach. */
type Opcode = [string, number, number, number, number];

/** Lista operacji przekształcających `a` w `b` (odpowiednik SequenceMatcher.get_opcodes). */
function opcodes(a: string[], b: string[]): Opcode[] {
  const result: Opcode[] = [];
  let i = 0;
  let j = 0;
  for (const [ai, bj, size] of matchingBlocks(a, b)) {
    const tag = i < ai && j < bj ? "replace" : i < ai ? "delete" : j < bj ? "insert" : "";
    if (tag !== "") result.push([tag, i, ai, j, bj]);
    i = ai + size;
    j = bj + size;
    if (size > 0) result.push(["equal", ai, i, bj, j]);
  }
  return result;
}

/** Diff unified dwóch tekstów (wiersze po `\n`) z `n` wierszami kontekstu, bez końców wierszy. */
function unifiedDiff(oldText: string, newText: string, label: string, n = 3, split: (text: string) => string[] = (text) => text.split("\n")): string[] {
  const a = split(oldText);
  const b = split(newText);
  const codes = opcodes(a, b);
  if (codes.every(([tag]) => tag === "equal")) return [];
  const out = ["--- a/" + label, "+++ b/" + label];
  let group: Opcode[] = [];
  const groups: Opcode[][] = [];
  const trimmed = codes.map((code): Opcode => [...code]);
  if (trimmed.length > 0 && trimmed[0]![0] === "equal") {
    const first = trimmed[0]!;
    trimmed[0] = ["equal", Math.max(first[1], first[2] - n), first[2], Math.max(first[3], first[4] - n), first[4]];
  }
  if (trimmed.length > 0 && trimmed[trimmed.length - 1]![0] === "equal") {
    const last = trimmed[trimmed.length - 1]!;
    trimmed[trimmed.length - 1] = ["equal", last[1], Math.min(last[2], last[1] + n), last[3], Math.min(last[4], last[3] + n)];
  }
  for (const code of trimmed) {
    const [tag, i1, i2, j1, j2] = code;
    if (tag === "equal" && i2 - i1 > 2 * n) {
      group.push(["equal", i1, Math.min(i2, i1 + n), j1, Math.min(j2, j1 + n)]);
      groups.push(group);
      group = [["equal", Math.max(i1, i2 - n), i2, Math.max(j1, j2 - n), j2]];
      continue;
    }
    group.push(code);
  }
  if (group.length > 0 && !(group.length === 1 && group[0]![0] === "equal")) groups.push(group);
  for (const chunk of groups) {
    const first = chunk[0]!;
    const last = chunk[chunk.length - 1]!;
    const range = (start: number, stop: number): string => (stop - start === 1 ? String(start + 1) : (stop - start === 0 ? start : start + 1) + "," + (stop - start));
    out.push("@@ -" + range(first[1], last[2]) + " +" + range(first[3], last[4]) + " @@");
    for (const [tag, i1, i2, j1, j2] of chunk) {
      if (tag === "equal") out.push(...a.slice(i1, i2).map((line) => " " + line));
      if (tag === "replace" || tag === "delete") out.push(...a.slice(i1, i2).map((line) => "-" + line));
      if (tag === "replace" || tag === "insert") out.push(...b.slice(j1, j2).map((line) => "+" + line));
    }
  }
  return out;
}

export { longestMatch, matchingBlocks, opcodes, textLines, unifiedDiff };
export type { Opcode };
