// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native/remote-target.test.ts
// Responsibility:   Testy wyboru celu wykonania i narzędzia SessionTarget: rejestracja celów SSH z kaskadą, utrwalenie rejestru, cel początkowy z konfiguracji, próba połączenia, przygotowanie celu i przełączanie celu w trakcie sesji. Transport jest mockiem.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExecutionTransport } from "@danaco-code-cli/engine/transport/transport.ts";
import { createHarness } from "@danaco-code-cli/engine/tools/native/core/testing.ts";
import type { TestHarness } from "@danaco-code-cli/engine/tools/native/core/testing.ts";
import { read } from "@danaco-code-cli/engine/tools/native/files/index.ts";
import { TargetSelection, sessionTarget } from "@danaco-code-cli/engine/tools/native/remote/index.ts";
import type { SelectionOptions } from "@danaco-code-cli/engine/tools/native/remote/index.ts";
import { FakeTransport, HOME } from "./fake-transport.ts";

const harnesses: TestHarness[] = [];
const directories: string[] = [];

afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.cleanup();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function selection(env: Record<string, string> = {}, extra: Partial<SelectionOptions> = {}): { selection: TargetSelection; made: Array<{ host: string; transport: FakeTransport }> } {
  const made: Array<{ host: string; transport: FakeTransport }> = [];
  const chosen = new TargetSelection({
    env,
    transport: (descriptor) => {
      const transport = new FakeTransport(() => ({ stdout: "Linux x86_64 agent\n" }), descriptor.kind === "ssh" ? descriptor : undefined);
      made.push({ host: descriptor.kind === "ssh" ? descriptor.host : descriptor.kind, transport });
      return transport;
    },
    ...extra,
  });
  return { selection: chosen, made };
}

function harness(chosen: TargetSelection, env: Record<string, string> = {}): TestHarness {
  const created = createHarness([sessionTarget, read], { program: "remote", services: { target: chosen }, overrides: { target: () => chosen.current() }, env: { DANACO_CODE_CLI_TOOLS_CORE_RESULT_LIMIT: "20000", ...env } });
  harnesses.push(created);
  return created;
}

async function call(created: TestHarness, tool: string, input: Record<string, unknown>): Promise<{ isError: boolean; text: string; data: Record<string, unknown> }> {
  const receipt = created.executor.submit(tool, input);
  const result = await created.channel.result(receipt.id);
  return { isError: result.isError, text: String((result as { text?: string }).text ?? ""), data: (result.data ?? {}) as Record<string, unknown> };
}

test("wybór celu: bez konfiguracji cel jest lokalny, a cel z konfiguracji DANACO_REMOTE_* staje się bieżący", () => {
  expect(selection().selection.info()).toMatchObject({ name: "local", kind: "local" });
  const configured = selection({ DANACO_CODE_CLI_REMOTE_TARGET: "ssh", DANACO_CODE_CLI_REMOTE_SSH_HOST: "cfg.example", DANACO_CODE_CLI_REMOTE_SSH_USER: "robot" }).selection;
  expect(configured.info()).toMatchObject({ name: "env", kind: "ssh", host: "robot@cfg.example:22" });
  expect(configured.list().map((item) => item.name)).toEqual(["local", "env"]);
});

test("wybór celu: rejestracja, przełączenie, wykaz i usunięcie", () => {
  const { selection: chosen } = selection();
  chosen.register("prod", { host: "prod.example", port: 2222, user: "deploy" });
  expect(chosen.select("prod")).toMatchObject({ name: "prod", host: "deploy@prod.example:2222" });
  expect(chosen.list().find((item) => item.active)?.name).toBe("prod");
  expect(() => chosen.remove("prod")).toThrow("bieżącym celem");
  chosen.select("local");
  chosen.remove("prod");
  expect(chosen.list().map((item) => item.name)).toEqual(["local"]);
});

test("wybór celu: nieprawidłowe nazwy, porty i nieznane cele są odrzucane", () => {
  const { selection: chosen } = selection();
  expect(() => chosen.register("local", { host: "x" })).toThrow("zastrzeżona");
  expect(() => chosen.register("bad name", { host: "x" })).toThrow("Nazwa celu");
  expect(() => chosen.register("a", { host: "x", port: 70000 })).toThrow("Port SSH");
  expect(() => chosen.register("b", { host: "  " })).toThrow("pola host");
  expect(() => chosen.select("nie-ma")).toThrow("nie jest zarejestrowany");
});

test("wybór celu: kaskada składa transport z hostów pośrednich i wymaga ich rejestracji", async () => {
  const { selection: chosen } = selection();
  expect(() => chosen.register("end", { host: "end.example", via: ["brak"] })).toThrow("nie jest zarejestrowany");
  chosen.register("jump", { host: "jump.example" });
  chosen.register("end", { host: "end.example", via: ["jump"] });
  expect(chosen.info().kind).toBe("local");
  expect(chosen.list().find((item) => item.name === "end")?.via).toEqual(["jump"]);
  expect(() => chosen.remove("jump")).toThrow("hostem pośrednim");
});

