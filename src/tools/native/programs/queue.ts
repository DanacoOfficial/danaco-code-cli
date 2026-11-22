// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: queue (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł definiuje kolejkę miejsc wykonawczych ograniczającą liczbę zadań
//   zasobochłonnych wykonywanych równolegle w ramach jednego procesu. Zadania przekraczające
//   dopuszczalną liczbę miejsc oczekują w kolejności zgłoszeń, a oczekiwanie można przerwać
//   sygnałem zaniechania.
// Zależności: moduł korzysta wyłącznie ze standardowych mechanizmów środowiska wykonawczego,
//   w tym interfejsu `AbortSignal`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Kolejka miejsc wykonawczych dla zadań zasobochłonnych w ramach jednego procesu. Dopuszcza
 * równoczesne wykonanie najwyżej `limit` zadań; pozostałe zgłoszenia oczekują w kolejności
 * przybycia i otrzymują miejsce w miarę zwalniania zajętych miejsc.
 */
class SlotQueue {
  #active = 0;
  #waiting: Array<(granted: boolean) => void> = [];

  /** Zwraca liczbę zgłoszeń oczekujących obecnie na przydzielenie miejsca. */
  get waiting(): number {
    return this.#waiting.length;
  }

  /**
   * Żąda miejsca wykonawczego. Gdy liczba zadań czynnych jest mniejsza od limitu, miejsce zostaje
   * przydzielone natychmiast; w przeciwnym razie zgłoszenie oczekuje w kolejce do czasu zwolnienia
   * miejsca albo zaniechania sygnałem.
   *
   * @param limit Najwyższa dopuszczalna liczba zadań wykonywanych równocześnie.
   * @param signal Sygnał zaniechania przerywający oczekiwanie w kolejce.
   * @param onWait Wywołanie zwrotne otrzymujące pozycję zgłoszenia w kolejce, gdy zadanie czeka.
   * @returns Obietnica rozstrzygana wartością prawda po przydzieleniu miejsca albo wartością
   *   fałsz, gdy oczekiwanie przerwano sygnałem zaniechania.
   * @sideeffect Rejestruje nasłuch sygnału zaniechania oraz dopisuje zgłoszenie do kolejki
   *   oczekujących.
   */
  acquire(limit: number, signal: AbortSignal, onWait: (position: number) => void): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    if (this.#active < limit) {
      this.#active += 1;
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const grant = (granted: boolean): void => {
        signal.removeEventListener("abort", cancel);
        resolve(granted);
      };
      const cancel = (): void => {
        this.#waiting = this.#waiting.filter((item) => item !== grant);
        resolve(false);
      };
      signal.addEventListener("abort", cancel, { once: true });
      this.#waiting.push(grant);
      onWait(this.#waiting.length);
    });
  }

  /**
   * Zwalnia jedno miejsce wykonawcze. Gdy w kolejce oczekuje zgłoszenie, miejsce przechodzi do
   * niego bez zmiany liczby zadań czynnych; w przeciwnym razie liczba zadań czynnych maleje.
   *
   * @sideeffect Usuwa z kolejki pierwsze oczekujące zgłoszenie albo zmniejsza licznik zadań
   *   czynnych.
   */
  release(): void {
    const next = this.#waiting.shift();
    if (next === undefined) this.#active -= 1;
    else next(true);
  }
}

export { SlotQueue };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
