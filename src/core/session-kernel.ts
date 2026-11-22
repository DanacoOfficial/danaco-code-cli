// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-kernel (sektor core Danaco Code).
// Odpowiedzialność: moduł udostępnia jądro sesji koordynujące magazyny stanu. Rejestruje magazyny
//   w kolejności zależności, wykonuje komendy i redukuje zdarzenia, weryfikuje niezmienniki oraz
//   stan zdrowia, tworzy i przywraca obrazy sesji, a także rozgałęzia sesje.
// Zależności: konstruktory wyniku `err` i `ok` oraz typ `Result` z sektora współdzielonego, typ
//   `CoreConfig`, typy zdarzeń, szyna zdarzeń, typy magazynu, klasy błędów rdzenia, magazyn
//   treściowo-adresowany, procedury obrazów sesji oraz procedury grafu derywacji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent, EventInput } from "./event.ts";
import type { EventBus } from "./event-bus.ts";
import type { HealthReport, InvariantReport, StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { InvariantViolation, RestoreMismatch, UnknownStore } from "./errors.ts";
import type { ContentBlob } from "./store.ts";
import type { ContentStore } from "./content-store.ts";
import type { SessionImage } from "./snapshot.ts";
import { buildImage, restoreImage } from "./snapshot.ts";
import { buildDerivationGraph, explainDerivation, runDerivations } from "./derivation.ts";
import type { DerivationGraph } from "./derivation.ts";

/** Magazyn stanu w postaci używanej przez jądro sesji, o niesparametryzowanym typie stanu. */
type AnyStore = StateStore<unknown, StoreEvent, StoreCommand, ViewModel>;

/** Wynik wykonania komendy; pole `events` zawiera zdarzenia opublikowane w następstwie komendy. */
interface DispatchResult {
  readonly events: readonly EnvelopedEvent[];
}

/** Opcje tworzenia obrazu sesji; pole `parentImageHash` wskazuje skrót obrazu nadrzędnego. */
interface SnapshotOptions {
  readonly parentImageHash?: string | null;
}

/**
 * Opcje przywracania obrazu sesji; pole `migrations` zawiera procedury migracji obrazu treściowego
 * magazynu do bieżącej wersji schematu, indeksowane identyfikatorem magazynu.
 */
interface RestoreOptions {
  readonly migrations?: Readonly<Record<string, (blob: ContentBlob) => ContentBlob>>;
}

/**
 * Opcje rozgałęziania sesji. Pole `rewrite` pozwala przekształcić obrazy treściowe magazynów
 * rodzica przed odtworzeniem w jądrze potomnym, na przykład w celu zmiany stanu tożsamości.
 */
interface ForkOptions {
  readonly rewrite?: (blobs: Readonly<Record<string, ContentBlob>>) => Readonly<Record<string, ContentBlob>>;
}

/** Wynik rozgałęzienia sesji; pole `kernel` zawiera jądro potomne, a pole `image` jego obraz początkowy. */
interface ForkResult {
  readonly kernel: SessionKernel;
  readonly image: SessionImage;
}

/**
 * Zbiorczy stan zdrowia jądra. Pole `level` zawiera najwyższy stwierdzony poziom stanu, a pole
 * `stores` raporty stanu zdrowia poszczególnych magazynów indeksowane ich identyfikatorami.
 */
interface KernelHealth {
  readonly level: "ok" | "degraded" | "failing";
  readonly stores: Readonly<Record<string, HealthReport>>;
}

/**
 * Porządkuje magazyny w kolejności topologicznej zgodnej z ich zależnościami.
 *
 * @param stores Magazyny do uporządkowania.
 * @returns Magazyny w kolejności, w której każdy magazyn występuje po swoich zależnościach.
 * @throws UnknownStore, gdy magazyn zależy od magazynu nieobecnego na liście.
 * @throws Error, gdy zależności magazynów tworzą cykl.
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

/**
 * Jądro sesji koordynujące rejestrowane magazyny stanu. Komenda skierowana do magazynu wywołuje
 * zdarzenia, które redukują wszystkie magazyny w kolejności zależności, a następnie wyzwalają
 * przeliczenie magazynów pochodnych. Jądro udostępnia również weryfikację niezmienników i stanu
 * zdrowia oraz tworzenie, przywracanie i rozgałęzianie obrazów sesji.
 */
class SessionKernel {
  readonly sessionId: string;
  readonly #bus: EventBus;
  readonly #config: CoreConfig;
  readonly #stores = new Map<string, AnyStore>();
  readonly #states = new Map<string, unknown>();
  #ordered: readonly AnyStore[] = [];
  #graph: DerivationGraph = buildDerivationGraph([]);
  #lastSeq = 0;
  readonly #images: string[] = [];

  /**
   * Tworzy jądro sesji.
   *
   * @param sessionId Identyfikator sesji.
   * @param bus Szyna zdarzeń publikująca i utrwalająca zdarzenia sesji.
   * @param config Konfiguracja rdzenia przekazywana magazynom.
   */
  constructor(sessionId: string, bus: EventBus, config: CoreConfig) {
    this.sessionId = sessionId;
    this.#bus = bus;
    this.#config = config;
  }

  /** Zwraca szynę zdarzeń wykorzystywaną przez jądro sesji. */
  get bus(): EventBus {
    return this.#bus;
  }

  /** Zwraca konfigurację rdzenia wykorzystywaną przez jądro sesji. */
  get config(): CoreConfig {
    return this.#config;
  }

  /** Zwraca numer sekwencji ostatniego zdarzenia uwzględnionego przez jądro. */
  get lastSeq(): number {
    return this.#lastSeq;
  }

  /**
   * Rejestruje magazyn stanu w jądrze, inicjuje jego stan oraz przelicza kolejność zależności i
   * graf derywacji.
   *
   * @param store Magazyn stanu do zarejestrowania.
   * @throws Error, gdy magazyn o tym samym identyfikatorze jest już zarejestrowany.
   */
  register<S, E extends StoreEvent, C extends StoreCommand, V extends ViewModel>(store: StateStore<S, E, C, V>): void {
    if (this.#stores.has(store.id)) throw new Error(`Store already registered: ${store.id}`);
    const erased = store as unknown as AnyStore;
    this.#stores.set(store.id, erased);
    this.#states.set(store.id, erased.init(this.#config));
    this.#ordered = orderByDependencies([...this.#stores.values()]);
    this.#graph = buildDerivationGraph(this.#ordered);
  }

  /**
   * Zwraca identyfikatory zarejestrowanych magazynów w kolejności zależności.
   *
   * @returns Identyfikatory magazynów w kolejności topologicznej.
   */
  storeIds(): readonly string[] {
    return this.#ordered.map((store) => store.id);
  }

  /**
   * Zwraca bieżący stan wskazanego magazynu.
   *
   * @param storeId Identyfikator magazynu.
   * @returns Bieżący stan magazynu.
   * @throws UnknownStore, gdy magazyn nie jest zarejestrowany.
   */
  state<S>(storeId: string): S {
    if (!this.#stores.has(storeId)) throw new UnknownStore(storeId);
    return this.#states.get(storeId) as S;
  }

  /**
   * Buduje model widoku wskazanego magazynu.
   *
   * @param storeId Identyfikator magazynu.
   * @returns Model widoku magazynu.
   * @throws UnknownStore, gdy magazyn nie jest zarejestrowany.
   */
  view<V extends ViewModel>(storeId: string): V {
    const store = this.#stores.get(storeId);
    if (!store) throw new UnknownStore(storeId);
    return store.selectView(this.#states.get(storeId), this.#config, this.#lastSeq) as V;
  }

  /**
   * Buduje modele widoku wszystkich zarejestrowanych magazynów.
   *
   * @returns Odwzorowanie identyfikatorów magazynów na ich modele widoku.
   */
  views(): Readonly<Record<string, ViewModel>> {
    const out: Record<string, ViewModel> = {};
    for (const store of this.#ordered) out[store.id] = this.view(store.id);
    return out;
  }

  /**
   * Wykonuje komendę skierowaną do magazynu, publikuje wynikające zdarzenia oraz weryfikuje
   * niezmienniki po redukcji.
   *
   * @param storeId Identyfikator magazynu docelowego.
   * @param command Komenda do wykonania.
   * @param options Opcje korelacji; pola `causedBy` oraz `correlationId` wiążą zdarzenia.
   * @returns Wynik z opublikowanymi zdarzeniami albo wynik błędu, gdy magazyn jest nieznany,
   *   wykonanie komendy zwróciło błąd albo redukcja naruszyła niezmiennik.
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
   * Publikuje zdarzenie zewnętrzne i redukuje je we wszystkich magazynach.
   *
   * @param input Postać wejściowa zdarzenia.
   * @returns Kompletne zdarzenie w kopercie wraz z nadanymi metadanymi.
   */
  ingest<P>(input: EventInput<P>): EnvelopedEvent<P> {
    return this.#publishAndReduce(input);
  }

  /**
   * Odtwarza stan jądra przez ponowną redukcję wskazanych zdarzeń w kolejności.
   *
   * @param events Zdarzenia do ponownej redukcji.
   */
  replay(events: readonly EnvelopedEvent[]): void {
    for (const event of events) this.#reduceAll(event);
  }

  /**
   * Weryfikuje niezmienniki wszystkich zarejestrowanych magazynów.
   *
   * @returns Zbiorczy raport niezmienników; naruszenia są opatrzone identyfikatorem magazynu.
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
   * Ustala zbiorczy stan zdrowia jądra na podstawie stanów zdrowia poszczególnych magazynów.
   *
   * @returns Zbiorczy stan zdrowia jądra wraz z raportami magazynów.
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
   * Tworzy obraz sesji, utrwalając obrazy treściowe wszystkich magazynów w magazynie
   * treściowo-adresowanym.
   *
   * @param contentStore Magazyn treściowo-adresowany przyjmujący obrazy treściowe magazynów.
   * @param options Opcje tworzenia obrazu, w tym skrót obrazu nadrzędnego.
   * @returns Utworzony obraz sesji.
   */
  snapshot(contentStore: ContentStore, options: SnapshotOptions = {}): SessionImage {
    const blobs: Record<string, ContentBlob> = {};
    for (const store of this.#ordered) blobs[store.id] = store.snapshot(this.#states.get(store.id));
    const parentImageHash = options.parentImageHash !== undefined ? options.parentImageHash : (this.#images.at(-1) ?? null);
    const image = buildImage(
      { sessionId: this.sessionId, seq: this.#lastSeq, wallTs: this.#bus.clock.now(), logicalTs: this.#bus.clock.logicalTs, blobs },
      contentStore,
      { parentImageHash },
    );
    if (this.#images.at(-1) !== image.imageHash) this.#images.push(image.imageHash);
    return image;
  }

  /**
   * Przywraca stan jądra z obrazu sesji.
   *
   * Obraz treściowy magazynu w innej wersji schematu przechodzi migrację z opcji `migrations`; jej
   * brak powoduje błąd. Numer sekwencji jądra nigdy nie maleje w wyniku przywracania.
   *
   * @param image Obraz sesji do przywrócenia.
   * @param contentStore Magazyn treściowo-adresowany, z którego odczytywane są obrazy treściowe.
   * @param options Opcje przywracania, w tym procedury migracji schematu.
   * @throws RestoreMismatch, gdy obraz nie zawiera wpisu magazynu, brakuje procedury migracji albo
   *   migracja nie uzgodniła wersji schematu.
   */
  restore(image: SessionImage, contentStore: ContentStore, options: RestoreOptions = {}): void {
    const blobs = restoreImage(image, contentStore);
    const next = new Map<string, unknown>();
    for (const store of this.#ordered) {
      const blob = blobs[store.id];
      if (blob === undefined) throw new RestoreMismatch(`image has no entry for store ${store.id}`);
      let usable = blob;
      if (blob.schemaVersion !== store.schemaVersion) {
        const migrate = options.migrations?.[store.id];
        if (!migrate) throw new RestoreMismatch(`schema version mismatch for store ${store.id}: image has ${blob.schemaVersion}, store expects ${store.schemaVersion}`);
        usable = migrate(blob);
        if (usable.schemaVersion !== store.schemaVersion) throw new RestoreMismatch(`migration for store ${store.id} produced schema version ${usable.schemaVersion}, expected ${store.schemaVersion}`);
      }
      next.set(store.id, store.restore(usable));
    }
    for (const [storeId, state] of next) this.#states.set(storeId, state);
    this.#lastSeq = Math.max(this.#lastSeq, image.seq);
    if (this.#images.at(-1) !== image.imageHash) this.#images.push(image.imageHash);
  }

  /**
   * Rozgałęzia sesję, tworząc jądro potomne na podstawie obrazu bieżącej sesji.
   *
   * Jądro potomne startuje z własnego obrazu zbudowanego z obrazów treściowych rodzica oraz numeru
   * sekwencji dziennika własnej szyny, aby wznowienie potomka powtórzyło każde jego zdarzenie.
   * Obrazem nadrzędnym pozostaje obraz rodzica.
   *
   * @param newSessionId Identyfikator sesji potomnej.
   * @param bus Szyna zdarzeń sesji potomnej.
   * @param contentStore Magazyn treściowo-adresowany współdzielony między sesjami.
   * @param options Opcje rozgałęziania, w tym przekształcenie obrazów treściowych rodzica.
   * @returns Wynik rozgałęzienia z jądrem potomnym oraz jego obrazem początkowym.
   */
  fork(newSessionId: string, bus: EventBus, contentStore: ContentStore, options: ForkOptions = {}): ForkResult {
    const parentImage = this.snapshot(contentStore);
    const blobs = restoreImage(parentImage, contentStore);
    const image = buildImage(
      { sessionId: newSessionId, seq: bus.journal.lastSeq, wallTs: bus.clock.now(), logicalTs: bus.clock.logicalTs, blobs: options.rewrite?.(blobs) ?? blobs },
      contentStore,
      { parentImageHash: parentImage.imageHash },
    );
    const child = new SessionKernel(newSessionId, bus, this.#config);
    for (const store of this.#ordered) child.register(store);
    child.restore(image, contentStore);
    return { kernel: child, image };
  }

  /**
   * Zwraca historię skrótów obrazów sesji utworzonych albo przywróconych przez jądro.
   *
   * @returns Skróty obrazów sesji w kolejności ich dodania.
   */
  imageHistory(): readonly string[] {
    return [...this.#images];
  }

  #publishAndReduce<P>(input: EventInput<P>): EnvelopedEvent<P> {
    const event = this.#bus.publish(input);
    this.#reduceAll(event);
    return event;
  }

  /**
   * Wyjaśnia łańcuchy zależności prowadzące do wskazanego magazynu.
   *
   * @param storeId Identyfikator magazynu.
   * @returns Łańcuchy zależności magazynu.
   * @throws UnknownStore, gdy magazyn nie jest zarejestrowany.
   */
  explain(storeId: string): readonly (readonly string[])[] {
    return explainDerivation(this.#graph, this.#ordered, storeId);
  }

  #reduceAll(event: EnvelopedEvent): void {
    const changed: string[] = [];
    for (const store of this.#ordered) {
      const current = this.#states.get(store.id);
      const next = store.reduce(current, event);
      if (next !== current) {
        this.#states.set(store.id, next);
        changed.push(store.id);
      }
    }
    const derived = runDerivations(this.#graph, this.#ordered, this.#states, event, changed);
    for (const id of derived.touched) this.#states.set(id, derived.states.get(id));
    this.#lastSeq = event.seq;
  }
}

export { SessionKernel, orderByDependencies };
export type { AnyStore, DispatchResult, KernelHealth, SnapshotOptions, RestoreOptions, ForkOptions, ForkResult };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
