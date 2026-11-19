// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wznawianie wyniku węzła z pamięci wyników.

interface ResultCachePort {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  has(key: string): Promise<boolean>;
}

function resultKey(specHash: string, inputHash: string): string {
  return specHash + ":" + inputHash;
}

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
