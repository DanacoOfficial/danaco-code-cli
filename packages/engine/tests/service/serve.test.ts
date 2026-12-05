// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/serve.test.ts
// Responsibility:   Testy trybu dołączenia: pętla usługi nasłuchuje na gnieździe uniksowym, czyta wiersze połączenia i odsyła je tym samym gniazdem, a plik gniazda znika po zakończeniu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveOverSocket } from "@danaco-code-cli/engine/service/serve.ts";

/** Katalogi tymczasowe utworzone przez testy tego pliku; usuwane po zakończeniu testów. */
const created: string[] = [];

/**
 * Tworzy katalog tymczasowy i zapamiętuje go do usunięcia po testach.
 *
 * @param prefix Przedrostek nazwy katalogu.
 * @returns Ścieżka katalogu.
 */
function makeDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  created.push(directory);
  return directory;
}

afterAll(() => {
  for (const directory of created) rmSync(directory, { recursive: true, force: true });
});


test("the service reads lines from the socket and writes replies back", async () => {
  const path = join(makeDirectory("serve-"), "service.sock");
  const received: string[] = [];
  const served = serveOverSocket(path, async (connection) => {
    connection.write("ready\n");
    for await (const chunk of connection.input) {
      received.push(Buffer.from(chunk).toString("utf8"));
      connection.write("echo\n");
      connection.close();
    }
    return 0;
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const client = connect(path);
  const fromServer: string[] = [];
  client.on("data", (data) => fromServer.push(data.toString("utf8")));
  await new Promise((resolve) => client.on("connect", resolve));
  client.write("hello\n");
  const code = await served;
  expect(code).toBe(0);
  expect(received.join("")).toContain("hello");
  expect(fromServer.join("")).toContain("ready");
  expect(existsSync(path)).toBe(false);
});

test("the connection is ended for the client when the service finishes without closing it", async () => {
  const path = join(makeDirectory("serve-"), "service.sock");
  const served = serveOverSocket(path, async (connection) => {
    connection.write("done\n");
    return 3;
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const client = connect(path);
  const fromServer: string[] = [];
  client.on("data", (data) => fromServer.push(data.toString("utf8")));
  const ended = new Promise<boolean>((resolve) => {
    client.on("end", () => resolve(true));
    setTimeout(() => resolve(false), 1000);
  });
  expect(await served).toBe(3);
  expect(await ended).toBe(true);
  expect(fromServer.join("")).toContain("done");
  client.destroy();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
