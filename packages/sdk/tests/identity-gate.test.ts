// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/tests/identity-gate.test.ts
// Responsibility:   Moduł identity-gate.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";
import { Messages } from "@danaco-code-cli/sdk/messages.ts";
import { Transport } from "@danaco-code-cli/sdk/transport.ts";
import type { AuthSource } from "@danaco-code-cli/sdk/transport.ts";
import {
  IDENTITY_AGENT_SDK,
  IDENTITY_CLI,
  IDENTITY_CLI_IN_SDK,
  ensureSanctionedIdentity,
  hasSanctionedIdentity,
} from "@danaco-code-cli/sdk/auth-contract.ts";
import type { AuthPathKind } from "@danaco-code-cli/sdk/auth-contract.ts";
import type { TextBlockParam } from "@danaco-code-cli/sdk/types.ts";

const OK = '{"id":"m1","type":"message","role":"assistant","model":"danaco-haiku-4-5","content":[],"stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1,"cache_creation_input_tokens":null,"cache_read_input_tokens":null}}';

function harness(env: Record<string, string>, pathKind: AuthPathKind, gateEnabled = true) {
  const keys = readSectorKeys(env);
  const auth: AuthSource =
    pathKind === "subscription"
      ? { usesTokenCache: false, path: async () => ({ kind: "token", token: "T" }), invalidate() {} }
      : { usesTokenCache: false, path: async () => ({ kind: "apiKey", apiKey: "K" }), invalidate() {} };
  const calls: Array<{ body: Record<string, unknown>; headers: Record<string, string> }> = [];
  const fetchFunction = async (_url: string, init: RequestInit): Promise<Response> => {
    calls.push({ body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
    return new Response(OK, { headers: { "content-type": "application/json" } });
  };
  const messages = new Messages(new Transport({ baseUrl: "https://api.danaco.test", keys, auth, fetch: fetchFunction }), keys, undefined, { pathKind, identityGateEnabled: gateEnabled && keys.identityGateEnabled });
  return { messages, calls };
}

const base = { model: "danaco-haiku-4-5", max_tokens: 16, messages: [{ role: "user" as const, content: "hi" }] };

test("The first system block equals the default literal byte for byte on the subscription path when system is a string", async () => {
  const { messages, calls } = harness({}, "subscription");
  await messages.create({ ...base, system: "ENGINE PROMPT" });
  expect(calls[0]?.body.system).toEqual([
    { type: "text", text: IDENTITY_AGENT_SDK },
    { type: "text", text: "ENGINE PROMPT" },
  ]);
});

test("A missing system value yields a single literal block on the subscription path", async () => {
  const { messages, calls } = harness({}, "subscription");
  await messages.create(base);
  expect(calls[0]?.body.system).toEqual([{ type: "text", text: IDENTITY_AGENT_SDK }]);
});

test("The literal is not duplicated when the first block already is a sanctioned literal", async () => {
  const { messages, calls } = harness({}, "subscription");
  const system: TextBlockParam[] = [
    { type: "text", text: IDENTITY_CLI },
    { type: "text", text: "ENGINE PROMPT", cache_control: { type: "ephemeral" } },
  ];
  await messages.create({ ...base, system });
  expect(calls[0]?.body.system).toEqual(system);
});

test("The literal is selected from the IDENTITY_LITERAL setting and falls back to agent-sdk for unknown values", async () => {
  const cliInSdk = harness({ DANACO_CODE_CLI_SDK_IDENTITY_LITERAL: "cli-in-sdk" }, "subscription");
  await cliInSdk.messages.create(base);
  expect((cliInSdk.calls[0]?.body.system as TextBlockParam[])[0]?.text).toBe(IDENTITY_CLI_IN_SDK);
  const unknown = harness({ DANACO_CODE_CLI_SDK_IDENTITY_LITERAL: "nonsense" }, "subscription");
  await unknown.messages.create(base);
  expect((unknown.calls[0]?.body.system as TextBlockParam[])[0]?.text).toBe(IDENTITY_AGENT_SDK);
  expect(readSectorKeys({ DANACO_CODE_CLI_SDK_IDENTITY_LITERAL: "constructor" }).identityLiteral).toBe(IDENTITY_AGENT_SDK);
  expect(readSectorKeys({ DANACO_CODE_CLI_SDK_IDENTITY_LITERAL: " CLI " }).identityLiteral).toBe(IDENTITY_CLI);
});

test("The platform path leaves system untouched and sends no literal", async () => {
  const { messages, calls } = harness({}, "platform");
  await messages.create({ ...base, system: "ENGINE PROMPT" });
  expect(calls[0]?.body.system).toBe("ENGINE PROMPT");
});

test("Disabling the identity gate leaves system untouched on the subscription path", async () => {
  const { messages, calls } = harness({ DANACO_CODE_CLI_SDK_IDENTITY_GATE_ENABLED: "false" }, "subscription");
  await messages.create({ ...base, system: "ENGINE PROMPT" });
  expect(calls[0]?.body.system).toBe("ENGINE PROMPT");
});

test("The caller input is never mutated and cache markers stay on the later blocks", () => {
  const system: TextBlockParam[] = [{ type: "text", text: "A", cache_control: { type: "ephemeral" } }];
  const snapshot = JSON.stringify(system);
  const result = ensureSanctionedIdentity(system, IDENTITY_AGENT_SDK);
  expect(JSON.stringify(system)).toBe(snapshot);
  expect(result).toEqual([{ type: "text", text: IDENTITY_AGENT_SDK }, { type: "text", text: "A", cache_control: { type: "ephemeral" } }]);
  expect(result[0]).not.toHaveProperty("cache_control");
});

test("Only an exact byte match of the first block counts as a sanctioned identity", () => {
  expect(hasSanctionedIdentity(IDENTITY_CLI)).toBe(true);
  expect(hasSanctionedIdentity([{ type: "text", text: IDENTITY_CLI_IN_SDK }])).toBe(true);
  expect(hasSanctionedIdentity([{ type: "text", text: IDENTITY_AGENT_SDK.slice(0, -1) }])).toBe(false);
  expect(hasSanctionedIdentity([{ type: "text", text: "x" }, { type: "text", text: IDENTITY_CLI }])).toBe(false);
  expect(hasSanctionedIdentity([])).toBe(false);
  expect(hasSanctionedIdentity(undefined)).toBe(false);
});

test("The legacy version requires the oauth beta on the subscription path and the platform path sends none", async () => {
  const subscription = harness({}, "subscription");
  await subscription.messages.create(base);
  expect(subscription.calls[0]?.headers["anthropic-version"]).toBe("2023-06-01");
  expect(subscription.calls[0]?.headers["anthropic-beta"]).toBe("oauth-2025-04-20");
  const platform = harness({}, "platform");
  await platform.messages.create(base);
  expect(platform.calls[0]?.headers["anthropic-beta"]).toBeUndefined();
  expect(platform.calls[0]?.headers["x-api-key"]).toBe("K");
});

test("The 2026-10-21 version makes the beta optional on the subscription path", async () => {
  const { messages, calls } = harness({ DANACO_CODE_CLI_SDK_API_VERSION: "2026-10-21" }, "subscription");
  await messages.create(base);
  expect(calls[0]?.headers["anthropic-version"]).toBe("2026-10-21");
  expect(calls[0]?.headers["anthropic-beta"]).toBeUndefined();
});

test("The 2026-10-21 version rejects temperature, top_p, top_k and thinking.budget_tokens with a literal validation error", async () => {
  const { messages, calls } = harness({ DANACO_CODE_CLI_SDK_API_VERSION: "2026-10-21" }, "subscription");
  const message = (field: string) => `${field}: this field is not supported with anthropic-version 2026-10-21`;
  await expect(messages.create({ ...base, temperature: 0.5 })).rejects.toThrow(message("temperature"));
  await expect(messages.create({ ...base, top_p: 0.9 })).rejects.toThrow(message("top_p"));
  await expect(messages.create({ ...base, top_k: 5 })).rejects.toThrow(message("top_k"));
  await expect(messages.create({ ...base, thinking: { type: "enabled", budget_tokens: 1024 } })).rejects.toThrow(message("thinking.budget_tokens"));
  expect(calls.length).toBe(0);
});

test("The 2026-10-21 version accepts adaptive thinking and omitted thinking on both paths", async () => {
  for (const pathKind of ["subscription", "platform"] as const) {
    const { messages, calls } = harness({ DANACO_CODE_CLI_SDK_API_VERSION: "2026-10-21" }, pathKind);
    await messages.create({ ...base, thinking: { type: "adaptive" } });
    await messages.create(base);
    expect(calls.length).toBe(2);
  }
});

test("The legacy version still accepts sampling fields", async () => {
  const { messages, calls } = harness({}, "subscription");
  await messages.create({ ...base, temperature: 0.5, top_p: 0.9, top_k: 5 });
  expect(calls[0]?.body.temperature).toBe(0.5);
});

test("A haiku request on the subscription path succeeds with the injected literal", async () => {
  const { messages, calls } = harness({}, "subscription");
  const message = await messages.create({ ...base, model: "danaco-haiku-4-5", system: "P" });
  expect(message.model_upstream).toBe("claude-haiku-4-5");
  expect((calls[0]?.body.system as TextBlockParam[])[0]?.text).toBe(IDENTITY_AGENT_SDK);
});

test("The stream request body carries the literal as the first system block on the subscription path", async () => {
  const keys = readSectorKeys({});
  const auth: AuthSource = { usesTokenCache: false, path: async () => ({ kind: "token", token: "T" }), invalidate() {} };
  const bodies: string[] = [];
  const fetchFunction = async (_url: string, init: RequestInit): Promise<Response> => {
    bodies.push(String(init.body));
    const start = '{"type":"message_start","message":{"id":"m1","type":"message","role":"assistant","model":"danaco-haiku-4-5","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1,"cache_creation_input_tokens":null,"cache_read_input_tokens":null}}}';
    return new Response(`event: message_start\ndata: ${start}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n`, { headers: { "content-type": "text/event-stream" } });
  };
  const messages = new Messages(new Transport({ baseUrl: "https://api.danaco.test", keys, auth, fetch: fetchFunction }), keys, undefined, { pathKind: "subscription", identityGateEnabled: true });
  for await (const _event of messages.stream({ ...base, system: "P" })) void _event;
  expect(JSON.parse(bodies[0] ?? "{}").system[0].text).toBe(IDENTITY_AGENT_SDK);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
