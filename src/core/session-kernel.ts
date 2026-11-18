// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rdzenia sesji. Odpowiada za rejestr store'ów w porządku zależności, wykonanie komend
// (komenda → zdarzenia → redukcja wszystkich store'ów), przyjmowanie zdarzeń zewnętrznych,
// odtwarzanie dziennika, inwarianty, zdrowie i modele widoku.
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent, EventInput } from "./event.ts";
import type { EventBus } from "./event-bus.ts";
import type { HealthReport, InvariantReport, StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { InvariantViolation, UnknownStore } from "./errors.ts";

// --- Typy pomocnicze rdzenia ---
/**
 * Store o wymazanych parametrach typów, trzymany w rejestrze rdzenia.
 */
type AnyStore = StateStore<unknown, StoreEvent, StoreCommand, ViewModel>;

/**
 * Wynik komendy: zdarzenia nadane na magistralę w jej następstwie.
 */
interface DispatchResult {
  readonly events: readonly EnvelopedEvent[];
}

/**
 * Zdrowie rdzenia: najgorszy poziom spośród store'ów i raporty per store.
 */
interface KernelHealth {
  readonly level: "ok" | "degraded" | "failing";
  readonly stores: Readonly<Record<string, HealthReport>>;
}

// --- Porządek store'ów według zależności ---
/**
 * Sortuje store'y topologicznie po `dependsOn`. Cykl albo nieznana zależność kończą się błędem.
 */
function orderByDependencies(stores: readonly AnyStore[]): readonly AnyStore[] {
  const byId = new Map(stores.map((store) => [store.id, store]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: AnyStore[] = [];
  const visit = (store: AnyStore): void => {
    if (visited.has(store.id)) return;
    if (visiting.has(store.id)) throw new Error(`Store dependency cycle at ${store.id}`);
    visiting.add(store.id);
    for (const dependency of store.dependsOn ?? []) {
      const target = byId.get(dependency);
      if (!target) throw new UnknownStore(dependency);
      visit(target);
    }
    visiting.delete(store.id);
    visited.add(store.id);
    ordered.push(store);
  };
  for (const store of stores) visit(store);
  return ordered;
}

// --- Rdzeń sesji ---
/**
 * Rdzeń sesji. Rejestruje store'y, wykonuje komendy (komenda → zdarzenia → redukcja wszystkich
 * store'ów w porządku zależności), przyjmuje zdarzenia zewnętrzne, odtwarza dziennik i udostępnia
 * stany, widoki, inwarianty oraz zdrowie.
 */
class SessionKernel {
  readonly sessionId: string;
  readonly #bus: EventBus;
  readonly #config: CoreConfig;
  readonly #stores = new Map<string, AnyStore>();
  readonly #states = new Map<string, unknown>();
  #ordered: readonly AnyStore[] = [];
  #lastSeq = 0;

  /**
   * Tworzy rdzeń dla sesji nad magistralą i konfiguracją sektora.
   */
  constructor(sessionId: string, bus: EventBus, config: CoreConfig) {
    this.sessionId = sessionId;
    this.#bus = bus;
    this.#config = config;
  }

  /**
   * Magistrala zdarzeń rdzenia.
   */
  get bus(): EventBus {
    return this.#bus;
  }

  /**
   * Konfiguracja sektora przekazywana store'om.
   */
  get config(): CoreConfig {
    return this.#config;
  }

  /**
   * Numer ostatniego zredukowanego zdarzenia.
   */
  get lastSeq(): number {
    return this.#lastSeq;
  }

  /**
   * Rejestruje store, inicjuje jego stan i przelicza porządek zależności; duplikat rzuca błąd.
   */
  register<S, E extends StoreEvent, C extends StoreCommand, V extends ViewModel>(store: StateStore<S, E, C, V>): void {
    if (this.#stores.has(store.id)) throw new Error(`Store already registered: ${store.id}`);
    const erased = store as unknown as AnyStore;
    this.#stores.set(store.id, erased);
    this.#states.set(store.id, erased.init(this.#config));
    this.#ordered = orderByDependencies([...this.#stores.values()]);
  }

  /**
   * Identyfikatory store'ów w porządku redukcji.
   */
  storeIds(): readonly string[] {
    return this.#ordered.map((store) => store.id);
  }

  /**
   * Bieżący stan store'a; nieznany identyfikator rzuca `UnknownStore`.
   */
  state<S>(storeId: string): S {
    if (!this.#stores.has(storeId)) throw new UnknownStore(storeId);
    return this.#states.get(storeId) as S;
  }

  /**
   * Model widoku store'a wyliczony z bieżącego stanu.
   */
  view<V extends ViewModel>(storeId: string): V {
    const store = this.#stores.get(storeId);
    if (!store) throw new UnknownStore(storeId);
    return store.selectView(this.#states.get(storeId), this.#config, this.#lastSeq) as V;
  }

  /**
   * Modele widoku wszystkich store'ów w porządku redukcji.
   */
  views(): Readonly<Record<string, ViewModel>> {
    const out: Record<string, ViewModel> = {};
    for (const store of this.#ordered) out[store.id] = this.view(store.id);
    return out;
  }

  /**
   * Wykonuje komendę: `apply` store'a, nadanie zdarzeń, redukcja, kontrola inwariantów. Błąd
   * `apply` albo naruszenie inwariantu wraca jako `Result` z błędem.
   */
  dispatch<C extends StoreCommand>(storeId: string, command: C, options: { causedBy?: number; correlationId?: string } = {}): Result<DispatchResult, Error> {
    const store = this.#stores.get(storeId);
    if (!store) return err(new UnknownStore(storeId));
    const produced = store.apply(this.#states.get(storeId), command, this.#config);
    if (!produced.ok) return produced;
    const events: EnvelopedEvent[] = [];
    for (const storeEvent of produced.value) {
      const input: EventInput = {
        sessionId: this.sessionId,
        type: storeEvent.type,
        payload: storeEvent.payload,
        actor: command.actor,
        ...(options.causedBy !== undefined && { causedBy: options.causedBy }),
        ...(options.correlationId !== undefined && { correlationId: options.correlationId }),
      };
      events.push(this.#publishAndReduce(input));
    }
    const report = this.invariants();
    if (!report.ok) return err(new InvariantViolation(storeId, report.violations.join("; ")));
    return ok({ events });
  }

  /**
   * Przyjmuje zdarzenie zewnętrzne (np. z SDK), nadaje je i redukuje we wszystkich store'ach.
   */
  ingest<P>(input: EventInput<P>): EnvelopedEvent<P> {
    return this.#publishAndReduce(input);
  }

  /**
   * Odtwarza zdarzenia z dziennika bez ponownego nadawania.
   */
  replay(events: readonly EnvelopedEvent[]): void {
    for (const event of events) this.#reduceAll(event);
  }

  /**
   * Zbiera naruszenia inwariantów wszystkich store'ów z prefiksem identyfikatora store'a.
   */
  invariants(): InvariantReport {
    const list: string[] = [];
    for (const store of this.#ordered) {
      const report = store.invariants(this.#states.get(store.id));
      for (const violation of report.violations) list.push(`${store.id}: ${violation}`);
    }
    return list.length === 0 ? { ok: true, violations: [] } : { ok: false, violations: list };
  }

  /**
   * Agreguje sondy zdrowia: `failing` wygrywa z `degraded`, `degraded` z `ok`.
   */
  health(): KernelHealth {
    const stores: Record<string, HealthReport> = {};
    let level: KernelHealth["level"] = "ok";
    for (const store of this.#ordered) {
      const report = store.healthProbe(this.#states.get(store.id));
      stores[store.id] = report;
      if (report.level === "failing") level = "failing";
      else if (report.level === "degraded" && level === "ok") level = "degraded";
    }
    return { level, stores };
  }

  /**
   * Nadaje zdarzenie na magistralę i od razu redukuje je we wszystkich store'ach.
   */
  #publishAndReduce<P>(input: EventInput<P>): EnvelopedEvent<P> {
    const event = this.#bus.publish(input);
    this.#reduceAll(event);
    return event;
  }

  /**
   * Redukuje zdarzenie w każdym store, uruchamia derywacje i zapisuje numer zdarzenia.
   */
  #reduceAll(event: EnvelopedEvent): void {
    for (const store of this.#ordered) {
      const current = this.#states.get(store.id);
      let next = store.reduce(current, event);
      if (store.derive) next = store.derive(next, { states: this.#states, event });
      if (next !== current) this.#states.set(store.id, next);
    }
    this.#lastSeq = event.seq;
  }
}

export { SessionKernel, orderByDependencies };
export type { AnyStore, DispatchResult, KernelHealth };
