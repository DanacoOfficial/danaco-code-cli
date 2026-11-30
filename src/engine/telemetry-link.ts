// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: engine/telemetry-link (warstwa pętli agenta Code CLI).
// Odpowiedzialność: moduł wpina sektor telemetrii w cykl życia sesji Code CLI. Tworzy dostawcę
//   telemetrii ze zmiennych DANACO_TELEMETRY_*, uruchamia go przy starcie sesji, zamyka go
//   (wymuszony zrzut i zamknięcie eksporterów) przy końcu sesji oraz kieruje zdarzenia sesji,
//   rozliczenia kosztów, pomiary narzędzi i błędy do odpowiednich warstw odczytu. Buduje ślad sesji
//   złożony ze spanów tur, wywołań narzędzi i agentów oraz na czas sesji rejestruje obserwatora
//   transportu żądań do modelu, dzięki czemu czasy żądań i zużycie tokenów trafiają do metryk i
//   śladu. Przy wyłączonej telemetrii (domyślnie) wszystkie operacje kończą się natychmiast i nie
//   wykonują żadnej pracy.
// Zależności: sektor telemetrii (dostawca oraz warstwy odczytu), księga kosztów i typ koperty
//   zdarzenia z warstwy core, rejestracja obserwatora transportu z warstwy SDK oraz typ źródła
//   zmiennych środowiskowych z sektora config.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../config/index.ts";
import { costLedgerStore } from "../core/cost-ledger.ts";
import type { CostState } from "../core/cost-ledger.ts";
import { resolveCoreConfig } from "../core/index.ts";
import type { EnvelopedEvent } from "../core/event.ts";
import { registerTransportObserver } from "../sdk/transport.ts";
import { telemetryFromEnv } from "../telemetry/index.ts";
import type { TelemetryProvider, ToolSample } from "../telemetry/index.ts";

/** Typ zdarzenia dziennika sesji niosący rozliczenie zużycia pojedynczej odpowiedzi modelu. */
const USAGE_SETTLED = "usage.settled";

/** Próg czasu trwania operacji, od którego jest ona zgłaszana warstwie diagnostyki jako powolna. */
const SLOW_OPERATION_MS = 30_000;

/**
 * Powiązanie sesji Code CLI z telemetrią. Pole `enabled` informuje o aktywności telemetrii. Metody
 * `start` i `close` sterują cyklem życia dostawcy, a pozostałe metody przekazują sygnały sesji do
 * warstw odczytu i przy wyłączonej telemetrii nie mają żadnego skutku.
 */
interface EngineTelemetry {
  readonly enabled: boolean;
  /** Uruchamia cykliczny zrzut telemetrii; wywołanie powtórne nie ma dodatkowego skutku. */
  start(): void;
  /** Przekazuje zdarzenie dziennika sesji do warstwy zdarzeń oraz, dla rozliczeń zużycia, do warstwy kosztów. */
  event(event: EnvelopedEvent): void;
  /** Rejestruje pomiar wykonania narzędzia; wykonanie powolne jest zgłaszane także jako operacja powolna. */
  tool(sample: ToolSample): void;
  /** Rejestruje czas trwania tury; tura powolna jest zgłaszana jako operacja powolna. */
  turn(durationMs: number): void;
  /** Rejestruje błąd sesji w warstwie diagnostyki. */
  error(failure: unknown): void;
  /** Wymusza zrzut zgromadzonych sygnałów do eksporterów. */
  flush(): void;
  /**
   * Domyka ślad sesji, wymusza zrzut i zamyka dostawcę telemetrii; wywołanie powtórne nie ma
   * dodatkowego skutku. Zwrócona obietnica kończy się po przekazaniu danych eksporterom i nigdy nie
   * jest odrzucana.
   */
  close(): Promise<void>;
}

/**
 * Opisuje treść błędu do rekordu diagnostyki: komunikat błędu albo tekstowa postać wartości.
 *
 * @param failure Przechwycona wartość błędu.
 * @returns Komunikat opisujący błąd.
 */
function describeFailure(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

/**
 * Tworzy powiązanie sesji z telemetrią. Dostawca pochodzi z parametru `provider` albo, gdy go
 * pominięto, jest budowany funkcją `telemetryFromEnv` ze zmiennych DANACO_TELEMETRY_*; przy
 * wyłączonej telemetrii powstaje dostawca pusty o zerowym koszcie.
 *
 * @param env Źródło zmiennych środowiskowych sesji.
 * @param provider Opcjonalny gotowy dostawca telemetrii zastępujący dostawcę budowanego ze środowiska.
 * @returns Powiązanie sesji z telemetrią.
 */
function createEngineTelemetry(env: EnvSource, provider: TelemetryProvider = telemetryFromEnv(env)): EngineTelemetry {
  if (!provider.enabled) {
    return { enabled: false, start() {}, event() {}, tool() {}, turn() {}, error() {}, flush() {}, close: () => Promise.resolve() };
  }
  const coreConfig = resolveCoreConfig(env);
  const events = provider.eventBridge();
  const cost = provider.costBridge();
  const tools = provider.toolMetricsBridge();
  const diagnostics = provider.diagnosticsBridge();
  const trace = provider.sessionTrace();
  const settled = (pending: Promise<void>): Promise<void> => pending.catch(() => {});
  let costState: CostState = costLedgerStore.init(coreConfig);
  let closing: Promise<void> | undefined;
  let unobserve: (() => void) | undefined;
  let turnFailed = false;
  return {
    enabled: true,
    start() {
      provider.start();
      trace.begin();
      if (unobserve === undefined && (provider.config.metricsEnabled || provider.config.tracesEnabled)) {
        unobserve = registerTransportObserver(provider.httpObserver());
      }
    },
    event(event) {
      events.handleEvent(event);
      trace.event(event);
      costState = costLedgerStore.reduce(costState, event);
      if (event.type === USAGE_SETTLED) cost.record(costLedgerStore.selectView(costState, coreConfig, event.seq));
    },
    tool(sample) {
      tools.record(sample);
      trace.tool(sample);
      if (sample.runMs !== undefined && sample.runMs >= SLOW_OPERATION_MS) {
        diagnostics.recordSlowOperation({ name: `tool:${sample.tool}`, durationMs: sample.runMs });
      }
    },
    turn(durationMs) {
      trace.endTurn(durationMs, turnFailed);
      turnFailed = false;
      if (durationMs >= SLOW_OPERATION_MS) diagnostics.recordSlowOperation({ name: "turn", durationMs });
    },
    error(failure) {
      turnFailed = true;
      diagnostics.recordError({ message: describeFailure(failure), ...(failure instanceof Error && failure.name !== "Error" ? { code: failure.name } : {}) });
    },
    flush: () => void settled(provider.forceFlush()),
    close() {
      if (closing === undefined) {
        unobserve?.();
        unobserve = undefined;
        trace.end();
        // Zrzut i zamknięcie rozpoczynają się natychmiast; obietnica kończy się po przekazaniu danych eksporterom.
        const flushed = settled(provider.forceFlush());
        const stopped = settled(provider.shutdown());
        closing = Promise.all([flushed, stopped]).then(() => {});
      }
      return closing;
    },
  };
}

export { createEngineTelemetry, SLOW_OPERATION_MS };
export type { EngineTelemetry };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
