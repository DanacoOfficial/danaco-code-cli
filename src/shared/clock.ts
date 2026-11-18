// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł czasu. Odpowiada za jedyne dozwolone źródło czasu w silniku, tak aby każdy
// sektor dało się uruchomić na zegarze wirtualnym i odtworzyć przebieg sesji.

// --- Kontrakt zegara: czas ścienny, czas monotoniczny i odliczanie z anulowaniem ---
/**
 * Zegar wstrzykiwany do sektorów. `now` zwraca czas ścienny w milisekundach, `monotonicNow` czas
 * do mierzenia odstępów, `setTimeout` uruchamia odliczanie i zwraca funkcję, która je anuluje.
 */
interface Clock {
  now(): number;
  monotonicNow(): number;
  setTimeout(callback: () => void, ms: number, options?: { unref?: boolean }): () => void;
}

// --- Zegar systemowy używany poza testami i odtwarzaniem ---
/**
 * Zegar oparty na czasie systemu. Opcja `unref` pozwala procesowi zakończyć się mimo trwającego
 * odliczania.
 */
const systemClock: Clock = {
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  setTimeout(callback, ms, options) {
    const timer = setTimeout(callback, ms);
    if (options?.unref) timer.unref();
    return () => clearTimeout(timer);
  },
};

// --- Oczekiwanie przerywalne sygnałem anulowania ---
/**
 * Czeka podaną liczbę milisekund na wskazanym zegarze. Sygnał anulowania przerywa oczekiwanie,
 * zatrzymuje odliczanie i odrzuca obietnicę błędem `aborted`.
 */
function sleep(ms: number, clock: Clock = systemClock, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const cancel = clock.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort(): void {
      cancel();
      reject(new Error("aborted"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export { systemClock, sleep };
export type { Clock };
