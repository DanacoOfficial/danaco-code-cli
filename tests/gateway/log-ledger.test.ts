// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy dzienników i licznika zużycia: format wierszy zgodny z bramą, brak numerów kont w
// zdarzeniach systemowych, zliczanie żądań bez danych o zużyciu i trwałość licznika.

import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LimitsLog, RequestLog, UsageLedger, isoTime, systemEvent } from "../../src/gateway/local/index.ts";

async function withDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "danaco-log-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe("gateway logs", () => {
  test("a request line has every field in the gateway order and the path without the query", async () => {
    await withDirectory(async (directory) => {
      const log = new RequestLog(join(directory, "requests.log"));
      log.write({ profile: "danaco/main", account: "account-2", path: "/v1/messages?beta=true", status: 200 }, 1_800_000_000);
      const text = await Bun.file(log.path).text();
      const record = JSON.parse(text) as Record<string, unknown>;
      expect(Object.keys(record)[0]).toBe("time");
      expect(Object.keys(record).length).toBe(20);
      expect(record).toMatchObject({ time: "2027-01-15T08:00:00Z", client: "danaco/main", path: "/v1/messages", status: 200, uid: null });
      expect((await stat(log.path)).mode & 0o777).toBe(0o640);
    });
  });

  test("limit terms are written as UTC times and system events hide account numbers", async () => {
    await withDirectory(async (directory) => {
      const log = new LimitsLog(join(directory, "limits.log"));
      log.write({ event: "excluded", account: "account-1", until: 1_800_000_060 }, 1_800_000_000);
      expect(JSON.parse(await Bun.file(log.path).text())).toMatchObject({ until: "2027-01-15T08:01:00Z", reset: null });
      const lines: string[] = [];
      systemEvent("rejection: account-12, status=429", (line) => lines.push(line));
      expect(lines).toEqual(["rejection: model account, status=429"]);
      expect(isoTime(0)).toBe("1970-01-01T00:00:00Z");
    });
  });
});

describe("usage ledger", () => {
  test("usage is counted per account, model and day and a request without usage is marked unknown", async () => {
    await withDirectory(async (directory) => {
      const now = 1_800_000_000;
      const ledger = new UsageLedger(directory, () => now);
      ledger.record("account-1", { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: -1 }, "danaco-haiku-4-5");
      ledger.record("account-1", null, "danaco-haiku-4-5");
      ledger.record(undefined, { input_tokens: 7 });
      const [day, totals] = ledger.day();
      expect(day).toBe("2027-01-15");
      expect(totals["account-1"]).toEqual({
        requests: 2,
        unknown_requests: 1,
        input_tokens: 10,
        output_tokens: 5,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      });
      expect(ledger.save()).toBe(true);
      expect(ledger.save()).toBe(false);
      expect((await stat(ledger.file)).mode & 0o777).toBe(0o600);
      const reloaded = new UsageLedger(directory, () => now);
      expect(reloaded.load()).toBe(1);
      expect(reloaded.monthModels()["account-1"]?.["danaco-haiku-4-5"]?.requests).toBe(2);
    });
  });

  test("an unreadable ledger is set aside and counting starts from zero", async () => {
    await withDirectory(async (directory) => {
      await writeFile(join(directory, "usage-ledger.json"), "{broken");
      const ledger = new UsageLedger(directory);
      expect(ledger.load()).toBe(0);
      expect(await Bun.file(join(directory, "usage-ledger.json.bad")).exists()).toBe(true);
    });
  });
});
