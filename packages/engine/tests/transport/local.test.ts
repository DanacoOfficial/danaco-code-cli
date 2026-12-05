// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/transport/local.test.ts
// Responsibility:   Moduł local.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalTransport } from "@danaco-code-cli/engine/transport/local.ts";
import type { OutputStream } from "@danaco-code-cli/engine/transport/transport.ts";

const transport = new LocalTransport();
const pathEnv = process.env.PATH ?? "";
let workDir = "";

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "danaco-transport-local-"));
});

afterAll(async () => {
  if (workDir !== "") await rm(workDir, { recursive: true, force: true });
});

test("local: proces zwraca wyjście i kod zero", async () => {
  const outcome = await transport.spawn({ argv: ["sh", "-c", "printf 'a\\nb\\n'"] });
  expect(outcome.exitCode).toBe(0);
  expect(outcome.stdout).toBe("a\nb\n");
  expect(outcome.timedOut).toBe(false);
});

test("local: wyjście jest strumieniowane wierszami", async () => {
  const lines: Array<[OutputStream, string]> = [];
  await transport.spawn({ argv: ["sh", "-c", "printf 'a\\nb\\n'"], onLine: (stream, line) => lines.push([stream, line]) });
  expect(lines).toEqual([
    ["stdout", "a"],
    ["stdout", "b"],
  ]);
});

test("local: standardowe wejście trafia do procesu", async () => {
  const outcome = await transport.spawn({ argv: ["cat"], stdin: "ping" });
  expect(outcome.stdout).toBe("ping");
});

test("local: zmienne środowiskowe są przekazywane", async () => {
  const outcome = await transport.spawn({ argv: ["sh", "-c", 'printf %s "$FOO"'], env: { FOO: "bar", PATH: pathEnv } });
  expect(outcome.stdout).toBe("bar");
});

test("local: katalog roboczy jest honorowany", async () => {
  const outcome = await transport.spawn({ argv: ["pwd"], cwd: workDir });
  expect(outcome.stdout.trim()).toBe(await transport.fs.realpath(workDir));
});

test("local: przekroczenie limitu czasu przerywa proces", async () => {
  const outcome = await transport.spawn({ argv: ["sh", "-c", "sleep 2"], timeoutMs: 50 });
  expect(outcome.timedOut).toBe(true);
  expect(outcome.exitCode).not.toBe(0);
});

test("local: operacje plikowe działają na lokalnym systemie plików", async () => {
  const file = join(workDir, "note.txt");
  await transport.fs.writeFile(file, "treść");
  expect(await transport.fs.readFile(file)).toBe("treść");
  expect(await transport.fs.exists(file)).toBe(true);
  const info = await transport.fs.stat(file);
  expect(info.isFile).toBe(true);
  expect(info.size).toBeGreaterThan(0);
  const entries = await transport.fs.list(workDir);
  expect(entries).toContain("note.txt");
  await transport.fs.remove(file);
  expect(await transport.fs.exists(file)).toBe(false);
});

test("local: tworzenie i usuwanie katalogu rekurencyjnie", async () => {
  const nested = join(workDir, "a", "b", "c");
  await transport.fs.mkdir(nested, { recursive: true });
  expect(await transport.fs.exists(nested)).toBe(true);
  await transport.fs.remove(join(workDir, "a"), { recursive: true });
  expect(await transport.fs.exists(join(workDir, "a"))).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
