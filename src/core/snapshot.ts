// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł migawki sesji. Odpowiada za obraz sesji (SessionImage): nagłówek z numerem sekwencji,
// czasem i rodzicem oraz mapę store'ów na hashe blobów w magazynie treściowo-adresowanym.
// Budowa obrazu jest barierowa (jedna sekwencja dla wszystkich store'ów), odtwarzanie weryfikuje
// hashe, a porównanie obrazów wskazuje store'y, których blob się zmienił.

import type { ContentBlob } from "./store.ts";
import type { ContentStore } from "./content-store.ts";
import { hashBlob } from "./content-store.ts";
import { RestoreMismatch } from "./errors.ts";

// --- Kształt obrazu sesji ---
/**
 * Wpis store'a w obrazie: wersja schematu i hash bloba z jego stanem.
 */
interface StoreImageEntry {
  readonly schemaVersion: number;
  readonly blobHash: string;
}

/**
 * Obraz sesji: wersja formatu, sesja, rodzic (poprzedni obraz albo null), numer sekwencji i czasy
 * bariery, wpisy store'ów oraz hash całego nagłówka służący jako identyfikator obrazu.
 */
interface SessionImage {
  readonly schemaVersion: number;
  readonly sessionId: string;
  readonly parentImageHash: string | null;
  readonly seq: number;
  readonly wallTs: number;
  readonly logicalTs: number;
  readonly stores: Readonly<Record<string, StoreImageEntry>>;
  readonly imageHash: string;
}

/**
 * Dane zebrane przy barierze: sesja, pozycja w czasie i bloby wszystkich store'ów.
 */
interface ImageParts {
  readonly sessionId: string;
  readonly seq: number;
  readonly wallTs: number;
  readonly logicalTs: number;
  readonly blobs: Readonly<Record<string, ContentBlob>>;
}

/**
 * Opcje budowy obrazu: hash rodzica dla łańcucha migawek.
 */
interface BuildImageOptions {
  readonly parentImageHash?: string | null;
}

/**
 * Wersja formatu obrazu sesji.
 */
const IMAGE_SCHEMA_VERSION = 1;

// --- Budowa, odtwarzanie i porównanie obrazów ---
/**
 * Hash nagłówka obrazu liczony tym samym algorytmem co bloby; identyczne nagłówki dają ten sam
 * identyfikator, więc powtórna migawka bez zmian nie tworzy nowego obrazu.
 */
function imageHashOf(header: Omit<SessionImage, "imageHash">, contentStore: ContentStore): string {
  return hashBlob(header, contentStore.algorithm).hash;
}

/**
 * Buduje obraz z zebranych blobów: każdy blob trafia do magazynu (deduplikacja gwarantuje, że
 * niezmienione store'y nie zajmują nowego miejsca), a wpisy store'ów są sortowane po
 * identyfikatorze, by hash obrazu nie zależał od kolejności rejestracji.
 */
function buildImage(parts: ImageParts, contentStore: ContentStore, options: BuildImageOptions = {}): SessionImage {
  const stores: Record<string, StoreImageEntry> = {};
  for (const storeId of Object.keys(parts.blobs).sort()) {
    const blob = parts.blobs[storeId] as ContentBlob;
    stores[storeId] = { schemaVersion: blob.schemaVersion, blobHash: contentStore.put(blob).hash };
  }
  const header: Omit<SessionImage, "imageHash"> = {
    schemaVersion: IMAGE_SCHEMA_VERSION,
    sessionId: parts.sessionId,
    parentImageHash: options.parentImageHash ?? null,
    seq: parts.seq,
    wallTs: parts.wallTs,
    logicalTs: parts.logicalTs,
    stores,
  };
  return { ...header, imageHash: imageHashOf(header, contentStore) };
}

/**
 * Odtwarza bloby store'ów z obrazu. Brak bloba w magazynie albo blob o innym hashu niż zapisany
 * kończy się `RestoreMismatch`; zwracana jest mapa identyfikator store'a → blob.
 */
function restoreImage(image: SessionImage, contentStore: ContentStore): Record<string, ContentBlob> {
  const blobs: Record<string, ContentBlob> = {};
  for (const [storeId, entry] of Object.entries(image.stores)) {
    const data = contentStore.get(entry.blobHash);
    if (data === undefined) throw new RestoreMismatch(`missing blob ${entry.blobHash} for store ${storeId}`);
    const actual = hashBlob(data, contentStore.algorithm).hash;
    if (actual !== entry.blobHash) throw new RestoreMismatch(`blob hash mismatch for store ${storeId}: expected ${entry.blobHash}, got ${actual}`);
    blobs[storeId] = data as ContentBlob;
  }
  return blobs;
}

/**
 * Różnica dwóch obrazów: store'y ze zmienionym blobem, dodane w drugim i usunięte w drugim.
 */
interface ImageDiff {
  readonly changed: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

/**
 * Porównuje obrazy po hashach blobów; identyczne obrazy dają trzy puste listy.
 */
function diffImages(before: SessionImage, after: SessionImage): ImageDiff {
  const changed: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  for (const [storeId, entry] of Object.entries(after.stores)) {
    const previous = before.stores[storeId];
    if (previous === undefined) added.push(storeId);
    else if (previous.blobHash !== entry.blobHash) changed.push(storeId);
  }
  for (const storeId of Object.keys(before.stores)) if (after.stores[storeId] === undefined) removed.push(storeId);
  return { changed: changed.sort(), added: added.sort(), removed: removed.sort() };
}

/**
 * Łańcuch obrazów od wskazanego do korzenia (bez rodzica). Nieznany hash przerywa łańcuch; cykl
 * jest wykrywany i przerywany, by wywołanie zawsze się kończyło.
 */
function imageChain(lookup: (imageHash: string) => SessionImage | undefined, imageHash: string): readonly SessionImage[] {
  const chain: SessionImage[] = [];
  const seen = new Set<string>();
  let current = lookup(imageHash);
  while (current !== undefined && !seen.has(current.imageHash)) {
    seen.add(current.imageHash);
    chain.push(current);
    current = current.parentImageHash === null ? undefined : lookup(current.parentImageHash);
  }
  return chain;
}

export { IMAGE_SCHEMA_VERSION, imageHashOf, buildImage, restoreImage, diffImages, imageChain };
export type { StoreImageEntry, SessionImage, ImageParts, BuildImageOptions, ImageDiff };
