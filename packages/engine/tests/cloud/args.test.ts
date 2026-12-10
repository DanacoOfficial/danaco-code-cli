// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cloud/args.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Testy odczytu flag Danaco Environments oraz wiersza poleceń procesu sesji: flagi `--cloud`, `--environment` i `--teleport`, podpolecenie `runner` oraz argumenty uruchamiające Code CLI w trybie usługi.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { extractCloudArgs, parseRunnerArgs } from "@danaco-code-cli/engine/cloud/args.ts";
import { SERVICE_ARGUMENTS, buildSessionCommand } from "@danaco-code-cli/engine/cloud/process.ts";

test("cloud flags are removed from the arguments and read with their values", () => {
  const extracted = extractCloudArgs(["--cloud", "napraw testy", "-p", "--environment", "env-linux", "--model", "m"]);
  expect(extracted.argv).toEqual(["-p", "--model", "m"]);
  expect(extracted.cloud).toMatchObject({ cloud: "napraw testy", environment: "env-linux" });
});

test("a flag without a value is read as present and does not swallow the next flag", () => {
  const extracted = extractCloudArgs(["--cloud", "--environment=env-android", "--teleport"]);
  expect(extracted.argv).toEqual([]);
  expect(extracted.cloud).toEqual({ cloud: true, environment: "env-android", teleport: true });
});

test("the teleport flag accepts an identifier as a separate argument or after the equals sign", () => {
  expect(extractCloudArgs(["--teleport", "ses-1"]).cloud.teleport).toBe("ses-1");
  expect(extractCloudArgs(["--teleport=ses-2"]).cloud.teleport).toBe("ses-2");
});

test("arguments without cloud flags stay untouched", () => {
  const extracted = extractCloudArgs(["-p", "pytanie", "--resume", "abc"]);
  expect(extracted.argv).toEqual(["-p", "pytanie", "--resume", "abc"]);
  expect(extracted.cloud).toEqual({ cloud: undefined, environment: undefined, teleport: undefined });
});

test("the runner subcommand reads the environment, the name, the capacity and the work directory", () => {
  expect(parseRunnerArgs(["--environment", "env-1", "--name", "maszyna-7", "--max-sessions", "3", "--work-dir=/robocze"])).toEqual({
    environment: "env-1",
    name: "maszyna-7",
    maxSessions: 3,
    workDir: "/robocze",
    healthPort: undefined,
    });
    expect(parseRunnerArgs(["--health-port", "8787"]).healthPort).toBe(8787);
    expect(parseRunnerArgs(["--health-port=0"]).healthPort).toBe(0);
    expect(parseRunnerArgs(["--health-port", "70000"]).healthPort).toBeUndefined();
  expect(parseRunnerArgs(["--max-sessions", "zero"]).maxSessions).toBeUndefined();
  expect(parseRunnerArgs([]).maxSessions).toBeUndefined();
});

test("the session process is Code CLI in the service mode with the resume, model and permission flags", () => {
  const spec = { sessionId: "s1", cwd: "/robocze", environmentVariables: {} };
  expect(buildSessionCommand(spec, "danaco-code", null)).toEqual(["danaco-code", ...SERVICE_ARGUMENTS]);
  expect(buildSessionCommand({ ...spec, model: "m", permissionMode: "default", resumeLocalSessionId: "lokalna" }, "bun", "/src/cli.ts")).toEqual([
    "bun",
    "/src/cli.ts",
    ...SERVICE_ARGUMENTS,
    "--permission-mode",
    "default",
    "--model",
    "m",
    "--resume",
    "lokalna",
  ]);
  expect(SERVICE_ARGUMENTS).toContain("stream-json");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
