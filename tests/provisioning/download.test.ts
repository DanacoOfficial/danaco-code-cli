// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy pobierania artefaktów z ponawianiem, weryfikacji rozmiaru i sumy kontrolnej oraz puli o
// ograniczonej równoległości.

import { expect, test } from "bun:test";
import { hash } from "../../src/crypto/index.ts";
import { downloadComponent, matchesChecksum, runPool } from "../../src/provisioning/download.ts";
import type { FetchResponseLike, Fetcher } from "../../src/provisioning/download.ts";
import { ChecksumMismatchError, DownloadError, SizeMismatchError } from "../../src/provisioning/errors.ts";
import { resolveProvisioningConfig } from "../../src/provisioning/source.ts";
import type { RequiredComponent } from "../../src/provisioning/manifest.ts";

const BYTES = new TextEncoder().encode("model-artifact-bytes");

function component(overrides: Partial<RequiredComponent> = {}): RequiredComponent {
  return {
    id: "voice-core",
    version: "1.0.0",
    purpose: "tryb głosowy",
    sizeBytes: BYTES.length,
    checksum: { algorithm: "sha256", value: hash(BYTES, "sha256") },
    ...overrides,
  };
}

function okResponse(data: Uint8Array): FetchResponseLike {
  return { ok: true, status: 200, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer };
}

const CONFIG = resolveProvisioningConfig({
  DANACO_PROVISIONING_BASE_URL: "https://dystrybucja.example/komponenty",
  DANACO_PROVISIONING_MAX_RETRIES: "2",
  DANACO_PROVISIONING_RETRY_BASE_MS: "0",
});

const NO_SLEEP = { sleep: async () => {} };

test("matchesChecksum potwierdza zgodność skrótu", () => {
  expect(matchesChecksum(BYTES, { algorithm: "sha256", value: hash(BYTES, "sha256") })).toBe(true);
  expect(matchesChecksum(BYTES, { algorithm: "sha256", value: "00" })).toBe(false);
});

test("downloadComponent ponawia próbę i zwraca zweryfikowane bajty", async () => {
  let calls = 0;
  const fetcher: Fetcher = async () => {
    calls += 1;
    if (calls < 3) throw new Error("przejściowy błąd sieci");
    return okResponse(BYTES);
  };
  const result = await downloadComponent(component(), CONFIG, { fetch: fetcher, ...NO_SLEEP });
  expect(Array.from(result)).toEqual(Array.from(BYTES));
  expect(calls).toBe(3);
});

test("downloadComponent zgłasza błąd po wyczerpaniu prób", async () => {
  const fetcher: Fetcher = async () => {
    throw new Error("trwała awaria sieci");
  };
  await expect(downloadComponent(component(), CONFIG, { fetch: fetcher, ...NO_SLEEP })).rejects.toThrow(DownloadError);
});

test("downloadComponent traktuje kod inny niż sukces jako błąd pobrania", async () => {
  const fetcher: Fetcher = async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) });
  await expect(downloadComponent(component(), CONFIG, { fetch: fetcher, ...NO_SLEEP })).rejects.toThrow(DownloadError);
});

test("downloadComponent odrzuca niezgodny rozmiar", async () => {
  const fetcher: Fetcher = async () => okResponse(BYTES);
  await expect(downloadComponent(component({ sizeBytes: 999 }), CONFIG, { fetch: fetcher, ...NO_SLEEP })).rejects.toThrow(SizeMismatchError);
});

test("downloadComponent odrzuca niezgodną sumę kontrolną", async () => {
  const fetcher: Fetcher = async () => okResponse(BYTES);
  const bad = component({ checksum: { algorithm: "sha256", value: "00".repeat(32) } });
  await expect(downloadComponent(bad, CONFIG, { fetch: fetcher, ...NO_SLEEP })).rejects.toThrow(ChecksumMismatchError);
});

test("runPool wykonuje operacje z ograniczeniem równoległości i zachowuje kolejność", async () => {
  let active = 0;
  let maxActive = 0;
  const worker = async (item: number): Promise<number> => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await Promise.resolve();
    active -= 1;
    return item * 2;
  };
  const results = await runPool([1, 2, 3, 4, 5], 2, worker);
  expect(results).toEqual([2, 4, 6, 8, 10]);
  expect(maxActive).toBeLessThanOrEqual(2);
});

test("runPool zwraca pustą listę dla pustego wejścia", async () => {
  const results = await runPool<number, number>([], 4, async (item) => item);
  expect(results).toEqual([]);
});
