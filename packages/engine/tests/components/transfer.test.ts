// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/components/transfer.test.ts
// Responsibility:   Testy pobierania paczek: wznawianie przerwanego transferu od zapisanych bajtów, ponawianie nieudanych prób, odrzucanie archiwum o złej sumie i zgłaszanie postępu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TransferError, downloadArchive } from "@danaco-code-cli/engine/components/transfer.ts";
import type { TransferProgress } from "@danaco-code-cli/engine/components/transfer.ts";
import { buildDistribution, serve } from "./helpers.ts";
import type { ServerBehavior, TestDistribution } from "./helpers.ts";

let distribution: TestDistribution;
let work = "";
let behavior: ServerBehavior = { requests: [] };
let server: { url: string; stop: () => void };

const NO_WAIT = async (): Promise<void> => undefined;

beforeAll(async () => {
  distribution = await buildDistribution("linux-x64", "ab".repeat(400_000));
  server = serve(distribution.root, new Proxy({} as ServerBehavior, { get: (_target, key) => behavior[key as keyof ServerBehavior] }));
});

afterAll(() => {
  server.stop();
  rmSync(distribution.root, { recursive: true, force: true });
});

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "danaco-transfer-"));
  behavior = { requests: [] };
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function request(name: string, overrides: Record<string, unknown> = {}): Parameters<typeof downloadArchive>[0] {
  const entry = distribution.packages.find((item) => item.id.includes(name));
  if (entry === undefined) throw new Error("brak paczki próbnej");
  return { url: `${server.url}/v1/code/components/packages/${entry.id}`, destination: join(work, "a.tar.gz"), name, size: entry.size, sha256: entry.sha256, retryDelayMs: 1, sleep: NO_WAIT, ...overrides } as Parameters<typeof downloadArchive>[0];
}

describe("pobieranie paczki", () => {
  test("pobiera archiwum, sprawdza sumę i zgłasza postęp", async () => {
    const progress: TransferProgress[] = [];
    await downloadArchive(request("models", { onProgress: (item: TransferProgress) => progress.push(item) }));
    expect(existsSync(join(work, "a.tar.gz"))).toBe(true);
    expect(existsSync(join(work, "a.tar.gz.part"))).toBe(false);
    expect(progress.at(-1)?.received).toBe(progress.at(-1)?.total ?? -1);
  });

  test("wznawia przerwany transfer od liczby bajtów zapisanych w pliku częściowym", async () => {
    behavior.interruptFirstAfter = 100;
    await downloadArchive(request("models"));
    const ranges = behavior.requests.filter((item) => item.path.includes("/packages/")).map((item) => item.range);
    expect(ranges[0]).toBeNull();
    expect(ranges[1]).toMatch(/^bytes=[1-9]\d*-$/);
    expect(readFileSync(join(work, "a.tar.gz")).length).toBe(distribution.packages.find((item) => item.id.includes("models"))?.size ?? -1);
  });

  test("zaczyna od początku, gdy punkt dystrybucji nie obsługuje zakresów", async () => {
    behavior.interruptFirstAfter = 100;
    behavior.ignoreRanges = true;
    await downloadArchive(request("models"));
    expect(existsSync(join(work, "a.tar.gz"))).toBe(true);
  });

  test("kontynuuje plik częściowy pozostawiony przez wcześniejsze uruchomienie", async () => {
    const entry = distribution.packages.find((item) => item.id.includes("models"));
    const whole = readFileSync(join(distribution.root, "packages", `${entry?.id ?? ""}.tar.gz`));
    writeFileSync(join(work, "a.tar.gz.part"), whole.subarray(0, 50));
    await downloadArchive(request("models"));
    expect(behavior.requests.find((item) => item.path.includes("/packages/"))?.range).toBe("bytes=50-");
  });

  test("ponawia próby po błędach serwera i kończy się po ich wyczerpaniu", async () => {
    behavior.failures = 2;
    await downloadArchive(request("models"));
    expect(behavior.requests.filter((item) => item.path.includes("/packages/")).length).toBe(3);
    behavior = { requests: [], failures: 99 };
    await expect(downloadArchive(request("models", { retries: 2 }))).rejects.toThrow(TransferError);
  });

  test("odrzuca archiwum o złej sumie i usuwa plik częściowy", async () => {
    await expect(downloadArchive(request("models", { sha256: "0".repeat(64), retries: 1 }))).rejects.toThrow("suma SHA-256");
    expect(existsSync(join(work, "a.tar.gz"))).toBe(false);
    expect(existsSync(join(work, "a.tar.gz.part"))).toBe(false);
  });

  test("przekazuje nagłówki żądania, w tym klucz dostępu, także przy wznawianiu", async () => {
    const own: ServerBehavior = { requests: [], token: "klucz-testowy", interruptFirstAfter: 100 };
    const local = serve(distribution.root, own);
    try {
      const entry = distribution.packages.find((item) => item.id.includes("models"));
      const base = { url: `${local.url}/v1/code/components/packages/${entry?.id ?? ""}`, destination: join(work, "c.tar.gz"), name: "models", size: entry?.size ?? 0, sha256: entry?.sha256 ?? "", retryDelayMs: 1, sleep: NO_WAIT };
      await downloadArchive({ ...base, headers: { Authorization: "Bearer klucz-testowy" } });
      const sent = own.requests.filter((item) => item.path.includes("/packages/")).map((item) => item.authorization);
      expect(sent.length).toBeGreaterThanOrEqual(2);
      expect(sent.every((value) => value === "Bearer klucz-testowy")).toBe(true);
      await expect(downloadArchive({ ...base, destination: join(work, "d.tar.gz"), headers: { Authorization: "Bearer obcy" } })).rejects.toThrow("401");
    } finally {
      local.stop();
    }
  });

  test("nie ponawia po odpowiedzi 404", async () => {
    await expect(downloadArchive(request("models", { url: `${server.url}/v1/code/components/packages/brak` }))).rejects.toThrow("404");
    expect(behavior.requests.filter((item) => item.path === "v1/code/components/packages/brak").length).toBe(1);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
