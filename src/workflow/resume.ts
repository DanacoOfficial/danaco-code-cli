// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wznawianie i cache wyników: wynik węzła użyty ponownie spod klucza treści zamiast ponownego
// uruchomienia, przez port pamięci adresowanej treścią.

/**
 * Port pamięci wyników adresowanej treścią: odczyt, zapis i sprawdzenie obecności pod kluczem.
 */
interface ResultCachePort {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  has(key: string): Promise<boolean>;
}

function resultKey(specHash: string, inputHash: string): string {
  return specHash + ":" + inputHash;
}

/**
 * Zwraca wynik spod klucza, gdy jest w pamięci, a w przeciwnym razie uruchamia i zapisuje wynik.
 */
async function resumeOrRun(
  cache: ResultCachePort,
  key: string,
  run: () => Promise<unknown>,
): Promise<unknown> {
  if (await cache.has(key)) return cache.get(key);
  const value = await run();
  await cache.set(key, value);
  return value;
}

export { resultKey, resumeOrRun };
export type { ResultCachePort };
