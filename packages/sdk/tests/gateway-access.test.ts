// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/tests/gateway-access.test.ts
// Responsibility:   Testy odmów dostępu konta Danaco przez bramę: 401 (klucz nieznany lub unieważniony), 402 (wyczerpany limit z powodem) i 403 (konto zablokowane) dają jawny kod błędu i czytelny komunikat, nie są ponawiane oraz nie ujawniają klucza w komunikatach i dziennikach.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { createClient } from "@danaco-code-cli/sdk/client.ts";
import { ApiError, AuthenticationError } from "@danaco-code-cli/sdk/errors.ts";
import type { GatewayAccessError } from "@danaco-code-cli/sdk/gateway-access.ts";
import { GatewayKeyRejectedError, gatewayAccessError, isGatewayAccessError, isGatewayAccessStatus } from "@danaco-code-cli/sdk/gateway-access.ts";
import { readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";
import type { AuthSource } from "@danaco-code-cli/sdk/transport.ts";
import type { Logger } from "@danaco-code-cli/sdk/log.ts";

const KEY = "dak_SECRET-ACCESS-KEY-0123456789";

const keys = readSectorKeys({ DANACO_API_GATEWAY_URL: "https://gw.example.test", DANACO_CODE_CLI_SDK_LOG_LEVEL: "debug" });

function userAuth(): AuthSource & { invalidations: number } {
  const source = {
    invalidations: 0,
    usesTokenCache: false,
    async path() {
      return { kind: "danacoUser" as const, token: KEY };
    },
    invalidate() {
      source.invalidations += 1;
    },
  };
  return source;
}

function recordingLogger(): Logger & { lines: string[] } {
  const lines: string[] = [];
  const push = (level: string) => (message: string, ...rest: unknown[]) => {
    lines.push(`${level} ${message} ${rest.length ? JSON.stringify(rest[0]) : ""}`);
  };
  return { lines, error: push("error"), warn: push("warn"), info: push("info"), debug: push("debug") };
}

/** Klient z funkcją sieciową zawsze zwracającą wskazaną odmowę; liczy wywołania. */
async function deniedClient(status: number, body: unknown, extraHeaders: Record<string, string> = {}) {
  const calls: string[] = [];
  const logger = recordingLogger();
  const source = userAuth();
  const client = await createClient({
    keys,
    auth: { kind: "accounts", source, url: "https://gw.example.test" },
    logger,
    fetch: async (url) => {
      calls.push(url);
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...extraHeaders } });
    },
  });
  return { client, calls, logger, source };
}

const request = { model: "danaco-haiku-4-5", max_tokens: 8, messages: [{ role: "user" as const, content: "x" }] };

async function failure(promise: Promise<unknown>): Promise<GatewayAccessError> {
  try {
    await promise;
  } catch (error) {
    return error as GatewayAccessError;
  }
  throw new Error("the request was expected to fail");
}

describe("gateway access denials", () => {
  test("401 means an unknown or revoked key: explicit code, instruction, one attempt only", async () => {
    const { client, calls, source } = await deniedClient(401, { error: { type: "authentication_error", message: "bad key" } }, { "x-should-retry": "true" });
    const error = await failure(client.messages.create(request));
    expect(isGatewayAccessError(error)).toBe(true);
    expect(error).toBeInstanceOf(GatewayKeyRejectedError);
    expect(error).toBeInstanceOf(AuthenticationError);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe("GATEWAY_ACCESS_KEY_REJECTED");
    expect(error.status).toBe(401);
    expect(error.message).toContain("unknown or has been revoked");
    expect(error.message).toContain("danaco-code access-key set");
    expect(calls).toHaveLength(1);
    expect(source.invalidations).toBe(0);
  });

  test("402 means an exhausted purchased limit and carries the reason from the body", async () => {
    const { client, calls } = await deniedClient(402, { error: { type: "payment_required", message: "Limit of 100 requests used up." } }, { "x-should-retry": "true" });
    const error = await failure(client.messages.create(request));
    expect(error.code).toBe("GATEWAY_QUOTA_EXHAUSTED");
    expect(error.status).toBe(402);
    expect(error.reason).toBe("Limit of 100 requests used up.");
    expect(error.message).toBe("The purchased usage limit of the Danaco account is exhausted: Limit of 100 requests used up. Access returns after the limit is topped up; no new access key is needed.");
    expect(calls).toHaveLength(1);
  });

  test("403 means a blocked account and is not retried", async () => {
    const { client, calls } = await deniedClient(403, { reason: "Account blocked by the administrator" }, { "x-should-retry": "true" });
    const error = await failure(client.messages.create(request));
    expect(error.code).toBe("GATEWAY_ACCOUNT_BLOCKED");
    expect(error.status).toBe(403);
    expect(error.message).toContain("account is blocked: Account blocked by the administrator.");
    expect(calls).toHaveLength(1);
  });

  test("a missing or non-JSON body still gives a readable message", async () => {
    const { client: noBody } = await deniedClient(402, "");
    expect((await failure(noBody.messages.create(request))).message).toContain("is exhausted. Access returns");
    const { client: text } = await deniedClient(403, "plain text reason");
    expect((await failure(text.messages.create(request))).reason).toBe("plain text reason");
  });

  test("the streaming request maps the denial the same way without a retry loop", async () => {
    const { client, calls } = await deniedClient(402, { message: "Limit used up" });
    const error = await failure(client.messages.stream(request).finalMessage());
    expect(error.code).toBe("GATEWAY_QUOTA_EXHAUSTED");
    expect(calls).toHaveLength(1);
  });

  test("other statuses keep their ordinary handling and the status predicate is exact", () => {
    expect([401, 402, 403].every(isGatewayAccessStatus)).toBe(true);
    expect([400, 404, 429, 500].some(isGatewayAccessStatus)).toBe(false);
  });
});

describe("no key in messages and logs", () => {
  test("neither the error nor the debug log contain the access key, even when the gateway echoes it", async () => {
    const { client, logger } = await deniedClient(401, { message: `key ${KEY} is revoked` });
    const error = await failure(client.messages.create(request));
    expect(error.message).not.toContain(KEY);
    expect(JSON.stringify(error.toJSON())).not.toContain(KEY);
    expect(String(error.reason)).not.toContain(KEY);
    expect(error.reason).toContain("[redacted]");
    expect(logger.lines.join("\n")).not.toContain(KEY);
    expect(logger.lines.some((line) => line.includes("sending request"))).toBe(true);
  });

  test("a successful request does not log the key either", async () => {
    const logger = recordingLogger();
    const client = await createClient({
      keys,
      auth: { kind: "accounts", source: userAuth(), url: "https://gw.example.test" },
      logger,
      fetch: async () =>
        new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });
    await client.messages.create(request);
    expect(logger.lines.join("\n")).not.toContain(KEY);
  });

  test("gatewayAccessError builds the error directly from a status", () => {
    expect(gatewayAccessError(401, undefined, undefined).code).toBe("GATEWAY_ACCESS_KEY_REJECTED");
    expect(gatewayAccessError(403, "x".repeat(400), undefined).reason?.length).toBe(301);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
