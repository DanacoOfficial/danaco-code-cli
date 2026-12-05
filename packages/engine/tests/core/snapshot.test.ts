// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/snapshot.test.ts
// Responsibility:   Testy obrazów sesji: budowa, przywracanie z weryfikacją skrótów, różnice i łańcuch obrazów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ContentStore } from "@danaco-code-cli/engine/core/content-store.ts";
import { RestoreMismatch } from "@danaco-code-cli/engine/core/errors.ts";
import { IMAGE_SCHEMA_VERSION, buildImage, diffImages, imageChain, restoreImage } from "@danaco-code-cli/engine/core/snapshot.ts";
import type { SessionImage } from "@danaco-code-cli/engine/core/snapshot.ts";

function parts(blobs: Record<string, unknown>, seq = 1): { sessionId: string; seq: number; wallTs: number; logicalTs: number; blobs: Record<string, { schemaVersion: number; data: unknown }> } {
  const wrapped: Record<string, { schemaVersion: number; data: unknown }> = {};
  for (const [id, data] of Object.entries(blobs)) wrapped[id] = { schemaVersion: 1, data };
  return { sessionId: "s", seq, wallTs: 1000 + seq, logicalTs: seq, blobs: wrapped };
}

test("an image records every store blob in the content store and hashes its header deterministically", () => {
  const store = new ContentStore("sha256");
  const image = buildImage(parts({ b: { v: 2 }, a: { v: 1 } }), store);
  expect(image.schemaVersion).toBe(IMAGE_SCHEMA_VERSION);
  expect(Object.keys(image.stores)).toEqual(["a", "b"]);
  expect(image.parentImageHash).toBeNull();
  expect(store.size).toBe(2);
  const again = buildImage(parts({ a: { v: 1 }, b: { v: 2 } }), store);
  expect(again.imageHash).toBe(image.imageHash);
  expect(store.dedupRatio).toBe(0.5);
  const child = buildImage(parts({ a: { v: 1 }, b: { v: 2 } }, 2), store, { parentImageHash: image.imageHash });
  expect(child.parentImageHash).toBe(image.imageHash);
  expect(child.imageHash).not.toBe(image.imageHash);
});

test("restoring an image returns the blobs and fails on a missing or tampered blob", () => {
  const store = new ContentStore("sha256");
  const image = buildImage(parts({ a: { v: 1 }, b: { v: 2 } }), store);
  expect(restoreImage(image, store).a).toEqual({ schemaVersion: 1, data: { v: 1 } });
  const hashA = image.stores.a!.blobHash;
  store.forget(hashA);
  expect(() => restoreImage(image, store)).toThrow(RestoreMismatch);
  const tampered: SessionImage = { ...image, stores: { ...image.stores, a: { schemaVersion: 1, blobHash: image.stores.b!.blobHash } } };
  const other = new ContentStore("sha256");
  other.put({ schemaVersion: 1, data: { v: 2 } });
  expect(restoreImage(tampered, other).a).toEqual({ schemaVersion: 1, data: { v: 2 } });
  const bogus: SessionImage = { ...image, stores: { a: { schemaVersion: 1, blobHash: "0".repeat(64) } } };
  expect(() => restoreImage(bogus, store)).toThrow(RestoreMismatch);
});

test("diffing two images names only the stores whose blob changed, was added or was removed", () => {
  const store = new ContentStore("sha256");
  const before = buildImage(parts({ a: { v: 1 }, b: { v: 2 }, gone: { v: 0 } }), store);
  const after = buildImage(parts({ a: { v: 1 }, b: { v: 3 }, fresh: { v: 9 } }, 2), store);
  expect(diffImages(before, after)).toEqual({ changed: ["b"], added: ["fresh"], removed: ["gone"] });
  expect(diffImages(before, before)).toEqual({ changed: [], added: [], removed: [] });
});

test("the image chain walks parents to the root, stops at unknown hashes and survives cycles", () => {
  const store = new ContentStore("sha256");
  const root = buildImage(parts({ a: { v: 1 } }), store);
  const mid = buildImage(parts({ a: { v: 2 } }, 2), store, { parentImageHash: root.imageHash });
  const tip = buildImage(parts({ a: { v: 3 } }, 3), store, { parentImageHash: mid.imageHash });
  const known = new Map([root, mid, tip].map((image) => [image.imageHash, image]));
  expect(imageChain((hash) => known.get(hash), tip.imageHash).map((image) => image.seq)).toEqual([3, 2, 1]);
  expect(imageChain((hash) => known.get(hash), "nope")).toEqual([]);
  const orphan: SessionImage = { ...mid, parentImageHash: "unknown" };
  expect(imageChain((hash) => (hash === orphan.imageHash ? orphan : undefined), orphan.imageHash)).toHaveLength(1);
  const loopA: SessionImage = { ...root, imageHash: "A", parentImageHash: "B" };
  const loopB: SessionImage = { ...root, imageHash: "B", parentImageHash: "A" };
  const loops = new Map([["A", loopA], ["B", loopB]]);
  expect(imageChain((hash) => loops.get(hash), "A")).toHaveLength(2);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
