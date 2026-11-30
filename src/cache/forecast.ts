// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: forecast (sektor cache Danaco Code).
// Odpowiedzialność: moduł prognozuje odstęp między kolejnymi wywołaniami metodą wykładniczej
//   średniej kroczącej oraz wyprowadza z niego oczekiwaną liczbę odczytów w oknie o zadanej
//   długości, co zasila wybór czasu życia znacznika bufora.
// Zależności: moduł nie korzysta z zależności zewnętrznych ani wewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Interfejs prognozy odstępu między wywołaniami. Metoda `observe` rejestruje kolejny znacznik
 * czasu wywołania, `nextGapSeconds` zwraca prognozowany odstęp w sekundach, `expectedReads`
 * oczekiwaną liczbę odczytów w oknie o zadanej długości, a `samples` liczbę zebranych obserwacji.
 */
interface Forecast {
  observe(nowMs: number): void;
  nextGapSeconds(): number;
  expectedReads(windowSeconds: number): number;
  samples(): number;
}

/**
 * Prognoza odstępu między wywołaniami oparta na wykładniczej średniej kroczącej. Do czasu zebrania
 * dwóch obserwacji prognozowany odstęp jest nieskończony, a oczekiwana liczba odczytów wynosi zero.
 */
class EwmaForecast implements Forecast {
  readonly #alpha: number;
  #last: number | undefined;
  #gapMs: number | undefined;
  #count = 0;

  /**
   * Tworzy prognozę o zadanej wadze wygładzania.
   *
   * @param alpha Waga wykładniczej średniej kroczącej stosowana do aktualizacji odstępu.
   */
  constructor(alpha: number) {
    this.#alpha = alpha;
  }

  /**
   * Rejestruje kolejny znacznik czasu wywołania i aktualizuje prognozowany odstęp.
   *
   * @param nowMs Znacznik czasu bieżącego wywołania wyrażony w milisekundach.
   */
  observe(nowMs: number): void {
    if (this.#last !== undefined) {
      const gap = Math.max(0, nowMs - this.#last);
      this.#gapMs = this.#gapMs === undefined ? gap : this.#gapMs + this.#alpha * (gap - this.#gapMs);
    }
    this.#last = nowMs;
    this.#count++;
  }

  /**
   * Zwraca prognozowany odstęp między wywołaniami.
   *
   * @returns Prognozowany odstęp w sekundach albo wartość nieskończoną, gdy nie zebrano jeszcze
   *   dwóch obserwacji.
   */
  nextGapSeconds(): number {
    return this.#gapMs === undefined ? Number.POSITIVE_INFINITY : this.#gapMs / 1000;
  }

  /**
   * Oblicza oczekiwaną liczbę odczytów w oknie o zadanej długości.
   *
   * @param windowSeconds Długość okna wyrażona w sekundach.
   * @returns Oczekiwana liczba odczytów; zero, gdy prognozowany odstęp nie jest skończony ani
   *   dodatni.
   */
  expectedReads(windowSeconds: number): number {
    const gap = this.nextGapSeconds();
    if (!Number.isFinite(gap) || gap <= 0) return 0;
    return Math.floor(windowSeconds / gap);
  }

  /**
   * Zwraca liczbę zarejestrowanych obserwacji.
   *
   * @returns Łączna liczba znaczników czasu przekazanych do metody `observe`.
   */
  samples(): number {
    return this.#count;
  }
}

/**
 * Tworzy prognozę odstępu opartą na wykładniczej średniej kroczącej.
 *
 * @param alpha Waga wygładzania stosowana podczas aktualizacji odstępu.
 * @returns Prognoza gotowa do rejestrowania obserwacji oraz wyznaczania oczekiwanych odczytów.
 */
function createForecast(alpha: number): Forecast {
  return new EwmaForecast(alpha);
}

export { EwmaForecast, createForecast };
export type { Forecast };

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
