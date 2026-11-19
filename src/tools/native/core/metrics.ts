// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { SessionStore } from "./session.ts";

const METRICS_FILE = "metrics.jsonl";

/** Pomiar jednego wywołania: czasy w ms, rozmiar pełnego wyniku i części doręczonej do kontekstu. */
interface CallMetric {
  id: string;
  tool: string;
  command: string | null;
  state: string;
  at: number;
  queuedMs: number;
  runMs: number;
  totalMs: number;
  chars: number;
  delivered: number;
  omitted: number;
}

interface ToolTotals {
  calls: number;
  errors: number;
  totalMs: number;
  chars: number;
  delivered: number;
}

interface MetricsSummary extends ToolTotals {
  rejected: number;
  byTool: Record<string, ToolTotals>;
}

function emptyTotals(): ToolTotals {
  return { calls: 0, errors: 0, totalMs: 0, chars: 0, delivered: 0 };
}

function addTo(totals: ToolTotals, metric: CallMetric): void {
  totals.calls += 1;
  if (metric.state !== "done") totals.errors += 1;
  totals.totalMs += metric.totalMs;
  totals.chars += metric.chars;
  totals.delivered += metric.delivered;
}

/** Pomiary wywołań w `$DANACO_SESSION/native/metrics.jsonl` oraz sumy w pamięci dla SessionCost i benchmarku. */
class MetricsLog {
  readonly #store: SessionStore;
  readonly #summary: MetricsSummary = { ...emptyTotals(), rejected: 0, byTool: {} };

  constructor(store: SessionStore) {
    this.#store = store;
  }

  get path(): string {
    return this.#store.path(METRICS_FILE);
  }

  record(metric: CallMetric): void {
    addTo(this.#summary, metric);
    addTo((this.#summary.byTool[metric.tool] ??= emptyTotals()), metric);
    try {
      this.#store.append(METRICS_FILE, JSON.stringify(metric) + "\n");
    } catch {
      return;
    }
  }

  rejected(): void {
    this.#summary.rejected += 1;
  }

  summary(): MetricsSummary {
    return structuredClone(this.#summary);
  }
}

/** Czyta pomiary z pliku sesji; wiersze nieczytelne są pomijane. */
function parseMetrics(text: string): CallMetric[] {
  return text.split("\n").flatMap((line) => {
    try {
      return line.trim() === "" ? [] : [JSON.parse(line) as CallMetric];
    } catch {
      return [];
    }
  });
}

export { METRICS_FILE, MetricsLog, parseMetrics };
export type { CallMetric, ToolTotals, MetricsSummary };
