// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: engine/telemetry-link (warstwa pętli agenta Code CLI).
// Odpowiedzialność: moduł wpina sektor telemetrii w cykl życia sesji Code CLI. Tworzy dostawcę
//   telemetrii ze zmiennych DANACO_TELEMETRY_*, uruchamia go przy starcie sesji, zamyka go
//   (wymuszony zrzut i zamknięcie eksporterów) przy końcu sesji oraz kieruje zdarzenia sesji,
//   rozliczenia kosztów, pomiary narzędzi i błędy do odpowiednich warstw odczytu. Przy wyłączonej
//   telemetrii (domyślnie) wszystkie operacje kończą się natychmiast i nie wykonują żadnej pracy.
// Zależności: sektor telemetrii (dostawca oraz warstwy odczytu), księga kosztów i typ koperty
//   zdarzenia z warstwy core oraz typ źródła zmiennych środowiskowych z sektora config.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../config/index.ts";
import { costLedgerStore } from "../core/cost-ledger.ts";
import type { CostState } from "../core/cost-ledger.ts";
import { resolveCoreConfig } from "../core/index.ts";
import type { EnvelopedEvent } from "../core/event.ts";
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
  /** Wymusza zrzut i zamyka dostawcę telemetrii; wywołanie powtórne nie ma dodatkowego skutku. */
  close(): void;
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
    return { enabled: false, start() {}, event() {}, tool() {}, turn() {}, error() {}, flush() {}, close() {} };
  }
  const coreConfig = resolveCoreConfig(env);
  const events = provider.eventBridge();
  const cost = provider.costBridge();
  const tools = provider.toolMetricsBridge();
  const diagnostics = provider.diagnosticsBridge();
  let costState: CostState = costLedgerStore.init(coreConfig);
  let closed = false;
  return {
    enabled: true,
    start: () => provider.start(),
    event(event) {
      events.handleEvent(event);
      costState = costLedgerStore.reduce(costState, event);
      if (event.type === USAGE_SETTLED) cost.record(costLedgerStore.selectView(costState, coreConfig, event.seq));
    },
    tool(sample) {
      tools.record(sample);
      if (sample.runMs !== undefined && sample.runMs >= SLOW_OPERATION_MS) {
        diagnostics.recordSlowOperation({ name: `tool:${sample.tool}`, durationMs: sample.runMs });
      }
    },
    turn(durationMs) {
      if (durationMs >= SLOW_OPERATION_MS) diagnostics.recordSlowOperation({ name: "turn", durationMs });
    },
    error: (failure) => diagnostics.recordError({ message: describeFailure(failure), ...(failure instanceof Error && failure.name !== "Error" ? { code: failure.name } : {}) }),
    flush: () => provider.forceFlush(),
    close() {
      if (closed) return;
      closed = true;
      provider.forceFlush();
      provider.shutdown();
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
