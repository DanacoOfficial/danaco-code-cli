// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Jądro sesji: rejestracja magazynów stanu w kolejności zależności, wykonywanie komend i redukcja
// zdarzeń, niezmienniki, stan zdrowia, migawki, przywracanie oraz rozgałęzianie sesji.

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

type AnyStore = StateStore<unknown, StoreEvent, StoreCommand, ViewModel>;

interface DispatchResult {
  readonly events: readonly EnvelopedEvent[];
}

interface SnapshotOptions {
  readonly parentImageHash?: string | null;
}

interface RestoreOptions {
  readonly migrations?: Readonly<Record<string, (blob: ContentBlob) => ContentBlob>>;
}

interface ForkOptions {
  /** Zmienia bloby obrazu rodzica przed odtworzeniem w jądrze potomnym, na przykład stan tożsamości. */
  readonly rewrite?: (blobs: Readonly<Record<string, ContentBlob>>) => Readonly<Record<string, ContentBlob>>;
}

interface ForkResult {
  readonly kernel: SessionKernel;
  readonly image: SessionImage;
}

interface KernelHealth {
  readonly level: "ok" | "degraded" | "failing";
  readonly stores: Readonly<Record<string, HealthReport>>;
}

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

/** Komenda wywołuje zdarzenia, które redukują wszystkie magazyny stanu w kolejności zależności. */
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

  constructor(sessionId: string, bus: EventBus, config: CoreConfig) {
    this.sessionId = sessionId;
    this.#bus = bus;
    this.#config = config;
  }

  get bus(): EventBus {
    return this.#bus;
  }

  get config(): CoreConfig {
    return this.#config;
  }

  get lastSeq(): number {
    return this.#lastSeq;
  }

  register<S, E extends StoreEvent, C extends StoreCommand, V extends ViewModel>(store: StateStore<S, E, C, V>): void {
    if (this.#stores.has(store.id)) throw new Error(`Store already registered: ${store.id}`);
    const erased = store as unknown as AnyStore;
    this.#stores.set(store.id, erased);
    this.#states.set(store.id, erased.init(this.#config));
    this.#ordered = orderByDependencies([...this.#stores.values()]);
    this.#graph = buildDerivationGraph(this.#ordered);
  }

  storeIds(): readonly string[] {
    return this.#ordered.map((store) => store.id);
  }

  state<S>(storeId: string): S {
    if (!this.#stores.has(storeId)) throw new UnknownStore(storeId);
    return this.#states.get(storeId) as S;
  }

  view<V extends ViewModel>(storeId: string): V {
    const store = this.#stores.get(storeId);
    if (!store) throw new UnknownStore(storeId);
    return store.selectView(this.#states.get(storeId), this.#config, this.#lastSeq) as V;
  }

  views(): Readonly<Record<string, ViewModel>> {
    const out: Record<string, ViewModel> = {};
    for (const store of this.#ordered) out[store.id] = this.view(store.id);
    return out;
  }

  /** Błąd `apply` albo naruszenie inwariantu wraca jako `Result` z błędem. */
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

  ingest<P>(input: EventInput<P>): EnvelopedEvent<P> {
    return this.#publishAndReduce(input);
  }

  replay(events: readonly EnvelopedEvent[]): void {
    for (const event of events) this.#reduceAll(event);
  }

  invariants(): InvariantReport {
    const list: string[] = [];
    for (const store of this.#ordered) {
      const report = store.invariants(this.#states.get(store.id));
      for (const violation of report.violations) list.push(`${store.id}: ${violation}`);
    }
    return list.length === 0 ? { ok: true, violations: [] } : { ok: false, violations: list };
  }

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
   * Obraz w innej wersji schematu przechodzi migrację z `options.migrations`; bez niej kończy się
   * błędem `RestoreMismatch`. Numer `lastSeq` nigdy nie maleje.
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
   * Potomek startuje z własnego obrazu z blobami rodzica i numerem `seq` dziennika swojej szyny, aby
   * wznowienie potomka powtórzyło każde jego zdarzenie; rodzicem obrazu jest obraz rodzica.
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

  imageHistory(): readonly string[] {
    return [...this.#images];
  }

  #publishAndReduce<P>(input: EventInput<P>): EnvelopedEvent<P> {
    const event = this.#bus.publish(input);
    this.#reduceAll(event);
    return event;
  }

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
