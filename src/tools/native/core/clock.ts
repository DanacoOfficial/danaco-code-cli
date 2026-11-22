// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: clock (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł dostarcza abstrakcję zegara wykorzystywaną przez narzędzia natywne do
//   odczytu czasu ściennego i monotonicznego oraz do planowania odroczonych wywołań, a także
//   funkcje pomocnicze formatujące znacznik czasu w notacji ISO 8601 i czas trwania w postaci
//   czytelnej dla człowieka. Abstrakcja zegara umożliwia podstawienie zegara deterministycznego
//   w testach bez zmiany kodu zależnego.
// Zależności: globalne funkcje środowiska uruchomieniowego `Date`, `performance`, `setTimeout`,
//   `clearTimeout` oraz `setImmediate`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Kontrakt zegara stosowany przez narzędzia natywne. Oddziela odczyt czasu oraz planowanie
 * odroczeń od globalnych funkcji środowiska uruchomieniowego, co pozwala podstawić w testach
 * implementację deterministyczną.
 */
interface Clock {
  /** Zwraca bieżący czas ścienny jako liczbę milisekund liczonych od epoki systemu Unix. */
  now(): number;
  /** Zwraca monotoniczny odczyt zegara w milisekundach, niewrażliwy na korekty zegara ściennego. */
  monotonicNow(): number;
  /**
   * Planuje wykonanie funkcji zwrotnej po upływie zadanego czasu i zwraca funkcję anulującą.
   *
   * @param callback Funkcja wykonywana po upływie odliczania.
   * @param ms Czas odliczania wyrażony w milisekundach.
   * @param options Opcje odliczania; pole `unref` równe `true` zwalnia pętlę zdarzeń z oczekiwania
   *   na odliczanie.
   * @returns Funkcja, której wywołanie anuluje zaplanowane odliczanie.
   */
  setTimeout(callback: () => void, ms: number, options?: { unref?: boolean }): () => void;
}

/**
 * Domyślna implementacja zegara oparta na globalnych funkcjach środowiska uruchomieniowego.
 * Odczytuje czas ścienny z `Date`, czas monotoniczny z `performance` oraz planuje odliczania
 * funkcją `setTimeout`.
 */
const systemClock: Clock = {
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  setTimeout(callback, ms, options) {
    const timer = setTimeout(callback, ms);
    if (options?.unref === true) timer.unref();
    return () => clearTimeout(timer);
  },
};

/**
 * Odracza wykonanie funkcji do kolejnej iteracji pętli zdarzeń.
 *
 * @param action Funkcja wykonywana po opróżnieniu bieżącej fazy pętli zdarzeń.
 */
function defer(action: () => void): void {
  setImmediate(action);
}

/**
 * Formatuje znacznik czasu w notacji ISO 8601 z dokładnością do sekundy, pomijając część
 * ułamkową sekundy.
 *
 * @param now Czas ścienny wyrażony w milisekundach od epoki systemu Unix.
 * @returns Znacznik czasu w notacji ISO 8601 zakończony oznaczeniem strefy `Z`.
 */
function isoStamp(now: number): string {
  return new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * Formatuje czas trwania w postaci czytelnej dla człowieka, dobierając jednostkę do wielkości
 * wartości: milisekundy poniżej jednej sekundy, sekundy z jednym miejscem dziesiętnym poniżej
 * minuty oraz minuty i sekundy dla wartości większych.
 *
 * @param ms Czas trwania wyrażony w milisekundach.
 * @returns Napis opisujący czas trwania wraz z jednostką.
 */
function formatDuration(ms: number): string {
  if (ms < 1000) return Math.round(ms) + " ms";
  if (ms < 59_950) return (ms / 1000).toFixed(1) + " s";
  const seconds = Math.round(ms / 1000);
  return Math.floor(seconds / 60) + " min " + (seconds % 60) + " s";
}

export { systemClock, defer, isoStamp, formatDuration };
export type { Clock };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
