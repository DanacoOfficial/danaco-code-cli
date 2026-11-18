// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Szybkie szacowanie liczby tokenów z liczby znaków, kalibrowane rzeczywistym usage.

interface Estimator {
  estimate(text: string): number;
  calibrate(estimatedTokens: number, actualTokens: number): void;
  charsPerToken(): number;
}

interface EstimatorOptions {
  charsPerToken: number;
  alpha: number;
  min: number;
  max: number;
}

/**
 * Niepusty tekst to co najmniej jeden token; kalibracja nie wychodzi poza granice współczynnika.
 */
class CharEstimator implements Estimator {
  #ratio: number;
  readonly #alpha: number;
  readonly #min: number;
  readonly #max: number;

  constructor(options: EstimatorOptions) {
    this.#ratio = options.charsPerToken;
    this.#alpha = options.alpha;
    this.#min = options.min;
    this.#max = options.max;
  }

  estimate(text: string): number {
    if (text.length === 0) return 0;
    return Math.max(1, Math.ceil(text.length / this.#ratio));
  }

  calibrate(estimatedTokens: number, actualTokens: number): void {
    if (estimatedTokens <= 0 || actualTokens <= 0) return;
    const observed = this.#ratio * (estimatedTokens / actualTokens);
    const next = this.#ratio + this.#alpha * (observed - this.#ratio);
    this.#ratio = Math.min(this.#max, Math.max(this.#min, next));
  }

  charsPerToken(): number {
    return this.#ratio;
  }
}

function createEstimator(charsPerToken: number, alpha: number): Estimator {
  return new CharEstimator({ charsPerToken, alpha, min: 1, max: 16 });
}

export { CharEstimator, createEstimator };
export type { Estimator, EstimatorOptions };
