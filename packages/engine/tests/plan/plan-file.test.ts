// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plan/plan-file.test.ts
// Responsibility:   Testy pliku planu: zapis i odczyt markdown, skrót treści oraz zapis atomowy.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fromMarkdown, planDigest, readPlanFile, toMarkdown, writePlanFile } from "@danaco-code-cli/engine/plan/plan-file.ts";
import type { PlanDocument } from "@danaco-code-cli/engine/plan/transitions.ts";

const document: PlanDocument = {
  slug: "fix-bug-amber-fox",
  title: "Fix the login bug",
  steps: [
    { id: "s1", text: "Read the auth module", status: "done", dependsOn: [] },
    { id: "s2", text: "Write the failing test", status: "in_progress", dependsOn: ["s1"], owner: "worker" },
    { id: "s3", text: "Patch the token refresh", status: "pending", dependsOn: ["s1", "s2"] },
    { id: "s4", text: "Skip the docs", status: "skipped", dependsOn: [] },
  ],
  notes: "Keep the wire format unchanged.",
};

test("a document round-trips through markdown with statuses, dependencies, owners and notes", () => {
  const text = toMarkdown(document);
  expect(text).toContain("# Fix the login bug");
  expect(text).toContain("- [x] [s1] Read the auth module");
  expect(text).toContain("- [~] [s2] Write the failing test (after: s1) @worker");
  expect(text).toContain("- [-] [s4] Skip the docs");
  expect(fromMarkdown(text, document.slug)).toEqual(document);
});

test("free-form markdown without ids gets sequential step ids and ignores prose outside the notes", () => {
  const parsed = fromMarkdown("# Title\n\nSome intro prose.\n\n- [ ] First thing\n* [X] Second thing\n\n## Notes\n\nline one\nline two\n", "slug");
  expect(parsed.title).toBe("Title");
  expect(parsed.steps.map((step) => step.id)).toEqual(["step-1", "step-2"]);
  expect(parsed.steps[1]?.status).toBe("done");
  expect(parsed.notes).toBe("line one\nline two");
  expect(fromMarkdown("", "slug")).toEqual({ slug: "slug", title: "", steps: [], notes: "" });
});

test("the digest is stable for identical text and differs when the plan changes", () => {
  expect(planDigest("a")).toBe(planDigest("a"));
  expect(planDigest("a")).not.toBe(planDigest("b"));
  expect(planDigest("a")).toHaveLength(64);
});

test("plan files are written atomically into a created directory and a missing file reads as null", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-plan-"));
  const path = join(dir, "nested", "fix.md");
  expect(await readPlanFile(path)).toBeNull();
  await writePlanFile(path, toMarkdown(document));
  expect(await readPlanFile(path)).toBe(toMarkdown(document));
  await rm(dir, { recursive: true, force: true });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
