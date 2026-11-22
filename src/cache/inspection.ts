// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: inspection (sektor cache Danaco Code).
// Odpowiedzialność: moduł prowadzi inspekcję buforowania sesji dla Operatora: utrwala migawki
//   wysyłanych żądań, odtwarza stan z dziennika oraz składa panel z wyjaśnieniem unieważnienia
//   i symulacją polityk wyznaczanymi na żądanie, a także kalibruje estymator tokenów.
// Zależności: typ zdarzenia z sektora rdzenia, typy parametrów żądania i danych rozliczeniowych
//   z sektora usługi modelu oraz funkcje i typy modułów sektora buforowania wymienione w imporcie.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvelopedEvent } from "../core/event.ts";
import type { MessageCreateParams, Usage } from "../sdk/types.ts";
import { createAllocator } from "./allocator.ts";
import { costModelFor } from "./cost-model.ts";
import { createEstimator } from "./estimator.ts";
import type { Estimator } from "./estimator.ts";
import { createForecast } from "./forecast.ts";
import { explainInvalidation } from "./invalidation.ts";
import type { CacheKeys, PolicyMode } from "./keys.ts";
import type { PlannerName } from "./planner-select.ts";
import { readSnapshot, snapshotRequest, writeSnapshot } from "./request-snapshot.ts";
import type { RequestSnapshot } from "./request-snapshot.ts";
import { simulate } from "./simulation.ts";
import { reduceCacheEvents } from "./status.ts";
import type { CacheStatus } from "./status.ts";
import { normalizeUsage } from "./usage.ts";
import { cachePanelView } from "./view-model.ts";
import type { CachePanelView } from "./view-model.ts";

/** Rozpatrywane tryby polityki buforowania w symulacji. */
const POLICIES: readonly PolicyMode[] = ["economical", "balanced", "aggressive"];

/**
 * Wynik inspekcji. Pole `status` zawiera odtworzony stan buforowania, a metoda `panel` składa na
 * żądanie model widoku panelu.
 */
interface CacheInspection {
  status: CacheStatus;
  panel(): CachePanelView;
}

/**
 * Inspektor buforowania. Metoda `observe` utrwala wysyłane żądanie, a metoda `inspect` odtwarza stan
 * ze zdarzeń dziennika.
 */
interface CacheInspector {
  /** Zapamiętuje żądanie wysyłane do usługi modelu i zwraca je bez zmian. */
  observe(params: MessageCreateParams): MessageCreateParams;
  inspect(events: readonly EnvelopedEvent[]): CacheInspection;
}

/**
 * Parametry utworzenia inspektora. Pola obejmują konfigurację sektora, nazwę planisty, funkcję
 * zwracającą ścieżkę pliku migawki oraz opcjonalną funkcję czasu.
 */
interface InspectorOptions {
  keys: CacheKeys;
  planner: PlannerName;
  file: () => string;
  now?: () => number;
}

/**
 * Para migawek żądania. Pola zawierają migawkę poprzednią, ostatnią oraz numer sekwencyjny ostatniej
 * kalibracji.
 */
interface Snapshots {
  previous: RequestSnapshot | undefined;
  last: RequestSnapshot | undefined;
  calibratedSeq: number;
}

/**
 * Kalibruje estymator tokenów rzeczywistym zużyciem z ostatniego rozliczonego żądania, nie częściej
 * niż raz na rozliczone żądanie.
 *
 * @param estimator Estymator tokenów poddawany kalibracji.
 * @param snapshots Para migawek żądania wraz z numerem ostatniej kalibracji.
 * @param events Zdarzenia dziennika.
 */
function calibrate(estimator: Estimator, snapshots: Snapshots, events: readonly EnvelopedEvent[]): void {
  const settled = events.findLast((event) => event.type === "usage.settled");
  const last = snapshots.last;
  if (settled === undefined || last === undefined || settled.seq <= snapshots.calibratedSeq || settled.wallTs < last.at) return;
  snapshots.calibratedSeq = settled.seq;
  const usage = (settled.payload as { usage?: Usage } | undefined)?.usage;
  if (usage === undefined) return;
  const actual = normalizeUsage(usage);
  estimator.calibrate(last.estimatedTokens, actual.inputTokens + actual.cacheReadTokens + actual.cacheCreationTokens);
}

/**
 * Składa model widoku panelu buforowania na podstawie migawek, stanu oraz zdarzeń. Panel obejmuje
 * plan bufora, wyjaśnienie unieważnienia, symulację polityk oraz widok prognozy.
 *
 * @param keys Konfiguracja sektora buforowania.
 * @param estimator Estymator tokenów.
 * @param snapshots Para migawek żądania.
 * @param status Odtworzony stan buforowania.
 * @param events Zdarzenia dziennika.
 * @returns Model widoku panelu buforowania.
 */
function buildPanel(keys: CacheKeys, estimator: Estimator, snapshots: Snapshots, status: CacheStatus, events: readonly EnvelopedEvent[]): CachePanelView {
  const forecast = createForecast(keys.forecastAlpha);
  for (const event of events) if (event.type === "usage.settled") forecast.observe(event.wallTs);
  const allocator = createAllocator(keys, estimator, forecast);
  const last = snapshots.last;
  const plan = last === undefined ? undefined : allocator.describe(last.blocks, last.markers.map((marker) => ({ index: marker.block, ttl: marker.ttl })));
  const scenarios = POLICIES.map((policy) => ({ label: policy, policy }));
  const gap = forecast.nextGapSeconds();
  return cachePanelView({
    status,
    snapshot: last,
    plan,
    invalidation: snapshots.previous !== undefined && last !== undefined ? explainInvalidation(snapshots.previous.blocks, last.blocks) : undefined,
    simulation: last === undefined || plan === undefined ? undefined : simulate(allocator, { blocks: last.blocks }, scenarios, { label: "żądanie (" + status.planner + ")", plan }),
    forecast: {
      gapSeconds: Number.isFinite(gap) ? gap : null,
      expectedReads: forecast.expectedReads(keys.ttlMs[keys.ttlShort] / 1000),
      samples: forecast.samples(),
      charsPerToken: estimator.charsPerToken(),
    },
  });
}

/**
 * Tworzy inspektora buforowania. Migawka ostatniego żądania poprzedniego procesu sesji, odczytana
 * z katalogu sesji, stanowi punkt odniesienia po wznowieniu.
 *
 * @param options Parametry utworzenia inspektora.
 * @returns Inspektor buforowania z metodami obserwacji oraz inspekcji.
 */
function createCacheInspector(options: InspectorOptions): CacheInspector {
  const keys: CacheKeys = { ...options.keys, protectLeadingBlocks: 0 };
  const now = options.now ?? Date.now;
  const estimator = createEstimator(keys.charsPerToken, keys.forecastAlpha);
  const blocks = createAllocator(keys, estimator, createForecast(keys.forecastAlpha));
  const cost = costModelFor(keys);
  const snapshots: Snapshots = { previous: undefined, last: readSnapshot(options.file()), calibratedSeq: 0 };
  return {
    observe(params) {
      snapshots.previous = snapshots.last;
      snapshots.last = snapshotRequest(params, blocks.prepare, now());
      writeSnapshot(options.file(), snapshots.last);
      return params;
    },
    inspect(events) {
      calibrate(estimator, snapshots, events);
      const status = reduceCacheEvents(events, { planner: options.planner, cost, now: now() });
      return { status, panel: () => buildPanel(keys, estimator, snapshots, status, events) };
    },
  };
}

export { createCacheInspector };
export type { CacheInspection, CacheInspector, InspectorOptions };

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
