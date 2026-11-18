// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { resolveAuth, authSourceName } from "../../src/auth/sources.ts";
import { createClient } from "../../src/sdk/client.ts";

const live = process.env.DANACO_LIVE_TEST === "1";

test.skipIf(!live)("a real non-streaming and a real streaming request pass through the gateway and return model text with token usage", async () => {
  const keys = readSectorKeys(process.env);
  const auth = resolveAuth(keys);
  expect(auth).not.toBeNull();
  const client = await createClient({ keys, auth: auth as NonNullable<typeof auth> });
  const params = { model: process.env.DANACO_LIVE_MODEL ?? "claude-haiku-4-5", max_tokens: 24, messages: [{ role: "user" as const, content: "Reply with exactly: OK" }] };
  const created = await client.messages.create(params);
  expect(created.content[0]?.type).toBe("text");
  expect(created.usage.output_tokens).toBeGreaterThan(0);
  const stream = client.messages.stream(params);
  const types: string[] = [];
  for await (const enveloped of stream) types.push(enveloped.event.type);
  const final = await stream.finalMessage();
  expect(types[0]).toBe("message_start");
  expect(types.at(-1)).toBe("message_stop");
  expect(final.usage.output_tokens).toBeGreaterThan(0);
  process.stdout.write(`LIVE source=${authSourceName(auth)} model=${final.model} stop=${final.stop_reason} in=${final.usage.input_tokens} out=${final.usage.output_tokens} events=${types.length} text_len=${final.content.map((block) => (block.type === "text" ? block.text.length : 0)).reduce((a, b) => a + b, 0)}\n`);
});

test.skipIf(!live)("a real streaming request with a tool returns a tool_use block whose input is rebuilt from partial JSON deltas", async () => {
  const keys = readSectorKeys(process.env);
  const auth = resolveAuth(keys);
  const client = await createClient({ keys, auth: auth as NonNullable<typeof auth> });
  const stream = client.messages.stream({
    model: process.env.DANACO_LIVE_MODEL ?? "claude-haiku-4-5",
    max_tokens: 128,
    messages: [{ role: "user", content: "Read the file /etc/hostname using the tool." }],
    tools: [{ name: "read_file", description: "Reads a file from disk.", input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } }],
    tool_choice: { type: "tool", name: "read_file" },
  });
  const final = await stream.finalMessage();
  const block = final.content.find((candidate) => candidate.type === "tool_use");
  expect(block?.type).toBe("tool_use");
  expect(final.stop_reason).toBe("tool_use");
  expect(typeof (block as { input: { path?: unknown } }).input.path).toBe("string");
  process.stdout.write(`LIVE tool name=${(block as { name: string }).name} path=${(block as { input: { path: string } }).input.path} stop=${final.stop_reason}\n`);
});
