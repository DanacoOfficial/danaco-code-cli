// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł odczytu nagłówków retry-after. Odpowiada za pierwszeństwo retry-after-ms, odczyt sekund
// albo daty HTTP oraz odrzucenie wartości poza dopuszczalnym zakresem.
// --- Zakres dopuszczalny i odczyt opóźnienia z nagłówków ---

const MAX_DELAY_MS = 2147483647;

function retryAfterMs(headers: Headers | undefined, now: number): number | undefined {
  if (!headers) return undefined;
  const ms = headers.get("retry-after-ms");
  if (ms) {
    const parsed = parseFloat(ms);
    if (!Number.isNaN(parsed) && parsed > 0 && parsed <= MAX_DELAY_MS) return parsed;
  }
  const seconds = headers.get("retry-after");
  if (!seconds) return undefined;
  const numeric = parseFloat(seconds);
  const delay = Number.isNaN(numeric) ? Date.parse(seconds) - now : numeric * 1000;
  return delay > 0 && delay <= MAX_DELAY_MS ? delay : undefined;
}

export { MAX_DELAY_MS, retryAfterMs };
