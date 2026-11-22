// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: view-model (sektor cache Danaco Code).
// Odpowiedzialność: moduł składa model widoku panelu buforowania dla Operatora: łączy stan
//   odtworzony z dziennika, znaczniki ostatniego żądania, udział segmentów, wyjaśnienie
//   unieważnienia oraz symulację polityk i wyznacza ważność prezentowanego stanu.
// Zależności: typy bloków, planu bufora, unieważnienia, migawki żądania, symulacji oraz stanu
//   buforowania z odpowiednich modułów sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Block, Segment } from "./block.ts";
import type { CachePlan } from "./allocator.ts";
import type { Invalidation } from "./invalidation.ts";
import type { RequestSnapshot, SnapshotMarker } from "./request-snapshot.ts";
import type { Simulation } from "./simulation.ts";
import type { CacheStatus } from "./status.ts";

/**
 * Słupek udziału segmentu. Pola zawierają segment, liczbę tokenów, udział w całości oraz liczbę
 * znaczników przypadających na segment.
 */
interface SegmentBar {
  segment: Segment;
  tokens: number;
  share: number;
  breakpoints: number;
}

/**
 * Znacznik panelu rozszerzający znacznik migawki o identyfikator bloku oraz jego segment.
 */
interface PanelMarker extends SnapshotMarker {
  blockId: string;
  segment: Segment;
}

/**
 * Widok prognozy. Pola zawierają prognozowany odstęp w sekundach albo wartość pustą, oczekiwaną
 * liczbę odczytów, liczbę obserwacji oraz bieżący współczynnik znaków na token.
 */
interface ForecastView {
  gapSeconds: number | null;
  expectedReads: number;
  samples: number;
  charsPerToken: number;
}

/**
 * Model widoku panelu buforowania. Struktura gromadzi tytuł, stan buforowania, słupki segmentów,
 * znaczniki, plan bufora, wyjaśnienie unieważnienia, symulację, widok prognozy oraz ważność.
 */
interface CachePanelView {
  kind: "cache-panel";
  title: string;
  status: CacheStatus;
  bars: SegmentBar[];
  markers: PanelMarker[];
  plan: CachePlan | undefined;
  invalidation: Invalidation | undefined;
  simulation: Simulation | undefined;
  forecast: ForecastView;
  severity: "info" | "warning";
}

/**
 * Dane wejściowe panelu. Pola obejmują stan buforowania, migawkę żądania, plan bufora, wyjaśnienie
 * unieważnienia, symulację oraz widok prognozy.
 */
interface PanelInput {
  status: CacheStatus;
  snapshot: RequestSnapshot | undefined;
  plan: CachePlan | undefined;
  invalidation: Invalidation | undefined;
  simulation: Simulation | undefined;
  forecast: ForecastView;
}

/**
 * Wyznacza słupki udziału segmentów na podstawie bloków oraz planu bufora. Udział jest liczony
 * względem łącznej liczby tokenów, przy czym mianownik nie jest mniejszy od jeden.
 *
 * @param blocks Bloki promptu.
 * @param plan Plan bufora albo wartość niezdefiniowana.
 * @returns Lista słupków udziału dla kolejnych segmentów.
 */
function segmentBars(blocks: readonly Block[], plan: CachePlan | undefined): SegmentBar[] {
  const tokens: Record<Segment, number> = { T0: 0, T1: 0, T2: 0 };
  const marks: Record<Segment, number> = { T0: 0, T1: 0, T2: 0 };
  for (const block of blocks) tokens[block.segment] += block.tokens;
  for (const mark of plan?.breakpoints ?? []) {
    const block = blocks[mark.index];
    if (block !== undefined) marks[block.segment]++;
  }
  const total = Math.max(1, tokens.T0 + tokens.T1 + tokens.T2);
  return (["T0", "T1", "T2"] as const).map((segment) => ({ segment, tokens: tokens[segment], share: tokens[segment] / total, breakpoints: marks[segment] }));
}

/**
 * Rozpoznaje unieważnienie z realną stratą tokenów, z wyłączeniem przypadków braku zmian oraz
 * dopisania za niezmienionym prefiksem.
 *
 * @param invalidation Wyjaśnienie unieważnienia albo wartość niezdefiniowana.
 * @returns Wartość prawda, gdy unieważnienie wiąże się z utratą tokenów.
 */
function lossy(invalidation: Invalidation | undefined): boolean {
  return invalidation !== undefined && invalidation.reason !== "unchanged" && invalidation.reason !== "appended" && invalidation.lostTokens > 0;
}

/**
 * Składa model widoku panelu buforowania z danych wejściowych. Strata prefiksu, chybienie,
 * wyczerpana degradacja albo alarm pokrycia podnoszą ważność prezentacji do poziomu ostrzeżenia.
 *
 * @param input Dane wejściowe panelu.
 * @returns Model widoku panelu buforowania gotowy do prezentacji.
 */
function cachePanelView(input: PanelInput): CachePanelView {
  const blocks = input.snapshot?.blocks ?? [];
  const status = input.status;
  const warning = lossy(input.invalidation) || status.last?.outcome === "miss" || status.degraded?.state === "spent" || status.coverage === "fire";
  return {
    kind: "cache-panel",
    title: "Prompt cache",
    status,
    bars: segmentBars(blocks, input.plan),
    markers: (input.snapshot?.markers ?? []).map((marker) => ({ ...marker, blockId: blocks[marker.block]?.id ?? "", segment: blocks[marker.block]?.segment ?? "T2" })),
    plan: input.plan,
    invalidation: input.invalidation,
    simulation: input.simulation,
    forecast: input.forecast,
    severity: warning ? "warning" : "info",
  };
}

export { cachePanelView };
export type { CachePanelView, ForecastView, PanelInput, PanelMarker, SegmentBar };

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
