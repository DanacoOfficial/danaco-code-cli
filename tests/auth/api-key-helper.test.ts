// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy klucza API z polecenia użytkownika: przechowywanie przez TTL, odświeżanie w tle,
// zachowanie poprzedniego klucza po błędzie i odrzucanie wyjścia, które nie jest kluczem.

import { describe, expect, test } from "bun:test";
import { ApiKeyHelper, runShell } from "../../src/auth/api-key-helper.ts";
import type { HelperRun } from "../../src/auth/api-key-helper.ts";

function scripted(results: HelperRun[]): { run: () => Promise<HelperRun>; calls: () => number } {
  let calls = 0;
  return {
    run: async () => results[Math.min(calls++, results.length - 1)] ?? { code: 1, stdout: "", stderr: "", timedOut: false },
    calls: () => calls,
  };
}

const ok = (stdout: string): HelperRun => ({ code: 0, stdout, stderr: "", timedOut: false });

describe("API key helper", () => {
  test("the key is cached for the TTL and refreshed in the background afterwards", async () => {
    let now = 0;
    const runner = scripted([ok("key-1\n"), ok("key-2")]);
    const helper = new ApiKeyHelper({ command: "x", run: runner.run, now: () => now, ttlMs: 1000, onError: () => undefined });
    expect(await helper.getKey()).toBe("key-1");
    expect(await helper.getKey()).toBe("key-1");
    expect(runner.calls()).toBe(1);
    now = 1500;
    expect(await helper.getKey()).toBe("key-1");
    await Bun.sleep(1);
    expect(await helper.getKey()).toBe("key-2");
    expect(runner.calls()).toBe(2);
  });

  test("a failed background refresh keeps the previous key and reports the error", async () => {
    let now = 0;
    const errors: string[] = [];
    const runner = scripted([ok("key-1"), { code: 3, stdout: "", stderr: "vault down", timedOut: false }]);
    const helper = new ApiKeyHelper({ command: "x", run: runner.run, now: () => now, ttlMs: 10, onError: (m) => errors.push(m) });
    await helper.getKey();
    now = 100;
    await helper.getKey();
    await Bun.sleep(1);
    expect(await helper.getKey()).toBe("key-1");
    expect(errors).toEqual(["apiKeyHelper failed: exited 3: vault down"]);
  });

  test("output that is not a single printable token is rejected", async () => {
    const errors: string[] = [];
    const helper = new ApiKeyHelper({ command: "x", run: scripted([ok("two words")]).run, onError: (m) => errors.push(m) });
    expect(await helper.getKey()).toBeNull();
    expect(errors[0]).toContain("cannot be used as an API key");
  });

  test("a JWT key close to its expiry is refreshed before use", async () => {
    let now = 0;
    const payload = Buffer.from(JSON.stringify({ exp: 100 })).toString("base64url");
    const jwt = `aaa.${payload}.bbb`;
    const runner = scripted([ok(jwt), ok("fresh")]);
    const helper = new ApiKeyHelper({ command: "x", run: runner.run, now: () => now, onError: () => undefined });
    expect(await helper.getKey()).toBe(jwt);
    now = 100_000 - 20_000;
    expect(await helper.getKey()).toBe("fresh");
  });

  test("the shell runner returns the output and exit code of the command", async () => {
    expect(await runShell("printf abc; exit 0", { timeoutMs: 5000 })).toEqual({ code: 0, stdout: "abc", stderr: "", timedOut: false });
  });
});
