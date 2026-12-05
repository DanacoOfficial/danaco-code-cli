// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/ssh-session/fake-ssh.test.ts
// Responsibility:   Testy pracy przez SSH z podstawionym programem ssh, który wykonuje polecenie zdalne lokalnie w katalogu testu. Przebiegają zawsze, także tam, gdzie nie ma serwera OpenSSH: instalacja na czystym hoście, drugi start bez instalacji, niezgodna wersja, przekazywanie wierszy protokołu, zerwanie połączenia i zakończenie sesji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HostChannel } from "@danaco-code-cli/engine/ssh-session/channel.ts";
import { hostTargetOf } from "@danaco-code-cli/engine/ssh-session/host-engine.ts";
import { prepareHost } from "@danaco-code-cli/engine/ssh-session/prepare.ts";
import type { PreparedHost } from "@danaco-code-cli/engine/ssh-session/prepare.ts";
import { alive, killStub, stubSource } from "./ssh-fixture.ts";

const VERSION = "1.1.0";
const system = Bun.spawnSync(["uname", "-s"]).stdout.toString().trim();
const machine = Bun.spawnSync(["uname", "-m"]).stdout.toString().trim();
const target = hostTargetOf(system, machine);
const suite = target === undefined ? describe.skip : describe;

let root: string;
let home: string;
let own: string;
let fakeSsh: string;
const opened: PreparedHost[] = [];
const channels: HostChannel[] = [];

async function prepare(version = VERSION, ownExecutable = own): Promise<{ prepared: PreparedHost; lines: string[] }> {
  const lines: string[] = [];
  const prepared = await prepareHost({
    host: "u@host.test",
    env: { DANACO_CODE_CLI_ACCESS_KEY: "klucz-podstawionego-ssh" },
    home,
    version,
    sshProgram: fakeSsh,
    ownExecutable,
    ownTarget: target,
    log: (line) => lines.push(line),
  });
  opened.push(prepared);
  return { prepared, lines };
}

beforeAll(() => {
  root = mkdtempSync("/tmp/dc-fake-");
  home = join(root, "home");
  mkdirSync(home);
  own = join(root, "own", "danaco-code");
  mkdirSync(join(root, "own"));
  writeFileSync(own, stubSource(VERSION));
  chmodSync(own, 0o755);
  fakeSsh = join(root, "ssh");
  writeFileSync(
    fakeSsh,
    [
      "#!/bin/sh",
      "while [ $# -gt 0 ]; do",
      '  case "$1" in',
      '    -V) echo "OpenSSH_9.0p1 (program podstawiony w teście)" >&2; exit 0 ;;',
      "    -O) exit 255 ;;",
      "    -o|-p|-i|-F|-l) shift 2 ;;",
      "    -*) shift ;;",
      "    *) break ;;",
      "  esac",
      "done",
      "shift",
      `HOME="${home}" sh -c "$*"`,
      "code=$?",
      "if [ $code -gt 128 ]; then exit 255; fi",
      "exit $code",
      "",
    ].join("\n"),
  );
  chmodSync(fakeSsh, 0o755);
});

afterAll(async () => {
  for (const channel of channels) await Promise.race([channel.end(), Bun.sleep(5000)]);
  for (const prepared of opened) await prepared.connection.close();
  rmSync(root, { recursive: true, force: true });
});

suite("praca przez SSH z podstawionym programem ssh", () => {
  test("na czystym hoście instaluje własny plik, a drugi start niczego nie instaluje", async () => {
    const first = await prepare();
    const path = join(home, ".danaco-code", "ssh", VERSION, "danaco-code");
    expect(first.prepared.engine).toEqual({ path, state: "copied" });
    expect((statSync(path).mode & 0o111) !== 0).toBe(true);
    expect(first.lines.some((line) => line.includes("Instalacja Code CLI"))).toBe(true);
    const inode = statSync(path).ino;
    const second = await prepare();
    expect(second.prepared.engine.state).toBe("present");
    expect(second.lines.some((line) => line.includes("Instalacja"))).toBe(false);
    expect(statSync(path).ino).toBe(inode);
  });

  test("niezgodna wersja w katalogu wersji jest zastępowana, a nowa wersja instaluje się obok poprzedniej", async () => {
    const path = join(home, ".danaco-code", "ssh", "1.9.0", "danaco-code");
    mkdirSync(join(home, ".danaco-code", "ssh", "1.9.0"), { recursive: true });
    writeFileSync(path, stubSource("0.1.0"));
    chmodSync(path, 0o755);
    const next = join(root, "own", "danaco-code-1.9.0");
    writeFileSync(next, stubSource("1.9.0"));
    chmodSync(next, 0o755);
    const { prepared } = await prepare("1.9.0", next);
    expect(prepared.engine.state).toBe("copied");
    expect(readFileSync(path, "utf8")).toContain('VERSION="1.9.0"');
    expect(statSync(join(home, ".danaco-code", "ssh", VERSION, "danaco-code")).isFile()).toBe(true);
  });

  test("kanał przekazuje wiersze, wznawia sesję po zerwaniu i zatrzymuje proces na hoście po zakończeniu sesji", async () => {
    const { prepared } = await prepare();
    const channel = new HostChannel({
      prepared,
      version: VERSION,
      arguments: ["--input-format", "stream-json"],
      reconnectDelaysMs: [30],
      reconnectAttempts: 3,
      engineDeps: { version: VERSION, ownTarget: target, ownExecutable: own, env: {}, token: undefined },
    });
    channels.push(channel);
    const rows: Record<string, unknown>[] = [];
    void (async () => {
      for await (const line of channel.rows) rows.push(JSON.parse(line) as Record<string, unknown>);
    })();
    await channel.start();
    const wait = async (predicate: () => boolean): Promise<void> => {
      for (let attempt = 0; attempt < 300 && !predicate(); attempt++) await Bun.sleep(50);
      if (!predicate()) throw new Error(`brak oczekiwanego wiersza: ${JSON.stringify(rows)}`);
    };
    channel.send(JSON.stringify({ type: "user", message: { role: "user", content: "witaj" }, parent_tool_use_id: null }));
    await wait(() => rows.some((row) => row["type"] === "result"));
    killStub(join(home, `stub-${VERSION}.pid`));
    await wait(() => rows.some((row) => row["state"] === "restored"));
    await wait(() => rows.filter((row) => row["subtype"] === "init").length === 2);
    const pid = Number(readFileSync(join(home, `stub-${VERSION}.pid`), "utf8").trim());
    expect(alive(pid)).toBe(true);
    expect(await channel.end()).toBe(0);
    for (let attempt = 0; attempt < 50 && alive(pid); attempt++) await Bun.sleep(100);
    expect(alive(pid)).toBe(false);
  });

  test("brak programu ssh i za stara wersja są zgłaszane przed połączeniem", async () => {
    const old = join(root, "ssh-stary");
    writeFileSync(old, '#!/bin/sh\necho "OpenSSH_7.2p2" >&2\n');
    chmodSync(old, 0o755);
    const options = { host: "u@host.test", env: {}, home, version: VERSION, ownExecutable: own, ownTarget: target } as const;
    await expect(prepareHost({ ...options, sshProgram: old })).rejects.toMatchObject({ code: "ERR_SSH_CLIENT_OLD" });
    await expect(prepareHost({ ...options, sshProgram: join(root, "brak") })).rejects.toMatchObject({ code: "ERR_SSH_CLIENT_MISSING" });
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
