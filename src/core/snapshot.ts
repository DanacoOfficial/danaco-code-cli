// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: snapshot (sektor core Danaco Code).
// Odpowiedzialność: moduł buduje i odtwarza obrazy sesji. Zapisuje obrazy treściowe magazynów w
//   magazynie treściowo-adresowanym, oblicza skrót nagłówka obrazu, weryfikuje spójność danych
//   przy przywracaniu, wyznacza różnice między obrazami oraz odtwarza łańcuch obrazów nadrzędnych.
// Zależności: typ `ContentBlob` z modułu magazynu, interfejs `ContentStore` oraz procedura
//   `hashBlob` z modułu magazynu treściowo-adresowanego, a także klasa błędu `RestoreMismatch`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ContentBlob } from "./store.ts";
import type { ContentStore } from "./content-store.ts";
import { hashBlob } from "./content-store.ts";
import { RestoreMismatch } from "./errors.ts";

/**
 * Wpis obrazu pojedynczego magazynu. Pole `schemaVersion` zawiera wersję schematu danych magazynu,
 * a pole `blobHash` skrót obrazu treściowego zapisanego w magazynie treściowo-adresowanym.
 */
interface StoreImageEntry {
  readonly schemaVersion: number;
  readonly blobHash: string;
}

/**
 * Pełny obraz sesji w określonym punkcie jej historii.
 *
 * Pole `schemaVersion` zawiera wersję schematu obrazu, pole `sessionId` identyfikator sesji, pole
 * `parentImageHash` skrót obrazu nadrzędnego albo wartość `null` dla obrazu początkowego, pola
 * `seq`, `wallTs` oraz `logicalTs` metadane uporządkowania, pole `stores` wpisy obrazów
 * poszczególnych magazynów, a pole `imageHash` skrót nagłówka obrazu stanowiący jego adres.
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
 * Dane wejściowe składające się na obraz sesji. Pole `sessionId` identyfikuje sesję, pola `seq`,
 * `wallTs` oraz `logicalTs` niosą metadane uporządkowania, a pole `blobs` zawiera obrazy treściowe
 * poszczególnych magazynów indeksowane ich identyfikatorami.
 */
interface ImageParts {
  readonly sessionId: string;
  readonly seq: number;
  readonly wallTs: number;
  readonly logicalTs: number;
  readonly blobs: Readonly<Record<string, ContentBlob>>;
}

/**
 * Opcje budowy obrazu sesji. Pole `parentImageHash` wskazuje skrót obrazu nadrzędnego; pominięcie
 * pola oznacza obraz początkowy bez rodzica.
 */
interface BuildImageOptions {
  readonly parentImageHash?: string | null;
}

/** Bieżąca wersja schematu obrazu sesji zapisywana w polu `schemaVersion` nagłówka obrazu. */
const IMAGE_SCHEMA_VERSION = 1;

/**
 * Oblicza skrót nagłówka obrazu sesji.
 *
 * @param header Nagłówek obrazu bez pola skrótu.
 * @param contentStore Magazyn treściowo-adresowany dostarczający algorytm skrótu.
 * @returns Skrót nagłówka obrazu w postaci szesnastkowej.
 */
function imageHashOf(header: Omit<SessionImage, "imageHash">, contentStore: ContentStore): string {
  return hashBlob(header, contentStore.algorithm).hash;
}

/**
 * Buduje obraz sesji, zapisując obrazy treściowe magazynów w magazynie treściowo-adresowanym.
 *
 * Identyfikatory magazynów są sortowane rosnąco, aby wynik był deterministyczny. Każdy obraz
 * treściowy magazynu jest zapisywany w magazynie treściowo-adresowanym, co stanowi efekt uboczny.
 *
 * @param parts Dane wejściowe obrazu sesji.
 * @param contentStore Magazyn treściowo-adresowany przyjmujący obrazy treściowe magazynów.
 * @param options Opcje budowy, w tym skrót obrazu nadrzędnego.
 * @returns Kompletny obraz sesji wraz z obliczonym skrótem nagłówka.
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
 * Odtwarza obrazy treściowe magazynów z obrazu sesji, weryfikując spójność danych.
 *
 * Dla każdego magazynu odczytywany jest obraz treściowy z magazynu treściowo-adresowanego, a jego
 * skrót jest porównywany z wartością zapisaną w obrazie sesji.
 *
 * @param image Obraz sesji do odtworzenia.
 * @param contentStore Magazyn treściowo-adresowany, z którego odczytywane są obrazy treściowe.
 * @returns Mapa obrazów treściowych magazynów indeksowana ich identyfikatorami.
 * @throws RestoreMismatch, gdy obraz treściowy magazynu nie istnieje albo jego skrót nie zgadza
 *   się z wartością oczekiwaną.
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
 * Różnica między dwoma obrazami sesji. Pole `changed` zawiera identyfikatory magazynów o zmienionym
 * obrazie treściowym, pole `added` identyfikatory magazynów obecnych tylko w obrazie późniejszym,
 * a pole `removed` identyfikatory magazynów obecnych tylko w obrazie wcześniejszym.
 */
interface ImageDiff {
  readonly changed: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

/**
 * Wyznacza różnicę między dwoma obrazami sesji na poziomie magazynów.
 *
 * @param before Obraz wcześniejszy.
 * @param after Obraz późniejszy.
 * @returns Różnica obrazów z posortowanymi listami magazynów zmienionych, dodanych i usuniętych.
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
 * Odtwarza łańcuch obrazów sesji, podążając za skrótami obrazów nadrzędnych.
 *
 * Przechodzenie kończy się po osiągnięciu obrazu bez rodzica albo po napotkaniu obrazu już
 * odwiedzonego, co zabezpiecza przed pętlą.
 *
 * @param lookup Procedura wyszukująca obraz sesji po jego skrócie.
 * @param imageHash Skrót obrazu początkowego łańcucha.
 * @returns Łańcuch obrazów od wskazanego obrazu ku obrazom nadrzędnym.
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
