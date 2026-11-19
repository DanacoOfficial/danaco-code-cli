// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

const MAX_DELAY_MS = 2147483647;

/** Opóźnienie z nagłówków albo `undefined` (użyj domyślnego). */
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
