// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/provider (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł udostępnia fasadę telemetrii spinającą logger, tracer, mierniki, eksport
//   oraz warstwy odczytu kosztów, diagnostyki, zdarzeń i metryk narzędzi w jeden spójny dostawca.
//   Gdy telemetria jest wyłączona, zwracany jest wariant pusty o zerowym koszcie. Zrzut metryk oraz
//   spanów odbywa się cyklicznie zgodnie ze skonfigurowanym okresem. Dostawca udostępnia ślad sesji
//   łączący spany tur, narzędzi, agentów i żądań do modelu, obserwatora transportu oraz maskuje dane
//   wrażliwe przed przekazaniem sygnałów eksporterom.
// Zależności: moduły warstwy telemetrii składające się na dostawcę oraz typ źródła zmiennych
//   środowiskowych i typ logera z warstwy SDK.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ContextManager } from "./context.ts";
import { CostBridge } from "./cost-bridge.ts";
import { DiagnosticsBridge } from "./diagnostics-bridge.ts";
import { EventBridge } from "./event-bridge.ts";
import { exporterFromConfig, maskingExporter } from "./exporter.ts";
import type { Exporter } from "./exporter.ts";
import { HttpClientObserver } from "./http-observer.ts";
import type { FetchLike } from "./otlp-exporter.ts";
import { SessionTrace } from "./session-trace.ts";
import { resolveTelemetryConfig } from "./keys.ts";
import type { TelemetryConfig } from "./keys.ts";
import type { EnvSource } from "../config/env.ts";
import type { Logger } from "../sdk/log.ts";
import type { LogRecord } from "./log.ts";
import { StructuredLogger, noopLogger } from "./logger.ts";
import { Meter } from "./metrics.ts";
import { buildResource } from "./resource.ts";
import type { Resource } from "./resource.ts";
import { ToolMetricsBridge } from "./tool-metrics-bridge.ts";
import { Tracer } from "./tracer.ts";
import type { RandomBytes } from "./trace.ts";

/**
 * Abstrakcja planisty wykorzystywana do cyklicznego zrzutu telemetrii. Metoda `setInterval` planuje
 * wywołanie w stałym odstępie i zwraca uchwyt, a `clearInterval` anuluje zaplanowane wywołanie.
 */
