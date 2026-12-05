// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native/remote-files.test.ts
// Responsibility:   Testy narzędzi plików i powłoki na celu zdalnym: Read, Stat, SearchFile, SearchContent, Write, Edit, Delete i Bash kierują operacje przez transport celu, a ścieżki rozwiązują względem celu. Transport jest mockiem w pamięci.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DeliveryEvent } from "@danaco-code-cli/engine/tools/native/core/index.ts";
import { createHarness } from "@danaco-code-cli/engine/tools/native/core/testing.ts";
import type { TestHarness } from "@danaco-code-cli/engine/tools/native/core/testing.ts";
import { deleteTool } from "@danaco-code-cli/engine/tools/native/files/delete/index.ts";
import { read, searchContent, searchFile, stat } from "@danaco-code-cli/engine/tools/native/files/index.ts";
import { edit, write } from "@danaco-code-cli/engine/tools/native/files/write/index.ts";
import { createNative } from "@danaco-code-cli/engine/tools/native/index.ts";
import { bash, powershell } from "@danaco-code-cli/engine/tools/native/terminal/index.ts";
import type { SpawnRequest } from "@danaco-code-cli/engine/transport/transport.ts";
import { FakeTransport, HOME } from "./fake-transport.ts";
import type { Responder } from "./fake-transport.ts";

const harnesses: TestHarness[] = [];

afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.cleanup();
});

function harness(remote: FakeTransport | undefined): TestHarness {
  const created = createHarness([read, searchFile, searchContent, stat, write, edit, deleteTool, bash, powershell], {
    program: "files",
    env: { DANACO_CODE_CLI_TOOLS_CORE_RESULT_LIMIT: "20000", DANACO_CODE_CLI_TOOLS_CORE_REMOTE_RECONNECT_DELAY_MS: "1" },
    ...(remote === undefined ? {} : { overrides: { target: remote } }),
  });
  harnesses.push(created);
  return created;
}

async function call(created: TestHarness, tool: string, input: Record<string, unknown>): Promise<{ isError: boolean; text: string; data: Record<string, unknown> }> {
  const receipt = created.executor.submit(tool, input);
  const result = await created.channel.result(receipt.id);
  return { isError: result.isError, text: String((result as { text?: string }).text ?? ""), data: (result.data ?? {}) as Record<string, unknown> };
}

function program(request: SpawnRequest): string {
  return request.argv[0] ?? "";
}

test("Read: plik z celu zdalnego jest czytany przez transport, ścieżka względna wychodzi od katalogu celu", async () => {
  const remote = new FakeTransport();
  remote.files.set(HOME + "/a.txt", "alfa\nbeta\n");
  const result = await call(harness(remote), "Read", { file_path: "a.txt" });
  expect(result.isError).toBe(false);
  expect(result.text).toContain("sha256=");
  expect(result.text).toContain("alfa");
  expect(result.text).toContain("beta");
  expect(result.data["path"]).toBe(HOME + "/a.txt");
});

test("Read: brak pliku na celu zdalnym daje błąd not_found, a katalog is_directory", async () => {
  const remote = new FakeTransport();
  const created = harness(remote);
  expect((await call(created, "Read", { file_path: "brak.txt" })).text).toContain("not_found");
  expect((await call(created, "Read", { file_path: "/tmp" })).text).toContain("is_directory");
});

test("Read: plik binarny na celu zdalnym jest rozpoznany po znaku zastępczym", async () => {
  const remote = new FakeTransport();
  remote.files.set(HOME + "/b.bin", "abc\uFFFDdef");
  expect((await call(harness(remote), "Read", { file_path: "b.bin" })).text).toContain("binary_file");
});

test("Read: obraz na celu zdalnym jest odrzucony z jasnym komunikatem", async () => {
  const remote = new FakeTransport();
  remote.files.set(HOME + "/x.png", "png");
  expect((await call(harness(remote), "Read", { file_path: "x.png" })).text).toContain("unsupported_remote");
});

test("Stat: metadane z celu zdalnego pochodzą z programu stat na celu", async () => {
  const remote = new FakeTransport((request) => (program(request) === "stat" ? { stdout: "regular file|12|1700000000|644|agent:agent\n" } : undefined));
  const result = await call(harness(remote), "Stat", { paths: ["a.txt"], columns: ["type", "size", "mode", "account"] });
  expect(result.isError).toBe(false);
  expect(result.text).toContain("file");
  expect(result.text).toContain("644");
  expect(result.text).toContain("agent:agent");
  expect(remote.work()[0]?.argv.slice(-1)[0]).toBe(HOME + "/a.txt");
});

test("Stat: brak wpisu na celu zdalnym jest oznaczony jako missing", async () => {
  const remote = new FakeTransport((request) => (program(request) === "stat" ? { exitCode: 1, stderr: "brak\n" } : undefined));
  const result = await call(harness(remote), "Stat", { paths: ["nie-ma.txt"] });
  expect(result.text).toContain("missing");
});

