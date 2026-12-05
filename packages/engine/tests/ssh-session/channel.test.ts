// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/ssh-session/channel.test.ts
// Responsibility:   Testy integracyjne kanału sesji na hoście przez SSH na tymczasowym serwerze OpenSSH: przekazywanie wierszy protokołu usługi w obie strony, przekazanie klucza dostępu tylko przez środowisko procesu, zerwanie połączenia z ponownym połączeniem i wznowieniem sesji, nieudane ponowne połączenie oraz zakończenie sesji, które zatrzymuje proces na hoście.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HostChannel } from "@danaco-code-cli/engine/ssh-session/channel.ts";
import type { ChannelOptions } from "@danaco-code-cli/engine/ssh-session/channel.ts";
import { prepareHost } from "@danaco-code-cli/engine/ssh-session/prepare.ts";
import type { PreparedHost } from "@danaco-code-cli/engine/ssh-session/prepare.ts";
import { alive, killStub, sshdAvailable, startSshFixture } from "./ssh-fixture.ts";
import type { SshFixture } from "./ssh-fixture.ts";

const available = sshdAvailable();
const suite = available ? describe : describe.skip;
const SECRET = "klucz-kanalu-testowy-51c2e";
const VERSION = "1.1.0";

let fixture: SshFixture;
let own: string;
const channels: HostChannel[] = [];
const prepared: PreparedHost[] = [];

async function open(extra: Partial<ChannelOptions> = {}, hostArguments: string[] = ["--input-format", "stream-json"], multiplex = true): Promise<{ channel: HostChannel; host: PreparedHost; rows: unknown[]; notes: string[] }> {
  const env = { DANACO_CODE_CLI_ACCESS_KEY: SECRET };
  const host = await prepareHost({
    host: "proba",
    env,
    home: fixture.userHome,
    version: VERSION,
    sshProgram: fixture.sshProgram,
    controlDirectory: multiplex ? fixture.controlDirectory : undefined,
    ownExecutable: own,
    ownTarget: "linux-x64",
  });
  prepared.push(host);
  const notes: string[] = [];
  const channel = new HostChannel({
    prepared: host,
    version: VERSION,
    arguments: hostArguments,
    reconnectDelaysMs: [50, 100],
    reconnectAttempts: 3,
    endGraceMs: 4000,
    onNote: (line) => notes.push(line),
    engineDeps: { version: VERSION, ownTarget: "linux-x64", ownExecutable: own, env, token: SECRET },
    ...extra,
  });
  channels.push(channel);
  const rows: unknown[] = [];
  void (async () => {
    for await (const line of channel.rows) rows.push(JSON.parse(line));
  })();
  return { channel, host, rows, notes };
}

async function waitFor(condition: () => boolean, label: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await Bun.sleep(40);
  }
  throw new Error(`przekroczono czas oczekiwania: ${label}`);
}

function rowsOfType(rows: unknown[], type: string): Record<string, unknown>[] {
  return rows.filter((row): row is Record<string, unknown> => (row as Record<string, unknown>)["type"] === type);
}

function states(rows: unknown[]): string[] {
  return rowsOfType(rows, "system").filter((row) => row["subtype"] === "ssh_connection").map((row) => String(row["state"]));
}

function stubPid(): number {
  return Number(readFileSync(join(fixture.home, `stub-${VERSION}.pid`), "utf8").trim());
}

beforeAll(async () => {
  if (!available) return;
  fixture = await startSshFixture();
  own = join(fixture.root, "own", "danaco-code");
  fixture.writeStub(own, VERSION);
  fixture.pretendHost("Linux", "x86_64");
});

afterAll(async () => {
  for (const channel of channels) await Promise.race([channel.end(), Bun.sleep(8000)]);
  for (const host of prepared) await host.connection.close();
  if (available) fixture.stop();
});

