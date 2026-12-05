// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/native-link.test.ts
// Responsibility:   Testy powiązania sesji narzędzi natywnych z sesją Code CLI: `attach` po zamknięciu kończy się błędem bez otwarcia nowej sesji narzędzi i bez odtworzenia usuniętego katalogu sesji, zamknięcie kończy sesje narzędzi wszystkich katalogów połączenia, a kolejka wiadomości Operatora wydaje najwyżej jedną pozycję na turę z raportem.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeliveryInbox, createNativeLink } from "@danaco-code-cli/engine/engine/index.ts";
import type { FinishedTurn } from "@danaco-code-cli/engine/engine/index.ts";
import type { DeliveryEvent } from "@danaco-code-cli/engine/tools/native/core/index.ts";
import { NativeSessions } from "@danaco-code-cli/engine/tools/bridge/session.ts";
import { createToolContext } from "@danaco-code-cli/engine/tools/registry.ts";
import { DanacoError } from "@danaco-code-cli/shared/index.ts";
import { createBench, say, until } from "./helpers.ts";
import type { Bench } from "./helpers.ts";

let benches: Bench[] = [];

afterEach(async () => {
  for (const created of benches.splice(0)) await created.close();
});

function bench(review?: () => Promise<string[]>): Bench {
  const created = createBench({ model: () => say("unused"), ...(review === undefined ? {} : { review }) });
  benches.push(created);
  return created;
}

function finishedTurn(id: string, final = true): FinishedTurn {
  return { id, number: 1, origin: "operator", result: { end: final ? "completed" : "aborted", turns: 1, last: undefined }, report: "", background: 1, final };
}

async function queue(created: Bench, contents: string[]): Promise<void> {
  const native = created.link.attach().native;
  const added = native.operator("PromptQuery", { action: "add", contents });
  await until(() => native.executor.work(added.id ?? "")?.state === "done");
}

function released(created: Bench): string[] {
  return created.delivered.filter(({ event }) => event.tool === "PromptQuery" && event.command === "release").map(({ event }) => event.id);
}

function hostResult(id: string): DeliveryEvent {
  return { type: "result", id, tool: "Bash", command: "echo", at: Date.now(), text: "echo reviewed", state: "done", isError: false, chars: 13, omitted: 0, resultPath: "", durationMs: 1 };
}

test("attach after close fails with ERR_ENGINE_SESSION without opening a tool session or recreating the session directory", async () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-native-link-"));
  const sessions = new NativeSessions();
  const opened: string[] = [];
  const open = sessions.for.bind(sessions);
  sessions.for = (context) => {
    opened.push(context.session.dir);
    return open(context);
  };
  const context = () =>
    createToolContext({ env: {}, cwd: dir, signal: new AbortController().signal, session: { dir, id: "session-closed" }, emit: () => {}, permission: async () => ({ behavior: "allow" }) });
  const link = createNativeLink({ sessions, inbox: new DeliveryInbox({ wakeDelayMs: 5 }), context });
  link.attach();
  await link.close("test finished");
  await sessions.shutdownAll("test finished");
  rmSync(dir, { recursive: true, force: true });

  let failure: unknown;
  try {
    link.attach();
  } catch (caught) {
    failure = caught;
  }
  expect(failure).toBeInstanceOf(DanacoError);
  expect((failure as DanacoError).code).toBe("ERR_ENGINE_SESSION");
  expect((failure as DanacoError).message).toBe("The session is closed.");
  expect(opened).toEqual([dir]);
  expect(existsSync(dir)).toBe(false);
});

