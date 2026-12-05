// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/oauth-callback.test.ts
// Responsibility:   Testy portu wywołania zwrotnego OAuth opartego na serwerze HTTP: kod autoryzacji, niezgodny stan, błąd serwera autoryzacji, brak kodu, limit czasu, przerwanie oraz zajęty port.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { nodeCallbackPort } from "@danaco-code-cli/engine/programs/oauth-callback.ts";
import type { CallbackSession } from "@danaco-code-cli/engine/programs/oauth.ts";

const HOST = "127.0.0.1";

async function open(timeoutMs = 5000): Promise<CallbackSession> {
  const listened = await nodeCallbackPort({ host: HOST, timeoutMs }).listen(0);
  if (!listened.ok) throw new Error(listened.error.message);
  return listened.value;
}

describe("nodeCallbackPort", () => {
  test("returns the authorization code when the state matches", async () => {
    const session = await open();
    try {
      const waiting = session.waitForCode("st");
      const page = await fetch(`${session.redirectUri}?code=abc&state=st`);
      expect(page.status).toBe(200);
      expect(await waiting).toEqual({ ok: true, value: "abc" });
    } finally {
      session.close();
    }
  });

  test("rejects a mismatched state, an error response and a missing code", async () => {
    const cases: [string, string][] = [
      ["?code=abc&state=other", "state_mismatch"],
      ["?error=access_denied&state=st", "unauthorized"],
      ["?state=st", "protocol"],
    ];
    for (const [query, code] of cases) {
      const session = await open();
      try {
        const waiting = session.waitForCode("st");
        expect((await fetch(`${session.redirectUri}${query}`)).status).toBe(400);
        const result = await waiting;
        expect(String(!result.ok && result.error.code)).toBe(code);
      } finally {
        session.close();
      }
    }
  });

  test("answers 404 for other paths and 409 before a login is awaited", async () => {
    const session = await open();
    try {
      const base = session.redirectUri.replace(/\/callback$/, "");
      expect((await fetch(`${base}/other`)).status).toBe(404);
      expect((await fetch(`${session.redirectUri}?code=a&state=s`)).status).toBe(409);
    } finally {
      session.close();
    }
  });

  test("times out and honours the abort signal", async () => {
    const quick = await open(20);
    try {
      const result = await quick.waitForCode("st");
      expect(!result.ok && result.error.message).toContain("timed out");
    } finally {
      quick.close();
    }
    const session = await open();
    try {
      const controller = new AbortController();
      const waiting = session.waitForCode("st", controller.signal);
      controller.abort();
      const result = await waiting;
      expect(!result.ok && result.error.message).toContain("aborted");
    } finally {
      session.close();
    }
  });

  test("reports an error when the port is already taken", async () => {
    const first = await open();
    try {
      const port = Number(new URL(first.redirectUri).port);
      const second = await nodeCallbackPort({ host: HOST, timeoutMs: 100 }).listen(port);
      expect(!second.ok && second.error.code).toBe("network");
    } finally {
      first.close();
    }
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
