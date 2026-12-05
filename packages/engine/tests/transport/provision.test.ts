// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/transport/provision.test.ts
// Responsibility:   Moduł provision.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ensureEngine, ProvisionError } from "@danaco-code-cli/engine/transport/provision.ts";
import type { ExecutionTransport, SpawnOutcome, SpawnRequest, TransportFs } from "@danaco-code-cli/engine/transport/transport.ts";
import type { ProvisionSettings } from "@danaco-code-cli/config/targets.ts";

function outcome(partial: Partial<SpawnOutcome> = {}): SpawnOutcome {
  return { exitCode: 0, signal: null, timedOut: false, stdout: "", stderr: "", durationMs: 0, ...partial };
}

class FakeTransport implements ExecutionTransport {
  readonly kind = "ssh" as const;
  readonly descriptor = {
    kind: "ssh" as const,
    host: "host",
    port: 22,
    user: undefined,
    keyFile: undefined,
    knownHosts: undefined,
    authMethod: "key" as const,
    hostKeyCheck: "accept-new" as const,
    remoteCwd: undefined,
    connectTimeoutS: 15,
    aliveIntervalS: 30,
  };
  readonly createdDirs: string[] = [];
  readonly fs: TransportFs;
  readonly handler: (request: SpawnRequest) => SpawnOutcome;

  constructor(handler: (request: SpawnRequest) => SpawnOutcome) {
    this.handler = handler;
    const dirs = this.createdDirs;
    this.fs = {
      async readFile() {
        throw new Error("nieużywane");
      },
      async writeFile() {
        throw new Error("nieużywane");
      },
      async stat() {
        throw new Error("nieużywane");
      },
      async list() {
        throw new Error("nieużywane");
      },
      async remove() {
        throw new Error("nieużywane");
      },
      async mkdir(path: string) {
        dirs.push(path);
      },
      async exists() {
        return false;
      },
      async realpath(path: string) {
        return path;
      },
    };
  }

  async spawn(request: SpawnRequest): Promise<SpawnOutcome> {
    return this.handler(request);
  }

  async close(): Promise<void> {
    return;
  }
}

const binaryPath = "/opt/danaco/bin/danaco-code";

function settings(overrides: Partial<ProvisionSettings> = {}): ProvisionSettings {
  return {
    enable: true,
    installDir: "/opt/danaco/bin",
    binaryName: "danaco-code",
    decodeCommand: "base64 -d",
    sourcePath: "/local/danaco-code",
    programs: [],
    ...overrides,
  };
}

test("provision: wykrycie obecnego programu kończy pracę bez przenoszenia", async () => {
  let transfers = 0;
  const transport = new FakeTransport((request) => {
    if (request.argv[0] === binaryPath) return outcome({ stdout: "danaco-code 1.1.0\n" });
    if (request.argv[0] === "sh") transfers += 1;
    return outcome();
  });
  const result = await ensureEngine(transport, settings());
  expect(result.status).toBe("present");
  expect(result.binaryPath).toBe(binaryPath);
  expect(result.version).toBe("danaco-code 1.1.0");
  expect(transfers).toBe(0);
});

test("provision: nieobecny program jest przenoszony, uprawniany i weryfikowany", async () => {
  let installed = false;
  const steps: string[] = [];
  const transport = new FakeTransport((request) => {
    const [program, arg1, arg2] = request.argv;
    if (program === binaryPath && request.argv.includes("--version"))
      return installed ? outcome({ stdout: "danaco-code 1.1.0\n" }) : outcome({ exitCode: 127 });
    if (program === "sh" && arg1 === "-c" && (arg2 ?? "").startsWith("base64 -d")) {
      installed = true;
      steps.push("transfer");
      return outcome();
    }
    if (program === "chmod") {
      steps.push("chmod");
      return outcome();
    }
    return outcome();
  });
  const bytes = new TextEncoder().encode("binarka");
  const result = await ensureEngine(transport, settings(), { readLocalBinary: async () => bytes });
  expect(result.status).toBe("provisioned");
  expect(result.version).toBe("danaco-code 1.1.0");
  expect(steps).toEqual(["transfer", "chmod"]);
  expect(transport.createdDirs).toContain("/opt/danaco/bin");
});

test("provision: brak programu przy wyłączonym prowisjonowaniu zgłasza błąd", async () => {
  const transport = new FakeTransport(() => outcome({ exitCode: 127 }));
  await expect(ensureEngine(transport, settings({ enable: false }))).rejects.toMatchObject({
    code: "ERR_PROVISION_DISABLED",
  });
});

test("provision: brak źródła programu zgłasza błąd prowisjonowania", async () => {
  const transport = new FakeTransport(() => outcome({ exitCode: 127 }));
  const promise = ensureEngine(transport, settings({ sourcePath: undefined }));
  await expect(promise).rejects.toBeInstanceOf(ProvisionError);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
