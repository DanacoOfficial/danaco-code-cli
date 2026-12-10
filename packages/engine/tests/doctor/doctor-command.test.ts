// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/doctor/doctor-command.test.ts
// Responsibility:   Testy polecenia `danaco-code doctor`: kontrole systemu, adresu interfejsu, poświadczenia, katalogów, komponentów i serwerów MCP, wypisywane wiersze oraz kod wyjścia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { doctorUsage, runDoctor, runDoctorChecks } from "@danaco-code-cli/engine/doctor/doctor-command.ts";
import { useLanguage } from "@danaco-code-cli/i18n/catalog.ts";
import type { DoctorDeps } from "@danaco-code-cli/engine/doctor/doctor-command.ts";

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "doctor-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function deps(overrides: Partial<DoctorDeps> = {}): DoctorDeps & { lines: string[] } {
  const lines: string[] = [];
  return {
    env: {
      HOME: root,
      XDG_CONFIG_HOME: join(root, "config"),
      XDG_DATA_HOME: join(root, "data"),
      XDG_CACHE_HOME: join(root, "cache"),
      XDG_STATE_HOME: join(root, "state"),
      DANACO_CODE_CLI_CODE_API_URL: "http://127.0.0.1:9/v1/code",
    },
    cwd: root,
    version: "1.1.0",
    platform: "linux",
    arch: "x64",
    runtime: "Bun test",
    credentialSource: async () => "login",
    componentIssues: async () => [],
    out: (line) => lines.push(line),
    lines,
    ...overrides,
  } as DoctorDeps & { lines: string[] };
}

test("help prints the usage and exits with code 0", async () => {
  const d = deps();
  expect(await runDoctor(["--help"], d)).toBe(0);
  expect(d.lines).toEqual([doctorUsage()]);
});

test("an unknown argument prints the usage and exits with code 2", async () => {
  const d = deps();
  expect(await runDoctor(["--napraw"], d)).toBe(2);
  expect(d.lines).toEqual([doctorUsage()]);
});

test("a supported system reports its component target", async () => {
  const checks = await runDoctorChecks(deps());
  const system = checks.find((item) => item.name === "System");
  expect(system?.state).toBe("ok");
  expect(system?.detail).toContain("linux x64, Bun test");
});

test("an unsupported system is an error", async () => {
  const checks = await runDoctorChecks(deps({ platform: "sunos", arch: "sparc" }));
  expect(checks.find((item) => item.name === "System")?.state).toBe("error");
  expect(checks.find((item) => item.name === "Components")?.state).toBe("error");
});

test("a missing credential is an error with the login hint", async () => {
  const checks = await runDoctorChecks(deps({ credentialSource: async () => null }));
  const credential = checks.find((item) => item.name === "Credential");
  expect(credential?.state).toBe("error");
  expect(credential?.detail).toContain("danaco-code login");
});

test("a failing credential store is reported instead of thrown", async () => {
  const checks = await runDoctorChecks(deps({ credentialSource: async () => { throw new Error("store locked"); } }));
  expect(checks.find((item) => item.name === "Credential")?.detail).toContain("store locked");
});

test("missing product directories are warnings, not errors", async () => {
  const checks = await runDoctorChecks(deps());
  const directories = checks.filter((item) => item.name.startsWith("Directory: "));
  expect(directories).toHaveLength(4);
  for (const item of directories) expect(item.state).toBe("warning");
});

test("missing components are listed by name", async () => {
  const checks = await runDoctorChecks(deps({ componentIssues: async () => ["ripgrep", "nurt"] }));
  const components = checks.find((item) => item.name === "Components");
  expect(components?.state).toBe("error");
  expect(components?.detail).toContain("ripgrep, nurt");
});

test("no configured MCP servers is reported as ok", async () => {
  const checks = await runDoctorChecks(deps());
  const mcp = checks.find((item) => item.name === "MCP servers");
  expect(mcp?.state).toBe("ok");
  expect(mcp?.detail).toBe("no servers configured");
});

test("a healthy installation prints marked lines and exits with code 0", async () => {
  const d = deps();
  expect(await runDoctor([], d)).toBe(0);
  expect(d.lines[0]).toBe("[ok]      Danaco Code: 1.1.0");
  expect(d.lines.at(-1)).toBe("Result: no errors (warnings: 4).");
});

test("any error makes the exit code 1 and the summary counts it", async () => {
  const d = deps({ credentialSource: async () => null });
  expect(await runDoctor([], d)).toBe(1);
  expect(d.lines.some((line) => line.startsWith("[error]   Credential: "))).toBe(true);
  expect(d.lines.at(-1)).toBe("Result: errors: 1, warnings: 4.");
});

test("the report follows the process language with aligned marks", async () => {
  const d = deps({ credentialSource: async () => null });
  useLanguage("pl");
  try {
    expect(await runDoctor([], d)).toBe(1);
  } finally {
    useLanguage("en");
  }
  expect(d.lines[0]).toBe("[ok]    Danaco Code: 1.1.0");
  expect(d.lines.some((line) => line.startsWith("[błąd]  Poświadczenie: nie zalogowano"))).toBe(true);
  expect(d.lines.at(-1)).toBe("Wynik: błędy: 1, uwagi: 4.");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