interface Scheduler {
  setInterval(handler: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

/**
 * Zależności dostawcy telemetrii.
 *
 * Pola `now`, `random` i `rand01` wstrzykują odpowiednio źródło czasu, źródło losowości oraz
 * generator liczby z przedziału jednostkowego. Pole `exporter` pozwala narzucić gotowy eksporter,
 * a `scheduler` własny planista. Pole `instanceId` narzuca identyfikator instancji zasobu. Pola
 * `consoleSink` oraz `append` dostarczają zależności eksporterów strumienia diagnostycznego i
 * plikowego, a pole `fetch` funkcję wykonującą żądania eksportera sieciowego.
 */
interface ProviderDeps {
  readonly fetch?: FetchLike;
  readonly now?: () => number;
  readonly random?: RandomBytes;
  readonly rand01?: () => number;
  readonly exporter?: Exporter;
  readonly scheduler?: Scheduler;
  readonly instanceId?: string;
  readonly consoleSink?: (line: string) => void;
  readonly append?: (path: string, line: string) => void;
}

/**
 * Dostawca telemetrii udostępniający logger, tracer, mierniki, kontekst oraz warstwy odczytu, a
 * także sterowanie cyklem życia: rozpoczęcie cyklicznego zrzutu, wymuszenie zrzutu i zamknięcie.
 * Pola `enabled` oraz `config` opisują stan aktywności i obowiązującą konfigurację. Metoda
 * `sessionTrace` udostępnia ślad sesji łączący spany sesji, tur, narzędzi i agentów, a metoda
 * `httpObserver` obserwatora transportu żądań do modelu. Metody `forceFlush` i `shutdown` rozpoczynają
 * zrzut synchronicznie, a zwracana obietnica kończy się po przekazaniu danych eksporterom.
 */
interface TelemetryProvider {
  readonly enabled: boolean;
  readonly config: TelemetryConfig;
  resource(): Resource;
  logger(): Logger;
  tracer(): Tracer;
  meter(): Meter;
  context(): ContextManager;
  eventBridge(): EventBridge;
  costBridge(): CostBridge;
  diagnosticsBridge(): DiagnosticsBridge;
  toolMetricsBridge(): ToolMetricsBridge;
  sessionTrace(): SessionTrace;
  httpObserver(): HttpClientObserver;
  start(): void;
  forceFlush(): Promise<void>;
  shutdown(): Promise<void>;
}

/**
 * Domyślny planista oparty na mechanizmie interwałów biblioteki standardowej. Uchwyt interwału jest
 * oznaczany jako niewstrzymujący zakończenia procesu, o ile mechanizm to umożliwia.
 */
const defaultScheduler: Scheduler = {
  setInterval: (handler, ms) => {
    const handle = setInterval(handler, ms);
    (handle as { unref?: () => void }).unref?.();
    return handle;
  },
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

/**
 * Buduje pusty dostawca telemetrii o zerowym koszcie, w którym wszystkie sygnały są nieaktywne, a
 * metody sterujące cyklem życia nie wywołują żadnego efektu.
 *
 * @param config Konfiguracja telemetrii dołączana do dostawcy w celach informacyjnych.
 * @returns Pusty dostawca telemetrii.
 */
function noopProvider(config: TelemetryConfig): TelemetryProvider {
  const meter = new Meter();
  const context = new ContextManager();
  const tracer = new Tracer({ enabled: false });
  const eventBridge = new EventBridge({ emit: () => {}, enabled: false });
  const costBridge = new CostBridge(meter, { enabled: false });
  const diagnosticsBridge = new DiagnosticsBridge({ emit: () => {}, meter, enabled: false });
  const toolMetricsBridge = new ToolMetricsBridge(meter, { enabled: false });
  const resource: Resource = { attributes: {} };
  const sessionTrace = new SessionTrace({ tracer });
  const httpObserver = new HttpClientObserver(meter, { enabled: false });
  return {
    enabled: false,
    config,
    resource: () => resource,
    logger: () => noopLogger,
    tracer: () => tracer,
    meter: () => meter,
    context: () => context,
    eventBridge: () => eventBridge,
    costBridge: () => costBridge,
    diagnosticsBridge: () => diagnosticsBridge,
    toolMetricsBridge: () => toolMetricsBridge,
    sessionTrace: () => sessionTrace,
    httpObserver: () => httpObserver,
    start: () => {},
    forceFlush: () => Promise.resolve(),
    shutdown: () => Promise.resolve(),
  };
}

/**
 * Buduje dostawcę telemetrii na podstawie konfiguracji i zależności. Gdy telemetria jest wyłączona,
 * zwracany jest dostawca pusty. W przeciwnym razie składane są zasób, eksporter, mierniki, kontekst,
 * tracer, logger oraz warstwy odczytu, a dzienniki są eksportowane wyłącznie przy włączonych logach.
 *
 * @param config Konfiguracja telemetrii.
 * @param deps Zależności pozwalające wstrzyknąć źródła czasu i losowości, eksporter, planistę oraz
 *   parametry eksporterów.
 * @returns Dostawca telemetrii odpowiadający konfiguracji.
 */
function createTelemetryProvider(config: TelemetryConfig, deps: ProviderDeps = {}): TelemetryProvider {
  if (!config.enabled) return noopProvider(config);

  const now = deps.now ?? Date.now;
  const scheduler = deps.scheduler ?? defaultScheduler;
  const resource = buildResource(config, {
    ...(deps.instanceId !== undefined ? { instanceId: deps.instanceId } : {}),
    ...(deps.random !== undefined ? { random: deps.random } : {}),
  });
  const exporter =
    deps.exporter !== undefined
      ? config.maskSecrets
        ? maskingExporter(deps.exporter)
        : deps.exporter
      : exporterFromConfig(config, {
          resource,
          ...(deps.consoleSink !== undefined ? { consoleSink: deps.consoleSink } : {}),
          ...(deps.append !== undefined ? { append: deps.append } : {}),
          ...(deps.fetch !== undefined ? { fetch: deps.fetch } : {}),
        });

  const meter = new Meter();
  const context = new ContextManager();

  const tracer = new Tracer({
    enabled: config.tracesEnabled,
    sampleRatio: config.sampleRatio,
    maxQueue: config.maxQueue,
    now,
    ...(deps.random !== undefined ? { random: deps.random } : {}),
    ...(deps.rand01 !== undefined ? { rand01: deps.rand01 } : {}),
  });
  const sessionTrace = new SessionTrace({ tracer, now });
  // Rekord dziennika bez własnych identyfikatorów śladu otrzymuje identyfikatory bieżącego spanu sesji.
  const emitLogRecord = (record: LogRecord): void => {
    if (!config.logsEnabled) return;
    const reference = record.traceId === undefined ? sessionTrace.current() : undefined;
    exporter.exportLogs([reference !== undefined ? { ...record, traceId: reference.traceId, spanId: reference.spanId } : record]);
  };

  const logger = new StructuredLogger({
    level: config.logsEnabled ? config.logLevel : "off",
    emit: emitLogRecord,
    maskSecrets: config.maskSecrets,
    now,
    traceContext: () => {
      const spanContext = context.activeSpanContext();
      return spanContext !== undefined ? { traceId: spanContext.traceId, spanId: spanContext.spanId } : undefined;
    },
  });

  const eventBridge = new EventBridge({ emit: emitLogRecord, enabled: config.logsEnabled, maskSecrets: config.maskSecrets, now });
  const costBridge = new CostBridge(meter, { enabled: config.metricsEnabled });
  const diagnosticsBridge = new DiagnosticsBridge({ emit: emitLogRecord, meter, enabled: config.metricsEnabled || config.logsEnabled, maskSecrets: config.maskSecrets, now });
  const toolMetricsBridge = new ToolMetricsBridge(meter, { enabled: config.metricsEnabled });
  const httpObserver = new HttpClientObserver(meter, { enabled: config.metricsEnabled, trace: sessionTrace });

  let timer: unknown;
  const flush = (): void => {
    if (config.metricsEnabled) exporter.exportMetrics(meter.collect());
    if (config.tracesEnabled) {
      const spans = tracer.flush();
      if (spans.length > 0) exporter.exportSpans(spans);
    }
  };

  return {
    enabled: true,
    config,
    resource: () => resource,
    logger: () => logger,
    tracer: () => tracer,
    meter: () => meter,
    context: () => context,
    eventBridge: () => eventBridge,
    costBridge: () => costBridge,
    diagnosticsBridge: () => diagnosticsBridge,
    toolMetricsBridge: () => toolMetricsBridge,
    sessionTrace: () => sessionTrace,
    httpObserver: () => httpObserver,
    start: () => {
      if (timer !== undefined || config.metricsFlushMs <= 0) return;
      if (config.metricsEnabled || config.tracesEnabled) timer = scheduler.setInterval(flush, config.metricsFlushMs);
    },
    forceFlush: async () => {
      flush();
      await exporter.forceFlush();
    },
    shutdown: async () => {
      if (timer !== undefined) {
        scheduler.clearInterval(timer);
        timer = undefined;
      }
      flush();
      await exporter.shutdown();
    },
  };
}

/**
 * Buduje dostawcę telemetrii na podstawie zmiennych środowiskowych, rozstrzygając konfigurację ze
 * wskazanego źródła zmiennych.
 *
 * @param env Źródło zmiennych środowiskowych; domyślnie zmienne procesu.
 * @param deps Zależności przekazywane do procedury budującej dostawcę.
 * @returns Dostawca telemetrii odpowiadający konfiguracji rozstrzygniętej ze zmiennych środowiskowych.
 */
function telemetryFromEnv(env: EnvSource = process.env, deps: ProviderDeps = {}): TelemetryProvider {
  return createTelemetryProvider(resolveTelemetryConfig(env), deps);
}

export { createTelemetryProvider, telemetryFromEnv, noopProvider, defaultScheduler };
export type { TelemetryProvider, ProviderDeps, Scheduler };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
