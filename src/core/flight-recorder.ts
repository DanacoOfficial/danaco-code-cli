// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rejestratora przebiegu sesji. Odpowiada za oś czasu zdarzeń: pierścień o pojemności
// z konfiguracji, wycinki po numerze sekwencji, czasie, typie i żądaniu, kubełki osi czasu,
// znaczniki komend operatora oraz eksport do JSONL bez dostępu do dysku.

import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent, EventFilter } from "./event.ts";

// --- Źródło zdarzeń i kubełek osi czasu ---
/** Minimalny kontrakt magistrali potrzebny rejestratorowi: subskrypcja z funkcją odpięcia. */
interface EventSource {
  subscribe(filter: EventFilter, handler: (event: EnvelopedEvent) => void): () => void;
}

/** Kubełek osi czasu: przedział, liczba zdarzeń i rozkład po typach. */
interface TimelineBucket {
  readonly fromTs: number;
  readonly toTs: number;
  readonly count: number;
  readonly byType: Readonly<Record<string, number>>;
}

// --- Rejestrator ---
/**
 * Rejestrator zdarzeń sesji. Trzyma najnowsze zdarzenia w pierścieniu o pojemności
 * `recorderRetention`; starsze są odrzucane i liczone w `dropped`. Zdarzenia przyjmuje w kolejności
 * rosnących numerów sekwencji; zdarzenie o numerze nie większym niż ostatni jest pomijane.
 */
class FlightRecorder {
  readonly #capacity: number;
  #events: EnvelopedEvent[] = [];
  #dropped = 0;
  #lastSeq = 0;

  constructor(config: CoreConfig) {
    this.#capacity = Math.max(1, Math.floor(config.recorderRetention));
  }

  /** Pojemność pierścienia. */
  get capacity(): number {
    return this.#capacity;
  }

  /** Liczba zdarzeń w pierścieniu. */
  get size(): number {
    return this.#events.length;
  }

  /** Liczba zdarzeń odrzuconych z powodu pełnego pierścienia. */
  get dropped(): number {
    return this.#dropped;
  }

  /** Numer sekwencji ostatniego przyjętego zdarzenia; 0 gdy pusto. */
  get lastSeq(): number {
    return this.#lastSeq;
  }

  /** Przyjmuje zdarzenie; zwraca fałsz, gdy numer sekwencji nie rośnie. */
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

  /** Podpina rejestrator do źródła zdarzeń; zwraca funkcję odpięcia. */
  attach(source: EventSource): () => void {
    return source.subscribe(
      () => true,
      (event) => {
        this.record(event);
      },
    );
  }

  /** Zdarzenia o numerach sekwencji z przedziału domkniętego. */
  range(fromSeq: number, toSeq = Number.MAX_SAFE_INTEGER): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.seq >= fromSeq && event.seq <= toSeq);
  }

  /** Zdarzenia o czasie ściennym nie wcześniejszym niż `wallTs`. */
  since(wallTs: number): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.wallTs >= wallTs);
  }

  /** Zdarzenia wskazanego typu. */
  byType(type: string): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.type === type);
  }

  /** Zdarzenia należące do wskazanego żądania. */
  byRequest(requestId: string): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.requestId === requestId);
  }

  /** Zdarzenia wywołane przez operatora, służące jako znaczniki na osi czasu. */
  markers(): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.actor === "operator");
  }

  /**
   * Kubełki osi czasu o szerokości `bucketMs` od pierwszego do ostatniego zdarzenia; pusta oś daje
   * pustą listę, a kubełki bez zdarzeń pozostają z zerowym licznikiem.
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
   * Eksport zdarzeń jako JSONL (jedno zdarzenie na wiersz, bez wiersza końcowego dla pustej listy).
   */
  exportJsonl(): string {
    return this.#events.map((event) => JSON.stringify(event)).join("\n");
  }

  /** Usuwa wszystkie zdarzenia i zeruje liczniki. */
  clear(): void {
    this.#events = [];
    this.#dropped = 0;
    this.#lastSeq = 0;
  }
}

export { FlightRecorder };
export type { EventSource, TimelineBucket };
