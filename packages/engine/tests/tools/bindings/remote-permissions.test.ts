// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/bindings/remote-permissions.test.ts
// Responsibility:   Test przepływu od sesji z celem SSH do decyzji uprawnień: cel z konfiguracji DANACO_REMOTE_*, wykonanie narzędzi przez transport SSH (klient SSH to skrypt wykonujący polecenie lokalnie, bez sieci), prośby narzędzi klasyfikowane jako sieciowe z hostem celu, kontekst klasyfikatora z opisem celu oraz brak klasyfikacji dla sesji lokalnej.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Delivered } from "@danaco-code-cli/engine/tools/native-adapter/contract.ts";
import { NativeSessions } from "@danaco-code-cli/engine/tools/native-adapter/session.ts";
import { ConsentLedger, inWorkScope } from "@danaco-code-cli/engine/permissions/consent.ts";
import { defaultGateHost, gateContextFromConfig } from "@danaco-code-cli/engine/permissions/context.ts";
import { permissionFromGate } from "@danaco-code-cli/engine/tools/permission-adapter.ts";
import { selectionOf } from "@danaco-code-cli/engine/tools/bindings/target.ts";
import { createToolContext } from "@danaco-code-cli/engine/tools/registry.ts";
import type { PermissionRequest } from "@danaco-code-cli/engine/tools/tool.ts";
import type { ClassifierContext } from "@danaco-code-cli/engine/permissions/types.ts";
import type { PermissionRequest as GateRequest } from "@danaco-code-cli/engine/permissions/gate.ts";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

interface Scenario {
  dir: string;
  asked: PermissionRequest[];
  sessions: NativeSessions;
  call(tool: string, input: Record<string, unknown>): Promise<Delivered>;
}

/** Klient SSH w postaci skryptu: ostatni argument to polecenie zdalne, które skrypt wykonuje lokalnie. */
function fakeSsh(dir: string): string {
  const path = join(dir, "fake-ssh");
  writeFileSync(path, '#!/bin/sh\nfor last; do :; done\nexec sh -c "$last"\n');
  chmodSync(path, 0o755);
  return path;
}

function scenario(remote: boolean, decision: "allow" | "deny" = "allow"): Scenario {
  const dir = mkdtempSync(join(tmpdir(), "danaco-remote-permissions-"));
  const env: Record<string, string> = { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: dir, USER: "tester", DANACO_CODE_CLI_TOOLS_CORE_RESULT_LIMIT: "20000" };
  if (remote) Object.assign(env, { DANACO_CODE_CLI_REMOTE_TARGET: "ssh", DANACO_CODE_CLI_REMOTE_SSH_HOST: "loop.example", DANACO_CODE_CLI_REMOTE_SSH_USER: "agent", DANACO_CODE_CLI_REMOTE_SSH_PROGRAM: fakeSsh(dir) });
  const sessions = new NativeSessions();
  const asked: PermissionRequest[] = [];
  const log: Delivered[] = [];
  let waiters: Array<() => void> = [];
  const context = createToolContext({
    env,
    cwd: dir,
    signal: new AbortController().signal,
    session: { dir, id: "remote-session" },
    emit: () => {},
    permission: async (request) => {
      asked.push(request);
      return decision === "allow" ? { behavior: "allow" } : { behavior: "deny", reason: "polityka" };
    },
  });
  sessions.for(context).subscribe((delivered) => {
    log.push(delivered);
    for (const waiter of waiters.splice(0, waiters.length)) waiter();
  });
  cleanups.push(async () => {
    await sessions.shutdownAll("test finished");
    waiters = [];
    rmSync(dir, { recursive: true, force: true });
  });
  const call = async (tool: string, input: Record<string, unknown>): Promise<Delivered> => {
    const receipt = sessions.for(context).native.submit(tool, input);
    for (;;) {
      const found = log.find((delivered) => delivered.event.type === "result" && delivered.event.id === receipt.id);
      if (found !== undefined) return found;
      await new Promise<void>((resolve) => waiters.push(resolve));
    }
  };
  return { dir, asked, sessions, call };
}

function textOf(delivered: Delivered): string {
  return String((delivered.event as { text?: string }).text ?? "");
}

