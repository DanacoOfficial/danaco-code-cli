// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/integration/build/executable.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Testy polecenia budowy: wątek roboczy odczytu PDF uruchamia się ze źródeł, a polecenie budowy osadza go w pliku wykonywalnym jako dodatkowy punkt wejścia oraz używa punktu wejścia osadzającego komponenty.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const REPOSITORY = resolve(import.meta.dir, "..", "..", "..");

const PDF_PROBE = "tests/integration/build/fixtures/pdf-probe.ts";

interface ProbeResult {
  ok: boolean;
  pages?: number;
  message?: string;
}

function parseProbe(stdout: string): ProbeResult {
  return JSON.parse(stdout.trim().split("\n").pop() ?? "{}") as ProbeResult;
}

test("wątek roboczy PDF uruchamia się ze źródeł i otwiera dokument", () => {
  const run = spawnSync("bun", [PDF_PROBE], { cwd: REPOSITORY, encoding: "utf8" });
  expect(run.status).toBe(0);
  expect(parseProbe(run.stdout)).toEqual({ ok: true, pages: 1 });
});

test("polecenie budowy osadza wątek roboczy PDF jako dodatkowy punkt wejścia", () => {
  const run = spawnSync("bun", ["tools/build/build-exe.ts", "--dry-run"], {
    cwd: REPOSITORY,
    encoding: "utf8",
    env: { ...process.env, DANACO_CODE_CLI_BUILD_TARGETS: "bun-linux-x64" },
  });
  expect(run.status).toBe(0);
  expect(run.stdout).toContain("src/tools/native/media/backends/pdf-worker.ts");
  expect(run.stdout).toContain("--root .");
  expect(run.stdout).toContain("build/entries/linux-x64/entry.ts");
  expect(run.stdout).toContain("--compile-autoload-package-json");
  expect(run.stdout).not.toContain("--external");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
