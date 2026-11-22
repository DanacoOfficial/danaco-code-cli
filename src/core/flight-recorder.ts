// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: flight-recorder (sektor core Danaco Code).
// Odpowiedzialność: moduł rejestruje zdarzenia sesji w buforze pierścieniowym o ograniczonej
//   pojemności i udostępnia wycinki zdarzeń według numeru sekwencji, znacznika czasu, typu oraz
//   identyfikatora żądania, agregację na osi czasu w przedziałach, a także eksport w formacie JSONL.
//   Po przekroczeniu pojemności najstarsze zdarzenia są usuwane, a ich liczba jest zliczana.
// Zależności: typ `CoreConfig` z modułu konfiguracji rdzenia oraz typy `EnvelopedEvent` i
//   `EventFilter` z modułu zdarzeń.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent, EventFilter } from "./event.ts";

/**
 * Źródło zdarzeń, do którego rejestrator może się podłączyć. Metoda `subscribe` rejestruje odbiorcę
 * zdarzeń spełniających filtr i zwraca funkcję anulującą subskrypcję.
 */
interface EventSource {
  subscribe(filter: EventFilter, handler: (event: EnvelopedEvent) => void): () => void;
}

/**
 * Przedział osi czasu agregujący zdarzenia. Pola `fromTs` oraz `toTs` wyznaczają granice przedziału,
 * pole `count` zawiera liczbę zdarzeń w przedziale, a pole `byType` liczby zdarzeń w podziale na typ.
 */
interface TimelineBucket {
  readonly fromTs: number;
  readonly toTs: number;
  readonly count: number;
  readonly byType: Readonly<Record<string, number>>;
}

/**
 * Rejestrator zdarzeń sesji oparty na buforze pierścieniowym o stałej pojemności. Przyjmuje
 * zdarzenia o rosnącym numerze sekwencji, a po przekroczeniu pojemności usuwa najstarsze zdarzenia
 * i zlicza liczbę odrzuceń.
 */
class FlightRecorder {
  readonly #capacity: number;
  #events: EnvelopedEvent[] = [];
  #dropped = 0;
  #lastSeq = 0;

  /**
   * Tworzy rejestrator o pojemności wyprowadzonej z konfiguracji.
   *
   * @param config Konfiguracja rdzenia; pole `recorderRetention` wyznacza pojemność bufora,
   *   ograniczoną od dołu do jednego zdarzenia.
   */
  constructor(config: CoreConfig) {
    this.#capacity = Math.max(1, Math.floor(config.recorderRetention));
  }

  /** Zwraca pojemność bufora pierścieniowego wyrażoną liczbą zdarzeń. */
  get capacity(): number {
    return this.#capacity;
  }

  /** Zwraca bieżącą liczbę zdarzeń przechowywanych w buforze. */
  get size(): number {
    return this.#events.length;
  }

  /** Zwraca łączną liczbę zdarzeń usuniętych z bufora po przekroczeniu pojemności. */
  get dropped(): number {
    return this.#dropped;
  }

  /** Zwraca numer sekwencji ostatniego zarejestrowanego zdarzenia. */
  get lastSeq(): number {
    return this.#lastSeq;
  }

  /**
   * Rejestruje pojedyncze zdarzenie w buforze.
   *
   * Zdarzenie o numerze sekwencji niewiększym od ostatnio zarejestrowanego jest pomijane. Po
   * przekroczeniu pojemności najstarsze zdarzenie zostaje usunięte, a licznik odrzuceń zwiększony.
   *
   * @param event Zdarzenie do zarejestrowania.
   * @returns Wartość prawdziwa, gdy zdarzenie zostało zarejestrowane; fałszywa, gdy je pominięto.
   */
  record(event: EnvelopedEvent): boolean {
    if (event.seq <= this.#lastSeq) return false;
    this.#events.push(event);
    this.#lastSeq = event.seq;
    if (this.#events.length > this.#capacity) {
      this.#events.shift();
      this.#dropped++;
    }
    return true;
  }

