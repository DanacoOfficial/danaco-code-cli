// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: segments (sektor cache Danaco Code).
// Odpowiedzialność: moduł przypisuje bloki promptu do segmentów trwałości na podstawie
//   ich rodzaju oraz wieku i weryfikuje, czy sekwencja bloków zachowuje nierosnący porządek
//   segmentów wymagany przez mechanizm buforowania prefiksów.
// Zależności: typy `Block`, `BlockKind` oraz `Segment` z modułu opisu bloku.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Block, BlockKind, Segment } from "./block.ts";

/**
 * Reguły klasyfikacji segmentów. Pole `t1MinAgeTurns` określa minimalny wiek bloku wyrażony
 * w liczbie tur, od którego blok tury jest zaliczany do segmentu pośredniego zamiast segmentu
 * najbardziej zmiennego.
 */
interface SegmentRules {
  t1MinAgeTurns: number;
}

/**
 * Wyznacza segment trwałości bloku na podstawie jego rodzaju oraz wieku.
 *
 * Bloki narzędzi i konfiguracji systemowej trafiają do segmentu najbardziej stabilnego,
 * bloki kontekstowe do segmentu pośredniego, a bloki tury do segmentu pośredniego albo
 * najbardziej zmiennego zależnie od progu wieku.
 *
 * @param kind Rodzaj klasyfikowanego bloku.
 * @param age Wiek bloku wyrażony w liczbie tur.
 * @param rules Reguły klasyfikacji zawierające próg wieku segmentu pośredniego.
 * @returns Segment trwałości przypisany blokowi.
 */
function classifyKind(kind: BlockKind, age: number, rules: SegmentRules): Segment {
  if (kind === "tool" || kind === "system") return "T0";
  if (kind === "context") return "T1";
  return age >= rules.t1MinAgeTurns ? "T1" : "T2";
}

/**
 * Sprawdza, czy sekwencja bloków zachowuje nierosnący porządek segmentów, w którym bloki
 * stabilniejsze poprzedzają bloki bardziej zmienne.
 *
 * @param blocks Uporządkowana sekwencja bloków promptu.
 * @returns Wartość prawda, gdy żaden blok o segmencie stabilniejszym nie występuje po bloku
 *   o segmencie bardziej zmiennym; w przeciwnym przypadku wartość fałsz.
 */
function orderedBySegment(blocks: readonly Block[]): boolean {
  let rank = 0;
  for (const block of blocks) {
    const next = block.segment === "T0" ? 0 : block.segment === "T1" ? 1 : 2;
    if (next < rank) return false;
    rank = next;
  }
  return true;
}

export { classifyKind, orderedBySegment };
export type { SegmentRules };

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
