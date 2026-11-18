// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test spójności definicji zmiennych w całym silniku: każdy moduł definiujący grupę jest
// ładowany, a zmienna opisana w dwóch miejscach musi mieć ten sam rodzaj i tę samą wartość
// domyślną.

import { expect, test } from "bun:test";
import { definedGroups, findMemberConflicts } from "../../src/config/group.ts";

test("a member described twice with a different kind or fallback is reported", () => {
  const conflicts = findMemberConflicts([
    { group: "SAMPLE", head: "DANACO_CODE_CLI_SAMPLE", members: { PORT: { kind: "number", fallback: 1 } } },
    { group: "SAMPLE", head: "DANACO_CODE_CLI_SAMPLE", members: { PORT: { kind: "number", fallback: 2 } } },
  ]);
  expect(conflicts.map((conflict) => conflict.name)).toEqual(["DANACO_SAMPLE_PORT"]);
});

test("every group defined across the engine describes each member consistently", async () => {
  const glob = new Bun.Glob("src/**/*.ts");
  for await (const path of glob.scan({ cwd: `${import.meta.dir}/../..` })) {
    const text = await Bun.file(`${import.meta.dir}/../../${path}`).text();
    if (text.includes("defineGroup(") && !path.endsWith("config/group.ts")) await import(`../../${path}`);
  }
  expect(definedGroups().length).toBeGreaterThan(20);
  const report = findMemberConflicts().map((c) => `${c.name}: ${c.definitions.map((d) => JSON.stringify(d)).join(" | ")}`);
  expect(report).toEqual([]);
});
