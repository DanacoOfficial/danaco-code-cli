// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/tracer (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł udostępnia tracer otwierający i domykający spany z uwzględnieniem
//   próbkowania według współczynnika oraz kolejkujący zakończone spany do eksportu z ograniczeniem
//   długości kolejki. Gdy śledzenie jest wyłączone lub span nie został wylosowany do próbkowania,
//   zwracany jest uchwyt obojętny o zerowym koszcie. Moduł pozwala ponadto zarejestrować gotowy
//   span o znanym kontekście oraz rozstrzygnąć próbkowanie dla całego śladu.
// Zależności: typy atrybutów z modułu rekordu dziennika oraz procedura tworzenia kontekstu spanu i
//   powiązane typy z modułu prymitywów trace.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { AttributeValue, Attributes } from "./log.ts";
import { newSpanContext } from "./trace.ts";
import type { RandomBytes, Span, SpanContext, SpanEvent, SpanKind, SpanStatus, SpanStatusCode } from "./trace.ts";

/**
 * Uchwyt otwartego spanu. Umożliwia odczyt kontekstu, ustawianie atrybutów, dodawanie zdarzeń,
 * ustawienie statusu oraz domknięcie spanu.
 */
interface SpanHandle {
  readonly context: SpanContext;
  setAttribute(key: string, value: AttributeValue): void;
  addEvent(name: string, attributes?: Attributes): void;
  setStatus(code: SpanStatusCode, message?: string): void;
  end(endUnixMs?: number): void;
}

/**
 * Opcje otwarcia spanu.
 *
 * Pole `kind` ustala rodzaj spanu. Pole `parent` wskazuje kontekst spanu nadrzędnego, z którego
 * dziedziczony jest identyfikator śladu. Pole `attributes` dostarcza atrybuty początkowe, a
 * `startUnixMs` pozwala narzucić znacznik czasu rozpoczęcia.
 */
interface StartSpanOptions {
  readonly kind?: SpanKind;
  readonly parent?: SpanContext;
  readonly attributes?: Attributes;
  readonly startUnixMs?: number;
}

/**
 * Opcje konstrukcji tracera.
 *
 * Pole `enabled` włącza śledzenie. Pole `sampleRatio` ustala współczynnik próbkowania. Pole
 * `maxQueue` ogranicza liczbę spanów w kolejce eksportu. Pola `random`, `rand01` i `now` wstrzykują
 * odpowiednio źródło losowości, generator liczby z przedziału jednostkowego oraz źródło czasu, a
 * `onEnd` procedurę wywoływaną po domknięciu spanu.
 */
interface TracerOptions {
  readonly enabled?: boolean;
  readonly sampleRatio?: number;
  readonly maxQueue?: number;
  readonly random?: RandomBytes;
  readonly rand01?: () => number;
  readonly now?: () => number;
  readonly onEnd?: (span: Span) => void;
}

/** Kontekst spanu obojętnego, zawierający puste identyfikatory śladu i spanu. */
const INERT_CONTEXT: SpanContext = { traceId: "", spanId: "" };

/** Uchwyt spanu obojętnego, którego wszystkie metody nie wywołują żadnego efektu. */
const INERT_SPAN: SpanHandle = { context: INERT_CONTEXT, setAttribute() {}, addEvent() {}, setStatus() {}, end() {} };

/**
 * Tracer otwierający spany z próbkowaniem i kolejkujący spany zakończone do eksportu.
 */
class Tracer {
  readonly #enabled: boolean;
  readonly #sampleRatio: number;
  readonly #maxQueue: number;
  readonly #random: RandomBytes | undefined;
  readonly #rand01: () => number;
  readonly #now: () => number;
  readonly #onEnd: ((span: Span) => void) | undefined;
  readonly #queue: Span[] = [];

  /**
   * Tworzy tracer na podstawie opcji, przyjmując wartości domyślne dla pól pominiętych.
   *
   * @param options Opcje konfiguracji tracera.
   */
  constructor(options: TracerOptions = {}) {
    this.#enabled = options.enabled ?? true;
    this.#sampleRatio = options.sampleRatio ?? 1;
    this.#maxQueue = options.maxQueue ?? 2048;
    this.#random = options.random;
    this.#rand01 = options.rand01 ?? Math.random;
    this.#now = options.now ?? Date.now;
    this.#onEnd = options.onEnd;
  }

