// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: invalidation (sektor cache Danaco Code).
// Odpowiedzialność: moduł wyjaśnia unieważnienie bufora przez porównanie poprzedniej i bieżącej
//   sekwencji bloków: wskazuje pierwszy zmieniony blok, klasyfikuje rodzaj zmiany oraz wyznacza
//   liczbę tokenów stabilnego prefiksu i tokenów utraconych.
// Zależności: typ `Block` z modułu opisu bloku.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Block } from "./block.ts";

/**
 * Wynik analizy unieważnienia bufora. Pole `firstChanged` zawiera indeks pierwszego zmienionego
 * bloku albo wartość ujemną, gdy sekwencje są identyczne; `changedBlockId` identyfikator tego bloku;
 * `reason` rodzaj zmiany; `stablePrefixTokens` liczbę tokenów prefiksu zachowanego bez zmian;
 * a `lostTokens` liczbę tokenów, które utraciły ważność w buforze.
 */
interface Invalidation {
  firstChanged: number;
  changedBlockId: string | undefined;
  reason: "unchanged" | "appended" | "edited" | "inserted" | "removed" | "reordered";
  stablePrefixTokens: number;
  lostTokens: number;
}

/**
 * Analizuje unieważnienie bufora przez porównanie dwóch sekwencji bloków po skrótach. Bloki
 * wspólnego prefiksu są uznawane za stabilne, a dopisanie nowych bloków za niezmienionym prefiksem
 * nie powoduje utraty zawartości bufora. Rodzaj zmiany jest rozpoznawany jako edycja, wstawienie,
 * usunięcie albo zmiana kolejności.
 *
 * @param previous Poprzednia sekwencja bloków promptu.
 * @param current Bieżąca sekwencja bloków promptu.
 * @returns Opis unieważnienia z pierwszym zmienionym blokiem, rodzajem zmiany oraz bilansem
 *   tokenów stabilnych i utraconych.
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
  if (index === previous.length) return { firstChanged: index, changedBlockId: current[index]?.id, reason: "appended", stablePrefixTokens: stable, lostTokens: 0 };
  const prev = previous[index]!;
  const cur = current[index];
  let reason: Invalidation["reason"];
  if (cur === undefined) reason = "removed";
  else if (prev.id === cur.id) reason = "edited";
  else if (!previous.some((block) => block.hash === cur.hash)) reason = "inserted";
  else if (current.some((block) => block.hash === prev.hash)) reason = "reordered";
  else reason = "removed";
  return { firstChanged: index, changedBlockId: cur?.id ?? prev.id, reason, stablePrefixTokens: stable, lostTokens: total - stable };
}

export { explainInvalidation };
export type { Invalidation };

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
