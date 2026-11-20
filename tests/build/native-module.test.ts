// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy leniwego ładowania bibliotek natywnych warstwy mediów: brak biblioteki zgłaszany jest
// kontrolowanym błędem narzędzia ze wskazaniem sektora provisioningu komponentów, a pakiet
// wykonywalny uruchamia się i odpowiada na `--version` oraz `--help` poza katalogiem repozytorium.

import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ToolError } from "../../src/tools/native/core/index.ts";
import {
  NATIVE_MODULE_MISSING,
  loadNativeModule,
  requireNativeModule,
} from "../../src/tools/native/media/backends/native-module.ts";

const REPOSITORY = resolve(import.meta.dir, "..", "..");
const NATIVE_LIBRARIES = ["@hyzyla/pdfium", "node-av-lgpl", "sherpa-onnx-node", "tesseract.js"];

async function rejection(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  return undefined;
}

test("loadNativeModule zwraca moduł, gdy ładowanie się powiedzie", async () => {
  const loaded = await loadNativeModule("biblioteka-testowa", "testu", async () => ({ value: 7 }));
  expect(loaded.value).toBe(7);
});

test("loadNativeModule zgłasza brakujący pakiet kontrolowanym błędem ze wskazaniem provisioningu", async () => {
  const absent = "danaco-pakiet-nieistniejacy-w-srodowisku";
  const failure = await rejection(() => loadNativeModule(absent, "dekodowania", () => import(absent)));
  expect(failure).toBeInstanceOf(ToolError);
  const error = failure as ToolError;
  expect(error.code).toBe(NATIVE_MODULE_MISSING);
  expect(error.message).toContain(absent);
  expect(error.message).toContain("dekodowania");
  expect(error.hint).toContain("provisioning");
});

test("loadNativeModule opakowuje także błąd ładowania istniejącej biblioteki", async () => {
  const failure = await rejection(() =>
    loadNativeModule("sherpa-onnx-node", "rozpoznawania mowy", async () => {
      throw new Error("nieprawidłowa architektura pliku .node");
    }),
  );
  expect(failure).toBeInstanceOf(ToolError);
  expect((failure as ToolError).code).toBe(NATIVE_MODULE_MISSING);
  expect((failure as ToolError).message).toContain("nieprawidłowa architektura pliku .node");
});

test("requireNativeModule zgłasza błąd synchronicznego ładowania kontrolowanym błędem", () => {
  let thrown: unknown;
  try {
    requireNativeModule("sherpa-onnx-node", "syntezy mowy", () => {
      throw new Error("Cannot find module");
    });
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(ToolError);
  expect((thrown as ToolError).code).toBe(NATIVE_MODULE_MISSING);
  expect((thrown as ToolError).hint).toContain("provisioning");
});

test("requireNativeModule zwraca moduł, gdy ładowanie się powiedzie", () => {
  expect(requireNativeModule("biblioteka-testowa", "testu", () => 42)).toBe(42);
});

test("polecenie budowy wyłącza biblioteki natywne z pakietu", () => {
  const run = spawnSync("bun", ["scripts/build-exe.ts", "--dry-run"], {
    cwd: REPOSITORY,
    encoding: "utf8",
    env: { ...process.env, DANACO_BUILD_TARGETS: "bun-linux-x64" },
  });
  expect(run.status).toBe(0);
  for (const library of NATIVE_LIBRARIES) expect(run.stdout).toContain(`--external ${library}`);
});

test.skipIf(process.platform !== "linux" || process.arch !== "x64")(
  "pakiet wykonywalny odpowiada na --version i --help poza katalogiem repozytorium",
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
  code?: string;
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

test.skipIf(process.platform !== "linux" || process.arch !== "x64")(
  "pakiet wykonywalny uruchamia wątek roboczy PDF poza katalogiem repozytorium",
  () => {
    const output = mkdtempSync(join(tmpdir(), "danaco-probe-build-"));
    const outside = mkdtempSync(join(tmpdir(), "danaco-probe-run-"));
    try {
      const build = spawnSync("bun", ["scripts/build-exe.ts"], {
        cwd: REPOSITORY,
        encoding: "utf8",
        env: { ...process.env, DANACO_BUILD_TARGETS: "bun-linux-x64", DANACO_BUILD_OUTPUT_DIR: output, DANACO_BUILD_ENTRY: PDF_PROBE },
      });
      expect(build.status).toBe(0);
      const run = spawnSync(join(output, "danaco-code-linux-x64"), [], { cwd: outside, encoding: "utf8" });
      expect(run.status).toBe(0);
      const result = parseProbe(run.stdout);
      // Wątek uruchomił się; bez biblioteki pdfium obok pakietu wynikiem jest kontrolowany błąd, nie brak pliku wątku.
      if (result.ok) expect(result.pages).toBe(1);
      else {
        expect(result.code).toBe(NATIVE_MODULE_MISSING);
        expect(result.message).toContain("@hyzyla/pdfium");
      }
    } finally {
      rmSync(output, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  },
  120_000,
);

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
