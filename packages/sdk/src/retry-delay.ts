// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/src/retry-delay.ts
// Responsibility:   moduł wyznacza opóźnienie ponowienia w milisekundach jako wzrost wykładniczy od wartości bazowej do wartości sufitu, z losowym rozrzutem.
// Dependencies:     brak zależności modułowych; moduł operuje wyłącznie na typach standardowych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Dane wejściowe obliczania opóźnienia ponowienia: pozostałe ponowienia, ich limit, opóźnienie
 * bazowe i maksymalne, zakres losowego rozrzutu oraz źródło losowości.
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

/** Opóźnienie w ms: wzrost wykładniczy od bazy do sufitu z rozrzutem. */
function retryDelayMs(input: RetryDelayInput): number {
  const attempt = input.maxRetries - input.retriesRemaining;
  const seconds = Math.min(input.baseSeconds * Math.pow(2, attempt), input.capSeconds);
  const roll = (input.random ?? Math.random)();
  const jitter = input.jitterMax - roll * (input.jitterMax - input.jitterMin);
  return seconds * jitter * 1000;
}

export type { RetryDelayInput };
export { retryDelayMs };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