test("sesja z celem SSH: odczyt idzie przez transport, a prośba jest sieciowa z hostem celu i pierwotnym rodzajem skutku", async () => {
  const run = scenario(true);
  writeFileSync(join(run.dir, "zdalny.txt"), "zawartość przez ssh\n");
  const result = await run.call("Read", { file_path: join(run.dir, "zdalny.txt") });
  expect(textOf(result)).toContain("zawartość przez ssh");
  const asked = run.asked.filter((request) => request.tool === "Read");
  expect(asked.length).toBeGreaterThan(0);
  expect(asked[0]).toMatchObject({ tool: "Read", sideEffects: "network", remote: { kind: "ssh", host: "agent@loop.example:22", underlying: "read" } });
});

test("sesja z celem SSH: polecenie Bash i zapis są działaniami sieciowymi, a polecenie zostaje w żądaniu", async () => {
  const run = scenario(true);
  const bash = await run.call("Bash", { command: "echo zdalnie" });
  expect(textOf(bash)).toContain("zdalnie");
  const shell = run.asked.find((request) => request.tool === "Bash");
  expect(shell).toMatchObject({ sideEffects: "network", target: "echo zdalnie", remote: { host: "agent@loop.example:22", underlying: "exec" } });
  const target = join(run.dir, "nowy.txt");
  await run.call("Write", { file_path: target, content: "x\n" });
  expect(run.asked.find((request) => request.tool === "Write")).toMatchObject({ sideEffects: "network", remote: { underlying: "write" } });
});

test("sesja z celem SSH: odmowa kontroli uprawnień zatrzymuje odczyt przed dostępem do hosta", async () => {
  const run = scenario(true, "deny");
  writeFileSync(join(run.dir, "tajny.txt"), "nie czytać\n");
  const result = await run.call("Read", { file_path: join(run.dir, "tajny.txt") });
  expect(String((result.event as { isError?: boolean }).isError)).toBe("true");
  expect(textOf(result)).not.toContain("nie czytać");
});

test("sesja lokalna: prośby narzędzi nie są klasyfikowane jako sieciowe", async () => {
  const run = scenario(false);
  const result = await run.call("Bash", { command: "echo lokalnie" });
  expect(textOf(result)).toContain("lokalnie");
  const shell = run.asked.find((request) => request.tool === "Bash");
  expect(shell?.sideEffects).toBe("exec");
  expect(shell?.remote).toBeUndefined();
});

test("sesja z celem SSH: przełączenie na cel lokalny w trakcie sesji przywraca pierwotną klasyfikację", async () => {
  const run = scenario(true);
  await run.call("Bash", { command: "echo jeden" });
  const selection = selectionOf(run.dir);
  expect(selection?.info()).toMatchObject({ kind: "ssh", host: "agent@loop.example:22" });
  selection?.select("local");
  await run.call("Bash", { command: "echo dwa" });
  const bash = run.asked.filter((request) => request.tool === "Bash");
  expect(bash[0]?.sideEffects).toBe("network");
  expect(bash[bash.length - 1]?.sideEffects).toBe("exec");
});

test("kontrola: działanie sieciowe na celu zdalnym trafia do oceny z hostem jako treścią i celem w kontekście klasyfikatora", async () => {
  const env = { HOME: tmpdir() };
  const context = gateContextFromConfig(env, { classifierContext: () => ({ cwd: "/srv" }) }, defaultGateHost(env, tmpdir()));
  const seen: Array<{ request: GateRequest; classifier: ClassifierContext | undefined }> = [];
  const permission = permissionFromGate(context, async (request, gate) => {
    seen.push({ request, classifier: gate.classifierContext?.() });
    return { behavior: "allow", reason: { type: "mode", mode: "default" } } as never;
  });
  const ledger = new ConsentLedger();
  const request: PermissionRequest = { tool: "Bash", sideEffects: "network", input: { command: "ls" }, target: "ls", remote: { kind: "ssh", host: "agent@loop.example:22", cwd: "~", underlying: "exec" } };
  await inWorkScope({ ledger, entry: ledger.open(request) }, () => permission(request));
  expect(seen[0]?.request).toMatchObject({ tool: "Bash", sideEffects: "network", command: "ls", content: "agent@loop.example:22" });
  expect(seen[0]?.classifier).toMatchObject({ cwd: "/srv", target: { kind: "ssh", host: "agent@loop.example:22", cwd: "~" } });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
