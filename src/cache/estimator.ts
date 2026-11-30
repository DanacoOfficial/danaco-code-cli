// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: estimator (sektor cache Danaco Code).
// Odpowiedzialność: moduł szacuje liczbę tokenów tekstu na podstawie liczby znaków oraz
//   kalibruje współczynnik znaków na token wobec rzeczywistego zużycia tokenów zgłaszanego
//   przez usługę modelu, utrzymując współczynnik w zadanych granicach.
// Zależności: moduł nie korzysta z zależności zewnętrznych ani wewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Interfejs estymatora liczby tokenów. Metoda `estimate` zwraca oszacowaną liczbę tokenów
 * tekstu, metoda `calibrate` koryguje współczynnik na podstawie rzeczywistego zużycia, a metoda
 * `charsPerToken` zwraca bieżący współczynnik znaków przypadających na token.
 */
interface Estimator {
  estimate(text: string): number;
  calibrate(estimatedTokens: number, actualTokens: number): void;
  charsPerToken(): number;
}

/**
 * Parametry konfiguracji estymatora. Pole `charsPerToken` ustala początkowy współczynnik znaków
 * na token, `alpha` wagę wygładzania wykładniczego podczas kalibracji, a `min` oraz `max` dolną
 * i górną granicę dopuszczalnej wartości współczynnika.
 */
interface EstimatorOptions {
  charsPerToken: number;
  alpha: number;
  min: number;
  max: number;
}

/**
 * Estymator liczby tokenów oparty na liczbie znaków. Niepusty tekst jest szacowany na co najmniej
 * jeden token, a kalibracja współczynnika pozostaje zawsze w granicach wyznaczonych przez parametry
 * `min` oraz `max`.
 */
class CharEstimator implements Estimator {
  #ratio: number;
  readonly #alpha: number;
  readonly #min: number;
  readonly #max: number;

  /**
   * Tworzy estymator o zadanych parametrach konfiguracji.
   *
   * @param options Parametry estymatora: współczynnik początkowy, waga kalibracji oraz granice.
   */
  constructor(options: EstimatorOptions) {
    this.#ratio = options.charsPerToken;
    this.#alpha = options.alpha;
    this.#min = options.min;
    this.#max = options.max;
  }

  /**
   * Szacuje liczbę tokenów tekstu na podstawie liczby znaków i bieżącego współczynnika.
   *
   * @param text Tekst podlegający oszacowaniu.
   * @returns Zero dla tekstu pustego; w przeciwnym przypadku co najmniej jeden token.
   */
  estimate(text: string): number {
    if (text.length === 0) return 0;
    return Math.max(1, Math.ceil(text.length / this.#ratio));
  }

  /**
   * Koryguje współczynnik znaków na token metodą wygładzania wykładniczego na podstawie różnicy
   * między oszacowaniem a rzeczywistym zużyciem tokenów; skorygowana wartość jest ograniczana do
   * zakresu dopuszczalnego. Wywołanie z wartościami niedodatnimi nie zmienia współczynnika.
   *
   * @param estimatedTokens Liczba tokenów uprzednio oszacowana.
   * @param actualTokens Rzeczywista liczba tokenów zgłoszona przez usługę modelu.
   */
  calibrate(estimatedTokens: number, actualTokens: number): void {
    if (estimatedTokens <= 0 || actualTokens <= 0) return;
    const observed = this.#ratio * (estimatedTokens / actualTokens);
    const next = this.#ratio + this.#alpha * (observed - this.#ratio);
    this.#ratio = Math.min(this.#max, Math.max(this.#min, next));
  }

  /**
   * Zwraca bieżący współczynnik znaków przypadających na token.
   *
   * @returns Aktualny współczynnik znaków na token po uwzględnieniu dotychczasowych kalibracji.
   */
  charsPerToken(): number {
    return this.#ratio;
  }
}

/**
 * Tworzy estymator liczby tokenów z domyślnymi granicami współczynnika.
 *
 * @param charsPerToken Początkowy współczynnik znaków na token.
 * @param alpha Waga wygładzania wykładniczego stosowana podczas kalibracji.
 * @returns Estymator gotowy do szacowania oraz kalibracji.
 */
function createEstimator(charsPerToken: number, alpha: number): Estimator {
  return new CharEstimator({ charsPerToken, alpha, min: 1, max: 16 });
}

export { CharEstimator, createEstimator };
export type { Estimator, EstimatorOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
