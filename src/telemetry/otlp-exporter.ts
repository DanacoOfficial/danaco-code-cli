// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/otlp-exporter (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł udostępnia eksporter sieciowy przekazujący dzienniki, spany i metryki do
//   konfigurowalnego odbiornika zgodnego z protokołem OTLP przez HTTP w kodowaniu JSON. Adres
//   odbiornika, nagłówki żądań oraz limit czasu pochodzą z konfiguracji telemetrii. Eksport jest
//   wykonywany w tle, liczba żądań oczekujących jest ograniczona, a każdy błąd sieciowy lub kod
//   odpowiedzi niebędący sukcesem jest pochłaniany, aby eksport nie zakłócał pracy procesu.
// Zależności: kodowanie OTLP, typ konfiguracji telemetrii, typ zasobu oraz typy sygnałów telemetrii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Exporter } from "./exporter.ts";
import type { TelemetryConfig } from "./keys.ts";
import type { LogRecord } from "./log.ts";
import type { MetricPoint } from "./metrics.ts";
import { encodeLogs, encodeMetrics, encodeSpans } from "./otlp.ts";
import type { Resource } from "./resource.ts";
import type { Span } from "./trace.ts";

/** Funkcja wykonująca żądanie HTTP; sygnatura zgodna z globalną funkcją pobierania. */
type FetchLike = (url: string, init: RequestInit) => Promise<{ readonly ok: boolean; readonly status: number }>;

/**
 * Zależności eksportera sieciowego. Pole `fetch` pozwala wstrzyknąć funkcję wykonującą żądania, a
 * pole `now` źródło czasu wykorzystywane do znacznika zrzutu metryk.
 */
interface OtlpExporterDeps {
  readonly fetch?: FetchLike;
  readonly now?: () => number;
}

/** Ścieżki sygnałów względem adresu bazowego odbiornika, zgodne ze specyfikacją OTLP przez HTTP. */
const SIGNAL_PATHS = { logs: "/v1/logs", traces: "/v1/traces", metrics: "/v1/metrics" } as const;

/** Domyślna funkcja wykonująca żądania, oparta na globalnej funkcji pobierania. */
const defaultFetch: FetchLike = (url, init) => fetch(url, init);

/**
 * Składa eksporter sieciowy przekazujący sygnały do odbiornika wskazanego w konfiguracji. Każde
 * wywołanie eksportu wysyła jedno żądanie w tle. Gdy liczba żądań oczekujących osiągnie pojemność
 * kolejki z konfiguracji, kolejne partie są odrzucane. Po zamknięciu eksportera nowe partie nie są
 * wysyłane. Żądanie jest przerywane po upływie limitu czasu z konfiguracji, o ile jest dodatni.
 *
 * @param config Konfiguracja telemetrii dostarczająca adres odbiornika, nagłówki i limit czasu.
 * @param resource Zasób telemetrii dołączany do każdej wysyłanej partii.
 * @param deps Zależności pozwalające wstrzyknąć funkcję wykonującą żądania oraz źródło czasu.
 * @returns Eksporter sieciowy.
 */
function otlpExporter(config: TelemetryConfig, resource: Resource, deps: OtlpExporterDeps = {}): Exporter {
  const send = deps.fetch ?? defaultFetch;
  const now = deps.now ?? Date.now;
  const pending = new Set<Promise<void>>();
  let closed = false;

  const post = (path: string, payload: Record<string, unknown>): void => {
    if (closed || pending.size >= Math.max(config.maxQueue, 1)) return;
    const controller = new AbortController();
    const timer = config.timeoutMs > 0 ? setTimeout(() => controller.abort(), config.timeoutMs) : undefined;
    (timer as { unref?: () => void } | undefined)?.unref?.();
    const task = Promise.resolve()
      .then(() => send(`${config.endpoint}${path}`, { method: "POST", headers: { "content-type": "application/json", ...config.headers }, body: JSON.stringify(payload), signal: controller.signal }))
      .then(
        () => {},
        () => {},
      )
      .finally(() => {
        if (timer !== undefined) clearTimeout(timer);
        pending.delete(task);
      });
    pending.add(task);
  };

  const drain = async (): Promise<void> => {
    await Promise.allSettled([...pending]);
  };

  return {
    exportLogs(records: readonly LogRecord[]) {
      if (records.length > 0) post(SIGNAL_PATHS.logs, encodeLogs(resource, records));
    },
    exportSpans(spans: readonly Span[]) {
      if (spans.length > 0) post(SIGNAL_PATHS.traces, encodeSpans(resource, spans));
    },
    exportMetrics(points: readonly MetricPoint[]) {
      if (points.length > 0) post(SIGNAL_PATHS.metrics, encodeMetrics(resource, points, now()));
    },
    forceFlush: drain,
    async shutdown() {
      await drain();
      closed = true;
    },
  };
}

export { otlpExporter, SIGNAL_PATHS };
export type { FetchLike, OtlpExporterDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
