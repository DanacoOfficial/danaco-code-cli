// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: event-bus (sektor core Danaco Code).
// Odpowiedzialność: moduł udostępnia szynę zdarzeń sesji. Przy publikacji nadaje zdarzeniu numer
//   sekwencji oraz znaczniki czasu, zapisuje je w dzienniku tylko do dopisywania i dostarcza
//   subskrybentom przez kolejki z konfigurowalną polityką przeciwdziałania przeciążeniu.
// Zależności: typy zdarzeń z modułu `event`, dziennik `AppendOnlyJournal`, zegar `VirtualClock`
//   oraz typ polityki `Backpressure` z modułu konfiguracji rdzenia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvelopedEvent, EventInput, EventFilter } from "./event.ts";
import type { AppendOnlyJournal } from "./journal.ts";
import type { VirtualClock } from "./clock.ts";
import type { Backpressure } from "./keys.ts";

/** Procedura obsługi zdarzenia wywoływana przez szynę; może działać synchronicznie albo asynchronicznie. */
type Handler = (event: EnvelopedEvent) => void | Promise<void>;

/**
 * Stan pojedynczej subskrypcji szyny zdarzeń. Obejmuje identyfikator, filtr kwalifikujący
 * zdarzenia, procedurę obsługi, kolejkę oczekujących zdarzeń, politykę przeciwdziałania
 * przeciążeniu, maksymalną długość kolejki, znacznik trwającego opróżniania oraz licznik odrzuceń.
 */
interface Subscription {
  readonly id: number;
  readonly filter: EventFilter;
  readonly handler: Handler;
  readonly queue: EnvelopedEvent[];
  readonly policy: Backpressure;
  readonly queueMax: number;
  draining: boolean;
  dropped: number;
}

/**
 * Statystyki pracy szyny zdarzeń. Pole `published` zawiera liczbę opublikowanych zdarzeń, pole
 * `delivered` liczbę zdarzeń dostarczonych do procedur obsługi, pole `dropped` liczbę zdarzeń
 * odrzuconych przez politykę przeciążenia, a pole `subscribers` bieżącą liczbę subskrypcji.
 */
interface BusStats {
  readonly published: number;
  readonly delivered: number;
  readonly dropped: number;
  readonly subscribers: number;
}

/**
 * Szyna zdarzeń sesji dostarczająca zdarzenia subskrybentom przez niezależne kolejki.
 *
 * Przy pełnej kolejce subskrypcji polityka `drop-oldest` usuwa najstarsze zdarzenia, polityka
 * `sample` odrzuca zdarzenia napływające, a polityka `block` dopisuje zdarzenia bez ograniczenia
 * długości kolejki. Każda subskrypcja jest opróżniana sekwencyjnie, aby zachować kolejność zdarzeń.
 */
class EventBus {
  readonly #journal: AppendOnlyJournal;
  readonly #clock: VirtualClock;
  readonly #defaultPolicy: Backpressure;
  readonly #defaultQueueMax: number;
  readonly #subscriptions = new Map<number, Subscription>();
  #nextSubscriptionId = 1;
  #published = 0;
  #delivered = 0;
  #dropped = 0;

  /**
   * Tworzy szynę zdarzeń z zadanym dziennikiem, zegarem oraz domyślną polityką kolejkowania.
   *
   * @param journal Dziennik tylko do dopisywania, w którym utrwalane są opublikowane zdarzenia.
   * @param clock Zegar nadający znaczniki czasu logicznego i rzeczywistego.
   * @param policy Domyślna polityka przeciwdziałania przeciążeniu subskrypcji.
   * @param queueMax Domyślna maksymalna długość kolejki subskrypcji.
   */
  constructor(journal: AppendOnlyJournal, clock: VirtualClock, policy: Backpressure, queueMax: number) {
    this.#journal = journal;
    this.#clock = clock;
    this.#defaultPolicy = policy;
    this.#defaultQueueMax = queueMax;
  }

