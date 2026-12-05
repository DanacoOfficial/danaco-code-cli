// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/view/work-panel.test.ts
// Responsibility:   Testy panelu zadań w tle Operatora: wykaz, limity, priorytety, zatrzymanie oraz praca na wykonawcy rdzenia natywnego.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNative } from "@danaco-code-cli/engine/tools/native/index.ts";
import type { Native } from "@danaco-code-cli/engine/tools/native/index.ts";
import type { OperatorLimits, StopOutcome, WorkRecord } from "@danaco-code-cli/engine/tools/native/core/index.ts";
import { WORK_PANEL_ID, parseWorkPanelAction, runWorkPanel, workPanelText, workPanelView } from "@danaco-code-cli/engine/view/work-panel.ts";
import type { WorkPanelAction, WorkPanelControl } from "@danaco-code-cli/engine/view/work-panel.ts";
import type { CardsNode, KeyValueNode, PanelNode } from "@danaco-code-cli/engine/view/view-model.ts";

const NOW = 100000;

function work(extra: Partial<WorkRecord>): WorkRecord {
  return { id: "work-1", tool: "Bash", command: "run", state: "running", priority: 0, host: 1, acceptedAt: 90000, startedAt: 95000, endedAt: null, pids: [], timer: false, note: "", resultPath: "", chars: 0, inputHash: "h", ...extra };
}

interface FakeControl extends WorkPanelControl {
  calls: unknown[];
}

function control(works: WorkRecord[]): FakeControl {
  const calls: unknown[] = [];
  const settings = { parallel: 2, parallelPerTool: { BASH: 1 } as Record<string, number>, priorities: {} as Record<string, number>, queueMax: 16 };
  return {
    calls,
    settings,
    works: () => works,
    stop(id, reason): StopOutcome {
      calls.push(["stop", id, reason]);
      const found = works.find((item) => item.id === id);
      if (found === undefined) return { id, found: false, stopping: false, state: null };
      const active = found.state === "running" || found.state === "queued";
      return { id, found: true, stopping: active, state: found.state };
    },
    configure(limits: OperatorLimits) {
      calls.push(["configure", limits]);
      Object.assign(settings, limits);
    },
    prioritize(id, priority) {
      calls.push(["prioritize", id, priority]);
      return works.some((item) => item.id === id && item.state === "queued");
    },
  };
}

function action(args: string): WorkPanelAction {
  const parsed = parseWorkPanelAction(args);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.action;
}

const WORKS = [
  work({ id: "work-1", state: "done", endedAt: 97000, resultPath: "/s/native/results/work-1.txt" }),
  work({ id: "work-2", tool: "TestRun", command: null, note: "40%", pool: "tests" }),
  work({ id: "work-3", tool: "Fetch", command: null, state: "queued", startedAt: null, priority: 5 }),
];

test("the panel lists limits and works, active ones first, with a stop action only for active works", () => {
  const view = workPanelView(control(WORKS), NOW);
  const root = view.root as PanelNode;
  const limits = root.children?.[0] as KeyValueNode;
  const list = root.children?.[1] as CardsNode;
  expect(view.meta).toEqual({ source: "native", createdAtMs: NOW });
  expect(root).toMatchObject({ id: WORK_PANEL_ID, title: "Zadania w tle" });
  expect(limits.props.entries).toEqual([
    { key: "działa", value: "1 z 2", severity: "info" },
    { key: "w kolejce", value: "1 z 16" },
    { key: "limit na narzędzie", value: "BASH=1" },
    { key: "priorytety narzędzi", value: "brak" },
  ]);
  expect(list.props.cards.map((card) => card.id)).toEqual(["work-3", "work-2", "work-1"]);
  expect(list.props.cards[0]).toMatchObject({ title: "work-3 Fetch", severity: "info", actions: [{ id: "stop-work-3", label: "stop", intent: "danger", args: { panel: "tasks", action: "stop", id: "work-3" } }] });
  expect(list.props.cards[1]?.fields).toContainEqual({ key: "pula", value: "tests" });
  expect(list.props.cards[2]?.actions).toBeUndefined();
  expect(list.props.cards[2]?.fields).toContainEqual({ key: "czas", value: "2 s" });
});

test("the text form carries the same rows for the terminal session", () => {
  expect(workPanelText(control(WORKS), NOW).split("\n")).toEqual([
    "Zadania w tle",
    "działa: 1 z 2",
    "w kolejce: 1 z 16",
    "limit na narzędzie: BASH=1",
    "priorytety narzędzi: brak",
    "work-3 queued 10 s p=5 Fetch",
    "work-2 running 5 s p=0 TestRun — 40%",
    "work-1 done 2 s p=0 Bash run",
  ]);
  expect(workPanelText(control([]), NOW)).toContain("Brak zadań w tle w tej sesji.");
});

