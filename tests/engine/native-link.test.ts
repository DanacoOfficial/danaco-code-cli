// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test powiązania sesji narzędzi natywnych z sesją Code CLI po zamknięciu: kolejne wywołanie `attach`
// kończy się błędem i nie otwiera nowej sesji narzędzi ani nie tworzy usuniętego katalogu sesji, a zamknięcie
// kończy każdą sesję narzędzi katalogów połączenia.

import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeliveryInbox, createNativeLink } from "../../src/engine/index.ts";
import { NativeSessions } from "../../src/tools/bridge/session.ts";
import { createToolContext } from "../../src/tools/registry.ts";
import { DanacoError } from "../../src/shared/index.ts";

test("attach after close fails with ERR_ENGINE_SESSION without opening a tool session or recreating the session directory", async () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-native-link-"));
  const sessions = new NativeSessions();
  const opened: string[] = [];
  const open = sessions.for.bind(sessions);
  sessions.for = (context) => {
    opened.push(context.session.dir);
    return open(context);
  };
  const context = () =>
    createToolContext({ env: {}, cwd: dir, signal: new AbortController().signal, session: { dir, id: "session-closed" }, emit: () => {}, permission: async () => ({ behavior: "allow" }) });
  const link = createNativeLink({ sessions, inbox: new DeliveryInbox({ wakeDelayMs: 5 }), context });
  link.attach();
  await link.close("test finished");
  await sessions.shutdownAll("test finished");
  rmSync(dir, { recursive: true, force: true });

  let failure: unknown;
  try {
    link.attach();
  } catch (caught) {
    failure = caught;
  }
  expect(failure).toBeInstanceOf(DanacoError);
  expect((failure as DanacoError).code).toBe("ERR_ENGINE_SESSION");
  expect((failure as DanacoError).message).toBe("The session is closed.");
  expect(opened).toEqual([dir]);
  expect(existsSync(dir)).toBe(false);
});

test("close shuts down every tool session of the link, also one opened outside it and one left behind by a hook change of the session directory", async () => {
  const first = mkdtempSync(join(tmpdir(), "danaco-native-link-"));
  const second = mkdtempSync(join(tmpdir(), "danaco-native-link-"));
  const sessions = new NativeSessions();
  let dir = first;
  const context = () =>
    createToolContext({ env: {}, cwd: first, signal: new AbortController().signal, session: { dir, id: "session-moved" }, emit: () => {}, permission: async () => ({ behavior: "allow" }) });
  const link = createNativeLink({ sessions, inbox: new DeliveryInbox({ wakeDelayMs: 5 }), context });
  link.attach();
  dir = second;
  sessions.for(context());
  await link.close("test finished");

  expect(sessions.get(first)).toBeUndefined();
  expect(sessions.get(second)).toBeUndefined();
  for (const path of [first, second]) rmSync(path, { recursive: true, force: true });
});
