// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/tests/cloud/cli.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Testy procesu Code CLI z flagami Danaco Environments i sterowania zdalnego: opis użycia, komunikat „usługa niedostępna (do dokończenia)” bez adresu interfejsu i kod wyjścia 69, sesja w chmurze w trybie wydruku oraz w trybie usługi z protokołem wierszy JSON, obsługiwana przez usługę zgodną z umową.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchRunnerFor, startGateway } from "../../../../packages/engine/tests/cloud/support/helpers.ts";
import type { LaunchedRunner, Started } from "../../../../packages/engine/tests/cloud/support/helpers.ts";

const CLI = new URL("../../src/cli.ts", import.meta.url).pathname;

let started: Started | undefined;
let runner: LaunchedRunner | undefined;
let home = "";

afterEach(async () => {
  await runner?.stop();
  runner = undefined;
  await started?.gateway.stop();
  started = undefined;
  if (home !== "") rmSync(home, { recursive: true, force: true });
  home = "";
});

/** Ten interfejs opisuje wynik uruchomienia procesu Code CLI. */
interface Run {
  code: number;
  out: string;
  err: string;
}

/** Ta funkcja uruchamia Code CLI w izolowanym katalogu domowym z podanymi zmiennymi środowiska i wejściem. */
async function runCli(args: string[], extraEnv: Record<string, string> = {}, input = ""): Promise<Run> {
  home = home === "" ? mkdtempSync(join(tmpdir(), "danaco-cli-")) : home;
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "",
    HOME: home,
    XDG_CONFIG_HOME: join(home, "config"),
    XDG_DATA_HOME: join(home, "data"),
    XDG_CACHE_HOME: join(home, "cache"),
    XDG_STATE_HOME: join(home, "state"),
    ...extraEnv,
  };
  const child = Bun.spawn([process.execPath, CLI, ...args], { env, cwd: home, stdin: new Blob([input]), stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { code, out, err };
}

test("the usage description lists the cloud and remote control flags and subcommands", async () => {
  const run = await runCli(["--help"]);
  expect(run.code).toBe(0);
  for (const fragment of ["--cloud", "--environment", "--teleport", "--remote-control", "--remote-control-session-name-prefix", "runner", "remote-control"]) {
    expect(run.out).toContain(fragment);
  }
}, 30000);

test("the version is printed without touching the cloud modes", async () => {
  const run = await runCli(["--version"]);
  expect(run.code).toBe(0);
  expect(run.out).toContain("Danaco Code 1.1.0");
}, 30000);

test("every cloud mode of the process without the interface address prints the pending message and exits with 69", async () => {
  for (const args of [["--cloud", "zadanie", "-p"], ["--environment", "env-linux", "-p", "x"], ["--teleport", "ses-1"], ["runner"], ["remote-control", "telefon"]]) {
    const run = await runCli(args, { DANACO_CODE_CLI_ACCESS_KEY: "klucz" });
    expect(run.code).toBe(69);
    expect(run.err).toContain("usługa niedostępna (do dokończenia): adres interfejsu danaco-code (DANACO_CODE_CLI_CODE_API_URL)");
    expect(run.out).toBe("");
  }
}, 120000);

test("the process prints the answer of a cloud session in print mode and the session stays in the cloud", async () => {
  started = startGateway();
  runner = launchRunnerFor(started);
  const run = await runCli(["--cloud", "opis zadania", "-p"], { ...started.env, DANACO_CODE_CLI_ACCESS_KEY: started.gateway.token });
  expect(run.err).toContain("działa w środowisku Linux");
  expect(run.out).toContain("echo: opis zadania");
  expect(run.code).toBe(0);
  expect([...started.gateway.sessions.values()][0]!.status).not.toBe("archived");
}, 60000);

test("the process serves the control requests of the desktop application over standard input and output", async () => {
  started = startGateway();
  runner = launchRunnerFor(started, "env-android");
  const rows = [
    { type: "control_request", request_id: "p1", request: { subtype: "list_environments" } },
    { type: "control_request", request_id: "p2", request: { subtype: "initialize", environment: "Android" } },
    { type: "user", message: { role: "user", content: "z aplikacji" }, parent_tool_use_id: null },
  ];
  const run = await runCli(["--cloud", "--input-format", "stream-json", "--output-format", "stream-json"], { ...started.env, DANACO_CODE_CLI_ACCESS_KEY: started.gateway.token }, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  expect(run.code).toBe(0);
  const lines = run.out.trim().split("\n").map((line) => JSON.parse(line) as Record<string, any>);
  expect(lines.find((row) => row["response"]?.request_id === "p1")!["response"]["response"]["environments"]).toHaveLength(4);
  expect(lines.find((row) => row["subtype"] === "init")!["environment"]["id"]).toBe("env-android");
  expect(run.out).toContain("echo: z aplikacji");
}, 60000);

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
