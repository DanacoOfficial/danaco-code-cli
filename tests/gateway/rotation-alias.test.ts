// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy aliasu modelu i nagłówków na wyjściu do dostawcy: tłumaczenie nazwy tylko w żądaniu
// upstreamu, niezmiennik bajtowy treści, filtr nagłówków żądania i odpowiedzi.

import { describe, expect, test } from "bun:test";
import { StaticTokenProvider } from "../../src/auth/token-provider.ts";
import {
  AccountPool,
  AccountRegistry,
  MemoryStateStore,
  createRotatingFetch,
  rewriteModelInPlace,
} from "../../src/gateway/local/index.ts";

const CLIENT = "client-";
const UPSTREAM = "provider-";
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

async function setup() {
  let registry: AccountRegistry | undefined;
  const pool = new AccountPool({ accounts: () => registry?.usableNames() ?? [] });
  registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: () => undefined, pool });
  await registry.add({ name: "account-1", kind: "token" }, { kind: "token", provider: new StaticTokenProvider("token-1", "token") });
  return { registry, pool };
}

describe("model alias rewriting in the request body", () => {
  test("only the top-level model value changes and every other byte stays identical", () => {
    const text = '{ "messages":[{"role":"user","content":"{\\"model\\":\\"client-x\\"}"}],\n  "model" :  "client-alpha" ,"tools":[{"model":"client-y"}] }';
    const result = decode(rewriteModelInPlace(encode(text), CLIENT, UPSTREAM));
    expect(result).toBe(text.replace('"client-alpha"', '"provider-alpha"'));
  });

  test("a body without a client prefix or without a model field is returned as the same object", () => {
    const plain = encode('{"model":"other-alpha"}');
    const missing = encode('{"max_tokens":1}');
    const invalid = encode("{not json");
    expect(rewriteModelInPlace(plain, CLIENT, UPSTREAM)).toBe(plain);
    expect(rewriteModelInPlace(missing, CLIENT, UPSTREAM)).toBe(missing);
    expect(rewriteModelInPlace(invalid, CLIENT, UPSTREAM)).toBe(invalid);
  });

  test("an empty client prefix never rewrites the body", () => {
    const body = encode('{"model":"client-alpha"}');
    expect(rewriteModelInPlace(body, "", UPSTREAM)).toBe(body);
  });
});

describe("alias and header filtering on the way to the provider", () => {
  test("the provider receives the provider model name and the client sees only the client name", async () => {
    const { registry, pool } = await setup();
    let seenBody = "";
    const rotating = createRotatingFetch({
      registry,
      pool,
      group: "g",
      events: () => undefined,
      modelAlias: { clientPrefix: CLIENT, upstreamPrefix: UPSTREAM },
      fetch: async (_url, init) => {
        seenBody = decode(init.body as Uint8Array);
        const stream = 'data: {"type":"message_start","message":{"id":"provider-id1","model":"provider-alpha"}}\n\ndata: {"type":"ping"}\n\n';
        return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
      },
    });
    const response = await rotating("https://api.example.test/v1/messages", { method: "POST", body: '{"model":"client-alpha","max_tokens":1}' });
    expect(seenBody).toBe('{"model":"provider-alpha","max_tokens":1}');
    const received = await response.text();
    expect(received).toContain('"model":"client-alpha"');
    expect(received).toContain('"id":"client-id1"');
    expect(received).not.toContain(UPSTREAM);
  });

  test("a model name split across stream chunks is still translated back for the client", async () => {
    const { registry, pool } = await setup();
    const line = 'data: {"message":{"model":"provider-alpha"}}\n\n';
    const rotating = createRotatingFetch({
      registry,
      pool,
      group: "g",
      events: () => undefined,
      modelAlias: { clientPrefix: CLIENT, upstreamPrefix: UPSTREAM },
      fetch: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encode(line.slice(0, 30)));
              controller.enqueue(encode(line.slice(30)));
              controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
    });
    const response = await rotating("https://api.example.test/v1/messages", { method: "POST", body: '{"model":"client-alpha"}' });
    expect(await response.text()).toBe(line.replace(UPSTREAM, CLIENT));
  });

  test("internal, connection and client authentication headers never reach the provider", async () => {
    const { registry, pool } = await setup();
    let seen = new Headers();
    const rotating = createRotatingFetch({
      registry,
      pool,
      group: "g",
      events: () => undefined,
      requestHeaders: { stripPrefixes: ["x-internal-"], removed: ["x-service-name"] },
      fetch: async (_url, init) => {
        seen = new Headers(init.headers);
        return new Response("{}", { status: 200 });
      },
    });
    await rotating("https://api.example.test/v1/messages", {
      method: "POST",
      body: "{}",
      headers: {
        "x-internal-app": "cli",
        "x-service-name": "svc",
        "x-api-key": "client-key",
        authorization: "Bearer client-token",
        connection: "keep-alive",
        "anthropic-beta": "beta-a",
        "anthropic-version": "2023-06-01",
      },
    });
    expect(seen.get("authorization")).toBe("Bearer token-1");
    expect(seen.has("x-api-key")).toBe(false);
    expect(seen.has("x-internal-app")).toBe(false);
    expect(seen.has("x-service-name")).toBe(false);
    expect(seen.has("connection")).toBe(false);
    expect(seen.get("anthropic-beta")).toBe("beta-a");
    expect(seen.get("anthropic-version")).toBe("2023-06-01");
  });

  test("response headers outside the allow list and organization headers are dropped", async () => {
    const { registry, pool } = await setup();
    const rotating = createRotatingFetch({
      registry,
      pool,
      group: "g",
      events: () => undefined,
      responseHeadersAllowed: ["content-type", "anthropic-ratelimit-unified-*"],
      fetch: async () =>
        new Response("{}", {
          status: 200,
          headers: {
            "content-type": "application/json",
            "anthropic-ratelimit-unified-5h-utilization": "0.1",
            "anthropic-organization-id": "org-secret",
            "set-cookie": "a=b",
            "x-other": "1",
          },
        }),
    });
    const response = await rotating("https://api.example.test/v1/messages", { method: "POST", body: "{}" });
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("anthropic-ratelimit-unified-5h-utilization")).toBe("0.1");
    expect(response.headers.has("anthropic-organization-id")).toBe(false);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(response.headers.has("x-other")).toBe(false);
  });

  test("a rejected account with a replace status code is blocked without an end date and is not probed again", async () => {
    const { registry, pool } = await setup();
    let calls = 0;
    const rotating = createRotatingFetch({
      registry,
      pool,
      group: "g",
      events: () => undefined,
      sleep: async () => undefined,
      rotationMaxSeconds: 1,
      fetch: async () => {
        calls += 1;
        return new Response('{"type":"error","error":{"type":"authentication_error","message":"bad"}}', { status: 403 });
      },
    });
    const response = await rotating("https://api.example.test/v1/messages", { method: "POST", body: '{"model":"client-alpha"}' });
    expect(response.status).toBe(503);
    expect(calls).toBe(1);
    expect(pool.excluded("account-1", "client-alpha")).toBe(true);
  });
});
