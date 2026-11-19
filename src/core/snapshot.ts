// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Obrazy sesji: zapis blobów magazynów w magazynie treściowo-adresowanym, skrót nagłówka obrazu,
// weryfikacja przy przywracaniu, różnice między obrazami oraz łańcuch obrazów po rodzicach.

import type { ContentBlob } from "./store.ts";
import type { ContentStore } from "./content-store.ts";
import { hashBlob } from "./content-store.ts";
import { RestoreMismatch } from "./errors.ts";

interface StoreImageEntry {
  readonly schemaVersion: number;
  readonly blobHash: string;
}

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

interface ImageParts {
  readonly sessionId: string;
  readonly seq: number;
  readonly wallTs: number;
  readonly logicalTs: number;
  readonly blobs: Readonly<Record<string, ContentBlob>>;
}

interface BuildImageOptions {
  readonly parentImageHash?: string | null;
}

const IMAGE_SCHEMA_VERSION = 1;

function imageHashOf(header: Omit<SessionImage, "imageHash">, contentStore: ContentStore): string {
  return hashBlob(header, contentStore.algorithm).hash;
}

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

interface ImageDiff {
  readonly changed: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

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
