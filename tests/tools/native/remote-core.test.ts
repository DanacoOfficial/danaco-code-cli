// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy rdzenia narzędzi natywnych na celu zdalnym: kierowanie procesów przez transport, katalog roboczy i domowy celu,
// środowisko procesu bez zmiennych hosta lokalnego, ponawianie połączenia, kaskada hostów oraz strażnica ścieżek celu.
// Wszystkie testy używają mocka transportu; żadne połączenie SSH nie jest nawiązywane.

import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Guard, cascadeTransport, defineTool, describeTransport, readSettings } from "../../../src/tools/native/core/index.ts";
import type { ExecutionTransport, ToolContext, ToolDefinition } from "../../../src/tools/native/core/index.ts";
import { createHarness } from "../../../src/tools/native/core/testing.ts";
import type { TestHarness } from "../../../src/tools/native/core/testing.ts";
import type { SpawnOutcome, SpawnRequest } from "../../../src/transport/transport.ts";
import { DESCRIPTOR, FakeTransport, HOME, outcome } from "./fake-transport.ts";

const harnesses: TestHarness[] = [];

afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.cleanup();
});

/** Narzędzie uruchamiające jeden proces i zwracające to, co widział kontekst: rodzaj transportu, katalog i wynik procesu. */
const probe: ToolDefinition = defineTool<{ argv: string[]; env?: Record<string, string>; cwd?: string }>({
  name: "CodeProbe",
  description: "Uruchamia proces w kontekście celu.",
  sideEffects: "exec",
  inputSchema: { type: "object", properties: { argv: { type: "array", items: { type: "string" }, description: "Wiersz polecenia. Domyślnie brak (wymagany)." }, env: { type: "object", description: "Środowisko procesu. Domyślnie brak." }, cwd: { type: "string", description: "Katalog procesu. Domyślnie katalog roboczy celu." } }, required: ["argv"], additionalProperties: false },
  async run(input, context: ToolContext) {
    const request: { argv: string[]; env?: Record<string, string>; cwd?: string; onLine?: (stream: "stdout" | "stderr", line: string) => void } = { argv: input.argv };
    if (input.env !== undefined) request.env = input.env;
    if (input.cwd !== undefined) request.cwd = input.cwd;
    const lines: string[] = [];
    request.onLine = (stream, line) => lines.push(stream + ":" + line);
    const result = await context.spawn(request);
    return { text: "ok", data: { kind: context.transport.kind, cwd: context.cwd, exit: result.exitCode, stdout: result.stdout, stderr: result.stderr, stdoutPath: result.stdoutPath, pid: result.pid, lines } };
  },
});

function harness(target: ExecutionTransport | undefined, env: Record<string, string> = {}): TestHarness {
  const created = createHarness([probe], { env: { DANACO_TOOLS_CORE_REMOTE_RECONNECT_DELAY_MS: "1", ...env }, overrides: target === undefined ? {} : { target } });
  harnesses.push(created);
  return created;
}

async function run(created: TestHarness, input: Record<string, unknown>): Promise<{ isError: boolean; text: string; data: Record<string, unknown> }> {
  const receipt = created.executor.submit("CodeProbe", input);
  const result = await created.channel.result(receipt.id);
  return { isError: result.isError, text: String((result as { text?: string }).text ?? ""), data: (result.data ?? {}) as Record<string, unknown> };
}

test("cel lokalny: proces uruchamia się na hoście, a kontekst niesie transport lokalny", async () => {
  const created = harness(undefined);
  const result = await run(created, { argv: ["echo", "lokalnie"] });
  expect(result.data["kind"]).toBe("local");
  expect(result.data["stdout"]).toBe("lokalnie\n");
  expect(Number(result.data["pid"])).toBeGreaterThan(0);
  expect(result.data["cwd"]).toBe(created.sessionDir);
});

test("cel zdalny: proces idzie przez transport, katalog roboczy to katalog domowy celu, a wyjście trafia do plików sesji", async () => {
  const remote = new FakeTransport(() => ({ stdout: "zdalnie\n", stderr: "ostrzeżenie\n" }));
  const created = harness(remote);
  const result = await run(created, { argv: ["echo", "zdalnie"] });
  expect(result.isError).toBe(false);
  expect(result.data["kind"]).toBe("ssh");
  expect(result.data["cwd"]).toBe(HOME);
  expect(result.data["stdout"]).toBe("zdalnie\n");
  expect(result.data["stderr"]).toBe("ostrzeżenie\n");
  expect(result.data["pid"]).toBe(0);
  expect(readFileSync(String(result.data["stdoutPath"]), "utf8")).toBe("zdalnie\n");
  expect(result.data["lines"]).toEqual(["stdout:zdalnie", "stderr:ostrzeżenie"]);
  const call = remote.work()[0] as SpawnRequest;
  expect(call.argv).toEqual(["echo", "zdalnie"]);
  expect(call.cwd).toBe(HOME);
});

