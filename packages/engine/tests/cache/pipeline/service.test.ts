// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/pipeline/service.test.ts
// Responsibility:   Test potoku cache w trybie usługi: wiersz wyniku (`usage`, `modelUsage`, `total_cost_usd`) liczy zapis cache z tej samej normalizacji co dziennik, także gdy odpowiedź podaje go wyłącznie w koszykach TTL, a źródło zapytania wątku głównego w łańcuchu TTL to `sdk`.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import { runService } from "@danaco-code-cli/engine/service/runner.ts";
import { readServiceConfig } from "@danaco-code-cli/engine/service/keys.ts";
import { loadCostMeter } from "@danaco-code-cli/engine/service/pricing.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { startPipelineSession } from "./gateway-stub.ts";
import type { PipelineSession } from "./gateway-stub.ts";

type Row = Record<string, unknown>;

const START_USAGE = { input_tokens: 40, output_tokens: 1, cache_read_input_tokens: 3000, cache_creation: { ephemeral_1h_input_tokens: 500 } };

let session: PipelineSession | undefined;

afterEach(async () => {
  await session?.close();
  session = undefined;
});

/** Jedna wiadomość klienta w protokole usługi na sesji Code CLI z kontem wskazującym zaślepkę bramy. */
async function serve(current: PipelineSession, messages: string[]): Promise<Row[]> {
  const rows: Row[] = [];
  const meter = await loadCostMeter(current.env);
  let counter = 0;
  const code = await runService({
    input: (async function* () {
      for (const text of messages) yield JSON.stringify({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null }) + "\n";
    })(),
    write: (text) => {
      for (const line of text.split("\n").filter(Boolean)) rows.push(JSON.parse(line) as Row);
    },
    logError: () => {},
    config: readServiceConfig({}),
    clock: systemClock,
    version: "1.1.0",
    apiKeySource: "none",
    cwd: current.dir,
    permissionMode: "default",
    includePartialMessages: false,
    replayUserMessages: false,
    maxTurns: 3,
    limits: meter.limits,
    cost: meter.cost,
    newUuid: () => "u" + String(++counter),
    commands: createBuiltinRegistry(),
    createEngine: async () => current.engine,
  });
  expect(code).toBe(0);
  return rows;
}

test("tryb usługi: wynik tury liczy zapis cache z koszyków TTL jak dziennik, a koszt obejmuje zapis", async () => {
  session = await startPipelineSession(() => ({ kind: "stream", blocks: [{ type: "text", text: "gotowe" }], startUsage: START_USAGE, deltaUsage: { output_tokens: 7, cache_read_input_tokens: 0 } }), {}, undefined, "sdk");
  const rows = await serve(session, ["test usage"]);
  const result = rows.find((row) => row["type"] === "result")!;
  expect(result["usage"]).toMatchObject({ input_tokens: 40, output_tokens: 7, cache_read_input_tokens: 3000, cache_creation_input_tokens: 500 });
  expect((result["modelUsage"] as Record<string, Row>)["stub"]).toMatchObject({ inputTokens: 40, outputTokens: 7, cacheReadInputTokens: 3000, cacheCreationInputTokens: 500 });
  const settled = session.journal().find((event) => event["type"] === "usage.settled")!["payload"] as { usage: Row };
  expect(settled.usage).toMatchObject({ cache_creation_input_tokens: 500, cache_read_input_tokens: 3000 });
  const meter = await loadCostMeter(session.env);
  const withoutWrite = meter.cost("stub", { input_tokens: 40, output_tokens: 7, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0 });
  expect(result["total_cost_usd"]).toBeGreaterThan(withoutWrite);
  expect(result["total_cost_usd"]).toBeCloseTo(meter.cost("stub", { input_tokens: 40, output_tokens: 7, cache_read_input_tokens: 3000, cache_creation_input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 500 } }), 10);
});

test("tryb usługi: źródło zapytania wątku głównego to sdk w zdarzeniu cache.planned i w wierszu statusu cache", async () => {
  session = await startPipelineSession(() => undefined, {}, undefined, "sdk");
  const rows = await serve(session, ["pierwsza"]);
  const planned = session.journal().filter((event) => event["type"] === "cache.planned").map((event) => (event["payload"] as Row)["querySource"]);
  expect(planned).toEqual(["sdk"]);
  const status = rows.find((row) => row["subtype"] === "cache_status")!;
  expect(((status["cache"] as Row)["planned"] as Row)["querySource"]).toBe("sdk");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
