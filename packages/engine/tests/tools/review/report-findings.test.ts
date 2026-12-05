// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/review/report-findings.test.ts
// Responsibility:   Testy narzędzia ReportFindings: walidacja ustaleń, widok tabeli, port hosta i schemat.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createReportFindingsTool, parseReport, REPORT_FINDINGS } from "@danaco-code-cli/engine/tools/review/report-findings.ts";
import type { ReviewReport } from "@danaco-code-cli/engine/tools/review/report-findings.ts";
import { toolContext } from "../toolctx.ts";

test("ReportFindings validates required fields and ranks findings into a table", async () => {
  const captured: ReviewReport[] = [];
  const tool = createReportFindingsTool({ sink: (report) => captured.push(report) });
  const result = await tool.run(
    {
      level: "high",
      findings: [
        { file: "src/a.ts", line: 42, summary: "Brak sprawdzenia null", failure_scenario: "wejście {x:null} → wyjątek", category: "correctness", verdict: "CONFIRMED" },
        { file: "src/b.ts", summary: "Pętla bez warunku stopu", failure_scenario: "lista pusta → zawieszenie" },
      ],
    },
    toolContext(),
  );
  const data = result.data as Record<string, unknown>;
  expect(data["count"]).toBe(2);
  expect(data["level"]).toBe("high");
  expect(captured).toHaveLength(1);
  expect(captured[0]?.findings[0]?.file).toBe("src/a.ts");
  expect(result.view.root.children?.[0]?.kind).toBe("table");
  expect(result.text).toContain("src/a.ts:42");
});

test("ReportFindings accepts an empty list and renders a no-findings panel", async () => {
  const result = await createReportFindingsTool().run({ findings: [] }, toolContext());
  expect((result.data as Record<string, unknown>)["count"]).toBe(0);
  expect(result.text).toBe("ReportFindings: 0 findings.");
});

test("parseReport rejects findings missing mandatory fields", () => {
  expect(() => parseReport({ findings: [{ file: "a", summary: "x" }] })).toThrow(/failure_scenario/);
  expect(() => parseReport({ findings: [{ summary: "x", failure_scenario: "y" }] })).toThrow(/file/);
  expect(() => parseReport({ findings: "nope" })).toThrow(/array/);
});

test("the ReportFindings schema requires findings and is read-only", () => {
  const tool = createReportFindingsTool();
  expect(tool.name).toBe(REPORT_FINDINGS);
  expect(tool.inputSchema.required).toEqual(["findings"]);
  expect(tool.sideEffects).toBe("read");
  expect(tool.inputSchema.additionalProperties).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
