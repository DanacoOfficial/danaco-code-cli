// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy agentów Stop: porównanie portu z wynikiem pierwowzoru (wyjście, kod, pliki stanu).

import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stopCases } from "./stop-cases.ts";
import { portResult, prepareRoot } from "./stop-fixture.ts";
import type { StopResult } from "./stop-fixture.ts";

const EXPECTED = JSON.parse(readFileSync(join(import.meta.dir, "stop-expected.json"), "utf8")) as StopResult[];
const CASES = stopCases();
const ROOT = join(tmpdir(), `stop-agents-test-${process.pid}`);

describe("stop agents match the original server hooks", () => {
  test("the expected results cover every case", () => {
    expect(EXPECTED.length).toBe(CASES.length);
  });

  CASES.forEach((stopCase, index) => {
    test(stopCase.name + " (#" + index + ")", () => {
      const root = join(ROOT, String(index));
      prepareRoot(root, stopCase);
      const result = portResult(stopCase, root);
      rmSync(root, { recursive: true, force: true });
      const expected = EXPECTED[index] as StopResult;
      expect(result.stdout).toBe(expected.stdout);
      expect(result.stderr).toBe(expected.stderr);
      expect(result.exitCode).toBe(expected.exitCode);
      expect(result.files).toEqual(expected.files);
    });
  });
});