test("a full pool is marked as a warning", () => {
  const root = workPanelView(control([work({ id: "work-1" }), work({ id: "work-2" })]), NOW).root as PanelNode;
  expect((root.children?.[0] as KeyValueNode).props.entries[0]).toEqual({ key: "działa", value: "2 z 2", severity: "warning" });
});

test("operator arguments parse into panel actions", () => {
  expect(action("")).toEqual({ kind: "show" });
  expect(action("list")).toEqual({ kind: "show" });
  expect(action("stop work-7")).toEqual({ kind: "stop", id: "work-7", reason: "zatrzymane przez Operatora" });
  expect(action("stop work-7 zły katalog")).toEqual({ kind: "stop", id: "work-7", reason: "zły katalog" });
  expect(action("parallel 4")).toEqual({ kind: "parallel", tool: null, value: 4 });
  expect(action("parallel Bash 2")).toEqual({ kind: "parallel", tool: "Bash", value: 2 });
  expect(action("priority work-3 10")).toEqual({ kind: "priority", target: "work-3", value: 10 });
  expect(action("priority TestRun -5")).toEqual({ kind: "priority", target: "TestRun", value: -5 });
  expect(action("queue 64")).toEqual({ kind: "queue", value: 64 });
});

test("malformed operator arguments are refused with the usage line", () => {
  for (const args of ["stop", "stop 7", "parallel 0", "parallel bash 2", "parallel x", "priority work-3", "priority work-3 5000", "priority 3 1", "queue 0", "wait work-1"]) {
    const parsed = parseWorkPanelAction(args);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("Użycie: /tasks");
  }
});

test("stopping reports a running work, a finished work and an unknown work differently", () => {
  const fake = control(WORKS);
  expect(runWorkPanel(fake, action("stop work-2 koniec"), NOW)).toMatchObject({ ok: true });
  expect(runWorkPanel(fake, action("stop work-2"), NOW).text.split("\n")[0]).toBe("Zatrzymywanie zadania work-2.");
  expect(runWorkPanel(fake, action("stop work-1"), NOW)).toMatchObject({ ok: false });
  expect(runWorkPanel(fake, action("stop work-1"), NOW).text.split("\n")[0]).toBe("Zadanie work-1 jest już zakończone (done).");
  expect(runWorkPanel(fake, action("stop work-9"), NOW).text.split("\n")[0]).toBe("Nie ma zadania work-9 w tej sesji.");
  expect(fake.calls[0]).toEqual(["stop", "work-2", "koniec"]);
});

test("limits and priorities go to the core and the returned panel shows the new values", () => {
  const fake = control(WORKS);
  const parallel = runWorkPanel(fake, action("parallel 6"), NOW);
  expect(parallel.text.split("\n").slice(0, 3)).toEqual(["Limit równoległości: 6.", "Zadania w tle", "działa: 1 z 6"]);
  runWorkPanel(fake, action("parallel Fetch 3"), NOW);
  runWorkPanel(fake, action("priority TestRun 20"), NOW);
  runWorkPanel(fake, action("queue 32"), NOW);
  expect(fake.settings).toEqual({ parallel: 6, parallelPerTool: { BASH: 1, FETCH: 3 }, priorities: { TESTRUN: 20 }, queueMax: 32 });
  expect(runWorkPanel(fake, action("priority work-3 9"), NOW)).toMatchObject({ ok: true });
  expect(runWorkPanel(fake, action("priority work-2 9"), NOW)).toMatchObject({ ok: false });
  expect(fake.calls).toContainEqual(["prioritize", "work-3", 9]);
});

test("without a tool session the panel is empty and control is refused", () => {
  expect(runWorkPanel(undefined, { kind: "show" }, NOW)).toMatchObject({ ok: true, text: "Brak zadań w tle: w tej sesji nie wywołano jeszcze narzędzia." });
  expect(runWorkPanel(undefined, action("parallel 2"), NOW).ok).toBe(false);
});

let dir = "";
let native: Native | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-work-panel-"));
  native = undefined;
});

afterEach(async () => {
  await native?.shutdown("test finished");
  rmSync(dir, { recursive: true, force: true });
});

test("the panel drives the executor of the native core: limits change and an unknown work is reported", () => {
  native = createNative({ env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: dir, DANACO_SESSION: dir }, cwd: dir, channel: { deliver: () => undefined } });
  const executor = native.executor;
  const outcome = runWorkPanel(executor, action("parallel Bash 3"), Date.now());
  expect(outcome.ok).toBe(true);
  expect(executor.settings.parallelPerTool["BASH"]).toBe(3);
  runWorkPanel(executor, action("priority Fetch 7"), Date.now());
  expect(executor.settings.priorities["FETCH"]).toBe(7);
  expect(runWorkPanel(executor, action("stop work-999"), Date.now())).toMatchObject({ ok: false });
  expect(outcome.text).toContain("limit na narzędzie: BASH=3");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
