// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/memory/pipeline/pipeline.test.ts
// Responsibility:   Test potoku pamięci i kompakcji: sesja Code CLI wysyła żądania do zaślepki bramy, która rejestruje prompt systemowy, wiadomości i `usage`; katalogi sesji, pamięci i kont bramy leżą w katalogu tymczasowym.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promptTooLong, startPipelineSession, systemText } from "./gateway-stub.ts";
import type { PipelineSession } from "./gateway-stub.ts";

let session: PipelineSession | undefined;

afterEach(async () => {
  await session?.close();
  session = undefined;
});

test("zaślepka rejestruje żądanie sesji z instrukcjami projektu w prompcie systemowym i usage w dzienniku", async () => {
  session = await startPipelineSession(
    () => ({ kind: "stream", blocks: [{ type: "text", text: "gotowe" }], startUsage: { input_tokens: 1200, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, deltaUsage: { output_tokens: 5 } }),
    { project: { "DANACO.md": "Zasada projektu: odpowiadaj krótko." } },
  );
  const result = await session.engine.send("pierwsza wiadomość", {}, new AbortController().signal);
  expect(result.end).toBe("completed");
  expect(session.gateway.requests).toHaveLength(1);
  expect(systemText(session.gateway.requests[0]!.body)).toContain("Zasada projektu: odpowiadaj krótko.");
  const settled = session.journal().filter((event) => event["type"] === "usage.settled");
  expect(settled).toHaveLength(1);
  const usage = (settled[0]!["payload"] as { usage: Record<string, unknown> }).usage;
  expect(usage["input_tokens"]).toBe(1200);
  expect(usage["output_tokens"]).toBe(5);
});

test("zaślepka hooków zapisuje hook Stop zakończonej tury", async () => {
  session = await startPipelineSession(() => undefined);
  await session.engine.send("wiadomość", {}, new AbortController().signal);
  expect(session.hookCalls.map((call) => call.target)).toContain("Stop");
});

test("błąd 400 bez rozpoznanej przyczyny kończy turę po jednym żądaniu", async () => {
  session = await startPipelineSession(() => ({ kind: "error", status: 400, message: "messages: invalid request shape" }));
  const sent = session.engine.send("wiadomość", {}, new AbortController().signal);
  await expect(sent).rejects.toThrow(/400/);
  expect(session.gateway.requests).toHaveLength(1);
});

test("odpowiedź prompt is too long ma treść rozpoznawaną wyrażeniem pierwowzoru", () => {
  const reply = promptTooLong(210000, 200000);
  const match = /prompt is too long[^0-9]*(\d+)\s*tokens?\s*>\s*(\d+)/i.exec(reply.message);
  expect(reply.status).toBe(400);
  expect(match?.slice(1, 3)).toEqual(["210000", "200000"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
