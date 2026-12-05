// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/ssh-session/cli.test.ts
// Responsibility:   Testy integracyjne trybu pracy przez SSH z poziomu wiersza poleceń: flaga `--ssh` w trybie usługi dla aplikacji, w trybie wydruku jednorazowego i przy braku hosta w konfiguracji oraz wybór hosta przez aplikację okienkową polem `execution` żądania `initialize` i wykaz hostów żądaniem `list_ssh_hosts`. Każdy przypadek uruchamia Code CLI jako osobny proces z katalogiem domowym testu, a serwer SSH działa tylko na czas testu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { alive, sshdAvailable, startSshFixture } from "./ssh-fixture.ts";
import type { SshFixture } from "./ssh-fixture.ts";
import { readFileSync } from "node:fs";

const available = sshdAvailable();
const suite = available ? describe : describe.skip;
const BUN = process.execPath;
const ENTRY = join(import.meta.dir, "..", "..", "..", "..", "apps", "cli", "src", "cli.ts");
const SECRET = "klucz-wiersza-polecen-8d1b";
const VERSION = "1.1.0";

let fixture: SshFixture;

function environment(): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "",
    HOME: fixture.userHome,
    DANACO_CODE_CLI_REMOTE_SSH_PROGRAM: fixture.sshProgram,
    DANACO_CODE_CLI_ACCESS_KEY: SECRET,
  };
}

interface Session {
  readonly process: Bun.Subprocess<"pipe", "pipe", "pipe">;
  readonly rows: Record<string, unknown>[];
  send(row: unknown): void;
  waitFor(predicate: (row: Record<string, unknown>) => boolean, label: string): Promise<Record<string, unknown>>;
}

function start(args: string[]): Session {
  const process = Bun.spawn([BUN, ENTRY, ...args], { env: environment(), stdin: "pipe", stdout: "pipe", stderr: "pipe", cwd: fixture.userHome });
  const rows: Record<string, unknown>[] = [];
  void (async () => {
    let pending = "";
    const decoder = new TextDecoder();
    for await (const chunk of process.stdout) {
      pending += decoder.decode(chunk, { stream: true });
      let index = pending.indexOf("\n");
      while (index !== -1) {
        const line = pending.slice(0, index);
        pending = pending.slice(index + 1);
        if (line.startsWith("{")) rows.push(JSON.parse(line) as Record<string, unknown>);
        index = pending.indexOf("\n");
      }
    }
  })();
  return {
    process,
    rows,
    send(row) {
      process.stdin.write(`${JSON.stringify(row)}\n`);
      process.stdin.flush();
    },
    async waitFor(predicate, label) {
      const deadline = Date.now() + 40000;
      while (Date.now() < deadline) {
        const found = rows.find(predicate);
        if (found !== undefined) return found;
        await Bun.sleep(50);
      }
      process.kill();
      throw new Error(`przekroczono czas oczekiwania: ${label}; wiersze: ${JSON.stringify(rows).slice(0, 600)}`);
    },
  };
}

async function finish(session: Session): Promise<{ code: number; stderr: string }> {
  session.process.stdin.end();
  const [stderr, code] = await Promise.all([new Response(session.process.stderr).text(), session.process.exited]);
  return { code, stderr };
}

beforeAll(async () => {
  if (!available) return;
  fixture = await startSshFixture();
  fixture.writeStub(join(fixture.home, ".danaco-code", "ssh", VERSION, "danaco-code"), VERSION);
  fixture.pretendHost("Linux", "x86_64");
});

afterAll(() => {
  if (available) fixture.stop();
});