test("SearchFile: wykaz plików celu zdalnego pochodzi z jednego wywołania find, z metadanymi", async () => {
  const records = ["f\t12\t1700000000.0\t644\tsrc/a.ts", "f\t5\t1700000001.0\t644\tsrc/b.md", "d\t0\t1700000000.0\t755\tsrc"].join("\0") + "\0";
  const remote = new FakeTransport((request) => {
    if (program(request) === "git") return { exitCode: 128, stderr: "fatal: not a git repository\n" };
    return program(request) === "find" ? { stdout: records } : undefined;
  });
  remote.directories.add("/work/praca");
  const result = await call(harness(remote), "SearchFile", { pattern: "**/*.ts", path: "/work/praca" });
  expect(result.isError).toBe(false);
  expect(result.text).toContain("a.ts");
  expect(result.text).not.toContain("b.md");
  const find = remote.work().find((request) => program(request) === "find") as SpawnRequest;
  expect(find.argv).toContain("-printf");
  expect(find.argv[1]).toBe("/work/praca");
});

test("SearchFile: katalog startowy, który nie istnieje na celu, daje not_found", async () => {
  const remote = new FakeTransport();
  const result = await call(harness(remote), "SearchFile", { pattern: "*.ts", path: "/work/nie-ma" });
  expect(result.text).toContain("not_found");
});

test("SearchContent: ripgrep uruchamia się na celu, a istnienie ścieżki sprawdza transport", async () => {
  const remote = new FakeTransport((request) => (program(request) === "rg" ? { stdout: "/work/praca/src/a.ts\u00003\n" } : undefined));
  remote.directories.add("/work/praca");
  const created = harness(remote);
  const result = await call(created, "SearchContent", { pattern: "TODO", path: "/work/praca" });
  expect(result.isError).toBe(false);
  expect(result.text).toContain("a.ts");
  const rg = remote.work().find((request) => program(request) === "rg") as SpawnRequest;
  expect(rg.argv).toContain("TODO");
  expect(rg.argv.slice(-1)[0]).toBe("/work/praca");
  expect((await call(created, "SearchContent", { pattern: "TODO", path: "/work/brak" })).text).toContain("not_found");
});

test("SearchContent: brak programu rg na celu zdalnym jest zgłoszony wprost", async () => {
  const remote = new FakeTransport((request) => (program(request) === "rg" ? { exitCode: 127, stderr: "rg: command not found\n" } : undefined));
  remote.directories.add("/work/praca");
  expect((await call(harness(remote), "SearchContent", { pattern: "x", path: "/work/praca" })).text).toContain("program_missing");
});

test("Write: nowy plik powstaje na celu zdalnym, a operacja nosi przedrostek zdalna-", async () => {
  const remote = new FakeTransport();
  const result = await call(harness(remote), "Write", { file_path: "nowy.txt", content: "hej\n" });
  expect(result.isError).toBe(false);
  expect(result.text).toContain("OK " + HOME + "/nowy.txt");
  expect(result.text).toContain("op=zdalna-");
  expect(remote.files.get(HOME + "/nowy.txt")).toBe("hej\n");
});

test("Write: brak katalogu nadrzędnego wymaga mkdir_parents, z nim katalog powstaje na celu", async () => {
  const remote = new FakeTransport();
  const created = harness(remote);
  expect((await call(created, "Write", { file_path: "glebiej/plik.txt", content: "x" })).text).toContain("Brak katalogu nadrzędnego");
  const result = await call(created, "Write", { file_path: "glebiej/plik.txt", content: "x", mkdir_parents: true });
  expect(result.isError).toBe(false);
  expect(remote.directories.has(HOME + "/glebiej")).toBe(true);
  expect(remote.files.get(HOME + "/glebiej/plik.txt")).toBe("x");
});

test("Write: podgląd dry_run nie zmienia celu", async () => {
  const remote = new FakeTransport();
  remote.files.set(HOME + "/p.txt", "stare\n");
  const result = await call(harness(remote), "Write", { file_path: "p.txt", content: "nowe\n", dry_run: true });
  expect(result.text).toContain("PODGLĄD");
  expect(remote.files.get(HOME + "/p.txt")).toBe("stare\n");
});

test("Write: nowy błąd składni wycofuje zapis przed zmianą celu", async () => {
  const remote = new FakeTransport();
  remote.files.set(HOME + "/d.json", '{"a":1}\n');
  const result = await call(harness(remote), "Write", { file_path: "d.json", content: "{" });
  expect(result.isError).toBe(true);
  expect(result.text).toContain("ODRZUCONO");
  expect(remote.files.get(HOME + "/d.json")).toBe('{"a":1}\n');
});