  /**
   * Podłącza rejestrator do źródła zdarzeń, rejestrując wszystkie napływające zdarzenia.
   *
   * @param source Źródło zdarzeń udostępniające metodę subskrypcji.
   * @returns Funkcja anulująca subskrypcję źródła.
   */
  attach(source: EventSource): () => void {
    return source.subscribe(
      () => true,
      (event) => {
        this.record(event);
      },
    );
  }

  /**
   * Zwraca zdarzenia o numerze sekwencji w zadanym przedziale domkniętym.
   *
   * @param fromSeq Dolna granica numeru sekwencji włącznie.
   * @param toSeq Górna granica numeru sekwencji włącznie; domyślnie brak górnego ograniczenia.
   * @returns Zdarzenia spełniające warunek przedziału.
   */
  range(fromSeq: number, toSeq = Number.MAX_SAFE_INTEGER): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.seq >= fromSeq && event.seq <= toSeq);
  }

  /**
   * Zwraca zdarzenia o znaczniku czasu rzeczywistego niemniejszym od zadanego.
   *
   * @param wallTs Dolna granica znacznika czasu rzeczywistego włącznie.
   * @returns Zdarzenia spełniające warunek czasu.
   */
  since(wallTs: number): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.wallTs >= wallTs);
  }

  /**
   * Zwraca zdarzenia o wskazanym typie.
   *
   * @param type Nazwa typu zdarzenia.
   * @returns Zdarzenia o zgodnym typie.
   */
  byType(type: string): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.type === type);
  }

  /**
   * Zwraca zdarzenia powiązane ze wskazanym żądaniem.
   *
   * @param requestId Identyfikator żądania.
   * @returns Zdarzenia o zgodnym identyfikatorze żądania.
   */
  byRequest(requestId: string): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.requestId === requestId);
  }

  /**
   * Zwraca zdarzenia pochodzące od operatora, pełniące rolę znaczników na osi czasu.
   *
   * @returns Zdarzenia, których podmiotem jest operator.
   */
  markers(): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.actor === "operator");
  }

  /**
   * Agreguje zarejestrowane zdarzenia na osi czasu w przedziałach o stałej długości.
   *
   * @param bucketMs Długość pojedynczego przedziału w milisekundach; musi być dodatnia.
   * @returns Lista przedziałów z liczbami zdarzeń; pusta lista, gdy bufor nie zawiera zdarzeń.
   * @throws Error, gdy długość przedziału nie jest dodatnia.
   */
  timeline(bucketMs: number): readonly TimelineBucket[] {
    if (!(bucketMs > 0)) throw new Error("bucketMs must be positive");
    const first = this.#events[0];
    const last = this.#events.at(-1);
    if (first === undefined || last === undefined) return [];
    const start = Math.floor(first.wallTs / bucketMs) * bucketMs;
    const buckets: { fromTs: number; toTs: number; count: number; byType: Record<string, number> }[] = [];
    for (let fromTs = start; fromTs <= last.wallTs; fromTs += bucketMs) buckets.push({ fromTs, toTs: fromTs + bucketMs, count: 0, byType: {} });
    for (const event of this.#events) {
      const bucket = buckets[Math.floor((event.wallTs - start) / bucketMs)];
      if (!bucket) continue;
      bucket.count++;
      bucket.byType[event.type] = (bucket.byType[event.type] ?? 0) + 1;
    }
    return buckets;
  }

  /**
   * Eksportuje zarejestrowane zdarzenia w formacie JSONL.
   *
   * @returns Tekst, w którym każde zdarzenie zajmuje jeden wiersz w postaci JSON.
   */
  exportJsonl(): string {
    return this.#events.map((event) => JSON.stringify(event)).join("\n");
  }

  /** Usuwa wszystkie zdarzenia z bufora i zeruje liczniki odrzuceń oraz numeru sekwencji. */
  clear(): void {
    this.#events = [];
    this.#dropped = 0;
    this.#lastSeq = 0;
  }
}

export { FlightRecorder };
export type { EventSource, TimelineBucket };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
