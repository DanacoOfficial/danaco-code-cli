// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/sampling.test.ts
// Responsibility:   Testy sampling MCP: walidacja parametrów, limit `maxTokens`, przejście przez zgodę operatora, zachowanie pól żądania i propagacja błędu modelu; serwer nie steruje modelem bez ograniczeń.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, it } from "bun:test";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { JsonRpcError, McpClient } from "@danaco-code-cli/engine/programs/transport-types.ts";
import type { CreateMessageParams, CreateMessageResult, ServerRequestConsent } from "@danaco-code-cli/engine/programs/mcp-types.ts";
import { registerSampling, samplingHandler, SAMPLING_MAX_TOKENS_CAP } from "@danaco-code-cli/engine/programs/sampling.ts";
import type { SamplingPort } from "@danaco-code-cli/engine/programs/sampling.ts";

function consentSpy(answer: boolean): { consent: ServerRequestConsent; calls: number } {
  const state = { consent: { confirm: async () => { state.calls += 1; return answer; } }, calls: 0 };
  return state;
}

function port(result: Result<CreateMessageResult, JsonRpcError>): { port: SamplingPort; last?: CreateMessageParams } {
  const box: { port: SamplingPort; last?: CreateMessageParams } = {
    port: { complete: async (params) => { box.last = params; return result; } },
  };
  return box;
}

const reply: CreateMessageResult = { role: "assistant", content: { type: "text", text: "done" }, model: "m" };
const base: Record<string, unknown> = { messages: [{ role: "user", content: { type: "text", text: "hi" } }], maxTokens: 50 };

describe("sampling handler", () => {
  it("rejects params without messages", async () => {
    const handler = samplingHandler({ serverName: "srv", consent: consentSpy(true).consent, port: port(ok(reply)).port });
    const result = await handler({ maxTokens: 10 }, new AbortController().signal);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe(-32602);
  });

  it("rejects params with a non-positive maxTokens", async () => {
    const handler = samplingHandler({ serverName: "srv", consent: consentSpy(true).consent, port: port(ok(reply)).port });
    const result = await handler({ messages: base["messages"], maxTokens: 0 }, new AbortController().signal);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(-32602);
  });

  it("returns a rejection error when consent is refused", async () => {
    const spy = consentSpy(false);
    const box = port(ok(reply));
    const handler = samplingHandler({ serverName: "srv", consent: spy.consent, port: box.port });
    const result = await handler(base, new AbortController().signal);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe(-32001);
    expect(box.last).toBeUndefined();
  });

  it("rejects when the signal is already aborted", async () => {
    const spy = consentSpy(true);
    const controller = new AbortController();
    controller.abort();
    const handler = samplingHandler({ serverName: "srv", consent: spy.consent, port: port(ok(reply)).port });
    const result = await handler(base, controller.signal);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(-32001);
    expect(spy.calls).toBe(0);
  });

  it("clamps maxTokens to the configured cap before calling the model", async () => {
    const box = port(ok(reply));
    const handler = samplingHandler({ serverName: "srv", consent: consentSpy(true).consent, port: box.port, maxTokensCap: 100 });
    const result = await handler({ messages: base["messages"], maxTokens: 999 }, new AbortController().signal);
    expect(result.ok).toBe(true);
    expect(box.last?.maxTokens).toBe(100);
  });

  it("keeps maxTokens below the cap unchanged and preserves optional fields", async () => {
    const box = port(ok(reply));
    const handler = samplingHandler({ serverName: "srv", consent: consentSpy(true).consent, port: box.port });
    const params = {
      messages: [{ role: "user", content: { type: "text", text: "hi" } }],
      maxTokens: 30,
      systemPrompt: "be terse",
      includeContext: "thisServer",
      temperature: 0.2,
      stopSequences: ["stop", 7],
      modelPreferences: { hints: [{ name: "fast" }, {}], costPriority: 0.5 },
      metadata: { tag: 1 },
    };
    const result = await handler(params, new AbortController().signal);
    expect(result.ok).toBe(true);
    expect(box.last?.maxTokens).toBe(30);
    expect(box.last?.systemPrompt).toBe("be terse");
    expect(box.last?.includeContext).toBe("thisServer");
    expect(box.last?.stopSequences).toEqual(["stop"]);
    expect(box.last?.modelPreferences?.hints?.[0]).toEqual({ name: "fast" });
    expect(box.last?.metadata).toEqual({ tag: 1 });
  });

  it("propagates an error returned by the model port", async () => {
    const box = port(err({ code: -32010, message: "model busy" }));
    const handler = samplingHandler({ serverName: "srv", consent: consentSpy(true).consent, port: box.port });
    const result = await handler(base, new AbortController().signal);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toBe("model busy");
  });

  it("exposes a default token cap and registers the handler", () => {
    expect(SAMPLING_MAX_TOKENS_CAP).toBeGreaterThan(0);
    const registered: string[] = [];
    const client = {
      serverName: "fake",
      capabilities: {},
      initialize: async () => ok({ protocolVersion: "x", capabilities: {}, serverInfo: { name: "f", version: "1" } }),
      request: async () => ok(undefined),
      notify: () => {},
      onNotification: () => () => {},
      handleServerRequest: (method: string) => { registered.push(method); return () => {}; },
      closed: false,
      close: () => {},
      diagnostics: () => "fake",
    } satisfies McpClient;
    registerSampling(client, { serverName: "srv", consent: consentSpy(true).consent, port: port(ok(reply)).port });
    expect(registered).toEqual(["sampling/createMessage"]);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
