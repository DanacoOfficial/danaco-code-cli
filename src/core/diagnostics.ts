// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł diagnostyki sesji. Odpowiada za pierścień ostatnich błędów, wolne operacje z oknem
// ważności, alert paska deweloperskiego z wygaśnięciem oraz czyste akumulatory metryk sesji
// (liczba sesji, zmienione linie, commity, PR, koszt, tokeny, decyzje narzędzi edycji, czas
// aktywny).

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent } from "./event.ts";
import type { ContentBlob, StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { HEALTH_OK, violations } from "./store.ts";

// --- Domyślne pojemności i okna czasowe ---
/** Liczba ostatnich błędów trzymanych w pierścieniu. */
const DEFAULT_ERROR_LOG_LIMIT = 100;

/** Czas w ms, przez który wolna operacja pozostaje widoczna. */
const DEFAULT_SLOW_OPERATION_WINDOW_MS = 10000;

/** Czas w ms, po którym alert paska deweloperskiego wygasa. */
const DEFAULT_ALERT_TTL_MS = 60000;

/** Nazwy metryk sesji zgodne z miernikami pierwowzoru. */
const METRIC_NAMES = [
  "session.count",
  "lines_of_code.added",
  "lines_of_code.removed",
  "commit.count",
  "pull_request.count",
  "cost.usage",
  "token.usage.input",
  "token.usage.output",
  "token.usage.cache_read",
  "token.usage.cache_creation",
  "code_edit_tool.decision.accept",
  "code_edit_tool.decision.reject",
  "active_time.total",
] as const;

/** Nazwa metryki z listy `METRIC_NAMES`. */
type MetricName = (typeof METRIC_NAMES)[number];

// --- Wpisy diagnostyczne ---
/** Zarejestrowany błąd: komunikat, kod i czas. */
interface ErrorEntry {
  readonly at: number;
  readonly message: string;
  readonly code?: string;
}

/** Wolna operacja: nazwa, czas trwania i moment zgłoszenia. */
interface SlowOperation {
  readonly at: number;
  readonly name: string;
  readonly durationMs: number;
}

/** Alert paska deweloperskiego z czasem zgłoszenia. */
interface DevBarAlert {
  readonly at: number;
  readonly text: string;
  readonly level: "info" | "warn" | "error";
}

/** Metryka zagregowana: suma wartości i liczba zgłoszeń. */
interface MetricTotal {
  readonly sum: number;
  readonly count: number;
}

/** Stan diagnostyki. */
interface DiagnosticsState {
  readonly errors: readonly ErrorEntry[];
  readonly slowOperations: readonly SlowOperation[];
  readonly alert: DevBarAlert | undefined;
  readonly metrics: Readonly<Record<string, MetricTotal>>;
  readonly errorLogLimit: number;
}

// --- Zdarzenia i komendy ---
/** Zdarzenia diagnostyczne. */
type DiagnosticsEvent =
  | (StoreEvent<{ message: string; code?: string }> & { type: "diagnostics.error.recorded" })
  | (StoreEvent<{ name: string; durationMs: number }> & { type: "diagnostics.slow.recorded" })
  | (StoreEvent<{ text: string; level: DevBarAlert["level"] }> & { type: "diagnostics.alert.recorded" })
  | (StoreEvent<{ name: MetricName; value: number; attributes?: Record<string, string> }> & { type: "diagnostics.metric.recorded" })
  | (StoreEvent<null> & { type: "diagnostics.reset" });

/** Komendy zgłaszania zdarzeń diagnostycznych. */
type DiagnosticsCommand =
  | (StoreCommand<{ message: string; code?: string }> & { type: "diagnostics.recordError" })
  | (StoreCommand<{ name: string; durationMs: number }> & { type: "diagnostics.recordSlowOperation" })
  | (StoreCommand<{ text: string; level?: DevBarAlert["level"] }> & { type: "diagnostics.recordAlert" })
  | (StoreCommand<{ name: MetricName; value: number; attributes?: Record<string, string> }> & { type: "diagnostics.recordMetric" })
  | (StoreCommand<null> & { type: "diagnostics.reset" });

/** Model widoku: ostatnie błędy, aktualnie ważne wolne operacje, alert i metryki. */
interface DiagnosticsView extends ViewModel {
  readonly kind: "diagnostics";
  readonly errors: readonly ErrorEntry[];
  readonly slowOperations: readonly SlowOperation[];
  readonly alert: DevBarAlert | undefined;
  readonly metrics: Readonly<Record<string, MetricTotal>>;
}

// --- Filtry czasowe ---
/** Wolne operacje nie starsze niż `windowMs` względem `now`. */
function liveSlowOperations(state: DiagnosticsState, now: number, windowMs = DEFAULT_SLOW_OPERATION_WINDOW_MS): readonly SlowOperation[] {
  return state.slowOperations.filter((operation) => now - operation.at < windowMs);
}

/** Alert, jeśli nie wygasł względem `now`; inaczej `undefined`. */
function liveAlert(state: DiagnosticsState, now: number, ttlMs = DEFAULT_ALERT_TTL_MS): DevBarAlert | undefined {
  return state.alert !== undefined && now - state.alert.at < ttlMs ? state.alert : undefined;
}

/** Klucz metryki z atrybutami w ustalonej kolejności, np. `token.usage.input{model=m}`. */
function metricKey(name: string, attributes?: Record<string, string>): string {
  if (!attributes || Object.keys(attributes).length === 0) return name;
  const pairs = Object.entries(attributes).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`);
  return `${name}{${pairs.join(",")}}`;
}

/** Stan początkowy z limitem pierścienia błędów. */
function initialDiagnostics(errorLogLimit = DEFAULT_ERROR_LOG_LIMIT): DiagnosticsState {
  return { errors: [], slowOperations: [], alert: undefined, metrics: {}, errorLogLimit };
}

// --- Store diagnostyki ---
/** Store „diagnostics”: pierścień błędów, wolne operacje, alert i metryki. */
const diagnosticsStore: StateStore<DiagnosticsState, DiagnosticsEvent, DiagnosticsCommand, DiagnosticsView> = {
  id: "diagnostics",
  schemaVersion: 1,

  init(): DiagnosticsState {
    return initialDiagnostics();
  },

  reduce(state: DiagnosticsState, event: EnvelopedEvent): DiagnosticsState {
    switch (event.type) {
      case "diagnostics.error.recorded": {
        const payload = event.payload as { message: string; code?: string };
        const entry: ErrorEntry = { at: event.wallTs, message: payload.message, ...(payload.code !== undefined && { code: payload.code }) };
        const errors = [...state.errors, entry];
        return { ...state, errors: errors.length > state.errorLogLimit ? errors.slice(errors.length - state.errorLogLimit) : errors };
      }
      case "diagnostics.slow.recorded": {
        const payload = event.payload as { name: string; durationMs: number };
        return { ...state, slowOperations: [...liveSlowOperations(state, event.wallTs), { at: event.wallTs, name: payload.name, durationMs: payload.durationMs }] };
      }
      case "diagnostics.alert.recorded": {
        const payload = event.payload as { text: string; level: DevBarAlert["level"] };
        return { ...state, alert: { at: event.wallTs, text: payload.text, level: payload.level } };
      }
      case "diagnostics.metric.recorded": {
        const payload = event.payload as { name: MetricName; value: number; attributes?: Record<string, string> };
        const key = metricKey(payload.name, payload.attributes);
        const previous = state.metrics[key] ?? { sum: 0, count: 0 };
        return { ...state, metrics: { ...state.metrics, [key]: { sum: previous.sum + payload.value, count: previous.count + 1 } } };
      }
      case "diagnostics.reset":
        return initialDiagnostics(state.errorLogLimit);
      default:
        return state;
    }
  },

  apply(_state: DiagnosticsState, command: DiagnosticsCommand): Result<readonly DiagnosticsEvent[], Error> {
    switch (command.type) {
      case "diagnostics.recordError":
        if (command.payload.message === "") return err(new Error("error message must not be empty"));
        return ok([{ type: "diagnostics.error.recorded", payload: command.payload }]);
      case "diagnostics.recordSlowOperation":
        if (!(command.payload.durationMs >= 0)) return err(new Error("durationMs must be >= 0"));
        return ok([{ type: "diagnostics.slow.recorded", payload: command.payload }]);
      case "diagnostics.recordAlert":
        if (command.payload.text === "") return err(new Error("alert text must not be empty"));
        return ok([{ type: "diagnostics.alert.recorded", payload: { text: command.payload.text, level: command.payload.level ?? "info" } }]);
      case "diagnostics.recordMetric":
        if (!(METRIC_NAMES as readonly string[]).includes(command.payload.name)) return err(new Error(`unknown metric: ${command.payload.name}`));
        if (!Number.isFinite(command.payload.value)) return err(new Error("metric value must be finite"));
        return ok([{ type: "diagnostics.metric.recorded", payload: command.payload }]);
      case "diagnostics.reset":
        return ok([{ type: "diagnostics.reset", payload: null }]);
    }
  },

  selectView(state: DiagnosticsState, _config: CoreConfig, seq: number): DiagnosticsView {
    const now = state.slowOperations.at(-1)?.at ?? state.alert?.at ?? 0;
    return {
      kind: "diagnostics",
      title: "Session diagnostics",
      updatedSeq: seq,
      errors: state.errors,
      slowOperations: liveSlowOperations(state, now),
      alert: liveAlert(state, now),
      metrics: state.metrics,
    };
  },

  snapshot(state: DiagnosticsState): ContentBlob {
    return { schemaVersion: 1, data: state };
  },

  restore(blob: ContentBlob): DiagnosticsState {
    return blob.data as DiagnosticsState;
  },

  invariants(state: DiagnosticsState) {
    const list: string[] = [];
    if (state.errors.length > state.errorLogLimit) list.push("error log exceeds its limit");
    for (const [key, metric] of Object.entries(state.metrics)) if (metric.count < 0) list.push(`negative count for metric ${key}`);
    return violations(list);
  },

  healthProbe(state: DiagnosticsState) {
    const recent = state.errors.at(-1);
    if (recent === undefined) return HEALTH_OK;
    return { level: "degraded" as const, details: [`last error: ${recent.message}`] };
  },
};

export { diagnosticsStore, liveSlowOperations, liveAlert, metricKey, initialDiagnostics, DEFAULT_ERROR_LOG_LIMIT, DEFAULT_SLOW_OPERATION_WINDOW_MS, DEFAULT_ALERT_TTL_MS, METRIC_NAMES };
export type { MetricName, ErrorEntry, SlowOperation, DevBarAlert, MetricTotal, DiagnosticsState, DiagnosticsEvent, DiagnosticsCommand, DiagnosticsView };
