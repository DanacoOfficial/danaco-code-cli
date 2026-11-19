// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rejestrator zdarzeń sesji w buforze pierścieniowym o ograniczonej pojemności: wycinki według
// numeru sekwencji, czasu, typu i żądania, oś czasu w przedziałach oraz eksport w formacie JSONL.

import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent, EventFilter } from "./event.ts";

interface EventSource {
  subscribe(filter: EventFilter, handler: (event: EnvelopedEvent) => void): () => void;
}

interface TimelineBucket {
  readonly fromTs: number;
  readonly toTs: number;
  readonly count: number;
  readonly byType: Readonly<Record<string, number>>;
}

class FlightRecorder {
  readonly #capacity: number;
  #events: EnvelopedEvent[] = [];
  #dropped = 0;
  #lastSeq = 0;

  constructor(config: CoreConfig) {
    this.#capacity = Math.max(1, Math.floor(config.recorderRetention));
  }

  get capacity(): number {
    return this.#capacity;
  }

  get size(): number {
    return this.#events.length;
  }

  get dropped(): number {
    return this.#dropped;
  }

  get lastSeq(): number {
    return this.#lastSeq;
  }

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

  attach(source: EventSource): () => void {
    return source.subscribe(
      () => true,
      (event) => {
        this.record(event);
      },
    );
  }

  range(fromSeq: number, toSeq = Number.MAX_SAFE_INTEGER): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.seq >= fromSeq && event.seq <= toSeq);
  }

  since(wallTs: number): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.wallTs >= wallTs);
  }

  byType(type: string): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.type === type);
  }

  byRequest(requestId: string): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.requestId === requestId);
  }

  markers(): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.actor === "operator");
  }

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

  exportJsonl(): string {
    return this.#events.map((event) => JSON.stringify(event)).join("\n");
  }

  clear(): void {
    this.#events = [];
    this.#dropped = 0;
    this.#lastSeq = 0;
  }
}

export { FlightRecorder };
export type { EventSource, TimelineBucket };
