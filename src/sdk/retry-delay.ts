// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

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
