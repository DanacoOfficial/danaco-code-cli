// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/progress.test.ts
// Responsibility:   Testy postępu agenta: odczyt konfiguracji, skracanie podsumowań, zapis historii z limitem oraz migawka najświeższych wpisów dla widoku.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ProgressTracker, readProgressConfig, summarize } from "@danaco-code-cli/engine/agents/progress.ts";
import type { ProgressConfig } from "@danaco-code-cli/engine/agents/progress.ts";

function config(over: Partial<ProgressConfig> = {}): ProgressConfig {
  return { enabled: true, historyMax: 3, ...over };
}

test("readProgressConfig is disabled by default and reads overrides", () => {
  expect(readProgressConfig({})).toEqual({ enabled: false, historyMax: 50 });
  expect(readProgressConfig({ DANACO_CODE_CLI_AGENT_PROGRESS_SUMMARIES: "on", DANACO_CODE_CLI_AGENT_PROGRESS_HISTORY_MAX: "7" })).toEqual({ enabled: true, historyMax: 7 });
});

test("summarize collapses whitespace and truncates to the limit", () => {
  expect(summarize("  hello\n\tworld  ")).toBe("hello world");
  expect(summarize("abcdef", 4)).toBe("abc…");
  expect(summarize("abcdef", 1)).toBe("…");
  expect(summarize("abcdef", 0)).toBe("");
});

test("a disabled tracker records nothing", () => {
  const tracker = new ProgressTracker(config({ enabled: false }));
  expect(tracker.record(1, "step")).toBeUndefined();
  expect(tracker.latest(1)).toBeUndefined();
});

test("an enabled tracker records a trimmed summary with a timestamp", () => {
  let tick = 100;
  const tracker = new ProgressTracker(config(), () => tick);
  const entry = tracker.record(2, "did  the   work");
  expect(entry).toEqual({ number: 2, summary: "did the work", updatedAt: 100 });
  tick = 200;
  tracker.record(2, "more work");
  expect(tracker.latest(2)?.updatedAt).toBe(200);
});

test("history is capped at the configured maximum and returned as a copy", () => {
  const tracker = new ProgressTracker(config({ historyMax: 2 }));
  tracker.record(3, "a");
  tracker.record(3, "b");
  tracker.record(3, "c");
  const history = tracker.history(3);
  expect(history.map((entry) => entry.summary)).toEqual(["b", "c"]);
  history.pop();
  expect(tracker.history(3).length).toBe(2);
});

test("history with an unlimited maximum keeps every entry", () => {
  const tracker = new ProgressTracker(config({ historyMax: 0 }));
  for (let index = 0; index < 5; index++) tracker.record(4, `s${index}`);
  expect(tracker.history(4).length).toBe(5);
});

test("the snapshot carries the latest entry per agent sorted by number", () => {
  const tracker = new ProgressTracker(config());
  tracker.record(5, "five-a");
  tracker.record(2, "two-a");
  tracker.record(5, "five-b");
  const snapshot = tracker.snapshot();
  expect(snapshot.map((entry) => entry.number)).toEqual([2, 5]);
  expect(snapshot.find((entry) => entry.number === 5)?.summary).toBe("five-b");
  expect(tracker.history(9)).toEqual([]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