  /**
   * Dodaje span do kolejki eksportu, usuwając najstarszy wpis po przekroczeniu pojemności kolejki.
   *
   * @param span Zakończony span do zakolejkowania.
   */
  #enqueue(span: Span): void {
    if (this.#maxQueue > 0 && this.#queue.length >= this.#maxQueue) this.#queue.shift();
    this.#queue.push(span);
  }

  /**
   * Otwiera nowy span albo zwraca uchwyt obojętny, gdy śledzenie jest wyłączone lub span nie został
   * wylosowany do próbkowania.
   *
   * @param name Nazwa spanu.
   * @param options Opcje otwarcia spanu obejmujące rodzaj, span nadrzędny, atrybuty oraz znacznik
   *   czasu rozpoczęcia.
   * @returns Uchwyt otwartego spanu albo uchwyt obojętny.
   */
  startSpan(name: string, options: StartSpanOptions = {}): SpanHandle {
    if (!this.#enabled || this.#rand01() >= this.#sampleRatio) return INERT_SPAN;
    const parent = options.parent;
    const context = this.#random !== undefined ? newSpanContext(this.#random, parent?.traceId) : newSpanContext(undefined, parent?.traceId);
    const now = this.#now;
    const attributes: Record<string, AttributeValue> = { ...(options.attributes ?? {}) };
    const events: SpanEvent[] = [];
    const startUnixMs = options.startUnixMs ?? now();
    let status: SpanStatus = { code: "unset" };
    let ended = false;
    return {
      context,
      setAttribute: (key, value) => {
        if (!ended) attributes[key] = value;
      },
      addEvent: (eventName, eventAttributes) => {
        if (!ended) events.push({ name: eventName, timeUnixMs: now(), attributes: eventAttributes ?? {} });
      },
      setStatus: (code, message) => {
        if (!ended) status = message !== undefined ? { code, message } : { code };
      },
      end: (endUnixMs) => {
        if (ended) return;
        ended = true;
        const span: Span = {
          name,
          kind: options.kind ?? "internal",
          context,
          ...(parent?.spanId !== undefined ? { parentSpanId: parent.spanId } : {}),
          startUnixMs,
          endUnixMs: endUnixMs ?? now(),
          attributes,
          events,
          status,
        };
        this.#enqueue(span);
        this.#onEnd?.(span);
      },
    };
  }

  /** Wartość prawdziwa, gdy śledzenie jest włączone. */
  get enabled(): boolean {
    return this.#enabled;
  }

  /**
   * Rozstrzyga próbkowanie dla nowego śladu zgodnie ze skonfigurowanym współczynnikiem.
   *
   * @returns Wartość prawdziwa, gdy śledzenie jest włączone, a ślad został wylosowany do eksportu.
   */
  sampled(): boolean {
    return this.#enabled && this.#rand01() < this.#sampleRatio;
  }

  /**
   * Tworzy nowy kontekst spanu, dziedziczący identyfikator śladu po wskazanym śladzie albo
   * rozpoczynający nowy ślad.
   *
   * @param traceId Identyfikator istniejącego śladu; pominięcie rozpoczyna nowy ślad.
   * @returns Nowy kontekst spanu.
   */
  newContext(traceId?: string): SpanContext {
    return this.#random !== undefined ? newSpanContext(this.#random, traceId) : newSpanContext(undefined, traceId);
  }

  /**
   * Rejestruje gotowy, zakończony span o znanym kontekście i znacznikach czasu. Span jest dodawany
   * do kolejki eksportu bez ponownego losowania próbkowania, ponieważ decyzję o próbkowaniu
   * podejmuje wywołujący dla całego śladu. Przy wyłączonym śledzeniu span jest pomijany.
   *
   * @param span Zakończony span do zarejestrowania.
   */
  record(span: Span): void {
    if (!this.#enabled) return;
    this.#enqueue(span);
    this.#onEnd?.(span);
  }

  /**
   * Zwraca i opróżnia kolejkę zakończonych spanów.
   *
   * @returns Lista spanów zgromadzonych w kolejce; pusta lista, gdy kolejka była pusta.
   */
  flush(): Span[] {
    if (this.#queue.length === 0) return [];
    return this.#queue.splice(0, this.#queue.length);
  }

  /** Liczba spanów oczekujących w kolejce eksportu. */
  get pending(): number {
    return this.#queue.length;
  }
}

export { Tracer, INERT_SPAN, INERT_CONTEXT };
export type { SpanHandle, StartSpanOptions, TracerOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
