// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
interface Signal<T extends unknown[]> {
  subscribe(listener: (...args: T) => void): () => void;
  emit(...args: T): void;
  clear(): void;
}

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
