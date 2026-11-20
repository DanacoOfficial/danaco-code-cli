// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

type ChangeListener<T> = (record: T) => void;

/** Odbiorcy zmian wpisów agentów; klucz to obszar programu w katalogu sesji, więc sesje jednego procesu ich nie dzielą. */
const listenersByArea = new Map<string, Set<ChangeListener<never>>>();

function subscribeChanges<T>(area: string, listener: ChangeListener<T>): () => void {
  const present = listenersByArea.get(area) ?? new Set<ChangeListener<never>>();
  listenersByArea.set(area, present);
  present.add(listener as ChangeListener<never>);
  return () => {
    present.delete(listener as ChangeListener<never>);
    if (present.size === 0 && listenersByArea.get(area) === present) listenersByArea.delete(area);
  };
}

function publishChange<T>(area: string, record: T): void {
  const present = listenersByArea.get(area);
  if (present === undefined) return;
  for (const listener of [...present]) {
    try {
      (listener as ChangeListener<T>)(record);
    } catch {
      continue;
    }
  }
}

function changeListeners(area: string): number {
  return listenersByArea.get(area)?.size ?? 0;
}

export { changeListeners, publishChange, subscribeChanges };
export type { ChangeListener };
