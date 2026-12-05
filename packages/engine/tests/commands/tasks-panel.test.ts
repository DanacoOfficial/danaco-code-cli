// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/commands/tasks-panel.test.ts
// Responsibility:   Testy polecenia /tasks: panel zadań w tle i sterowanie Operatora zlecane hostowi efektem.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import type { CommandContext } from "@danaco-code-cli/engine/commands/index.ts";

const context = {} as CommandContext;

test("tasks without arguments opens the panel and with arguments hands a control action to the host", async () => {
  const tasks = createBuiltinRegistry().find("tasks")!;
  expect(await tasks.run("", context)).toEqual({ text: "Otwieranie widoku zadań.", effect: { kind: "openView", view: "tasks" } });
  expect((await tasks.run("stop work-3", context)).effect).toEqual({ kind: "workPanel", action: { kind: "stop", id: "work-3", reason: "zatrzymane przez Operatora" } });
  expect((await tasks.run("parallel Bash 2", context)).effect).toEqual({ kind: "workPanel", action: { kind: "parallel", tool: "Bash", value: 2 } });
  expect((await tasks.run("priority work-3 5", context)).effect).toEqual({ kind: "workPanel", action: { kind: "priority", target: "work-3", value: 5 } });
});

test("tasks refuses malformed arguments with the usage line and no effect", async () => {
  const outcome = await createBuiltinRegistry().find("tasks")!.run("wait work-3", context);
  expect(outcome.effect).toBeUndefined();
  expect(outcome.text).toContain("Użycie: /tasks");
});

test("the description of tasks names background works and the Operator controls", () => {
  const tasks = createBuiltinRegistry().find("tasks")!;
  expect(tasks.description).toContain("work-N");
  expect(tasks.argumentHint).toContain("stop work-N");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
