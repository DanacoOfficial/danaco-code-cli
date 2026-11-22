// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: terminal/boot (rozruch i zamknięcie sesji Code CLI).
// Odpowiedzialność: moduł tworzy Code CLI za pomocą funkcji createEngine oraz zwraca uchwyt sesji
//   z idempotentnym zamknięciem bramy, procesów programów i narzędzi sesji, obejmującym również
//   zamknięcie wywołane sygnałem zakończenia procesu.
// Zależności: moduł korzysta z funkcji createEngine oraz z typów Engine i EngineOptions warstwy
//   Code CLI.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createEngine } from "../engine/index.ts";
import type { Engine, EngineOptions } from "../engine/index.ts";

/** Uchwyt uruchomionej sesji: dostęp do Code CLI oraz dwa warianty jej zamknięcia. */
interface BootedSession {
  engine: Engine;
  /** Inicjuje idempotentne zwolnienie zasobów sesji bez oczekiwania na jego zakończenie. */
  close(): void;
  /** Metoda dotyczy: zamknięcie z oczekiwaniem na rozliczenie zadań w tle i procesów usługowych narzędzi. */
  shutdown(reason?: string): Promise<void>;
}

/** Zbiór sygnałów systemowych, których odebranie powoduje zamknięcie sesji. */
type StopSignal = "SIGTERM" | "SIGHUP";

/** Typ dotyczy: źródło sygnałów zakończenia z możliwością rejestracji i wyrejestrowania pojedynczej obsługi. */
interface SignalHost {
  once(signal: StopSignal, handler: () => void): unknown;
  off(signal: StopSignal, handler: () => void): unknown;
}

/** Opcje rozruchu: opcje Code CLI rozszerzone o konstruktor, źródło sygnałów i obserwatora sygnału. */
interface BootOptions extends EngineOptions {
  create?: (options: EngineOptions) => Promise<Engine>;
  signals?: SignalHost | null;
  onSignal?: (signal: string) => void;
}

const SIGNALS: StopSignal[] = ["SIGTERM", "SIGHUP"];

/**
 * Zwalnia zasoby Code CLI w ustalonej kolejności i izoluje błędy poszczególnych kroków, aby
 * niepowodzenie zwolnienia jednego zasobu nie zablokowało zwolnienia pozostałych.
 *
 * @param engine Instancja Code CLI, której zasoby mają zostać zwolnione.
 * @param reason Opis przyczyny zamknięcia przekazywany do procedury zamykania Code CLI.
 * @returns Obietnica rozwiązywana po zakończeniu zamykania narzędzi sesji.
 * Funkcja zamyka narzędzia sesji, procesy programów oraz bramę; błędy są przechwytywane.
 */
function releaseEngine(engine: Engine, reason = "session closed"): Promise<void> {
  let tools: Promise<void> = Promise.resolve();
  const stopTools = (): void => {
    tools = engine.close(reason).catch(() => undefined);
  };
  for (const release of [stopTools, () => engine.programs.close()]) {
    try {
      release();
    } catch {
      continue;
    }
  }
  return tools;
}

/**
 * Funkcja uruchamia sesję: tworzy Code CLI z podanych opcji, rejestruje obsługę sygnałów zakończenia oraz
 * zwraca uchwyt sesji z idempotentnym zamknięciem jej zasobów.
 *
 * @param options Opcje Code CLI rozszerzone o wstrzykiwany konstruktor, źródło sygnałów oraz funkcję wywoływaną po odebraniu sygnału zakończenia.
 * @returns Uchwyt uruchomionej sesji udostępniający Code CLI oraz procedury jej zamknięcia.
 * @throws Błąd zgłoszony przez konstruktor Code CLI, gdy utworzenie Code CLI nie powiedzie się.
 * Rejestracja obsługi sygnałów zakończenia stanowi efekt uboczny usuwany przy zamknięciu.
 */
async function bootSession(options: BootOptions): Promise<BootedSession> {
  const { create = createEngine, signals = process, onSignal, ...engineOptions } = options;
  const engine = await create(engineOptions);
  let closed = false;
  const handlers: Array<{ signal: StopSignal; handler: () => void }> = [];
  let released: Promise<void> = Promise.resolve();
  const close = (reason?: string): void => {
    if (closed) return;
    closed = true;
    for (const { signal, handler } of handlers) signals?.off(signal, handler);
    released = releaseEngine(engine, reason);
  };
  const shutdown = (reason?: string): Promise<void> => {
    close(reason);
    return released;
  };
  if (signals) {
    for (const signal of SIGNALS) {
      const handler = (): void => {
        close("signal " + signal);
        onSignal?.(signal);
      };
      handlers.push({ signal, handler });
      signals.once(signal, handler);
    }
  }
  return { engine, close: () => close(), shutdown };
}

export { bootSession, releaseEngine };
export type { BootedSession, BootOptions, SignalHost, StopSignal };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