test("cel zdalny: środowisko procesu pochodzi wyłącznie z żądania, bez zmiennych hosta lokalnego", async () => {
  const remote = new FakeTransport();
  const created = harness(remote, { LOKALNY_SEKRET: "nie-wysylac" });
  await run(created, { argv: ["env"], env: { WLASNA: "tak" } });
  const call = remote.work()[0] as SpawnRequest;
  expect(call.env).toEqual({ WLASNA: "tak" });
  expect(JSON.stringify(call)).not.toContain("nie-wysylac");
});

test("cel zdalny: katalog z żądania zastępuje katalog domyślny celu", async () => {
  const remote = new FakeTransport();
  const created = harness(remote);
  await run(created, { argv: ["pwd"], cwd: "/srv/projekt" });
  expect((remote.work()[0] as SpawnRequest).cwd).toBe("/srv/projekt");
});

test("cel zdalny: katalog domowy jest sondowany raz dla transportu", async () => {
  const remote = new FakeTransport();
  const created = harness(remote);
  await run(created, { argv: ["true"] });
  await run(created, { argv: ["true"] });
  expect(remote.calls.length - remote.work().length).toBe(1);
});

test("cel zdalny z katalogiem z konfiguracji: katalog roboczy wynika z remoteCwd względem katalogu domowego", async () => {
  const remote = new FakeTransport(() => undefined, { ...DESCRIPTOR, remoteCwd: "praca/projekt" });
  const created = harness(remote);
  const result = await run(created, { argv: ["true"] });
  expect(result.data["cwd"]).toBe(HOME + "/praca/projekt");
});

test("cel jako funkcja: przełączenie celu obejmuje kolejne wywołania", async () => {
  const first = new FakeTransport(() => ({ stdout: "pierwszy\n" }));
  const second = new FakeTransport(() => ({ stdout: "drugi\n" }));
  let current: ExecutionTransport = first;
  const created = harness(undefined);
  const switching = createHarness([probe], { overrides: { target: () => current } });
  harnesses.push(switching);
  expect((await run(switching, { argv: ["x"] })).data["stdout"]).toBe("pierwszy\n");
  current = second;
  expect((await run(switching, { argv: ["x"] })).data["stdout"]).toBe("drugi\n");
  expect(created.executor.transport().kind).toBe("local");
});

test("ponawianie: brak połączenia jest ponawiany, a udana próba zwraca wynik", async () => {
  const remote = new FakeTransport((_request, index) => (index < 2 ? { exitCode: 255, stderr: "ssh: connect to host host.example port 22: Connection refused\n" } : { stdout: "gotowe\n" }));
  const created = harness(remote);
  const result = await run(created, { argv: ["echo"] });
  expect(result.isError).toBe(false);
  expect(result.data["stdout"]).toBe("gotowe\n");
  expect(remote.work().length).toBe(3);
});

test("ponawianie: po wyczerpaniu prób wywołanie kończy się błędem celu niedostępnego", async () => {
  const remote = new FakeTransport(() => ({ exitCode: 255, stderr: "ssh: Could not resolve hostname host.example\n" }));
  const created = harness(remote, { DANACO_TOOLS_CORE_REMOTE_RECONNECT_ATTEMPTS: "2" });
  const result = await run(created, { argv: ["echo"] });
  expect(result.isError).toBe(true);
  expect(result.text).toContain("target_unreachable");
  expect(result.text).toContain("podjęto prób: 3");
  expect(remote.work().length).toBe(3);
});

test("ponawianie: odmowa uwierzytelnienia nie jest ponawiana", async () => {
  const remote = new FakeTransport(() => ({ exitCode: 255, stderr: "agent@host.example: Permission denied (publickey).\n" }));
  const created = harness(remote);
  const result = await run(created, { argv: ["echo"] });
  expect(result.data["exit"]).toBe(255);
  expect(remote.work().length).toBe(1);
});

test("ponawianie: utrata łącza w trakcie polecenia nie ponawia polecenia i jest opisana", async () => {
  const remote = new FakeTransport(() => ({ exitCode: 255, stderr: "client_loop: send disconnect: Broken pipe\n" }));
  const created = harness(remote);
  const result = await run(created, { argv: ["make", "install"] });
  expect(remote.work().length).toBe(1);
  expect(String(result.data["stderr"])).toContain("utracono łącze");
});

test("ponawianie wyłączone ustawieniem: pierwsza porażka łącza kończy wywołanie", async () => {
  const remote = new FakeTransport(() => ({ exitCode: 255, stderr: "ssh: connect to host host.example port 22: Connection timed out\n" }));
  const created = harness(remote, { DANACO_TOOLS_CORE_REMOTE_RECONNECT_ATTEMPTS: "0" });
  const result = await run(created, { argv: ["echo"] });
  expect(result.isError).toBe(true);
  expect(remote.work().length).toBe(1);
});

test("ustawienia ponawiania mają wartości domyślne i dolną granicę", () => {
  const settings = readSettings({});
  expect(settings.remoteReconnectAttempts).toBe(3);
  expect(settings.remoteReconnectDelayMs).toBe(500);
  expect(readSettings({ DANACO_TOOLS_CORE_REMOTE_RECONNECT_MAX_DELAY_MS: "0" }).remoteReconnectMaxDelayMs).toBe(1);
});

