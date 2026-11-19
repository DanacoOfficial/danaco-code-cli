// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kolejka zadań: ten sam klucz po kolei, różne klucze równolegle.

interface KeyedQueue {
  run<T>(key: string, task: () => Promise<T>): Promise<T>;
  pendingKeys(): number;
}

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