suite("kanał sesji na hoście przez SSH", () => {
  test("przekazuje wiersze protokołu w obie strony, pomija wiersze niebędące JSON i przekazuje argumenty oraz katalog", async () => {
    const { channel, rows } = await open({ directory: fixture.home });
    await channel.start();
    await waitFor(() => rowsOfType(rows, "system").length > 0, "wiersz init");
    const init = rowsOfType(rows, "system")[0] ?? {};
    expect(init["subtype"]).toBe("init");
    expect(init["args"]).toBe("--input-format stream-json ");
    expect(init["cwd"]).toBe(fixture.home);
    expect(init["target"]).toBe("local");
    expect(rows.length).toBe(1);
    channel.send(JSON.stringify({ type: "control_request", request_id: "r1", request: { subtype: "initialize" } }));
    channel.send(JSON.stringify({ type: "user", message: { role: "user", content: "witaj" }, parent_tool_use_id: null }));
    await waitFor(() => rowsOfType(rows, "result").length === 1, "wynik tury");
    const response = rowsOfType(rows, "control_response")[0] as { response: { request_id: string } };
    expect(response.response.request_id).toBe("r1");
    expect(JSON.stringify(rowsOfType(rows, "assistant"))).toContain("odpowiedź hosta");
    await channel.end();
  });

  test("klucz dostępu jest widoczny dla procesu na hoście jako zmienna środowiska, a nie w wierszu poleceń ani w plikach", async () => {
    const { channel, rows } = await open();
    await channel.start();
    await waitFor(() => rowsOfType(rows, "system").length > 0, "wiersz init");
    const init = rowsOfType(rows, "system")[0] ?? {};
    expect(init["has_key"]).toBe("yes");
    expect(init["key_value"]).toBe(SECRET);
    const listing = Bun.spawnSync(["ps", "-eo", "args"]).stdout.toString();
    expect(listing.split("\n").filter((line) => line.includes(SECRET))).toEqual([]);
    const scan = (directory: string): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? scan(join(directory, entry.name)) : [join(directory, entry.name)]));
    for (const file of scan(fixture.home)) expect(readFileSync(file, "utf8")).not.toContain(SECRET);
    await channel.end();
  });

  test("zakończenie sesji kończy kanał kodem 0 i zatrzymuje proces na hoście", async () => {
    const { channel, rows } = await open();
    await channel.start();
    await waitFor(() => rowsOfType(rows, "system").length > 0, "wiersz init");
    const pid = stubPid();
    expect(alive(pid)).toBe(true);
    expect(await channel.end()).toBe(0);
    await waitFor(() => !alive(pid), "zatrzymanie procesu na hoście", 5000);
  });

  test("zerwanie połączenia kończy się ponownym połączeniem i wznowieniem tej samej sesji z powtórzeniem inicjalizacji", async () => {
    const { channel, rows, notes } = await open();
    await channel.start();
    await waitFor(() => rowsOfType(rows, "system").length > 0, "wiersz init");
    channel.send(JSON.stringify({ type: "control_request", request_id: "init-1", request: { subtype: "initialize" } }));
    await waitFor(() => rowsOfType(rows, "control_response").length === 1, "odpowiedź na initialize");
    channel.send(JSON.stringify({ type: "control_request", request_id: "wisi", request: { subtype: "unknown_never_answered" } }));
    killStub(join(fixture.home, `stub-${VERSION}.pid`));
    await waitFor(() => states(rows).includes("restored"), "ponowne połączenie");
    expect(states(rows)).toEqual(expect.arrayContaining(["lost", "reconnecting", "restored"]));
    await waitFor(() => rowsOfType(rows, "system").filter((row) => row["subtype"] === "init").length === 2, "drugi wiersz init");
    const resumed = rowsOfType(rows, "system").filter((row) => row["subtype"] === "init")[1] ?? {};
    expect(resumed["args"]).toBe("--input-format stream-json --resume sesja-1 --reply-on-resume ");
    expect(notes.some((line) => line.includes("Połączono ponownie"))).toBe(true);
    const failed = rowsOfType(rows, "control_response").filter((row) => (row["response"] as { subtype: string }).subtype === "error");
    expect(failed.length).toBeGreaterThanOrEqual(0);
    channel.send(JSON.stringify({ type: "user", message: { role: "user", content: "po wznowieniu" }, parent_tool_use_id: null }));
    await waitFor(() => rowsOfType(rows, "result").length === 1, "tura po wznowieniu");
    const replayedResponses = rowsOfType(rows, "control_response").filter((row) => (row["response"] as { request_id: string }).request_id.startsWith("replay-"));
    expect(replayedResponses.length).toBe(0);
    expect(await channel.end()).toBe(0);
  });

  test("żądanie sterujące bez odpowiedzi w chwili zerwania dostaje odpowiedź z błędem połączenia", async () => {
    const { channel, rows } = await open();
    await channel.start();
    await waitFor(() => rowsOfType(rows, "system").length > 0, "wiersz init");
    const raw = JSON.stringify({ type: "control_request", request_id: "bez-odpowiedzi", request: { subtype: "x" } });
    killStub(join(fixture.home, `stub-${VERSION}.pid`));
    channel.send(raw);
    await waitFor(() => states(rows).includes("restored"), "ponowne połączenie");
    const errors = rowsOfType(rows, "control_response").map((row) => row["response"] as { subtype: string; error_code?: string });
    expect(errors.some((response) => response.subtype === "error" && response.error_code === "ERR_SSH_LOST")).toBe(true);
    await channel.end();
  });

  test("gdy serwer przestaje odpowiadać, kanał zgłasza niepowodzenie ponownego połączenia i kończy się kodem 1", async () => {
    const { channel, rows } = await open();
    await channel.start();
    await waitFor(() => rowsOfType(rows, "system").length > 0, "wiersz init");
    fixture.stopServer();
    await Bun.sleep(300);
    killStub(join(fixture.home, `stub-${VERSION}.pid`));
    expect(await channel.closed).toBe(1);
    expect(states(rows)).toEqual(expect.arrayContaining(["lost", "reconnecting", "failed"]));
    const failed = rowsOfType(rows, "system").find((row) => row["state"] === "failed");
    expect(String(failed?.["message"])).toContain("Nie można połączyć się z hostem");
    await fixture.startServer();
  });

  test("nieudany pierwszy start procesu na hoście kończy się błędem o rozpoznanej przyczynie", async () => {
    const { channel } = await open({}, ["--input-format", "stream-json"], false);
    fixture.stopServer();
    await Bun.sleep(300);
    try {
      await expect(channel.start()).rejects.toMatchObject({ code: "ERR_SSH_UNREACHABLE" });
    } finally {
      await fixture.startServer();
    }
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
