// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: allocator (sektor cache Danaco Code).
// Odpowiedzialność: moduł łączy klasyfikację segmentów, łańcuch skrótów prefiksów, dobór
//   znaczników oraz wybór czasu życia w jeden plan buforowania wraz z uzasadnieniem każdej
//   decyzji; udostępnia także przygotowanie bloków z danych wejściowych oraz opis planu dla
//   zadanego układu znaczników.
// Zależności: typ `Result` oraz klasa `DanacoError` z sektora współdzielonego, moduły
//   klasyfikacji segmentów, skrótów prefiksów, doboru znaczników, wyboru czasu życia oraz modelu
//   kosztu, a także typy bloków, estymatora, prognozy i konfiguracji sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { DanacoError, err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { classifyKind, orderedBySegment } from "./segments.ts";
import { blockHash, createHasher, prefixChain } from "./prefix.ts";
import { positionsGain, segmentStability, selectBreakpoints } from "./breakpoints.ts";
import { chooseTtl } from "./ttl.ts";
import { costModelFor } from "./cost-model.ts";
import type { Block, BlockInput } from "./block.ts";
import type { Estimator } from "./estimator.ts";
import type { Forecast } from "./forecast.ts";
import type { CacheKeys, PolicyMode, Ttl } from "./keys.ts";

/**
 * Pojedynczy znacznik bufora. Pole `index` zawiera indeks bloku, na którym umieszczono znacznik,
 * `blockId` identyfikator tego bloku, a `ttl` czas życia przypisany znacznikowi.
 */
interface Breakpoint {
  index: number;
  blockId: string;
  ttl: Ttl;
}

/**
 * Plan buforowania. Pole `breakpoints` zawiera wybrane znaczniki, `prefixHash` skrót prefiksu
 * całej sekwencji, `totalTokens` łączną liczbę tokenów, `expectedGain` oczekiwany zysk planu,
 * a `reasons` listę uzasadnień decyzji, wypełnianą gdy włączono tryb objaśnień.
 */
interface CachePlan {
  breakpoints: Breakpoint[];
  prefixHash: string;
  totalTokens: number;
  expectedGain: number;
  reasons: string[];
}

/**
 * Dane wejściowe planowania. Pole `blocks` zawiera uporządkowaną sekwencję bloków, opcjonalne
 * `pins` identyfikatory bloków przypiętych przez operatora, a opcjonalne `policy` tryb polityki
 * nadpisujący wartość z konfiguracji sektora.
 */
interface AllocatorInput {
  blocks: readonly Block[];
  pins?: readonly string[];
  policy?: PolicyMode;
}

/**
 * Interfejs koordynatora planowania bufora. Metoda `prepare` przekształca dane wejściowe w bloki,
 * `plan` wyznacza plan buforowania dla sekwencji bloków, a `describe` opisuje plan dla zadanego
 * układu znaczników.
 */
interface Allocator {
  prepare(input: readonly BlockInput[]): Block[];
  plan(input: AllocatorInput): Result<CachePlan, DanacoError>;
  /** Plan dla zadanego układu znaczników, na przykład odczytanego z żądania. */
  describe(blocks: readonly Block[], marks: readonly { index: number; ttl: Ttl }[]): CachePlan;
}

/**
 * Wyznacza limit liczby znaczników zależny od trybu polityki: tryb oszczędny dopuszcza dwa
 * znaczniki, tryb zbalansowany trzy, a tryb agresywny pełny limit konfiguracji.
 *
 * @param mode Tryb polityki buforowania.
 * @param max Górny limit znaczników wynikający z konfiguracji sektora.
 * @returns Dopuszczalna liczba znaczników dla danego trybu, nie większa niż limit konfiguracji.
 */
function limitForPolicy(mode: PolicyMode, max: number): number {
  if (mode === "economical") return Math.min(max, 2);
  if (mode === "aggressive") return max;
  return Math.min(max, 3);
}

