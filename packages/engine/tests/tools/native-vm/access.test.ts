// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native-vm/access.test.ts
// Responsibility:   Testy dostępu do maszyn puli lokalnej przez transport SSH Code CLI: argumenty polecenia i kopiowania plików, postać polecenia zgodna z POSIX oraz bez zmian, a także brak zdublowanego modułu SSH w puli lokalnej. Testy nie uruchamiają procesów: mechanizm uruchamiania procesów kontekstu jest mockiem.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SpawnOutcome, SpawnRequest } from "@danaco-code-cli/engine/tools/native/core/contract.ts";
import { copyArguments, descriptorOf, keyFile, powershellQuote, sshAnswers, sshRun, unixQuote } from "@danaco-code-cli/engine/tools/native/vm/local/access.ts";
import type { SshTarget } from "@danaco-code-cli/engine/tools/native/vm/local/access.ts";
import { readLocalSettings } from "@danaco-code-cli/engine/tools/native/vm/local/settings.ts";
import type { LocalContext } from "@danaco-code-cli/engine/tools/native/vm/local/stack.ts";

const target: SshTarget = { host: "127.0.0.1", port: 2222, user: "danaco", knownHosts: "/tmp/sesja/known_hosts" };

function outcome(partial: Partial<SpawnOutcome> = {}): SpawnOutcome {
  return { pid: 1, exitCode: 0, signal: null, timedOut: false, stopped: false, stdout: "", stderr: "", stdoutPath: "", stderrPath: "", stdoutChars: 0, stderrChars: 0, durationMs: 1, ...partial };
}

function fakeLocal(requests: SpawnRequest[], result: Partial<SpawnOutcome> = {}): LocalContext {
  const context = {
    env: { HOME: "/tmp/dom", PATH: "" },
    signal: new AbortController().signal,
    spawn: async (request: SpawnRequest): Promise<SpawnOutcome> => {
      requests.push(request);
      return outcome(result);
    },
  };
  return {
    call: { context, settings: { numbers: { CAPTURE_CHARS: 1234 } } },
    host: { cpus: 1, memoryMb: 1, diskFreeGb: 1, acceleration: { kind: "tcg", hardware: false, warning: "" }, programs: { ssh: "/usr/bin/ssh", scp: "/usr/bin/scp" } },
    runtime: { kind: "docker", program: "docker", run: () => Promise.reject(new Error("nieużywane")) },
    stateDir: "/tmp/stan",
    settings: readLocalSettings({ HOME: "/tmp/dom" }),
  } as unknown as LocalContext;
}

test("polecenie w maszynie przechodzi przez transport SSH i niesie opcje połączenia z deskryptora", async () => {
  const requests: SpawnRequest[] = [];
  const local = fakeLocal(requests, { stdout: "gotowe\n" });
  const result = await sshRun(local, target, "echo gotowe", { stdin: "dane" });
  expect(result.stdout).toBe("gotowe\n");
  const argv = requests[0]?.argv ?? [];
  expect(argv[0]).toBe("/usr/bin/ssh");
  expect(argv.slice(1, 4)).toEqual(["-T", "-p", "2222"]);
  expect(argv).toContain("BatchMode=yes");
  expect(argv).toContain("StrictHostKeyChecking=accept-new");
  expect(argv).toContain("IdentitiesOnly=yes");
  expect(argv).toContain("UserKnownHostsFile=/tmp/sesja/known_hosts");
  expect(argv).toContain("ConnectTimeout=10");
  expect(argv).toContain("ServerAliveInterval=30");
  expect(argv[argv.indexOf("-i") + 1]).toBe(keyFile(local));
  expect(argv[argv.length - 2]).toBe("danaco@127.0.0.1");
  expect(argv[argv.length - 1]).toBe("exec 'sh' '-c' 'echo gotowe'");
  expect(requests[0]?.stdin).toBe("dane");
  expect(requests[0]?.captureChars).toBe(1234);
  expect(requests[0]?.timeoutMs).toBe(60000);
});

test("apostrofy w poleceniu są zabezpieczone, a postać raw przekazuje polecenie bez zmian", async () => {
  const requests: SpawnRequest[] = [];
  const local = fakeLocal(requests);
  await sshRun(local, target, "echo 'a b'");
  expect(requests[0]?.argv.at(-1)).toBe("exec 'sh' '-c' 'echo '\\''a b'\\'''");
  await sshRun(local, { ...target, shell: "raw" }, "powershell -NoProfile -EncodedCommand AAAA; exit $LASTEXITCODE", { timeoutMs: 5000 });
  expect(requests[1]?.argv.at(-1)).toBe("powershell -NoProfile -EncodedCommand AAAA; exit $LASTEXITCODE");
  expect(requests[1]?.argv).toContain("StrictHostKeyChecking=accept-new");
  expect(requests[1]?.timeoutMs).toBe(5000);
});

test("gotowość maszyny wymaga kodu zero i oczekiwanego tekstu oraz używa limitu próby", async () => {
  const requests: SpawnRequest[] = [];
  expect(await sshAnswers(fakeLocal(requests, { stdout: "gotowe" }), target, "echo gotowe", "gotowe")).toBe(true);
  expect(requests[0]?.timeoutMs).toBe(15000);
  expect(await sshAnswers(fakeLocal([], { stdout: "inne" }), target, "echo gotowe", "gotowe")).toBe(false);
  expect(await sshAnswers(fakeLocal([], { stdout: "gotowe", exitCode: 255 }), target, "echo gotowe", "gotowe")).toBe(false);
});

test("kopiowanie plików używa tych samych opcji połączenia co polecenia i ujmuje IPv6 w nawiasy", async () => {
  const requests: SpawnRequest[] = [];
  const local = fakeLocal(requests);
  await sshRun(local, target, "true");
  const sshOptions = (requests[0]?.argv ?? []).slice(4, -2);
  const upload = await copyArguments(local, target, "to", "/tmp/a.tar.gz", "/tmp/b.tar.gz");
  expect(upload.slice(0, 4)).toEqual(["/usr/bin/scp", "-q", "-P", "2222"]);
  expect(upload.slice(4, -2)).toEqual(sshOptions);
  expect(upload.slice(-2)).toEqual(["/tmp/a.tar.gz", "danaco@127.0.0.1:/tmp/b.tar.gz"]);
  const download = await copyArguments(local, { ...target, host: "::1" }, "from", "/tmp/a", "/tmp/b");
  expect(download.slice(-2)).toEqual(["danaco@[::1]:/tmp/b", "/tmp/a"]);
});

test("deskryptor celu SSH odwzorowuje ustawienia puli", () => {
  const descriptor = descriptorOf(fakeLocal([]), target);
  expect(descriptor).toMatchObject({ kind: "ssh", host: "127.0.0.1", port: 2222, user: "danaco", authMethod: "key", hostKeyCheck: "accept-new", connectTimeoutS: 10, aliveIntervalS: 30 });
});

test("cytowanie powłok", () => {
  expect(unixQuote("a'b")).toBe("'a'\\''b'");
  expect(powershellQuote("a'b")).toBe("'a''b'");
});

test("pula lokalna nie zawiera własnego modułu SSH i nie składa opcji połączenia SSH", () => {
  const directory = join(import.meta.dir, "../../../src/tools/native/vm/local");
  expect(existsSync(join(directory, "ssh.ts"))).toBe(false);
  const source = readFileSync(join(directory, "access.ts"), "utf8");
  expect(source).toContain("transport/ssh.ts");
  expect(source).not.toContain("StrictHostKeyChecking");
  expect(source).not.toContain("BatchMode");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
