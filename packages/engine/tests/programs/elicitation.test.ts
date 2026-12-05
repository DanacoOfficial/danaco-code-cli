// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/elicitation.test.ts
// Responsibility:   Testy elicitation MCP: walidacja parametrów, przejście przez zgodę operatora, normalizacja odpowiedzi i odporność na awarię kanału oraz na przerwanie; serwer nie uzyskuje dostępu do użytkownika bez zgody.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, it } from "bun:test";
import { ok } from "@danaco-code-cli/shared/index.ts";
import type { McpClient, ServerRequestHandler } from "@danaco-code-cli/engine/programs/transport-types.ts";
import type { ElicitRequestParams, ElicitResult, ServerRequestConsent } from "@danaco-code-cli/engine/programs/mcp-types.ts";
import { elicitationHandler, registerElicitation } from "@danaco-code-cli/engine/programs/elicitation.ts";
import type { ElicitationPort } from "@danaco-code-cli/engine/programs/elicitation.ts";

function consentSpy(answer: boolean): { consent: ServerRequestConsent; calls: { kind: string; server: string; summary: string }[] } {
  const calls: { kind: string; server: string; summary: string }[] = [];
  return {
    consent: {
      confirm: async (kind, server, summary) => {
        calls.push({ kind, server, summary });
        return answer;
      },
    },
    calls,
  };
}

function port(impl: (params: ElicitRequestParams) => ElicitResult | Promise<ElicitResult>): ElicitationPort {
  return { request: async (params) => impl(params) };
}

const validParams: ElicitRequestParams = { message: "Give me your name", requestedSchema: { type: "object" } };

async function call(handler: ServerRequestHandler, params: unknown, signal?: AbortSignal): Promise<{ ok: boolean; value?: unknown; code?: number }> {
  const result = await handler(params, signal ?? new AbortController().signal);
  return result.ok ? { ok: true, value: result.value } : { ok: false, code: result.error.code };
}

describe("elicitation handler", () => {
  it("rejects malformed params with JSON-RPC invalid params", async () => {
    const spy = consentSpy(true);
    const handler = elicitationHandler({ serverName: "srv", consent: spy.consent, port: port(() => ({ action: "accept" })) });
    const outcome = await call(handler, { message: 5 });
    expect(outcome.ok).toBe(false);
    expect(outcome.code).toBe(-32602);
    expect(spy.calls).toHaveLength(0);
  });

  it("returns decline when consent is refused and never calls the port", async () => {
    const spy = consentSpy(false);
    let portCalled = false;
    const handler = elicitationHandler({
      serverName: "srv",
      consent: spy.consent,
      port: port(() => { portCalled = true; return { action: "accept" }; }),
    });
    const outcome = await call(handler, validParams);
    expect(outcome.value).toEqual({ action: "decline" });
    expect(portCalled).toBe(false);
    expect(spy.calls[0]?.kind).toBe("elicitation");
    expect(spy.calls[0]?.server).toBe("srv");
  });

  it("cancels without consent when the signal is already aborted", async () => {
    const spy = consentSpy(true);
    const controller = new AbortController();
    controller.abort();
    const handler = elicitationHandler({ serverName: "srv", consent: spy.consent, port: port(() => ({ action: "accept" })) });
    const outcome = await call(handler, validParams, controller.signal);
    expect(outcome.value).toEqual({ action: "cancel" });
    expect(spy.calls).toHaveLength(0);
  });

  it("returns the accepted content when consent passes", async () => {
    const spy = consentSpy(true);
    const handler = elicitationHandler({
      serverName: "srv",
      consent: spy.consent,
      port: port(() => ({ action: "accept", content: { name: "Ada" } })),
    });
    const outcome = await call(handler, validParams);
    expect(outcome.value).toEqual({ action: "accept", content: { name: "Ada" } });
  });

  it("normalizes an out-of-range action to cancel", async () => {
    const spy = consentSpy(true);
    const handler = elicitationHandler({
      serverName: "srv",
      consent: spy.consent,
      port: port(() => ({ action: "bogus" as unknown as ElicitResult["action"] })),
    });
    const outcome = await call(handler, validParams);
    expect(outcome.value).toEqual({ action: "cancel" });
  });

  it("cancels when the port throws", async () => {
    const spy = consentSpy(true);
    const handler = elicitationHandler({
      serverName: "srv",
      consent: spy.consent,
      port: { request: async () => { throw new Error("ui down"); } },
    });
    const outcome = await call(handler, validParams);
    expect(outcome.value).toEqual({ action: "cancel" });
  });

  it("truncates a long message in the consent summary", async () => {
    const spy = consentSpy(false);
    const handler = elicitationHandler({ serverName: "srv", consent: spy.consent, port: port(() => ({ action: "decline" })) });
    await call(handler, { message: "x".repeat(500), requestedSchema: {} });
    expect(spy.calls[0]?.summary.endsWith("…")).toBe(true);
    expect(spy.calls[0]?.summary.length).toBeLessThan(500);
  });

  it("registers the handler on the client", () => {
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
    registerElicitation(client, { serverName: "srv", consent: consentSpy(true).consent, port: port(() => ({ action: "cancel" })) });
    expect(registered).toEqual(["elicitation/create"]);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
