// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/content-store.test.ts
// Responsibility:   Testy magazynu treściowo-adresowanego: kanoniczny JSON, skróty, deduplikacja i zapis w katalogu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ContentStore, DirectoryContentSink, MemoryContentSink, canonicalJson, hashBlob, openContentStore } from "@danaco-code-cli/engine/core/content-store.ts";
import { resolveCoreConfig } from "@danaco-code-cli/engine/core/keys.ts";

test("canonical json sorts object keys recursively while keeping array order", () => {
  expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: null } })).toBe('{"a":{"c":null,"d":[3,{"y":2,"z":1}]},"b":1}');
  expect(canonicalJson([2, 1])).toBe("[2,1]");
});

test("the same content in a different key order hashes identically and different content does not", () => {
  const first = hashBlob({ a: 1, b: { c: 2, d: 3 } }, "sha256");
  const second = hashBlob({ b: { d: 3, c: 2 }, a: 1 }, "sha256");
  expect(first.hash).toBe(second.hash);
  expect(first.hash).toHaveLength(64);
  expect(first.bytes).toBe(Buffer.byteLength(first.text));
  expect(hashBlob({ a: 2 }, "sha256").hash).not.toBe(first.hash);
  expect(hashBlob({ a: 1 }, "blake3").algorithm).toBe("blake3");
});

test("putting the same blob twice is deduplicated and reflected in the statistics", () => {
  const store = new ContentStore("sha256");
  const first = store.put({ x: 1, y: [1, 2] });
  const second = store.put({ y: [1, 2], x: 1 });
  const third = store.put({ x: 2 });
  expect(first.deduplicated).toBe(false);
  expect(second.deduplicated).toBe(true);
  expect(second.hash).toBe(first.hash);
  expect(third.deduplicated).toBe(false);
  expect(store.size).toBe(2);
  expect(store.totalBytes).toBe(first.bytes + third.bytes);
  expect(store.dedupRatio).toBeCloseTo(1 / 3, 9);
  expect(store.get(first.hash)).toEqual({ x: 1, y: [1, 2] });
  expect(store.has(third.hash)).toBe(true);
  expect(store.forget(third.hash)).toBe(true);
  expect(store.forget(third.hash)).toBe(false);
  expect(store.get(third.hash)).toBeUndefined();
});

test("a memory sink receives new blobs and feeds a fresh store through load", async () => {
  const sink = new MemoryContentSink();
  const store = new ContentStore("sha256", sink);
  const put = store.put({ hello: "world" });
  store.put({ hello: "world" });
  await store.flush();
  expect(await sink.list()).toEqual([put.hash]);
  const reopened = new ContentStore("sha256", sink);
  expect(await reopened.load()).toBe(1);
  expect(await reopened.load()).toBe(0);
  expect(reopened.get(put.hash)).toEqual({ hello: "world" });
  expect(await new ContentStore("sha256").load()).toBe(0);
});

test("a directory sink persists blobs atomically and lists them after reopening", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-content-"));
  const nested = join(dir, "blobs", "deep");
  const store = openContentStore(resolveCoreConfig({ DANACO_CODE_CLI_CONTENT_STORE_PATH: nested }));
  const a = store.put({ n: 1 });
  const b = store.put({ n: 2 });
  await store.flush();
  const sink = new DirectoryContentSink(nested);
  expect([...(await sink.list())].sort()).toEqual([a.hash, b.hash].sort());
  expect(await sink.read(a.hash)).toBe('{"n":1}');
  expect(await sink.read("missing")).toBeUndefined();
  const reopened = new ContentStore("sha256", sink);
  expect(await reopened.load()).toBe(2);
  expect(reopened.get(b.hash)).toEqual({ n: 2 });
  await rm(dir, { recursive: true, force: true });
});

test("a directory sink keeps blobs private and a store loads them synchronously without creating a missing directory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-content-"));
  const nested = join(dir, "images");
  const store = new ContentStore("sha256", new DirectoryContentSink(nested));
  const a = store.put({ n: 1 });
  await store.flush();
  expect(statSync(nested).mode & 0o777).toBe(0o700);
  expect(statSync(join(nested, a.hash + ".json")).mode & 0o777).toBe(0o600);
  const reopened = new ContentStore("sha256", new DirectoryContentSink(nested));
  expect(reopened.loadSync()).toBe(1);
  expect(reopened.loadSync()).toBe(0);
  expect(reopened.hashes()).toEqual([a.hash]);
  expect(reopened.get(a.hash)).toEqual({ n: 1 });
  const absent = new DirectoryContentSink(join(dir, "absent"));
  expect(absent.listSync()).toEqual([]);
  expect(absent.readSync(a.hash)).toBeUndefined();
  expect(new ContentStore("sha256", absent).loadSync()).toBe(0);
  expect(new ContentStore("sha256").loadSync()).toBe(0);
  await rm(dir, { recursive: true, force: true });
});

test("an empty content store path selects the in-memory sink", async () => {
  const store = openContentStore(resolveCoreConfig({}));
  store.put({ a: 1 });
  await store.flush();
  expect(store.size).toBe(1);
  expect(store.algorithm).toBe("sha256");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
