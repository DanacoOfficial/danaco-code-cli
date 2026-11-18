// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Domyślne opóźnienie ponowienia w milisekundach: wzrost wykładniczy od bazy z sufitem i losowym
// rozrzutem między dolnym a górnym mnożnikiem.

/**
 * Parametry opóźnienia: liczba pozostałych i wszystkich ponowień, baza i sufit w sekundach,
 * granice mnożnika rozrzutu oraz źródło losowości (domyślnie systemowe).
 */
interface RetryDelayInput {
  retriesRemaining: number;
  maxRetries: number;
  baseSeconds: number;
  capSeconds: number;
  jitterMin: number;
  jitterMax: number;
  random?: () => number;
}

/**
 * Wylicza opóźnienie: numer ponowienia to różnica wszystkich i pozostałych prób; sekundy to
 * mniejsza z wartości `baza * 2^numer` i sufitu; mnożnik rozrzutu maleje od górnej do dolnej
 * granicy wraz z wylosowaną liczbą.
 */
function retryDelayMs(input: RetryDelayInput): number {
  const attempt = input.maxRetries - input.retriesRemaining;
  const seconds = Math.min(input.baseSeconds * Math.pow(2, attempt), input.capSeconds);
  const roll = (input.random ?? Math.random)();
  const jitter = input.jitterMax - roll * (input.jitterMax - input.jitterMin);
  return seconds * jitter * 1000;
}

export type { RetryDelayInput };
export { retryDelayMs };