  /** Zwraca dziennik, w którym utrwalane są opublikowane zdarzenia. */
  get journal(): AppendOnlyJournal {
    return this.#journal;
  }

  /** Zwraca zegar nadający znaczniki czasu publikowanym zdarzeniom. */
  get clock(): VirtualClock {
    return this.#clock;
  }

  /**
   * Publikuje zdarzenie, uzupełniając je o numer sekwencji oraz znaczniki czasu, utrwala je w
   * dzienniku i rozsyła do subskrypcji.
   *
   * @param input Postać wejściowa zdarzenia bez pól nadawanych przez szynę.
   * @returns Kompletne zdarzenie w kopercie wraz z nadanymi metadanymi.
   */
  publish<P>(input: EventInput<P>): EnvelopedEvent<P> {
    const event: EnvelopedEvent<P> = {
      ...input,
      seq: this.#journal.lastSeq + 1,
      logicalTs: this.#clock.tick(),
      wallTs: this.#clock.now(),
    };
    this.#journal.append(event);
    this.#published++;
    for (const subscription of this.#subscriptions.values()) this.#enqueue(subscription, event);
    return event;
  }

  /**
   * Rejestruje subskrypcję zdarzeń spełniających filtr.
   *
   * @param filter Filtr kwalifikujący zdarzenia dostarczane do procedury obsługi.
   * @param handler Procedura obsługi zdarzeń.
   * @param options Opcje subskrypcji; pola `policy` oraz `queueMax` nadpisują wartości domyślne.
   * @returns Funkcja anulująca subskrypcję.
   */
  subscribe(filter: EventFilter, handler: Handler, options: { policy?: Backpressure; queueMax?: number } = {}): () => void {
    const id = this.#nextSubscriptionId++;
    this.#subscriptions.set(id, {
      id,
      filter,
      handler,
      queue: [],
      policy: options.policy ?? this.#defaultPolicy,
      queueMax: options.queueMax ?? this.#defaultQueueMax,
      draining: false,
      dropped: 0,
    });
    return () => {
      this.#subscriptions.delete(id);
    };
  }

  /**
   * Zwraca bieżące statystyki pracy szyny zdarzeń.
   *
   * @returns Statystyki obejmujące liczby zdarzeń opublikowanych, dostarczonych i odrzuconych oraz
   *   bieżącą liczbę subskrypcji.
   */
  stats(): BusStats {
    return {
      published: this.#published,
      delivered: this.#delivered,
      dropped: this.#dropped,
      subscribers: this.#subscriptions.size,
    };
  }

  /**
   * Oczekuje na opróżnienie dziennika oraz wszystkich kolejek subskrypcji.
   *
   * @returns Obietnica rozwiązywana, gdy dziennik jest utrwalony, a żadna subskrypcja nie ma
   *   zdarzeń oczekujących ani trwającego opróżniania.
   */
  async idle(): Promise<void> {
    await this.#journal.flush();
    while ([...this.#subscriptions.values()].some((subscription) => subscription.draining || subscription.queue.length > 0)) {
      await new Promise<void>((resolve) => queueMicrotask(resolve));
    }
  }

  #enqueue(subscription: Subscription, event: EnvelopedEvent): void {
    if (!subscription.filter(event)) return;
    if (subscription.queue.length >= subscription.queueMax) {
      if (subscription.policy === "drop-oldest") {
        subscription.queue.shift();
        subscription.dropped++;
        this.#dropped++;
      } else if (subscription.policy === "sample") {
        subscription.dropped++;
        this.#dropped++;
        return;
      }
    }
    subscription.queue.push(event);
    void this.#drain(subscription);
  }

  async #drain(subscription: Subscription): Promise<void> {
    if (subscription.draining) return;
    subscription.draining = true;
    try {
      while (subscription.queue.length > 0) {
        const event = subscription.queue.shift() as EnvelopedEvent;
        await subscription.handler(event);
        this.#delivered++;
      }
    } finally {
      subscription.draining = false;
    }
  }
}

export { EventBus };
export type { Handler, BusStats };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
