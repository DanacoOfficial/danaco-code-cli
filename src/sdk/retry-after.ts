// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł odczytu nagłówków retry-after. Odpowiada za sekwencję pierwowzoru: najpierw
// retry-after-ms, potem retry-after w sekundach albo jako data HTTP, na końcu kontrola zakresu.

// --- Zakres dopuszczalny i odczyt opóźnienia z nagłówków ---
/** Największe dopuszczalne opóźnienie w milisekundach (granica licznika czasu). */
const MAX_DELAY_MS = 2147483647;

/**
 * Zwraca opóźnienie z nagłówków albo `undefined`, gdy należy użyć opóźnienia domyślnego.
 * `retry-after-ms` jest czytany jako liczba milisekund; `retry-after` jest brany pod uwagę
 * tylko, gdy pierwszy nagłówek nie dał wartości niezerowej: liczba oznacza sekundy, tekst
 * nieliczbowy datę HTTP liczoną względem `now`. Wartość spoza zakresu (0, 2147483647] odpada.
 */
function retryAfterMs(headers: Headers | undefined, now: number): number | undefined {
  let delay: number | undefined;
  const milliseconds = headers?.get("retry-after-ms");
  if (milliseconds) {
    const parsed = parseFloat(milliseconds);
    if (!Number.isNaN(parsed)) delay = parsed;
  }
  const seconds = headers?.get("retry-after");
  if (seconds && !delay) {
    const parsed = parseFloat(seconds);
    delay = Number.isNaN(parsed) ? Date.parse(seconds) - now : parsed * 1000;
  }
  if (delay === undefined || !(delay > 0 && delay <= MAX_DELAY_MS)) return undefined;
  return delay;
}

export { MAX_DELAY_MS, retryAfterMs };
