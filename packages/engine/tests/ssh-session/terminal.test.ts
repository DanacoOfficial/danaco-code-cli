// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/ssh-session/terminal.test.ts
// Responsibility:   Testy integracyjne terminala sesji na hoście przez SSH: wpisany wiersz trafia do Code CLI na hoście, odpowiedź i podsumowanie tury są wyświetlane, pytanie o zgodę na użycie narzędzia dostaje odpowiedź użytkownika, a polecenie `/exit` kończy sesję i zatrzymuje proces na hoście.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HostChannel } from "@danaco-code-cli/engine/ssh-session/channel.ts";
import { prepareHost } from "@danaco-code-cli/engine/ssh-session/prepare.ts";
import type { PreparedHost } from "@danaco-code-cli/engine/ssh-session/prepare.ts";
import { runTerminalSession } from "@danaco-code-cli/engine/ssh-session/terminal.ts";
import type { TerminalIo } from "@danaco-code-cli/engine/ssh-session/terminal.ts";
import { alive, sshdAvailable, startSshFixture } from "./ssh-fixture.ts";
import type { SshFixture } from "./ssh-fixture.ts";

const available = sshdAvailable();
const suite = available ? describe : describe.skip;
const VERSION = "1.1.0";

let fixture: SshFixture;
let own: string;
const opened: PreparedHost[] = [];

function scripted(answers: string[]): { io: TerminalIo; output: () => string; asked: string[] } {
  let output = "";
  const asked: string[] = [];
  const queue = [...answers];
  const io: TerminalIo = {
    color: false,
    write: (text) => void (output += text),
    error: (text) => void (output += text),
    prompt: async (question) => {
      asked.push(question);
      return queue.shift();
    },
    onInterrupt: () => () => undefined,
  };
  return { io, output: () => output, asked };
}

async function channel(): Promise<HostChannel> {
  const env = { DANACO_CODE_CLI_ACCESS_KEY: "klucz-terminala" };
  const prepared = await prepareHost({ host: "proba", env, home: fixture.userHome, version: VERSION, sshProgram: fixture.sshProgram, controlDirectory: fixture.controlDirectory, ownExecutable: own, ownTarget: "linux-x64" });
  opened.push(prepared);
  const host = new HostChannel({ prepared, version: VERSION, arguments: ["--input-format", "stream-json"], engineDeps: { version: VERSION, ownTarget: "linux-x64", ownExecutable: own, env, token: "klucz-terminala" } });
  await host.start();
  return host;
}

beforeAll(async () => {
  if (!available) return;
  fixture = await startSshFixture();
  own = join(fixture.root, "own", "danaco-code");
  fixture.writeStub(own, VERSION);
  fixture.pretendHost("Linux", "x86_64");
});

afterAll(async () => {
  for (const prepared of opened) await prepared.connection.close();
  if (available) fixture.stop();
});

suite("terminal sesji na hoście", () => {
  test("wpisany wiersz trafia na host, odpowiedź i podsumowanie tury są wyświetlane, a /exit kończy sesję i proces na hoście", async () => {
    const terminal = scripted(["witaj", "/exit"]);
    const code = await runTerminalSession(await channel(), terminal.io, { host: "proba", version: VERSION });
    expect(code).toBe(0);
    const output = terminal.output();
    expect(output).toContain("host proba");
    expect(output).toContain("Sesja sesja-1");
    expect(output).toContain("odpowiedź hosta");
    expect(output).toContain("[success, 1 turn(s), $0.0000]");
    const pid = Number(readFileSync(join(fixture.home, `stub-${VERSION}.pid`), "utf8").trim());
    for (let attempt = 0; attempt < 50 && alive(pid); attempt++) await Bun.sleep(100);
    expect(alive(pid)).toBe(false);
  });

  test("pytanie o zgodę na użycie narzędzia przechodzi do użytkownika, a jego odpowiedź wraca na host", async () => {
    const allowed = scripted(["uzyj-narzedzia", "y", "/exit"]);
    await runTerminalSession(await channel(), allowed.io, { host: "proba", version: VERSION });
    expect(allowed.asked.some((question) => question.startsWith("Allow Bash"))).toBe(true);
    expect(allowed.output()).toContain("decyzja: allow");
    const denied = scripted(["uzyj-narzedzia", "n", "/exit"]);
    await runTerminalSession(await channel(), denied.io, { host: "proba", version: VERSION });
    expect(denied.output()).toContain("decyzja: deny");
  });

  test("koniec wejścia terminala kończy sesję tak samo jak /exit", async () => {
    const terminal = scripted([]);
    expect(await runTerminalSession(await channel(), terminal.io, { host: "proba", version: VERSION })).toBe(0);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
