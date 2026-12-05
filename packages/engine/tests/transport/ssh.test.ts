// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/transport/ssh.test.ts
// Responsibility:   Moduł ssh.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { SshTransport } from "@danaco-code-cli/engine/transport/ssh.ts";
import { TransportError } from "@danaco-code-cli/engine/transport/transport.ts";
import type { ExecutionTransport, SpawnOutcome, SpawnRequest, TransportFs } from "@danaco-code-cli/engine/transport/transport.ts";
import type { SshTargetDescriptor } from "@danaco-code-cli/config/targets.ts";

function outcome(partial: Partial<SpawnOutcome> = {}): SpawnOutcome {
  return { exitCode: 0, signal: null, timedOut: false, stdout: "", stderr: "", durationMs: 0, ...partial };
}

const unusedFs: TransportFs = {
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
  async mkdir() {
    throw new Error("nieużywane");
  },
  async exists() {
    throw new Error("nieużywane");
  },
  async realpath() {
    throw new Error("nieużywane");
  },
};

class FakeHost implements ExecutionTransport {
  readonly kind = "local" as const;
  readonly descriptor = { kind: "local" } as const;
  readonly fs: TransportFs = unusedFs;
  readonly requests: SpawnRequest[] = [];
  responder: (request: SpawnRequest) => SpawnOutcome;

  constructor(responder: (request: SpawnRequest) => SpawnOutcome = () => outcome()) {
    this.responder = responder;
  }

  async spawn(request: SpawnRequest): Promise<SpawnOutcome> {
    this.requests.push(request);
    return this.responder(request);
  }

  async close(): Promise<void> {
    return;
  }
}

function keyTarget(overrides: Partial<SshTargetDescriptor> = {}): SshTargetDescriptor {
  return {
    kind: "ssh",
    host: "host",
    port: 2222,
    user: "operator",
    keyFile: "/keys/id",
    knownHosts: "/kh",
    authMethod: "key",
    hostKeyCheck: "accept-new",
    remoteCwd: undefined,
    connectTimeoutS: 15,
    aliveIntervalS: 30,
    ...overrides,
  };
}

test("ssh: spawn buduje polecenie klienta z opcjami połączenia i poleceniem zdalnym", async () => {
  const host = new FakeHost();
  const transport = new SshTransport({ target: keyTarget(), host, sshProgram: "ssh" });
  await transport.spawn({ argv: ["ls", "-la"], cwd: "/work", env: { A: "1" } });
  const request = host.requests[0];
  if (request === undefined) throw new Error("brak żądania");
  const argv = request.argv;
  expect(argv[0]).toBe("ssh");
  expect(argv).toContain("-T");
  expect(argv).toContain("2222");
  expect(argv).toContain("operator@host");
  expect(argv).toContain("BatchMode=yes");
  expect(argv).toContain("StrictHostKeyChecking=accept-new");
  expect(argv).toContain("IdentitiesOnly=yes");
  expect(argv).toContain("UserKnownHostsFile=/kh");
  expect(argv).toContain("ConnectTimeout=15");
  expect(argv).toContain("/keys/id");
  const remote = argv.at(-1) ?? "";
  expect(remote).toContain("export A='1';");
  expect(remote).toContain("cd '/work' && exec 'ls' '-la'");
});

test("ssh: metoda agent pomija plik klucza i opcję IdentitiesOnly", async () => {
  const host = new FakeHost();
  const transport = new SshTransport({ target: keyTarget({ authMethod: "agent", keyFile: undefined }), host });
  await transport.spawn({ argv: ["uname"] });
  const argv = host.requests[0]?.argv ?? [];
  expect(argv).not.toContain("IdentitiesOnly=yes");
  expect(argv).not.toContain("-i");
});

test("ssh: zapis pliku przesyła treść na standardowe wejście polecenia cat", async () => {
  const host = new FakeHost();
  const transport = new SshTransport({ target: keyTarget(), host });
  await transport.fs.writeFile("/remote/file", "dane");
  const request = host.requests[0];
  if (request === undefined) throw new Error("brak żądania");
  expect(request.stdin).toBe("dane");
  expect(request.argv.at(-1)).toContain("cat > '/remote/file'");
});

test("ssh: odczyt metadanych rozpoznaje katalog i prawa dostępu", async () => {
  const host = new FakeHost(() => outcome({ stdout: "4096|1700000000|41ed|directory\n" }));
  const transport = new SshTransport({ target: keyTarget(), host });
  const info = await transport.fs.stat("/remote/dir");
  expect(info.isDirectory).toBe(true);
  expect(info.isFile).toBe(false);
  expect(info.modifiedMs).toBe(1700000000000);
});

test("ssh: sprawdzenie obecności zwraca wynik kodu wyjścia", async () => {
  const host = new FakeHost(() => outcome({ exitCode: 1 }));
  const transport = new SshTransport({ target: keyTarget(), host });
  expect(await transport.fs.exists("/remote/missing")).toBe(false);
});

test("ssh: nieudany odczyt pliku zgłasza błąd transportu", async () => {
  const host = new FakeHost(() => outcome({ exitCode: 1, stderr: "No such file" }));
  const transport = new SshTransport({ target: keyTarget(), host });
  await expect(transport.fs.readFile("/remote/missing")).rejects.toBeInstanceOf(TransportError);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
