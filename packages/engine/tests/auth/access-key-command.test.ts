// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/auth/access-key-command.test.ts
// Responsibility:   Testy nieinteraktywnego polecenia `danaco-code access-key`: zapis klucza ze standardowego wejścia i z pliku, brak klucza w argumentach i na wyjściu, odmowa zamiast pytania na terminalu, status i usunięcie, a także uruchomienie polecenia jako osobnego procesu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAccessKeyCommand } from "@danaco-code-cli/engine/auth/access-key-command.ts";
import type { AccessKeyCommandDeps } from "@danaco-code-cli/engine/auth/access-key-command.ts";
import { resolveUserCredential } from "@danaco-code-cli/engine/auth/user-credential.ts";
import { memoryTokenStore } from "../../../../tests/support/memory-store.ts";

const root = mkdtempSync(join(tmpdir(), "danaco-access-key-command-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const KEY = "dak_COMMAND-KEY-9876543210";


interface Harness {
  deps: AccessKeyCommandDeps;
  out: string[];
  err: string[];
  store: ReturnType<typeof memoryTokenStore>;
}

function harness(options: { stdin?: string; terminal?: boolean; env?: Record<string, string> } = {}): Harness {
  const out: string[] = [];
  const err: string[] = [];
  const store = memoryTokenStore();
  return {
    store,
    out,
    err,
    deps: {
      env: { ...options.env },
      store,
      readStdin: async () => options.stdin ?? "",
      stdinIsTerminal: options.terminal ?? false,
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    },
  };
}

describe("danaco-code access-key set", () => {
  test("the key read from standard input is stored and later resolved from the key store", async () => {
    const run = harness({ stdin: KEY + "\n" });
    expect(await runAccessKeyCommand(["set"], run.deps)).toBe(0);
    const credential = await resolveUserCredential(run.deps.env, { store: run.store });
    expect(credential?.source).toBe("access-key-store");
    expect(await credential?.getToken()).toBe(KEY);
    expect(run.store.current()).toEqual({ accessKey: KEY });
    expect(run.out.join("\n")).not.toContain(KEY);
    expect(run.err).toEqual([]);
  });

  test("the key can be read from a file with --file", async () => {
    const run = harness({ terminal: true });
    const source = join(root, "key-source");
    writeFileSync(source, KEY + "\n");
    expect(await runAccessKeyCommand(["set", "--file", source], run.deps)).toBe(0);
    expect(await (await resolveUserCredential(run.deps.env, { store: run.store }))?.getToken()).toBe(KEY);
  });

  test("a terminal without a file is refused with an instruction instead of a prompt", async () => {
    const run = harness({ terminal: true });
    expect(await runAccessKeyCommand(["set"], run.deps)).toBe(1);
    expect(run.err.join("\n")).toContain("does not ask for it");
    expect(await resolveUserCredential(run.deps.env, { store: run.store })).toBeNull();
  });

  test("the key is never accepted as an argument and is not echoed", async () => {
    const run = harness({ stdin: "other-key" });
    expect(await runAccessKeyCommand(["set", KEY], run.deps)).toBe(2);
    expect(run.err.join("\n")).toContain("never accepted as an argument");
    expect(run.err.join("\n")).not.toContain(KEY);
    expect(await resolveUserCredential(run.deps.env, { store: run.store })).toBeNull();
  });

  test("an invalid or empty key is refused without echoing it", async () => {
    const bad = harness({ stdin: "has a space inside" });
    expect(await runAccessKeyCommand(["set"], bad.deps)).toBe(1);
    expect(bad.err.join("\n")).toContain("access key is invalid");
    expect(bad.err.join("\n")).not.toContain("has a space inside");
    const empty = harness({ stdin: "  \n" });
    expect(await runAccessKeyCommand(["set"], empty.deps)).toBe(1);
  });
});

describe("danaco-code access-key status and clear", () => {
  test("status names the source without printing the key and clear removes the stored key", async () => {
    const run = harness({ stdin: KEY });
    expect(await runAccessKeyCommand(["status"], run.deps)).toBe(1);
    expect(run.out.join("\n")).toContain("No access key is configured");
    await runAccessKeyCommand(["set"], run.deps);
    run.out.length = 0;
    expect(await runAccessKeyCommand(["status"], run.deps)).toBe(0);
    expect(run.out.join("\n")).toContain("access-key-store");
    expect(run.out.join("\n")).not.toContain(KEY);
    expect(await runAccessKeyCommand(["clear"], run.deps)).toBe(0);
    expect(await resolveUserCredential(run.deps.env, { store: run.store })).toBeNull();
  });

  test("an unknown subcommand prints the usage and returns the usage code", async () => {
    const run = harness();
    expect(await runAccessKeyCommand([], run.deps)).toBe(2);
    expect(await runAccessKeyCommand(["bogus"], run.deps)).toBe(2);
    expect(run.err.join("\n")).toContain("Usage: danaco-code access-key");
  });
});

describe("the command as a separate process", () => {
  test("the key travels only through standard input and never through the arguments or the output", async () => {
    const dir = join(root, "process-config");
    const entry = join(import.meta.dir, "..", "..", "..", "..", "apps", "cli", "src", "cli.ts");
    const argv = [process.execPath, entry, "access-key", "set"];
    const child = Bun.spawn(argv, {
      cwd: root,
      env: { PATH: process.env["PATH"] ?? "", HOME: root, DANACO_CODE_CLI_CODE_CONFIG_DIR: dir, DANACO_CODE_CLI_CRYPTO_KEYCHAIN_BACKEND: "file" },
      stdin: new Blob([KEY + "\n"]),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(code).toBe(0);
    expect(argv.join(" ")).not.toContain(KEY);
    expect(stdout + stderr).not.toContain(KEY);
    expect(readFileSync(join(dir, "data", "keychain.json"), "utf8")).toContain(KEY);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
