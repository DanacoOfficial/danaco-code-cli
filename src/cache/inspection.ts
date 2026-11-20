// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Inspekcja cache sesji dla Operatora: migawki wysyłanych żądań, stan z dziennika oraz panel z
// wyjaśnieniem unieważnienia i symulacją polityk liczonymi na żądanie.

import type { EnvelopedEvent } from "../core/event.ts";
import type { MessageCreateParams, Usage } from "../sdk/types.ts";
import { createAllocator } from "./allocator.ts";
import { createCostModel } from "./cost-model.ts";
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

const POLICIES: readonly PolicyMode[] = ["economical", "balanced", "aggressive"];

interface CacheInspection {
  status: CacheStatus;
  panel(): CachePanelView;
}

interface CacheInspector {
  /** Zapamiętuje żądanie wysyłane do API i zwraca je bez zmian. */
  observe(params: MessageCreateParams): MessageCreateParams;
  inspect(events: readonly EnvelopedEvent[]): CacheInspection;
}

interface InspectorOptions {
  keys: CacheKeys;
  planner: PlannerName;
  file: () => string;
  now?: () => number;
}

interface Snapshots {
  previous: RequestSnapshot | undefined;
  last: RequestSnapshot | undefined;
  calibratedSeq: number;
}

/** Kalibracja estymatora tokenów zużyciem z API, raz na rozliczone żądanie. */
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
    simulation: last === undefined || plan === undefined ? undefined : simulate(allocator, { blocks: last.blocks }, scenarios, { label: status.planner, plan }),
    forecast: {
      gapSeconds: Number.isFinite(gap) ? gap : null,
      expectedReads: forecast.expectedReads(keys.ttlMs[keys.ttlShort] / 1000),
      samples: forecast.samples(),
      charsPerToken: estimator.charsPerToken(),
    },
  });
}

/** Migawka ostatniego żądania poprzedniego procesu sesji jest punktem odniesienia po wznowieniu. */
function createCacheInspector(options: InspectorOptions): CacheInspector {
  const keys: CacheKeys = { ...options.keys, protectLeadingBlocks: 0 };
  const now = options.now ?? Date.now;
  const estimator = createEstimator(keys.charsPerToken, keys.forecastAlpha);
  const blocks = createAllocator(keys, estimator, createForecast(keys.forecastAlpha));
  const cost = createCostModel({ read: keys.readMultiplier, write5m: keys.write5mMultiplier, write1h: keys.write1hMultiplier });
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
