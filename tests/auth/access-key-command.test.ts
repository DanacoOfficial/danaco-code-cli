// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy nieinteraktywnego polecenia `danaco-code access-key`: zapis klucza ze standardowego wejścia i z
// pliku, brak klucza w argumentach i na wyjściu, odmowa zamiast pytania na terminalu, status i usunięcie,
// a także uruchomienie polecenia jako osobnego procesu.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAccessKeyCommand } from "../../src/auth/access-key-command.ts";
import type { AccessKeyCommandDeps } from "../../src/auth/access-key-command.ts";
import { resolveUserCredential } from "../../src/auth/user-credential.ts";
import { readSectorKeys } from "../../src/sdk/keys.ts";

const root = mkdtempSync(join(tmpdir(), "danaco-access-key-command-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const KEY = "dak_COMMAND-KEY-9876543210";
let counter = 0;

interface Harness {
  deps: AccessKeyCommandDeps;
  out: string[];
  err: string[];
  dir: string;
}

function harness(options: { stdin?: string; terminal?: boolean; env?: Record<string, string> } = {}): Harness {
  counter += 1;
  const dir = join(root, `config-${counter}`);
  const out: string[] = [];
  const err: string[] = [];
  return {
    dir,
    out,
    err,
    deps: {
      env: { DANACO_ACCOUNT_CONFIG_DIR: dir, ...options.env },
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
    const credential = await resolveUserCredential(readSectorKeys(run.deps.env));
    expect(credential?.source).toBe("access-key-store");
    expect(await credential?.getToken()).toBe(KEY);
    const file = join(run.dir, "access-key.json");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ danacoAccessKey: KEY });
    expect(run.out.join("\n")).not.toContain(KEY);
    expect(run.err).toEqual([]);
  });

  test("the key can be read from a file with --file", async () => {
    const run = harness({ terminal: true });
    const source = join(root, "key-source");
    writeFileSync(source, KEY + "\n");
    expect(await runAccessKeyCommand(["set", "--file", source], run.deps)).toBe(0);
    expect(await (await resolveUserCredential(readSectorKeys(run.deps.env)))?.getToken()).toBe(KEY);
  });

  test("a terminal without a file is refused with an instruction instead of a prompt", async () => {
    const run = harness({ terminal: true });
    expect(await runAccessKeyCommand(["set"], run.deps)).toBe(1);
    expect(run.err.join("\n")).toContain("does not ask for it");
    expect(await resolveUserCredential(readSectorKeys(run.deps.env))).toBeNull();
  });

  test("the key is never accepted as an argument and is not echoed", async () => {
    const run = harness({ stdin: "other-key" });
    expect(await runAccessKeyCommand(["set", KEY], run.deps)).toBe(2);
    expect(run.err.join("\n")).toContain("never accepted as an argument");
    expect(run.err.join("\n")).not.toContain(KEY);
    expect(await resolveUserCredential(readSectorKeys(run.deps.env))).toBeNull();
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
    expect(await resolveUserCredential(readSectorKeys(run.deps.env))).toBeNull();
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
    const entry = join(import.meta.dir, "..", "..", "src", "cli.ts");
    const argv = [process.execPath, entry, "access-key", "set"];
    const child = Bun.spawn(argv, {
      cwd: root,
      env: { PATH: process.env["PATH"] ?? "", HOME: root, DANACO_ACCOUNT_CONFIG_DIR: dir },
      stdin: new Blob([KEY + "\n"]),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(code).toBe(0);
    expect(argv.join(" ")).not.toContain(KEY);
    expect(stdout + stderr).not.toContain(KEY);
    expect(JSON.parse(readFileSync(join(dir, "access-key.json"), "utf8"))).toEqual({ danacoAccessKey: KEY });
  });
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
