// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/api/integration.test.ts
// Responsibility:   Testy integracyjne logowania użytkownika Danaco i żądania modelu przeciw tymczasowej lokalnej usłudze zgodnej z umową interfejsu danaco-code: logowanie urządzenia poleceniem, żądanie modelu na adres /v1/messages z tokenem użytkownika (zwykłe i strumieniowe), odnowienie tokenu przed wygaśnięciem i po odrzuceniu, stan „do dokończenia” oraz polecenia wiersza uruchomione jako osobny proces.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiSession } from "@danaco-code-cli/engine/api/session.ts";
import { runLogin } from "@danaco-code-cli/engine/auth/login-command.ts";
import { createClient } from "@danaco-code-cli/sdk/client.ts";
import { readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";
import { startDanacoCodeApi } from "../../../../tests/support/danaco-code-api.ts";
import type { DanacoCodeApi } from "../../../../tests/support/danaco-code-api.ts";
import { memoryTokenStore } from "../../../../tests/support/memory-store.ts";

const root = mkdtempSync(join(tmpdir(), "danaco-api-integration-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let api: DanacoCodeApi | undefined;
afterEach(() => api?.stop());

async function logIn(env: Record<string, string>, store: ReturnType<typeof memoryTokenStore>, now = 1_000_000): Promise<void> {
  const code = await runLogin(["--no-browser"], { env, out: () => undefined, err: () => undefined, store, sleep: async () => undefined, now: () => now });
  expect(code).toBe(0);
}

async function clientFor(env: Record<string, string>, store: ReturnType<typeof memoryTokenStore>, now: () => number) {
  const session = await createApiSession({ env, credentialDeps: { store, now } });
  const client = await createClient({ keys: readSectorKeys(env), auth: { kind: "accounts", source: session.authSource, url: session.url }, fetch: session.fetch });
  return { session, client };
}

const REQUEST = { model: "danaco-test", max_tokens: 16, messages: [{ role: "user" as const, content: "hej" }] };

test("after the device login the model request goes to /v1/messages with the user token", async () => {
  api = startDanacoCodeApi();
  const env = { DANACO_CODE_CLI_CODE_API_URL: api.url };
  const store = memoryTokenStore();
  await logIn(env, store);
  const { client } = await clientFor(env, store, () => 1_000_000);
  const message = await client.messages.create(REQUEST);
  expect(message.content[0]).toMatchObject({ type: "text", text: "odpowiedź usługi" });
  const sent = api.requests.filter((request) => request.path === "/v1/messages");
  expect(sent).toHaveLength(1);
  expect(sent[0]?.authorization).toBe("Bearer acc-1");
  expect(sent[0]?.body["model"]).toBe("danaco-test");
});

test("the streaming request carries the same token and yields the streamed text", async () => {
  api = startDanacoCodeApi();
  const env = { DANACO_CODE_CLI_CODE_API_URL: api.url };
  const store = memoryTokenStore();
  await logIn(env, store);
  const { client } = await clientFor(env, store, () => 1_000_000);
  const stream = client.messages.stream(REQUEST);
  const text: string[] = [];
  for await (const event of stream) {
    if (event.event.type === "content_block_delta" && event.event.delta.type === "text_delta") text.push(event.event.delta.text);
  }
  expect(text.join("")).toBe("odpowiedź usługi");
  expect(api.requests.find((request) => request.path === "/v1/messages")?.authorization).toBe("Bearer acc-1");
});

test("the token is refreshed before it expires and the request uses the new token", async () => {
  api = startDanacoCodeApi({ expiresIn: 600 });
  const env = { DANACO_CODE_CLI_CODE_API_URL: api.url };
  const store = memoryTokenStore();
  await logIn(env, store, 1_000_000);
  const { client } = await clientFor(env, store, () => 1_000_000 + 400_000);
  await client.messages.create(REQUEST);
  expect(api.requests.map((request) => request.path).filter((path) => path !== "/v1/auth/device" && path !== "/v1/auth/token" && path !== "/v1/auth/me")).toEqual(["/v1/auth/refresh", "/v1/messages"]);
  expect(api.requests.at(-1)?.authorization).toBe("Bearer acc-2");
  expect(store.current().login?.accessToken).toBe("acc-2");
});

test("a token revoked on the interface side is refreshed once and the request is repeated", async () => {
  api = startDanacoCodeApi();
  const env = { DANACO_CODE_CLI_CODE_API_URL: api.url };
  const store = memoryTokenStore();
  await logIn(env, store);
  const { client } = await clientFor(env, store, () => 1_000_000);
  api.validTokens.delete("acc-1");
  await client.messages.create(REQUEST);
  const sent = api.requests.filter((request) => request.path === "/v1/messages").map((request) => request.authorization);
  expect(sent).toEqual(["Bearer acc-1", "Bearer acc-2"]);
});

test("an access key works as the bearer token with no login at all", async () => {
  api = startDanacoCodeApi();
  api.validTokens.add("dak_klucz");
  const env = { DANACO_CODE_CLI_CODE_API_URL: api.url, DANACO_CODE_CLI_ACCESS_KEY: "dak_klucz" };
  const { client } = await clientFor(env, memoryTokenStore(), () => 1_000_000);
  await client.messages.create(REQUEST);
  expect(api.requests.find((request) => request.path === "/v1/messages")?.authorization).toBe("Bearer dak_klucz");
  expect(api.requests.some((request) => request.path.startsWith("/v1/auth/"))).toBe(false);
});

test("without the interface address the session reports the pending state", async () => {
  await expect(createApiSession({ env: {}, credentialDeps: { store: memoryTokenStore() } })).rejects.toThrow("brak adresu interfejsu danaco-code (do dokończenia)");
  const pending = await createApiSession({ env: {}, allowPending: true, credentialDeps: { store: memoryTokenStore() } });
  await expect(pending.fetch("https://api-url-pending.invalid/v1/messages", {})).rejects.toThrow("do dokończenia");
});

test("without a login the session refuses to start and a login made later is picked up", async () => {
  api = startDanacoCodeApi();
  const env = { DANACO_CODE_CLI_CODE_API_URL: api.url };
  const store = memoryTokenStore();
  await expect(createApiSession({ env, credentialDeps: { store } })).rejects.toThrow("danaco-code login");
  const waiting = await createApiSession({ env, allowPending: true, credentialDeps: { store, now: () => 1_000_000 } });
  expect(await waiting.credential()).toBeNull();
  await expect(waiting.authSource.path()).rejects.toThrow("Nie zalogowano");
  await logIn(env, store);
  expect(await waiting.authSource.path()).toEqual({ kind: "danacoUser", token: "acc-1" });
});

test("the login, status and logout commands work as a separate process with the configuration directory override", async () => {
  api = startDanacoCodeApi();
  const dir = join(root, "process-config");
  const entry = join(import.meta.dir, "..", "..", "..", "..", "apps", "cli", "src", "cli.ts");
  const env = { PATH: process.env["PATH"] ?? "", HOME: root, DANACO_CODE_CLI_CODE_API_URL: api.url, DANACO_CODE_CLI_CODE_CONFIG_DIR: dir, DANACO_CODE_CLI_CRYPTO_KEYCHAIN_BACKEND: "file" };
  const run = async (...args: string[]) => {
    const child = Bun.spawn([process.execPath, entry, ...args], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    return { code, text: stdout + stderr };
  };
  const status = await run("status");
  expect(status.code).toBe(1);
  expect(status.text).toContain("Nie zalogowano");
  const login = await run("login", "--no-browser");
  expect(login.code).toBe(0);
  expect(login.text).toContain("Wpisz kod: ABCD-EFGH");
  expect(login.text).not.toContain("acc-1");
  const again = await run("status");
  expect(again.code).toBe(0);
  expect(again.text).toContain("uzytkownik@example.test");
  const out = await run("logout");
  expect(out.code).toBe(0);
  expect((await run("status")).code).toBe(1);
}, 30_000);

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