test("kaskada: ostatni cel jest osiągany z hosta pośredniego jednym wywołaniem klienta SSH", async () => {
  const seen: SpawnRequest[] = [];
  const host: ExecutionTransport = {
    kind: "local",
    descriptor: { kind: "local" },
    fs: new FakeTransport().fs,
    async spawn(request: SpawnRequest): Promise<SpawnOutcome> {
      seen.push(request);
      return outcome({ stdout: "z-kaskady\n" });
    },
    async close() {},
  };
  const jump = { ...DESCRIPTOR, host: "jump.example", user: "pos" };
  const final = { ...DESCRIPTOR, host: "target.example", user: "agent" };
  const chain = cascadeTransport([jump, final], { host });
  expect(chain.descriptor).toEqual(final);
  const result = await chain.spawn({ argv: ["hostname"], cwd: "/srv" });
  expect(result.stdout).toBe("z-kaskady\n");
  const argv = (seen[0] as SpawnRequest).argv;
  expect(argv).toContain("pos@jump.example");
  expect(argv.at(-1)).toContain("target.example");
  expect(argv.at(-1)).toContain("hostname");
});

test("kaskada: pusty wykaz ogniw jest odrzucany", () => {
  expect(() => cascadeTransport([])).toThrow("Kaskada wymaga");
});

test("kaskada jako cel sesji: narzędzie widzi cel końcowy, a proces idzie przez ogniwo pośrednie", async () => {
  const seen: SpawnRequest[] = [];
  const host: ExecutionTransport = {
    kind: "local",
    descriptor: { kind: "local" },
    fs: new FakeTransport().fs,
    async spawn(request: SpawnRequest): Promise<SpawnOutcome> {
      seen.push(request);
      return outcome({ stdout: request.argv.join(" ").includes("HOME") ? HOME : "ok\n" });
    },
    async close() {},
  };
  const chain = cascadeTransport([{ ...DESCRIPTOR, host: "jump.example" }, { ...DESCRIPTOR, host: "target.example" }], { host });
  const created = harness(chain);
  const result = await run(created, { argv: ["uname"] });
  expect(result.data["kind"]).toBe("ssh");
  expect(seen.length).toBeGreaterThanOrEqual(2);
  for (const request of seen) expect(request.argv[0]).toBe("ssh");
});

test("opis celu: lokalny, SSH z kontem i portem oraz chmura ze środowiskiem", () => {
  const remote = new FakeTransport();
  expect(describeTransport(remote)).toBe("ssh agent@host.example:22");
  const as = (kind: ExecutionTransport["kind"], descriptor: ExecutionTransport["descriptor"]): ExecutionTransport => ({ kind, descriptor, fs: remote.fs, spawn: (request) => remote.spawn(request), close: () => remote.close() });
  expect(describeTransport(as("cloud", { kind: "cloud", environment: "linux", environmentId: "e-7", profile: undefined }))).toBe("cloud linux:e-7");
  expect(describeTransport(as("cloud", { kind: "cloud", environment: "studio", environmentId: undefined, profile: undefined }))).toBe("cloud studio");
  expect(describeTransport(as("local", { kind: "local" }))).toBe("local");
});

function guard(remote: boolean): Guard {
  return new Guard({ env: { HOME: "/home/lokalne" }, cwd: remote ? "/srv/praca" : "/tmp", settings: { protectedPaths: "", pathHashLength: 8 }, remote: remote ? { home: HOME } : null });
}

test("strażnica celu zdalnego: tylda rozwija się do katalogu domowego celu, a ścieżki względne do katalogu celu", () => {
  const remote = guard(true);
  expect(remote.check("read", "~/notatki.txt", "/srv/praca")).toBe(HOME + "/notatki.txt");
  expect(remote.check("read", "src/a.ts", "/srv/praca")).toBe("/srv/praca/src/a.ts");
  expect(remote.check("read", "../inne/b.ts", "/srv/praca")).toBe("/srv/inne/b.ts");
});

test("strażnica celu zdalnego: klucze SSH i pliki środowiska celu są chronione tak jak lokalnie", () => {
  const remote = guard(true);
  expect(() => remote.check("read", "~/.ssh/id_ed25519", "/srv/praca")).toThrow();
  expect(() => remote.check("read", "/srv/praca/.env", "/srv/praca")).toThrow();
  expect(() => remote.check("write", "/srv/praca/.git/config", "/srv/praca")).toThrow();
  expect(remote.isProtected("~/.aws/credentials")).toBe(true);
  expect(remote.isProtected("/srv/praca/src/a.ts")).toBe(false);
});

test("strażnica celu zdalnego: wzorce wykluczeń dla ripgrep obejmują człony chronione", () => {
  expect(guard(true).exclusionGlobs("/srv/praca")).toContain("!**/.ssh/**");
});
