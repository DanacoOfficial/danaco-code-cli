// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł sygnałów. Odpowiada za powiadamianie słuchaczy o zdarzeniach wewnątrz procesu;
// błąd jednego słuchacza nie przerywa powiadamiania pozostałych.

// --- Kontrakt sygnału: subskrypcja zwracająca funkcję odpięcia, emisja, wyczyszczenie ---
/**
 * Sygnał o stałej liście argumentów. `subscribe` dodaje słuchacza i zwraca funkcję odpięcia,
 * `emit` powiadamia wszystkich, `clear` usuwa słuchaczy.
 */
interface Signal<T extends unknown[]> {
  subscribe(listener: (...args: T) => void): () => void;
  emit(...args: T): void;
  clear(): void;
}

// --- Utworzenie sygnału; błędy słuchaczy są zbierane i zgłaszane po emisji ---
/**
 * Tworzy sygnał. Każdy słuchacz jest wywoływany nawet wtedy, gdy wcześniejszy rzucił błąd;
 * pojedynczy błąd jest rzucany dalej po emisji, kilka błędów łączy `AggregateError`.
 */
function createSignal<T extends unknown[]>(): Signal<T> {
  const listeners = new Set<(...args: T) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(...args) {
      const failures: unknown[] = [];
      for (const listener of listeners) {
        try {
          listener(...args);
        } catch (failure) {
          failures.push(failure);
        }
      }
      if (failures.length === 1) throw failures[0];
      if (failures.length > 1) throw new AggregateError(failures, "Signal listener(s) threw");
    },
    clear() {
      listeners.clear();
    },
  };
}

export { createSignal };
export type { Signal };
