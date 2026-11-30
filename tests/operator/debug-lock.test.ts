// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy blokady końca tury agenta debugowania w pętli Code CLI.

import { expect, test } from "bun:test";
import type { LoopOptions, LoopResult } from "../../src/engine/index.ts";
import { runLockedLoop } from "../../src/operator/debug-lock.ts";
import type { MessageParam } from "../../src/sdk/types.ts";
import type { TurnEndLock } from "../../src/tools/native/agents/debug/index.ts";
import { reply } from "./support.ts";

test("the debug agent cannot end its turn until the lock allows it and reaches tools only through the lock", async () => {
  const calls: string[] = [];
  const ends: string[] = [];
  const lock: TurnEndLock = {
    tools: () => [{ name: "Read", description: "czyta plik", inputSchema: { type: "object" } }],
    call: async (name) => (calls.push(name), { text: "treść " + name, isError: false }),
    endTurn: (text) => (ends.push(text), ends.length < 3 ? { allowed: false, text: "Pokrycie odczytu 50%; nieprzeczytane: b.ts." } : { allowed: true, text: "" }),
  };
  const messages: MessageParam[] = [{ role: "user", content: "zbadaj repozytorium" }];
  const seen: LoopOptions[] = [];
  const run = async (options: LoopOptions): Promise<LoopResult> => {
    seen.push(options);
    const outcome = await options.execute({ id: "c", name: "Read", input: {} }, options.signal);
    const text = "koniec " + String(seen.length) + " " + outcome.content;
    options.history.push({ role: "assistant", content: text });
    return { end: "completed", turns: 2, last: reply([{ type: "text", text }]) };
  };
  const result = await runLockedLoop({ model: "m", maxTokens: 10, maxTurns: 5, system: "", history: messages, send: () => { throw new Error("unused"); }, signal: new AbortController().signal }, lock, run);
  expect(result).toMatchObject({ end: "completed", turns: 6, rejected: 2 });
  expect(ends).toEqual(["koniec 1 treść Read", "koniec 2 treść Read", "koniec 3 treść Read"]);
  expect(calls).toEqual(["Read", "Read", "Read"]);
  expect(seen[0]?.tools).toEqual([{ name: "Read", description: "czyta plik", input_schema: { type: "object" } }]);
  expect(messages.filter((message) => message.role === "user").map((message) => message.content)).toEqual(["zbadaj repozytorium", "Pokrycie odczytu 50%; nieprzeczytane: b.ts.", "Pokrycie odczytu 50%; nieprzeczytane: b.ts."]);
  const aborted = await runLockedLoop({ model: "m", maxTokens: 10, maxTurns: 5, system: "", history: [], send: () => { throw new Error("unused"); }, signal: new AbortController().signal }, lock, async () => ({ end: "aborted", turns: 1, last: undefined }));
  expect(aborted).toMatchObject({ end: "aborted", rejected: 0 });
});
