// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy blokady międzyprocesowej odświeżania tokenu: jeden odświeżający naraz, przejęcie blokady
// procesu, który zginął, i przyjęcie tokenu odświeżonego przez inny proces bez własnego żądania.

import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OAuthClient } from "../../src/auth/oauth.ts";
import { LOCK_NAME, acquireRefreshLock } from "../../src/auth/refresh-lock.ts";
import { FileCredentialStore } from "../../src/auth/store.ts";
import { OAuthTokenProvider } from "../../src/auth/token-provider.ts";

async function withDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "danaco-refresh-lock-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const noPause = { pause: async () => undefined };

describe("OAuth refresh lock", () => {
  test("a held lock makes a second acquisition report lock_busy until it is released", async () => {
    await withDirectory(async (directory) => {
      const first = await acquireRefreshLock(directory, noPause);
      expect(first.acquired).toBe(true);
      expect(await acquireRefreshLock(directory, noPause)).toEqual({ acquired: false, reason: "lock_busy" });
      if (first.acquired) await first.release();
      const again = await acquireRefreshLock(directory, noPause);
      expect(again.acquired).toBe(true);
      if (again.acquired) await again.release();
    });
  });

  test("a lock not renewed for more than sixty seconds is taken over", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, LOCK_NAME);
      await mkdir(path);
      const old = new Date(Date.now() - 120_000);
      await utimes(path, old, old);
      const lock = await acquireRefreshLock(directory, noPause);
      expect(lock.acquired).toBe(true);
      if (lock.acquired) await lock.release();
    });
  });

  test("a provider waiting on another process adopts its new token without a refresh request", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "credentials.json");
      const store = new FileCredentialStore(path);
      await store.write({ danacoOauth: { accessToken: "A0", refreshToken: "R1", expiresAt: 1, scopes: ["user:inference"] } });
      let requests = 0;
      const oauth = new OAuthClient({
        tokenUrl: "https://login.example.test/token",
        revokeUrl: "https://login.example.test/revoke",
        clientId: "c",
        scopes: [],
        timeoutMs: 1000,
        revokeTimeoutMs: 500,
        fetch: async () => {
          requests += 1;
          return new Response(JSON.stringify({ access_token: "A-own", refresh_token: "R2", expires_in: 1000 }), { status: 200 });
        },
      });
      const held = await acquireRefreshLock(directory, noPause);
      const provider = new OAuthTokenProvider({
        store,
        oauth,
        marginMs: 1000,
        lockDirectory: directory,
        lockOptions: {
          pause: async (attempt) => {
            if (attempt === 0) await new FileCredentialStore(path).write({ danacoOauth: { accessToken: "A-sibling", refreshToken: "R3", expiresAt: Date.now() + 3_600_000, scopes: ["user:inference"] } });
            if (attempt === 1 && held.acquired) await held.release();
          },
        },
      });
      expect(await provider.getToken()).toBe("A-sibling");
      expect(requests).toBe(0);
    });
  });

  test("with the lock free the provider refreshes once and saves the new token", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "credentials.json");
      const store = new FileCredentialStore(path);
      await store.write({ danacoOauth: { accessToken: "A0", refreshToken: "R1", expiresAt: 1, scopes: ["user:inference"] } });
      let requests = 0;
      const oauth = new OAuthClient({
        tokenUrl: "https://login.example.test/token",
        revokeUrl: "https://login.example.test/revoke",
        clientId: "c",
        scopes: [],
        timeoutMs: 1000,
        revokeTimeoutMs: 500,
        fetch: async () => {
          requests += 1;
          return new Response(JSON.stringify({ access_token: "A1", refresh_token: "R2", expires_in: 1000 }), { status: 200 });
        },
      });
      const provider = new OAuthTokenProvider({ store, oauth, marginMs: 1000, lockDirectory: directory, lockOptions: noPause });
      const [first, second] = await Promise.all([provider.getToken(), provider.getToken()]);
      expect([first, second]).toEqual(["A1", "A1"]);
      expect(requests).toBe(1);
      expect((await new FileCredentialStore(path).read())?.danacoOauth?.refreshToken).toBe("R2");
      expect(existsSync(join(directory, LOCK_NAME))).toBe(false);
    });
  });
});