test("Write: plik tylko do odczytu na celu zdalnym jest odrzucony", async () => {
  const remote = new FakeTransport();
  remote.files.set(HOME + "/ro.txt", "x\n");
  remote.modes.set(HOME + "/ro.txt", 0o444);
  const result = await call(harness(remote), "Write", { file_path: "ro.txt", content: "y\n" });
  expect(result.text).toContain("read_only");
  expect(remote.files.get(HOME + "/ro.txt")).toBe("x\n");
});

test("Write: pole content_from nie działa na celu zdalnym", async () => {
  const remote = new FakeTransport();
  const result = await call(harness(remote), "Write", { file_path: "z.txt", content_from: "/tmp/zrodlo.txt" });
  expect(result.text).toContain("unsupported_remote");
});

test("Edit: zmiana fragmentu istniejącego pliku zapisuje całość na celu zdalnym", async () => {
  const remote = new FakeTransport();
  remote.files.set(HOME + "/e.txt", "jeden\ndwa\n");
  const result = await call(harness(remote), "Edit", { file_path: "e.txt", old_string: "dwa", new_string: "trzy" });
  expect(result.isError).toBe(false);
  expect(remote.files.get(HOME + "/e.txt")).toBe("jeden\ntrzy\n");
});

test("Delete: usuwanie na celu zdalnym jest odrzucone, bo kosz sesji obejmuje tylko host lokalny", async () => {
  const remote = new FakeTransport();
  remote.files.set(HOME + "/u.txt", "x");
  const result = await call(harness(remote), "Delete", { paths: ["u.txt"] });
  expect(result.isError).toBe(true);
  expect(result.text).toContain("unsupported_remote");
  expect(remote.files.has(HOME + "/u.txt")).toBe(true);
});

test("Bash: polecenie idzie przez transport z kodem prowadzącym bez migawki, a katalog sesji jest przenoszony", async () => {
  const responder: Responder = (request) => (program(request) === "bash" ? { stdout: "witaj\n", stderr: "\u001edanaco 1 0 /work/praca\n" } : undefined);
  const remote = new FakeTransport(responder);
  const created = harness(remote);
  const first = await call(created, "Bash", { command: "echo witaj" });
  expect(first.isError).toBe(false);
  expect(first.text).toContain("witaj");
  const launch = remote.work()[0] as SpawnRequest;
  expect(launch.argv[0]).toBe("bash");
  expect(launch.argv).toContain("echo witaj");
  expect(launch.cwd).toBe(HOME);
  expect(launch.env?.["TERM"]).toBe("dumb");
  expect(JSON.stringify(launch.argv)).not.toContain("state.new");
  const second = await call(created, "Bash", { command: "pwd" });
  expect(second.isError).toBe(false);
  expect((remote.work()[1] as SpawnRequest).cwd).toBe("/work/praca");
});

test("Bash: kod wyjścia polecenia zdalnego trafia do wyniku", async () => {
  const remote = new FakeTransport((request) => (program(request) === "bash" ? { exitCode: 3, stderr: "\u001edanaco 1 0 " + HOME + "\n" } : undefined));
  const result = await call(harness(remote), "Bash", { command: "false" });
  expect(result.isError).toBe(true);
  expect(result.data["exit_code"]).toBe(3);
});

test("PowerShell: na celu zdalnym SSH narzędzie jest odrzucone", async () => {
  const remote = new FakeTransport();
  const result = await call(harness(remote), "PowerShell", { command: "Get-Date" });
  expect(result.isError).toBe(true);
  expect(result.text).toContain("unsupported_remote");
});

test("Bash lokalnie: polecenie wykonuje się na hoście bez udziału transportu", async () => {
  const created = harness(undefined);
  const result = await call(created, "Bash", { command: "echo lokalnie" });
  expect(result.isError).toBe(false);
  expect(result.text).toContain("lokalnie");
});

test("createNative: opcja target kieruje narzędzia pełnego zestawu na cel zdalny", async () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-native-target-"));
  const remote = new FakeTransport();
  remote.files.set(HOME + "/z.txt", "zdalna treść\n");
  const events: DeliveryEvent[] = [];
  const native = createNative({
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: dir, DANACO_SESSION: dir, DANACO_CODE_CLI_TOOLS_CORE_RESULT_LIMIT: "20000" },
    cwd: dir,
    channel: { deliver: (event: DeliveryEvent) => events.push(event) },
    permission: async () => ({ behavior: "allow" }),
    target: remote,
  });
  try {
    const receipt = native.submit("Read", { file_path: "z.txt" });
    const deadline = Date.now() + 5000;
    while (!events.some((event) => event.type === "result" && event.id === receipt.id) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    const result = events.find((event) => event.type === "result" && event.id === receipt.id) as { text?: string; isError?: boolean } | undefined;
    expect(result?.isError).toBe(false);
    expect(result?.text).toContain("zdalna treść");
    expect(native.executor.transport()).toBe(remote);
  } finally {
    await native.shutdown("test");
    rmSync(dir, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