test("close shuts down every tool session of the link, also one opened outside it and one left behind by a hook change of the session directory", async () => {
  const first = mkdtempSync(join(tmpdir(), "danaco-native-link-"));
  const second = mkdtempSync(join(tmpdir(), "danaco-native-link-"));
  const sessions = new NativeSessions();
  let dir = first;
  const context = () =>
    createToolContext({ env: {}, cwd: first, signal: new AbortController().signal, session: { dir, id: "session-moved" }, emit: () => {}, permission: async () => ({ behavior: "allow" }) });
  const link = createNativeLink({ sessions, inbox: new DeliveryInbox({ wakeDelayMs: 5 }), context });
  link.attach();
  dir = second;
  sessions.for(context());
  await link.close("test finished");

  expect(sessions.get(first)).toBeUndefined();
  expect(sessions.get(second)).toBeUndefined();
  for (const path of [first, second]) rmSync(path, { recursive: true, force: true });
});

test("a queue change while the model is idle releases within the last turn ended with the report, never a second message for that turn", async () => {
  const created = bench();
  await queue(created, ["before any turn"]);
  await created.link.queueChanged();
  expect(released(created)).toEqual([]);

  await created.link.turnEnded(finishedTurn("turn-1"));
  expect(released(created)).toEqual(["prompt-1"]);
  created.inbox.take();
  await queue(created, ["second"]);
  await created.link.queueChanged();
  expect(released(created)).toEqual(["prompt-1"]);

  await created.link.turnEnded(finishedTurn("turn-2"));
  expect(released(created)).toEqual(["prompt-1", "prompt-2"]);
  created.inbox.take();
  await created.link.turnEnded(finishedTurn("turn-3"));
  await queue(created, ["third"]);
  await created.link.queueChanged();
  expect(released(created)).toEqual(["prompt-1", "prompt-2", "prompt-3"]);

  created.inbox.take();
  await created.link.turnEnded(finishedTurn("turn-4", false));
  await queue(created, ["fourth"]);
  await created.link.queueChanged();
  expect(released(created)).toEqual(["prompt-1", "prompt-2", "prompt-3"]);
});

test("a message released earlier and still waiting in the inbox holds the next one until a turn with it ends", async () => {
  const created = bench();
  await queue(created, ["first", "second"]);
  await created.link.turnEnded(finishedTurn("turn-1"));
  expect(released(created)).toEqual(["prompt-1"]);

  await created.link.turnEnded(finishedTurn("turn-2"));
  await created.link.queueChanged();
  expect(released(created)).toEqual(["prompt-1"]);
  created.inbox.take();
  await created.link.queueChanged();
  expect(released(created)).toEqual(["prompt-1"]);

  await created.link.turnEnded(finishedTurn("turn-3"));
  expect(released(created)).toEqual(["prompt-1", "prompt-2"]);
});

test("a message released while the hooks still review a background result holds the next one until a turn with it ends", async () => {
  let open: (notes: string[]) => void = () => {};
  const reviewed = new Promise<string[]>((resolve) => (open = resolve));
  const created = bench(() => reviewed);
  await queue(created, ["first", "second"]);
  created.link.deliver(hostResult("bash-1"));
  await created.link.turnEnded(finishedTurn("turn-1"));
  await created.link.turnEnded(finishedTurn("turn-2"));
  await created.link.queueChanged();
  expect(released(created)).toEqual(["prompt-1"]);

  open([]);
  await until(() => created.inbox.contains((event) => event.tool === "PromptQuery"));
  const batch = created.inbox.take()?.items.map(({ event }) => event.id) ?? [];
  expect(batch.filter((id) => id.startsWith("prompt-"))).toEqual(["prompt-1"]);
  expect(batch.indexOf("bash-1")).toBeLessThan(batch.indexOf("prompt-1"));
  await created.link.turnEnded(finishedTurn("turn-3"));
  expect(released(created)).toEqual(["prompt-1", "prompt-2"]);
});

test("a queue change at the end of a turn waits for the release of that turn, so both give one message", async () => {
  const created = bench();
  await created.link.turnEnded(finishedTurn("turn-1"));
  await queue(created, ["first", "second"]);
  await Promise.all([created.link.queueChanged(), created.link.turnEnded(finishedTurn("turn-2"))]);
  expect(released(created)).toEqual(["prompt-1"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
