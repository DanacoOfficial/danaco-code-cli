// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł estymatora tokenów. Odpowiada za szybkie szacowanie liczby tokenów
// z liczby znaków i za kalibrację współczynnika z rzeczywistego usage.

// --- Kontrakt estymatora i jego parametry ---
/** Kontrakt estymatora: szacowanie tokenów z tekstu, kalibracja z usage i odczyt współczynnika. */
interface Estimator {
  estimate(text: string): number;
  calibrate(estimatedTokens: number, actualTokens: number): void;
  charsPerToken(): number;
}

/** Parametry estymatora: współczynnik znaków na token, krok kalibracji i jego granice. */
interface EstimatorOptions {
  charsPerToken: number;
  alpha: number;
  min: number;
  max: number;
}

// --- Estymator znakowy z kalibracją EWMA ---
/**
 * Estymator znakowy: liczba znaków dzielona przez współczynnik, zaokrąglona w górę, co najmniej
 * jeden token dla tekstu niepustego; kalibracja przesuwa współczynnik ku obserwacji w granicach.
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

// --- Fabryka z granicami współczynnika ---
/** Tworzy estymator z granicami współczynnika od 1 do 16 znaków na token. */
function createEstimator(charsPerToken: number, alpha: number): Estimator {
  return new CharEstimator({ charsPerToken, alpha, min: 1, max: 16 });
}

export { CharEstimator, createEstimator };
export type { Estimator, EstimatorOptions };
