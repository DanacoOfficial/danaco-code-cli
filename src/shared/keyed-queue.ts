// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kolejki kluczowanej. Odpowiada za wykonywanie po kolei zadań o tym samym kluczu, np.
// zapisów jednego pliku, przy równoległej pracy zadań o różnych kluczach.

// --- Kontrakt kolejki ---
/**
 * Kolejka kluczowana. `run` wykonuje zadanie po zakończeniu wcześniejszych zadań tego samego
 * klucza i zwraca jego wynik; `pendingKeys` podaje liczbę kluczy z niezakończonymi zadaniami.
 */
interface KeyedQueue {
  run<T>(key: string, task: () => Promise<T>): Promise<T>;
  pendingKeys(): number;
}

// --- Utworzenie kolejki ---
/**
 * Tworzy kolejkę kluczowaną. Błąd zadania trafia do jego wywołującego i nie zatrzymuje
 * następnych zadań klucza; wpis klucza znika, gdy jego kolejka się opróżni.
 */
function createKeyedQueue(): KeyedQueue {
  const tails = new Map<string, Promise<unknown>>();
  return {
    run<T>(key: string, task: () => Promise<T>): Promise<T> {
      const previous = tails.get(key) ?? Promise.resolve();
      const result = previous.then(task, task);
      const tail = result.then(
        () => undefined,
        () => undefined,
      );
      tails.set(key, tail);
      void tail.then(() => {
        if (tails.get(key) === tail) tails.delete(key);
      });
      return result;
    },
    pendingKeys(): number {
      return tails.size;
    },
  };
}

export { createKeyedQueue };
export type { KeyedQueue };
