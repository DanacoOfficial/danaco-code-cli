// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/session/kernel.test.ts
// Responsibility:   Testy jądra sesji Code CLI: tożsamość nowej sesji, tury z żądaniami i kompakcją, odcięcie tur, przywrócenie gałęzi rozmowy i rozwidlenie bez obrazów sesji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { AppendOnlyJournal } from "@danaco-code-cli/engine/core/journal.ts";
import { openTurnOf } from "@danaco-code-cli/engine/core/history.ts";
import type { HistoryState, SessionIdentityView } from "@danaco-code-cli/engine/core/history.ts";
import type { SessionKernel } from "@danaco-code-cli/engine/core/session-kernel.ts";
import { SessionLedger, clearedKernel, forkedKernel, newSessionKernel, restoreTurns, undoTurns } from "@danaco-code-cli/engine/session/kernel.ts";

function historyOf(kernel: SessionKernel): HistoryState {
  return kernel.state<HistoryState>("history");
}

function turnIds(kernel: SessionKernel): string[] {
  return historyOf(kernel).turns.map((turn) => turn.turnId);
}

/** Sesja z zakończonymi turami o podanych identyfikatorach, każda z jednym żądaniem. */
function sessionWith(ids: readonly string[]): { kernel: SessionKernel; ledger: SessionLedger } {
  const kernel = newSessionKernel("session-test", new AppendOnlyJournal(), {}, "/work");
  const ledger = new SessionLedger(kernel);
  ids.forEach((turnId, index) => {
    ledger.begin(turnId);
    ledger.attach(turnId, "req-" + turnId);
    ledger.end(turnId, index + 1);
  });
  return { kernel, ledger };
}

test("a new session kernel identifies a root session with its working directory", () => {
  const kernel = newSessionKernel("session-x", new AppendOnlyJournal(), {}, "/work");
  const view = kernel.view<SessionIdentityView>("session");
  expect(view.id).toBe("session-x");
  expect(view.sessionKind).toBe("root");
  expect(view.rootId).toBe("session-x");
  expect(view.parentId).toBeUndefined();
  expect(view.project?.cwd).toBe("/work");
});

test("the ledger records a turn with its requests and compaction and leaves no open turn", () => {
  const { kernel, ledger } = sessionWith([]);
  ledger.begin("turn-1");
  ledger.begin("turn-1");
  expect(openTurnOf(historyOf(kernel))?.turnId).toBe("turn-1");
  ledger.attach("turn-1", "req1");
  ledger.attach("turn-1", "");
  ledger.compacted("turn-1");
  ledger.end("turn-1", 1);
  const [turn] = historyOf(kernel).turns;
  expect(historyOf(kernel).turns).toHaveLength(1);
  expect(turn?.requestIds).toEqual(["req1"]);
  expect(turn?.compacted).toBe(true);
  expect(turn?.endedSeq).toBeGreaterThan(0);
  expect(openTurnOf(historyOf(kernel))).toBeUndefined();
});

test("a turn begun while another is open closes the open turn first", () => {
  const { kernel, ledger } = sessionWith([]);
  ledger.begin("turn-1");
  ledger.begin("turn-2");
  expect(historyOf(kernel).turns.find((turn) => turn.turnId === "turn-1")?.endedSeq).toBeGreaterThan(0);
  expect(openTurnOf(historyOf(kernel))?.turnId).toBe("turn-2");
});

test("undoing the last turns keeps the history up to the retained turn and the next turn follows it", () => {
  const { kernel, ledger } = sessionWith(["turn-1", "turn-2", "turn-3"]);
  undoTurns(kernel, 2);
  expect(turnIds(kernel)).toEqual(["turn-1"]);
  ledger.begin("turn-4");
  ledger.end("turn-4", 2);
  expect(turnIds(kernel)).toEqual(["turn-1", "turn-4"]);
  undoTurns(kernel, 0);
  expect(turnIds(kernel)).toEqual(["turn-1", "turn-4"]);
});

test("restoring a branch drops the turns after it and appends the branch turns missing from the history", () => {
  const { kernel } = sessionWith(["turn-1", "turn-2", "turn-3"]);
  restoreTurns(kernel, ["turn-1", "turn-2"]);
  expect(turnIds(kernel)).toEqual(["turn-1", "turn-2"]);
  expect(openTurnOf(historyOf(kernel))).toBeUndefined();
  restoreTurns(kernel, ["turn-1", "branch-2"]);
  expect(turnIds(kernel)).toEqual(["turn-1", "branch-2"]);
});

test("a fork without session images gets its own identity with the parent session and records the fork transition", async () => {
  const parentJournal = new AppendOnlyJournal();
  const child = await forkedKernel("session-parent", parentJournal, { sessionId: "session-child", journal: new AppendOnlyJournal(), transition: "branch" }, {}, "/work");
  const view = child.view<SessionIdentityView>("session");
  expect(view.id).toBe("session-child");
  expect(view.parentId).toBe("session-parent");
  expect(view.project?.cwd).toBe("/work");
  expect(view.lastTransition).toMatchObject({ kind: "branch", toId: "session-child" });
  expect(historyOf(child).turns).toEqual([]);
});

test("a session after /clear takes over the identity with the cleared session as parent and starts an empty turn history", () => {
  const { kernel } = sessionWith(["turn-1", "turn-2"]);
  const journal = new AppendOnlyJournal();
  const cleared = clearedKernel(kernel, "session-next", journal, {});
  const view = cleared.view<SessionIdentityView>("session");
  expect(view.id).toBe("session-next");
  expect(view.parentId).toBe("session-test");
  expect(view.project?.cwd).toBe("/work");
  expect(view.lastTransition).toMatchObject({ kind: "clear", fromId: "session-test", toId: "session-next" });
  expect(view.earlierSessionIds).toContain("session-test");
  expect(historyOf(cleared).turns).toEqual([]);
  expect(turnIds(kernel)).toEqual(["turn-1", "turn-2"]);
  expect(journal.replay().some((event) => event.type === "session.transitioned")).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
