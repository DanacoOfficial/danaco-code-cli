// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: diagnostics (sektor core Danaco Code).
// Odpowiedzialność: moduł implementuje magazyn stanu diagnostyki sesji. Prowadzi dziennik błędów
//   o ograniczonej długości, rejestr wolnych operacji, alert paska deweloperskiego oraz sumy
//   metryk sesji, udostępniając komendy, zdarzenia, model widoku i funkcje pomocnicze.
// Zależności: konstruktory wyniku `err` i `ok` z sektora współdzielonego, typ `CoreConfig`, typ
//   `EnvelopedEvent`, typy magazynu z modułu `store` oraz wartości `HEALTH_OK` i `violations`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent } from "./event.ts";
import type { ContentBlob, StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { HEALTH_OK, violations } from "./store.ts";

/** Domyślny limit liczby wpisów dziennika błędów; starsze wpisy są usuwane po przekroczeniu limitu. */
const DEFAULT_ERROR_LOG_LIMIT = 100;

/** Domyślne okno czasowe w milisekundach, w którym wolne operacje są uznawane za aktualne. */
const DEFAULT_SLOW_OPERATION_WINDOW_MS = 10000;

/** Domyślny czas życia alertu paska deweloperskiego w milisekundach. */
const DEFAULT_ALERT_TTL_MS = 60000;

/** Zamknięty zbiór nazw metryk sesji rejestrowanych przez magazyn diagnostyki. */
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

/** Nazwa metryki sesji ograniczona do wartości wymienionych w stałej `METRIC_NAMES`. */
type MetricName = (typeof METRIC_NAMES)[number];

/**
 * Wpis dziennika błędów. Pole `at` zawiera znacznik czasu rejestracji, pole `message` komunikat
 * błędu, a opcjonalne pole `code` jego kod maszynowy.
 */
interface ErrorEntry {
  readonly at: number;
  readonly message: string;
  readonly code?: string;
}

/**
 * Wpis rejestru wolnych operacji. Pole `at` zawiera znacznik czasu rejestracji, pole `name` nazwę
 * operacji, a pole `durationMs` czas jej trwania w milisekundach.
 */
interface SlowOperation {
  readonly at: number;
  readonly name: string;
  readonly durationMs: number;
}

/**
 * Alert prezentowany na pasku deweloperskim. Pole `at` zawiera znacznik czasu, pole `text` treść
 * alertu, a pole `level` jego poziom istotności.
 */
interface DevBarAlert {
  readonly at: number;
  readonly text: string;
  readonly level: "info" | "warn" | "error";
}

/**
 * Zagregowana wartość metryki. Pole `sum` zawiera sumę zarejestrowanych wartości, a pole `count`
 * liczbę rejestracji.
 */
interface MetricTotal {
  readonly sum: number;
  readonly count: number;
}

/**
 * Stan magazynu diagnostyki. Obejmuje dziennik błędów, rejestr wolnych operacji, bieżący alert,
 * zagregowane metryki indeksowane kluczem oraz limit długości dziennika błędów.
 */
interface DiagnosticsState {
  readonly errors: readonly ErrorEntry[];
  readonly slowOperations: readonly SlowOperation[];
  readonly alert: DevBarAlert | undefined;
  readonly metrics: Readonly<Record<string, MetricTotal>>;
  readonly errorLogLimit: number;
}

/**
 * Suma typów zdarzeń magazynu diagnostyki obejmująca zarejestrowanie błędu, wolnej operacji,
 * alertu, metryki oraz reset stanu.
 */
type DiagnosticsEvent =
  | (StoreEvent<{ message: string; code?: string }> & { type: "diagnostics.error.recorded" })
  | (StoreEvent<{ name: string; durationMs: number }> & { type: "diagnostics.slow.recorded" })
  | (StoreEvent<{ text: string; level: DevBarAlert["level"] }> & { type: "diagnostics.alert.recorded" })
  | (StoreEvent<{ name: MetricName; value: number; attributes?: Record<string, string> }> & { type: "diagnostics.metric.recorded" })
  | (StoreEvent<null> & { type: "diagnostics.reset" });

/**
 * Suma typów komend magazynu diagnostyki stanowiąca postać wejściową zdarzeń przed przetworzeniem
 * przez metodę `apply`.
 */
type DiagnosticsCommand =
  | (StoreCommand<{ message: string; code?: string }> & { type: "diagnostics.recordError" })
  | (StoreCommand<{ name: string; durationMs: number }> & { type: "diagnostics.recordSlowOperation" })
  | (StoreCommand<{ text: string; level?: DevBarAlert["level"] }> & { type: "diagnostics.recordAlert" })
  | (StoreCommand<{ name: MetricName; value: number; attributes?: Record<string, string> }> & { type: "diagnostics.recordMetric" })
  | (StoreCommand<null> & { type: "diagnostics.reset" });

/**
 * Model widoku magazynu diagnostyki. Udostępnia dziennik błędów, aktualne wolne operacje, aktualny
 * alert oraz zagregowane metryki.
 */
interface DiagnosticsView extends ViewModel {
  readonly kind: "diagnostics";
  readonly errors: readonly ErrorEntry[];
  readonly slowOperations: readonly SlowOperation[];
  readonly alert: DevBarAlert | undefined;
  readonly metrics: Readonly<Record<string, MetricTotal>>;
}

/**
 * Zwraca wolne operacje mieszczące się w aktualnym oknie czasowym.
 *
 * @param state Stan magazynu diagnostyki.
 * @param now Bieżący znacznik czasu.
 * @param windowMs Długość okna czasowego w milisekundach.
 * @returns Wolne operacje zarejestrowane w czasie krótszym niż okno od chwili bieżącej.
 */
function liveSlowOperations(state: DiagnosticsState, now: number, windowMs = DEFAULT_SLOW_OPERATION_WINDOW_MS): readonly SlowOperation[] {
  return state.slowOperations.filter((operation) => now - operation.at < windowMs);
}

/**
 * Zwraca alert paska deweloperskiego, jeśli jego czas życia jeszcze nie upłynął.
 *
 * @param state Stan magazynu diagnostyki.
 * @param now Bieżący znacznik czasu.
 * @param ttlMs Czas życia alertu w milisekundach.
 * @returns Aktualny alert albo wartość `undefined`, gdy alert wygasł lub nie istnieje.
 */
function liveAlert(state: DiagnosticsState, now: number, ttlMs = DEFAULT_ALERT_TTL_MS): DevBarAlert | undefined {
  return state.alert !== undefined && now - state.alert.at < ttlMs ? state.alert : undefined;
}

/**
 * Buduje klucz metryki na podstawie jej nazwy oraz opcjonalnych atrybutów.
 *
 * Atrybuty są sortowane alfabetycznie według klucza, co zapewnia deterministyczny klucz dla
 * identycznego zbioru atrybutów.
 *
 * @param name Nazwa metryki.
 * @param attributes Opcjonalne atrybuty różnicujące metrykę.
 * @returns Klucz metryki; sama nazwa, gdy brak atrybutów, albo nazwa z dołączonymi atrybutami.
 */
function metricKey(name: string, attributes?: Record<string, string>): string {
  if (!attributes || Object.keys(attributes).length === 0) return name;
  const pairs = Object.entries(attributes).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`);
  return `${name}{${pairs.join(",")}}`;
}

/**
 * Tworzy początkowy stan magazynu diagnostyki.
 *
 * @param errorLogLimit Limit długości dziennika błędów w stanie początkowym.
 * @returns Początkowy stan magazynu diagnostyki.
 */
function initialDiagnostics(errorLogLimit = DEFAULT_ERROR_LOG_LIMIT): DiagnosticsState {
  return { errors: [], slowOperations: [], alert: undefined, metrics: {}, errorLogLimit };
}

/**
 * Magazyn stanu diagnostyki sesji implementujący kontrakt `StateStore`.
 *
 * Metoda `reduce` stosuje zdarzenia diagnostyki do stanu z zachowaniem limitu dziennika błędów i
 * okna wolnych operacji, metoda `apply` przekształca komendy na zdarzenia albo zwraca błąd przy
 * niepoprawnych danych, metoda `selectView` buduje model widoku z aktualnymi operacjami i alertem,
 * metody `snapshot` i `restore` utrwalają oraz odtwarzają stan, a metody `invariants` i
 * `healthProbe` zgłaszają odpowiednio naruszenia niezmienników oraz stan zdrowia magazynu.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
