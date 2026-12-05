// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/prompts.test.ts
// Responsibility:   Testy zdolności promptów MCP: paginacja wykazu, pobranie promptu z argumentami, normalizacja bloków treści, powiadomienie o zmianie oraz mapowanie promptów na polecenia „/” (PromptCommand).
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, it } from "bun:test";
import { ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { McpCallOptions, McpClient, TransportError } from "@danaco-code-cli/engine/programs/transport-types.ts";
import { getPrompt, listAllPrompts, listPrompts, onPromptsListChanged, promptCommands } from "@danaco-code-cli/engine/programs/prompts.ts";

type Responder = (method: string, params: unknown) => Result<unknown, TransportError> | Promise<Result<unknown, TransportError>>;

function fakeClient(responder: Responder): {
  client: McpClient;
  calls: { method: string; params: unknown }[];
  emit(method: string, params: unknown): void;
} {
  const notificationHandlers = new Map<string, (params: unknown) => void>();
  const calls: { method: string; params: unknown }[] = [];
  const client: McpClient = {
    serverName: "fake",
    capabilities: {},
    initialize: async () => ok({ protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fake", version: "1" } }),
    request: async (method: string, params?: unknown, _options?: McpCallOptions) => {
      calls.push({ method, params });
      return responder(method, params);
    },
    notify: () => {},
    onNotification: (method, handler) => {
      notificationHandlers.set(method, handler);
      return () => notificationHandlers.delete(method);
    },
    handleServerRequest: () => () => {},
    closed: false,
    close: () => {},
    diagnostics: () => "fake",
  };
  return { client, calls, emit: (method, params) => notificationHandlers.get(method)?.(params) };
}

describe("prompts list/get", () => {
  it("normalizes prompts and arguments, dropping invalid entries", async () => {
    const { client } = fakeClient(() => ok({ prompts: [{ name: "greet", description: "d", arguments: [{ name: "who", required: true }, { bad: 1 }] }, { noName: true }] }));
    const result = await listPrompts(client);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.prompts).toHaveLength(1);
    expect(result.value.prompts[0]?.arguments).toHaveLength(1);
    expect(result.value.prompts[0]?.arguments?.[0]?.required).toBe(true);
  });

  it("reports a protocol error when prompts is not an array", async () => {
    const { client } = fakeClient(() => ok({ prompts: 5 }));
    const result = await listPrompts(client);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("protocol");
  });

  it("paginates across pages", async () => {
    const { client } = fakeClient((_method, params) => {
      const cursor = (params as { cursor?: string }).cursor;
      if (cursor === undefined) return ok({ prompts: [{ name: "a" }], nextCursor: "n" });
      return ok({ prompts: [{ name: "b" }] });
    });
    const result = await listAllPrompts(client);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((prompt) => prompt.name)).toEqual(["a", "b"]);
  });

  it("sends arguments and normalizes message content blocks", async () => {
    const { client, calls } = fakeClient(() =>
      ok({
        description: "greeting",
        messages: [
          { role: "user", content: { type: "text", text: "hello" } },
          { role: "assistant", content: { type: "image", data: "AAA", mimeType: "image/png" } },
          { role: "assistant", content: { type: "weird" } },
          { role: "system", content: { type: "text", text: "ignored" } },
        ],
      }),
    );
    const result = await getPrompt(client, "greet", { who: "world" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(calls[0]?.params).toEqual({ name: "greet", arguments: { who: "world" } });
    expect(result.value.messages).toHaveLength(3);
    expect(result.value.messages[1]?.content.type).toBe("image");
    expect(result.value.messages[2]?.content).toEqual({ type: "text", text: "[weird]" });
  });

  it("preserves audio content and resource links", async () => {
    const { client } = fakeClient(() =>
      ok({
        messages: [
          { role: "user", content: { type: "audio", data: "QQ", mimeType: "audio/mp3" } },
          { role: "assistant", content: { type: "resource_link", uri: "file:///r", name: "R" } },
        ],
      }),
    );
    const result = await getPrompt(client, "p");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.messages[0]?.content.type).toBe("audio");
    expect(result.value.messages[1]?.content).toEqual({ type: "resource_link", uri: "file:///r", name: "R" });
  });

  it("stops a non-terminating prompt pagination", async () => {
    const { client } = fakeClient(() => ok({ prompts: [{ name: "a" }], nextCursor: "loop" }));
    const result = await listAllPrompts(client);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("protocol");
  });

  it("omits the arguments field when no arguments are given", async () => {
    const { client, calls } = fakeClient(() => ok({ messages: [] }));
    await getPrompt(client, "greet");
    expect(calls[0]?.params).toEqual({ name: "greet" });
  });

  it("reports a protocol error when messages is missing", async () => {
    const { client } = fakeClient(() => ok({ description: "x" }));
    const result = await getPrompt(client, "greet");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("protocol");
  });

  it("delivers and unsubscribes prompts list-changed notifications", () => {
    const { client, emit } = fakeClient(() => ok({ prompts: [] }));
    let hits = 0;
    const off = onPromptsListChanged(client, () => { hits += 1; });
    emit("notifications/prompts/list_changed", {});
    off();
    emit("notifications/prompts/list_changed", {});
    expect(hits).toBe(1);
  });
});

describe("prompt commands", () => {
  it("maps prompts to slash commands with argument hints", async () => {
    const { client, calls } = fakeClient(() => ok({ messages: [{ role: "user", content: { type: "text", text: "ok" } }] }));
    const commands = promptCommands(
      "srv",
      [{ name: "deploy", description: "Deploy it", arguments: [{ name: "env", required: true }, { name: "note" }] }],
      client,
    );
    expect(commands[0]?.name).toBe("mcp__srv__deploy");
    expect(commands[0]?.argumentHint).toBe("<env> [note]");
    const run = await commands[0]?.run({ env: "prod" });
    expect(run?.ok).toBe(true);
    expect(calls[0]?.params).toEqual({ name: "deploy", arguments: { env: "prod" } });
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
