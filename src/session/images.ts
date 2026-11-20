// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Obrazy jądra sesji w katalogach `$ROOT/<id>/images`: obraz co DANACO_SNAPSHOT_EVERY_N_TURNS tur i przy
// zamknięciu, najnowszy obraz sesji do wznowienia oraz rozwidlenie jądra z tożsamością `forkOf`; każdy
// zapisany obraz ma w dzienniku sesji zdarzenie `session.image`.

import { join } from "node:path";
import { ContentStore, DirectoryContentSink } from "../core/content-store.ts";
import type { CoreConfig } from "../core/keys.ts";
import type { EventBus } from "../core/event-bus.ts";
import type { SessionKernel } from "../core/session-kernel.ts";
import { diffImages, imageChain, imageHashOf } from "../core/snapshot.ts";
import type { SessionImage } from "../core/snapshot.ts";
import type { ContentBlob } from "../core/store.ts";
import { forkOf, sessionIdentityStore } from "../core/history.ts";
import type { SessionIdentityState } from "../core/history.ts";

const IMAGES_DIRECTORY = "images";
const IMAGE_EVENT = "session.image";

type ImageHeader = Omit<SessionImage, "imageHash">;

interface ImageEventPayload {
  readonly imageHash: string;
  readonly parentSessionId: string | null;
}

function headerOf(image: SessionImage): ImageHeader {
  const { imageHash: _hash, ...header } = image;
  return header;
}

function isHeader(data: unknown): data is ImageHeader {
  if (typeof data !== "object" || data === null) return false;
  const value = data as Partial<ImageHeader>;
  return typeof value.sessionId === "string" && typeof value.seq === "number" && typeof value.stores === "object" && value.stores !== null && value.parentImageHash !== undefined;
}

/** Nagłówek obrazu leży w magazynie pod skrótem `imageHash`; inny blob nie jest obrazem. */
function imageAt(store: ContentStore, hash: string): SessionImage | undefined {
  const data = store.get(hash);
  if (!isHeader(data) || imageHashOf(data, store) !== hash) return undefined;
  return { ...data, imageHash: hash };
}

function complete(store: ContentStore, image: SessionImage): boolean {
  return Object.values(image.stores).every((entry) => store.has(entry.blobHash));
}

function newer(left: SessionImage, right: SessionImage): number {
  return right.seq - left.seq || right.wallTs - left.wallTs || right.logicalTs - left.logicalTs;
}

/** Najnowszy obraz sesji z kompletem blobów; przy braku bloba obowiązuje najbliższy przodek tej sesji. */
function newestImage(store: ContentStore, sessionId: string): SessionImage | undefined {
  const own = store
    .hashes()
    .map((hash) => imageAt(store, hash))
    .filter((image): image is SessionImage => image?.sessionId === sessionId)
    .sort(newer);
  const head = own[0];
  if (head === undefined) return undefined;
  return imageChain((hash) => imageAt(store, hash), head.imageHash).find((image) => image.sessionId === sessionId && complete(store, image));
}

function unchanged(before: SessionImage, after: SessionImage): boolean {
  const diff = diffImages(before, after);
  return diff.changed.length === 0 && diff.added.length === 0 && diff.removed.length === 0;
}

/**
 * Port obrazów katalogu `$ROOT`: `store` w pamięci obejmuje bloby wczytanych i zapisanych obrazów
 * wszystkich sesji, a każdy obraz trafia do katalogu sesji swojego jądra.
 */
class SessionImages {
  readonly store: ContentStore;
  readonly #root: string;
  readonly #config: CoreConfig;
  readonly #disks = new Map<string, ContentStore>();
  readonly #saved = new Map<string, SessionImage>();

  constructor(root: string, config: CoreConfig) {
    this.#root = root;
    this.#config = config;
    this.store = new ContentStore(config.contentHash);
  }

  latest(sessionId: string): SessionImage | undefined {
    const disk = this.#disk(sessionId);
    const image = newestImage(disk, sessionId);
    if (image === undefined) return undefined;
    for (const entry of Object.values(image.stores)) this.store.put(disk.get(entry.blobHash));
    this.#saved.set(sessionId, image);
    return image;
  }

  afterTurn(kernel: SessionKernel, turn: number): void {
    const every = this.#config.snapshotEveryTurns;
    if (every > 0 && turn > 0 && turn % every === 0) this.#capture(kernel);
  }

  /** Obraz przy zamknięciu sesji; przy obrazach przyrostowych obraz bez zmian magazynów jest pomijany. */
  seal(kernel: SessionKernel): void {
    this.#capture(kernel);
  }

  fork(parent: SessionKernel, newId: string, bus: EventBus): SessionKernel {
    const identity = forkOf(parent.state<SessionIdentityState>(sessionIdentityStore.id), newId);
    const rewrite = (blobs: Readonly<Record<string, ContentBlob>>): Record<string, ContentBlob> => ({
      ...blobs,
      [sessionIdentityStore.id]: sessionIdentityStore.snapshot(identity),
    });
    const { kernel, image } = parent.fork(newId, bus, this.store, { rewrite });
    this.#persist(kernel, image, parent.sessionId);
    return kernel;
  }

  async flush(): Promise<void> {
    await Promise.all([...this.#disks.values()].map((disk) => disk.flush()));
  }

  #disk(sessionId: string): ContentStore {
    let disk = this.#disks.get(sessionId);
    if (disk === undefined) {
      disk = new ContentStore(this.#config.contentHash, new DirectoryContentSink(join(this.#root, sessionId, IMAGES_DIRECTORY)));
      disk.loadSync();
      this.#disks.set(sessionId, disk);
    }
    return disk;
  }

  #capture(kernel: SessionKernel): void {
    const saved = this.#saved.get(kernel.sessionId);
    const image = kernel.snapshot(this.store, { parentImageHash: saved?.imageHash ?? null });
    if (this.#config.snapshotIncremental && saved !== undefined && unchanged(saved, image)) return;
    const identity = kernel.state<SessionIdentityState>(sessionIdentityStore.id);
    this.#persist(kernel, image, identity.parentId ?? null);
  }

  #persist(kernel: SessionKernel, image: SessionImage, parentSessionId: string | null): void {
    const disk = this.#disk(kernel.sessionId);
    for (const entry of Object.values(image.stores)) disk.put(this.store.get(entry.blobHash));
    disk.put(headerOf(image));
    this.#saved.set(kernel.sessionId, image);
    const payload: ImageEventPayload = { imageHash: image.imageHash, parentSessionId };
    kernel.ingest({ sessionId: kernel.sessionId, type: IMAGE_EVENT, payload, actor: "system" });
  }
}

export { IMAGES_DIRECTORY, IMAGE_EVENT, SessionImages };
export type { ImageEventPayload };