/**
 * Tworzy koordynatora planowania bufora działającego według zadanej konfiguracji sektora.
 *
 * Metoda `plan` zwracana przez koordynatora zgłasza błąd `cache.segment-order`, gdy przekazana
 * sekwencja bloków nie zachowuje nierosnącego porządku segmentów.
 *
 * @param keys Rozwiązana konfiguracja sektora buforowania.
 * @param estimator Estymator liczby tokenów stosowany przy przygotowaniu bloków.
 * @param forecast Prognoza odczytów zasilająca wybór znaczników oraz czasu życia.
 * @returns Koordynator planowania bufora z metodami przygotowania, planowania oraz opisu.
 */
function createAllocator(keys: CacheKeys, estimator: Estimator, forecast: Forecast): Allocator {
  const hasher = createHasher(keys.hash);
  const cost = costModelFor(keys);
  const stability = segmentStability(keys.stability);
  const reads = (): { short: number; long: number } => ({
    short: forecast.expectedReads(keys.ttlMs[keys.ttlShort] / 1000),
    long: forecast.expectedReads(keys.ttlMs[keys.ttlLong] / 1000),
  });
  const build = (blocks: readonly Block[], positions: readonly number[], expectedGain: number, ttlOf: (index: number, tokens: number) => Ttl): CachePlan => {
    const chain = prefixChain(hasher, blocks);
    const reasons: string[] = [];
    let previous = -1;
    const breakpoints = positions.map((index) => {
      const tokens = (chain[index]?.tokens ?? 0) - (previous >= 0 ? (chain[previous]?.tokens ?? 0) : 0);
      previous = index;
      const ttl = ttlOf(index, tokens);
      const block = blocks[index]!;
      if (keys.explain) reasons.push(block.id + ":" + block.segment + ":" + ttl);
      return { index, blockId: block.id, ttl };
    });
    return { breakpoints, prefixHash: chain.at(-1)?.prefixHash ?? "", totalTokens: chain.at(-1)?.tokens ?? 0, expectedGain, reasons };
  };
  return {
    prepare: (input) =>
      input.map((item) => ({
        id: item.id,
        kind: item.kind,
        tokens: estimator.estimate(item.text),
        hash: blockHash(hasher, item.kind, item.text),
        segment: classifyKind(item.kind, item.age ?? 0, { t1MinAgeTurns: keys.t1MinAgeTurns }),
        pinned: item.pinned === true,
        age: item.age ?? 0,
      })),
    plan(input) {
      const blocks = input.blocks;
      if (!orderedBySegment(blocks)) return err(new DanacoError("cache.segment-order", "blocks must be ordered T0 -> T1 -> T2"));
      const pinIds = new Set(input.pins ?? []);
      const pins = blocks.flatMap((block, index) => (index >= keys.protectLeadingBlocks && (block.pinned || pinIds.has(block.id)) ? [index] : []));
      const expected = reads();
      const selected = selectBreakpoints(blocks, stability, cost, {
        maxBreakpoints: limitForPolicy(input.policy ?? keys.policy, keys.maxBreakpoints),
        expectedReads: Math.max(expected.short, expected.long),
        pins,
        writeTtl: keys.ttlShort,
        minPosition: keys.protectLeadingBlocks,
      });
      const ttlOf = (_index: number, tokens: number): Ttl =>
        chooseTtl(tokens, cost, { ttlShort: keys.ttlShort, ttlLong: keys.ttlLong, readsInShort: expected.short, readsInLong: expected.long }).ttl;
      return ok(build(blocks, selected.positions, selected.expectedGain, ttlOf));
    },
    describe(blocks, marks) {
      const expected = reads();
      const ttls = new Map(marks.map((mark) => [mark.index, mark.ttl]));
      const gain = positionsGain(blocks, marks, stability, cost, Math.max(expected.short, expected.long));
      return build(blocks, [...ttls.keys()].sort((a, b) => a - b), gain, (index) => ttls.get(index) ?? keys.ttlShort);
    },
  };
}

export { createAllocator, limitForPolicy };
export type { Allocator, AllocatorInput, Breakpoint, CachePlan };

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
