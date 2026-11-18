// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy trybu dołączenia: pętla usługi nasłuchuje na gnieździe uniksowym, czyta wiersze połączenia
// i odsyła je tym samym gniazdem, a plik gniazda znika po zakończeniu.

import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveOverSocket } from "../../src/service/serve.ts";

test("the service reads lines from the socket and writes replies back", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "serve-")), "service.sock");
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
