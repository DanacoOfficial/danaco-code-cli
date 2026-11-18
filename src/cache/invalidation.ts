// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyjaśniania unieważnień. Odpowiada za wskazanie pierwszego zmienionego
// bloku między dwoma listami i powodu: edycja, wstawienie, usunięcie, zmiana kolejności.

import type { Block } from "./block.ts";

// --- Wynik porównania ---
/** Wynik porównania list bloków: pierwszy zmieniony indeks, blok, powód i utracone tokeny. */
interface Invalidation {
  firstChanged: number;
  changedBlockId: string | undefined;
  reason: "unchanged" | "edited" | "inserted" | "removed" | "reordered";
  stablePrefixTokens: number;
  lostTokens: number;
}

// --- Porównanie list bloków po hashach ---
/**
 * Porównuje poprzednią i bieżącą listę bloków po hashach; rozróżnia edycję, wstawienie,
 * usunięcie i zmianę kolejności, licząc stabilny prefiks i tokeny utracone od zmiany.
 */
function explainInvalidation(previous: readonly Block[], current: readonly Block[]): Invalidation {
  const length = Math.min(previous.length, current.length);
  let index = 0;
  let stable = 0;
  while (index < length && previous[index]!.hash === current[index]!.hash) {
    stable += current[index]!.tokens;
    index++;
  }
  const total = current.reduce((acc, block) => acc + block.tokens, 0);
  if (index === previous.length && index === current.length)
    return { firstChanged: -1, changedBlockId: undefined, reason: "unchanged", stablePrefixTokens: stable, lostTokens: 0 };
  const prev = previous[index];
  const cur = current[index];
  let reason: Invalidation["reason"] = "edited";
  if (prev === undefined) reason = "inserted";
  else if (cur === undefined) reason = "removed";
  else if (prev.id === cur.id) reason = "edited";
  else if (!previous.some((block) => block.hash === cur.hash)) reason = "inserted";
  else if (current.some((block) => block.hash === prev.hash)) reason = "reordered";
  else reason = "removed";
  return { firstChanged: index, changedBlockId: cur?.id ?? prev?.id, reason, stablePrefixTokens: stable, lostTokens: total - stable };
}

export { explainInvalidation };
export type { Invalidation };
