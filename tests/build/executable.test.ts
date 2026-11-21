// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy pliku wykonywalnego: plik odpowiada na `--version` oraz `--help` poza katalogiem repozytorium,
// a polecenie budowy osadza wątek roboczy odczytu PDF, który uruchamia się ze źródeł.

import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPOSITORY = resolve(import.meta.dir, "..", "..");

test.skipIf(process.platform !== "linux" || process.arch !== "x64")(
  "plik wykonywalny odpowiada na --version i --help poza katalogiem repozytorium",
  () => {
    const output = mkdtempSync(join(tmpdir(), "danaco-build-"));
    const outside = mkdtempSync(join(tmpdir(), "danaco-run-"));
    try {
      const build = spawnSync("bun", ["scripts/build-exe.ts"], {
        cwd: REPOSITORY,
        encoding: "utf8",
        env: { ...process.env, DANACO_BUILD_TARGETS: "bun-linux-x64", DANACO_BUILD_OUTPUT_DIR: output },
      });
      expect(build.status).toBe(0);
      const executable = join(output, "danaco-code-linux-x64");
      const version = spawnSync(executable, ["--version"], { cwd: outside, encoding: "utf8" });
      expect(version.status).toBe(0);
      expect(version.stdout).toContain("Danaco Code");
      const help = spawnSync(executable, ["--help"], { cwd: outside, encoding: "utf8" });
      expect(help.status).toBe(0);
      expect(help.stdout).toContain("--version");
    } finally {
      rmSync(output, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  },
  120_000,
);

const PDF_PROBE = "tests/build/fixtures/pdf-probe.ts";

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
  const run = spawnSync("bun", ["scripts/build-exe.ts", "--dry-run"], {
    cwd: REPOSITORY,
    encoding: "utf8",
    env: { ...process.env, DANACO_BUILD_TARGETS: "bun-linux-x64" },
  });
  expect(run.status).toBe(0);
  expect(run.stdout).toContain("src/tools/native/media/backends/pdf-worker.ts");
  expect(run.stdout).toContain("--root .");
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