test("wybór celu: rejestr jest utrwalany w pliku sesji i odtwarzany", () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-targets-"));
  directories.push(dir);
  const file = join(dir, "native", "remote", "targets.json");
  const first = selection({}, { file }).selection;
  first.register("prod", { host: "prod.example" });
  first.select("prod");
  expect(JSON.parse(readFileSync(file, "utf8")).active).toBe("prod");
  const second = selection({}, { file }).selection;
  expect(second.info()).toMatchObject({ name: "prod", kind: "ssh" });
});

test("wybór celu: ponowna rejestracja zwalnia transport celu i budowa następuje od nowa", () => {
  const { selection: chosen, made } = selection();
  chosen.register("prod", { host: "one.example" });
  chosen.select("prod");
  chosen.current();
  chosen.register("prod", { host: "two.example" });
  chosen.current();
  expect(made.map((item) => item.host)).toEqual(["one.example", "two.example"]);
});

test("SessionTarget: wykaz, rejestracja i przełączenie zmieniają cel kolejnych wywołań narzędzi", async () => {
  const { selection: chosen, made } = selection();
  const created = harness(chosen);
  expect((await call(created, "SessionTarget", {})).text).toContain("* local");
  const registered = await call(created, "SessionTarget", { action: "register", name: "box", host: "box.example", user: "agent" });
  expect(registered.isError).toBe(false);
  expect((await call(created, "SessionTarget", { action: "select", name: "box" })).text).toContain("Bieżący cel sesji");
  chosen.transportOf("box");
  const box = made.find((item) => item.host === "box.example")?.transport as FakeTransport;
  box.files.set(HOME + "/zdalny.txt", "zdalna zawartość\n");
  const result = await call(created, "Read", { file_path: "zdalny.txt" });
  expect(result.text).toContain("zdalna zawartość");
  expect((await call(created, "SessionTarget", { action: "select", name: "local" })).isError).toBe(false);
  expect((await call(created, "Read", { file_path: "zdalny.txt" })).isError).toBe(true);
});

test("SessionTarget: próba połączenia zgłasza wynik i błąd łącza", async () => {
  const { selection: chosen, made } = selection();
  const created = harness(chosen);
  await call(created, "SessionTarget", { action: "register", name: "box", host: "box.example" });
  const ok = await call(created, "SessionTarget", { action: "test", name: "box" });
  expect(ok.isError).toBe(false);
  expect(ok.text).toContain("działa");
  (made.find((item) => item.host === "box.example")?.transport as FakeTransport).respond(() => ({ exitCode: 255, stderr: "ssh: connect to host box.example port 22: Connection refused\n" }));
  const failed = await call(created, "SessionTarget", { action: "test", name: "box" });
  expect(failed.isError).toBe(true);
  expect(failed.text).toContain("Connection refused");
});

test("SessionTarget: operacje sieciowe proszą o zgodę z hostem celu i odmowa je zatrzymuje", async () => {
  const { selection: chosen } = selection();
  const asked: Array<{ sideEffects: string; target: string | undefined }> = [];
  const created = createHarness([sessionTarget], {
    program: "remote",
    services: { target: chosen },
    overrides: {
      permission: async (request) => {
        asked.push({ sideEffects: request.sideEffects, target: request.target });
        return { behavior: "deny", reason: "polityka" };
      },
    },
  });
  harnesses.push(created);
  await call(created, "SessionTarget", { action: "register", name: "box", host: "box.example", user: "agent" });
  const result = await call(created, "SessionTarget", { action: "select", name: "box" });
  expect(result.isError).toBe(true);
  expect(result.text).toContain("permission_denied");
  expect(asked).toEqual([{ sideEffects: "network", target: "agent@box.example:22" }]);
  expect(chosen.info().name).toBe("local");
});

test("SessionTarget: przygotowanie celu zgłasza obecny Code CLI i brakujące programy", async () => {
  const { selection: chosen, made } = selection({ DANACO_CODE_CLI_REMOTE_PROVISION_PROGRAMS: "rg,git" });
  const created = harness(chosen, { DANACO_CODE_CLI_REMOTE_PROVISION_PROGRAMS: "rg,git" });
  await call(created, "SessionTarget", { action: "register", name: "box", host: "box.example" });
  const box = (): FakeTransport => made.find((item) => item.host === "box.example")?.transport as FakeTransport;
  chosen.transportOf("box");
  box().respond((request) => (request.argv[0] === "sh" ? { exitCode: request.argv[2]?.includes("rg") ? 1 : 0 } : { stdout: "danaco-code 1.1.0\n" }));
  const result = await call(created, "SessionTarget", { action: "provision", name: "box" });
  expect(result.isError).toBe(false);
  expect(result.text).toContain("present");
  expect(result.text).toContain("rg");
  box().respond(() => ({ exitCode: 127, stderr: "brak\n" }));
  const missing = await call(created, "SessionTarget", { action: "provision", name: "box" });
  expect(missing.isError).toBe(true);
  expect(missing.text).toContain("prowisjonowanie");
});

test("transport celu bieżącego jest odczytywany przy każdym wywołaniu wykonawcy", async () => {
  const { selection: chosen } = selection();
  const created = harness(chosen);
  const before: ExecutionTransport = created.executor.transport();
  chosen.register("box", { host: "box.example" });
  chosen.select("box");
  expect(created.executor.transport()).not.toBe(before);
  expect(created.executor.transport().kind).toBe("ssh");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
