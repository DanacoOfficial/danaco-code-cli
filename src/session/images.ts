// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-images (sektor session Danaco Code).
// Odpowiedzialność: moduł utrwala obrazy stanu jądra sesji w podkatalogu obrazów właściwym dla każdej
//   sesji i udostępnia najnowszy kompletny obraz do wznowienia. Obrazy powstają cyklicznie co ustaloną
//   w konfiguracji liczbę tur oraz przy zamknięciu sesji, a przy włączonym trybie przyrostowym obraz
//   bez zmian względem poprzedniego jest pomijany. Moduł wyprowadza także jądro potomne z obrazu
//   rodzica poddanego przepisaniu magazynów. Każdy utrwalony obraz jest odnotowywany w dzienniku sesji.
// Zależności: operacje na ścieżkach ze standardowej biblioteki środowiska uruchomieniowego oraz
//   magazyn treści, konfiguracja rdzenia, magistrala zdarzeń, jądro sesji, operacje na obrazach i stan
//   tożsamości sesji z sektora rdzenia, a także typ przepisania magazynów z modułu typów sesji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { join } from "node:path";
import { ContentStore, DirectoryContentSink } from "../core/content-store.ts";
import type { CoreConfig } from "../core/keys.ts";
import type { EventBus } from "../core/event-bus.ts";
import type { SessionKernel } from "../core/session-kernel.ts";
import { diffImages, imageChain, imageHashOf } from "../core/snapshot.ts";
import type { SessionImage } from "../core/snapshot.ts";
import { sessionIdentityStore } from "../core/history.ts";
import type { SessionIdentityState } from "../core/history.ts";
import type { BlobRewrite } from "./types.ts";

/** Nazwa podkatalogu sesji przechowującego utrwalone obrazy stanu jądra sesji. */
const IMAGES_DIRECTORY = "images";
/** Typ zdarzenia dziennika odnotowującego utrwalenie obrazu stanu jądra sesji. */
const IMAGE_EVENT = "session.image";

type ImageHeader = Omit<SessionImage, "imageHash">;

/** Ładunek zdarzenia utrwalenia obrazu: skrót obrazu oraz identyfikator sesji rodzica albo wartość pusta. */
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

  /**
   * Tworzy port obrazów działający w katalogu głównym sesji z podaną konfiguracją rdzenia.
   *
   * @param root Katalog główny, w którym leżą katalogi poszczególnych sesji.
   * @param config Konfiguracja rdzenia wyznaczająca sposób haszowania treści i politykę obrazów.
   */
  constructor(root: string, config: CoreConfig) {
    this.#root = root;
    this.#config = config;
    this.store = new ContentStore(config.contentHash);
  }

  /**
   * Zwraca najnowszy kompletny obraz sesji i wczytuje jego bloby do magazynu w pamięci.
   *
   * @param sessionId Identyfikator sesji, dla której wyszukiwany jest obraz.
   * @returns Najnowszy kompletny obraz sesji albo wartość `undefined`, gdy żadnego nie da się odtworzyć.
   */
  latest(sessionId: string): SessionImage | undefined {
    const disk = this.#disk(sessionId);
    const image = newestImage(disk, sessionId);
    if (image === undefined) return undefined;
    for (const entry of Object.values(image.stores)) this.store.put(disk.get(entry.blobHash));
    this.#saved.set(sessionId, image);
    return image;
  }

  /**
   * Utrwala obraz stanu jądra sesji po zakończeniu tury, gdy numer tury jest wielokrotnością
   * skonfigurowanego odstępu między obrazami.
   *
   * @param kernel Jądro sesji, którego stan jest utrwalany.
   * @param turn Numer zakończonej tury.
   */
  afterTurn(kernel: SessionKernel, turn: number): void {
    const every = this.#config.snapshotEveryTurns;
    if (every > 0 && turn > 0 && turn % every === 0) this.#capture(kernel);
  }

  /**
   * Utrwala obraz stanu jądra sesji przy zamknięciu sesji. W trybie przyrostowym obraz niezawierający
   * zmian magazynów względem poprzedniego obrazu jest pomijany.
   *
   * @param kernel Jądro sesji, którego stan jest utrwalany.
   */
  seal(kernel: SessionKernel): void {
    this.#capture(kernel);
  }

  /**
   * Wyprowadza jądro potomne z obrazu jądra rodzica poddanego przepisaniu magazynów i utrwala obraz
   * jądra potomnego w jego katalogu sesji.
   *
   * @param parent Jądro sesji rodzica, z którego wyprowadzane jest jądro potomne.
   * @param newId Identyfikator nowej sesji potomnej.
   * @param bus Magistrala zdarzeń przypisana jądru potomnemu.
   * @param rewrite Funkcja przepisująca magazyny obrazu rodzica na magazyny jądra potomnego.
   * @returns Jądro sesji potomnej.
   */
  derive(parent: SessionKernel, newId: string, bus: EventBus, rewrite: BlobRewrite): SessionKernel {
    const { kernel, image } = parent.fork(newId, bus, this.store, { rewrite });
    this.#persist(kernel, image, parent.sessionId);
    return kernel;
  }

  /**
   * Zapisuje na nośnik wszystkie otwarte magazyny obrazów poszczególnych sesji.
   *
   * @returns Obietnica rozwiązywana po utrwaleniu wszystkich magazynów.
   */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
