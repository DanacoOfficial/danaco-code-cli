// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/src/retry-after.ts
// Responsibility:   moduł odczytuje opóźnienie ponowienia z nagłówków odpowiedzi `retry-after-ms` oraz `retry-after`, zwracając wartość w milisekundach albo brak wartości, gdy nagłówki nie określają opóźnienia.
// Dependencies:     brak zależności modułowych; moduł operuje wyłącznie na typach standardowych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Największe opóźnienie w milisekundach akceptowane przez zegar środowiska. */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