suite("flaga --ssh w wierszu poleceń", () => {
  test("tryb usługi: cała sesja działa na hoście, a wiersze protokołu przechodzą w obie strony do zamknięcia wejścia", async () => {
    const session = start(["--ssh", "proba", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]);
    const init = await session.waitFor((row) => row["subtype"] === "init", "wiersz init z hosta");
    expect(init["has_key"]).toBe("yes");
    expect(String(init["args"])).toBe("--input-format stream-json --output-format stream-json --verbose ");
    expect(String(init["args"])).not.toContain("--ssh");
    session.send({ type: "user", message: { role: "user", content: "witaj" }, parent_tool_use_id: null });
    await session.waitFor((row) => row["type"] === "result", "wynik tury z hosta");
    const pid = Number(readFileSync(join(fixture.home, `stub-${VERSION}.pid`), "utf8").trim());
    expect(alive(pid)).toBe(true);
    const ended = await finish(session);
    expect(ended.code).toBe(0);
    for (let attempt = 0; attempt < 50 && alive(pid); attempt++) await Bun.sleep(100);
    expect(alive(pid)).toBe(false);
    expect(ended.stderr).toContain("baner szumu");
  }, 60000);

  test("tryb wydruku: argumenty trafiają na host bez flag wyboru hosta, a kod wyjścia hosta jest zwracany", async () => {
    const process = Bun.spawn([BUN, ENTRY, "--ssh", "proba", "--ssh-dir", fixture.home, "-p", "napisz skrypt"], { env: environment(), stdin: "ignore", stdout: "pipe", stderr: "pipe", cwd: fixture.userHome });
    const [stdout, stderr, code] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited]);
    expect(stdout).toContain("wydruk: -p napisz skrypt");
    expect(stdout).not.toContain("--ssh");
    expect(code).toBe(3);
    expect(stderr).toContain("Połączono z hostem „proba”");
  }, 60000);

  test("host spoza konfiguracji kończy się kodem 1 i komunikatem o braku hosta w konfiguracji SSH", async () => {
    const session = start(["--ssh", "nie-ma-takiego", "-p", "x"]);
    const ended = await finish(session);
    expect(ended.code).toBe(1);
    expect(ended.stderr).toContain("nie występuje w konfiguracji SSH");
  }, 60000);

  test("flaga bez hosta poza terminalem kończy się kodem 2 i podpowiedzią", async () => {
    const session = start(["--ssh", "--input-format", "stream-json", "--output-format", "stream-json"]);
    const ended = await finish(session);
    expect(ended.code).toBe(2);
    expect(ended.stderr).toContain("Flaga --ssh wymaga nazwy hosta");
  }, 60000);
});

suite("wybór hosta przez aplikację okienkową w protokole usługi", () => {
  test("żądanie list_ssh_hosts zwraca hosty z konfiguracji SSH, a pole execution przenosi sesję na host", async () => {
    const session = start(["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]);
    await session.waitFor((row) => row["subtype"] === "init", "lokalny wiersz init");
    session.send({ type: "control_request", request_id: "hosty", request: { subtype: "list_ssh_hosts" } });
    const listing = await session.waitFor((row) => (row["response"] as { request_id?: string } | undefined)?.request_id === "hosty", "wykaz hostów");
    const hosts = ((listing["response"] as { response: { hosts: { alias: string }[] } }).response.hosts).map((host) => host.alias);
    expect(hosts).toEqual(["proba", "zlykey", "obcy"]);
    session.send({ type: "control_request", request_id: "init", request: { subtype: "initialize", execution: { mode: "ssh", host: "proba", directory: fixture.home } } });
    await session.waitFor((row) => row["state"] === "connected", "połączenie z hostem");
    const remote = await session.waitFor((row) => row["subtype"] === "init" && row["has_key"] === "yes", "wiersz init z hosta");
    expect(remote["cwd"]).toBe(fixture.home);
    const answer = await session.waitFor((row) => (row["response"] as { request_id?: string } | undefined)?.request_id === "init", "odpowiedź na initialize z hosta");
    expect(JSON.stringify(answer)).toContain("echo");
    session.send({ type: "user", message: { role: "user", content: "witaj" }, parent_tool_use_id: null });
    await session.waitFor((row) => row["type"] === "result", "wynik tury z hosta");
    expect((await finish(session)).code).toBe(0);
  }, 90000);

  test("pole execution z trybem ssh bez hosta jest odrzucane odpowiedzią z błędem, a tryb local zostaje lokalny", async () => {
    const session = start(["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]);
    await session.waitFor((row) => row["subtype"] === "init", "lokalny wiersz init");
    session.send({ type: "control_request", request_id: "bez-hosta", request: { subtype: "initialize", execution: { mode: "ssh" } } });
    const rejected = await session.waitFor((row) => (row["response"] as { request_id?: string } | undefined)?.request_id === "bez-hosta", "odrzucenie");
    expect((rejected["response"] as { subtype: string }).subtype).toBe("error");
    session.send({ type: "control_request", request_id: "lokalnie", request: { subtype: "initialize", execution: { mode: "local" } } });
    const local = await session.waitFor((row) => (row["response"] as { request_id?: string } | undefined)?.request_id === "lokalnie", "odpowiedź lokalna");
    expect((local["response"] as { subtype: string }).subtype).toBe("success");
    expect((await finish(session)).code).toBe(0);
  }, 90000);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
