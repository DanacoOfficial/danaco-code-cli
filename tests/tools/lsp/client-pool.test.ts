// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { LspClient } from "../../../src/tools/lsp/client.ts";
import { LspError } from "../../../src/tools/lsp/protocol.ts";
import { Pool } from "../../../src/tools/lsp/pool.ts";
import { systemClock } from "../../../src/shared/index.ts";
import { FAKE_COMMAND, TEST_ENV, fakePool, makeProject, settings, waitFor, withEnv } from "./helpers.ts";
import type { Project } from "./helpers.ts";

/** Klient serwera próbnego dla projektu; `name` nadpisuje nazwę serwera. */
function makeClient(root: string, command: string[] = FAKE_COMMAND, name?: string): LspClient {
  const base = { clock: systemClock, env: TEST_ENV, settings: settings() };
  const options = name === undefined ? base : { ...base, name };
  return new LspClient(command, root, options);
}

/** Polecenie serwera próbnego z opcjami zapisanymi w pliku JSON. */
function fakeCommand(session: string, options: Record<string, unknown>): string[] {
  const file = path.join(session, "fake-options-" + Math.random().toString(36).slice(2) + ".json");
  fs.writeFileSync(file, JSON.stringify(options));
  return [...FAKE_COMMAND, file];
}

/** Czy proces o podanym PID jeszcze istnieje. */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("lsp client", () => {
  let project: Project;
  const open: LspClient[] = [];
  beforeEach(() => {
    project = makeProject();
  });
  afterEach(async () => {
    for (const client of open.splice(0)) await client.close();
    project.cleanup();
  });

  async function started(command: string[] = FAKE_COMMAND, name?: string): Promise<LspClient> {
    const client = makeClient(project.root, command, name);
    open.push(client);
    await client.start(20);
    return client;
  }

  test("start initializes the server, exposes capabilities and answers requests", async () => {
    const client = await started();
    expect(client.alive).toBe(true);
    expect(client.name).toBe(path.basename(process.execPath));
    expect(client.capabilities["hoverProvider"]).toBe(true);
    const result = (await client.request("textDocument/documentSymbol", { textDocument: { uri: "file:///x.py" } })) as { name: string }[];
    expect(result[0]!.name).toBe("Outer");
  });

  test("server requests for configuration and unknown methods are answered with nulls", async () => {
    const client = await started();
    let state: { answers: unknown[] } = { answers: [] };
    await waitFor(() => {
      void client.request("fake/state", {}).then((value) => {
        state = value as { answers: unknown[] };
      });
      return state.answers.length >= 2;
    });
    expect(state.answers[0]).toEqual([null, null]);
    expect(state.answers[1]).toBeNull();
  });

  test("sync document opens once, sends a full change when the file changed and refreshes diagnostics", async () => {
    const client = await started();
    const uri = client.syncDocument(project.module, "python");
    const items = await client.diagnostics(uri, 10);
    expect(items[0]!["message"]).toBe("notice");
    expect(client.syncDocument(project.module, "python")).toBe(uri);
    fs.appendFileSync(project.module, "# change\n");
    client.syncDocument(project.module, "python");
    expect(await client.diagnostics(uri, 10)).toEqual([]);
    const state = (await client.request("fake/state", {})) as { texts: string[] };
    expect(state.texts[0]!.endsWith("# change\n")).toBe(true);
  });

  test("sync document rejects an unreadable file with too_large", async () => {
    const client = await started();
    const restore = withEnv({ DANACO_TOOLS_LSP_MAX_FILE_BYTES: "3" });
    try {
      const small = makeClient(project.root);
      open.push(small);
      await small.start(20);
      let code = "";
      try {
        small.syncDocument(project.module, "python");
      } catch (error) {
        code = (error as LspError).code;
      }
      expect(code).toBe("too_large");
    } finally {
      restore();
    }
    expect(client.alive).toBe(true);
  });

  test("diagnostics wait up to the timeout and return an empty list, also when the pull request fails", async () => {
    const client = await started();
    expect(await client.diagnostics("file:///never.py", 0.2)).toEqual([]);
    client.capabilities["diagnosticProvider"] = { interFileDependencies: false };
    expect(await client.diagnostics("file:///never.py", 0.2)).toEqual([]);
  });

  test("an error response maps to invalid_argument and a missing response to timeout", async () => {
    const client = await started();
    let caught: LspError | null = null;
    try {
      await client.request("textDocument/hover", { textDocument: { uri: "file:///x" }, position: { line: 99, character: 0 } });
    } catch (error) {
      caught = error as LspError;
    }
    expect([caught?.code, caught?.message]).toEqual(["invalid_argument", "boom"]);
    caught = null;
    try {
      await client.request("textDocument/definition", { textDocument: { uri: "file:///x" }, position: { line: 77, character: 0 } }, 0.3);
    } catch (error) {
      caught = error as LspError;
    }
    expect(caught?.code).toBe("timeout");
    expect(caught?.message).toContain("within 0.3 s");
    await expect(client.request("unknown/method", {})).rejects.toBeInstanceOf(LspError);
  });

  test("a crash after initialize is reported as not_found on the next request", async () => {
    const client = makeClient(project.root, fakeCommand(project.session, { mode: "crash" }));
    open.push(client);
    await client.start(20);
    await waitFor(() => !client.alive);
    let caught: LspError | null = null;
    try {
      await client.request("textDocument/hover", {});
    } catch (error) {
      caught = error as LspError;
    }
    expect(caught?.code).toBe("not_found");
  });

  test("requests to a client that never started fail with not_found and close is idempotent", async () => {
    const client = makeClient(project.root);
    await expect(client.request("x", {})).rejects.toMatchObject({ code: "not_found" });
    const running = await started();
    await running.close();
    await running.close();
    expect(running.alive).toBe(false);
  });

  test("an initialize timeout closes the process and reports timeout", async () => {
    const client = makeClient(project.root, [process.execPath, "-e", "setTimeout(() => {}, 30000)"]);
    let caught: LspError | null = null;
    try {
      await client.start(0.3);
    } catch (error) {
      caught = error as LspError;
    }
    expect(caught?.code).toBe("timeout");
    expect(client.alive).toBe(false);
  });

  test("the exit message quotes the retained stderr lines and none when STDERR_KEEP_LINES is 0", async () => {
    const command = [process.execPath, "-e", "console.error('line-one'); console.error('line-two'); setTimeout(() => process.exit(1), 400)"];
    const failure = async (keep: number): Promise<string> => {
      const client = new LspClient(command, project.root, { clock: systemClock, env: TEST_ENV, settings: { ...settings(), STDERR_KEEP_LINES: keep } });
      try {
        await client.start(20);
      } catch (error) {
        return (error as LspError).message;
      }
      throw new Error("expected the start to fail");
    };
    expect(await failure(1)).toBe("Language server exited: line-two.");
    expect(await failure(0)).toBe("Language server exited: no message.");
  });

  test("close terminates child processes of the server within the grace period", async () => {
    const pidfile = path.join(project.session, "child.pid");
    const client = makeClient(project.root, fakeCommand(project.session, { child_pidfile: pidfile }));
    await client.start(20);
    await waitFor(() => fs.existsSync(pidfile));
    const child = Number(fs.readFileSync(pidfile, "utf-8"));
    const startedAt = Date.now();
    await client.close();
    expect(Date.now() - startedAt).toBeLessThan(15_000);
    expect(await waitFor(() => !processAlive(child), 8000)).toBe(true);
  });

  test("writing to a server that stopped reading does not block and requests time out", async () => {
    const client = makeClient(project.root, fakeCommand(project.session, { mode: "mute" }));
    open.push(client);
    await client.start(20);
    const sent = await Promise.race([Promise.resolve().then(() => client.notify("x", { text: "a".repeat(5_000_000) })).then(() => true), Bun.sleep(5000).then(() => false)]);
    expect(sent).toBe(true);
    let code = "ok";
    try {
      await client.request("textDocument/hover", {}, 1);
    } catch (error) {
      code = (error as LspError).code;
    }
    expect(code).toBe("timeout");
  });

  test("a full write queue is reported as timeout", async () => {
    const restore = withEnv({ DANACO_TOOLS_LSP_WRITE_QUEUE_LIMIT: "1" });
    try {
      const client = makeClient(project.root, fakeCommand(project.session, { mode: "mute" }));
      open.push(client);
      await client.start(20);
      let code = "";
      try {
        for (let index = 0; index < 50; index++) client.notify("x", { text: "a".repeat(1_000_000) });
      } catch (error) {
        code = (error as LspError).code;
      }
      expect(code).toBe("timeout");
    } finally {
      restore();
    }
  });

  test("rust-analyzer receives safe initialization options and configuration answers while others get none", async () => {
    const rust = await started(FAKE_COMMAND, "rust-analyzer");
    let state: { init: Record<string, Record<string, unknown>> | null; answers: unknown[] } = { init: null, answers: [] };
    await waitFor(() => {
      void rust.request("fake/state", {}).then((value) => {
        state = value as typeof state;
      });
      return state.answers.length >= 3;
    });
    expect((state.init!["cargo"]!["buildScripts"] as { enable: boolean }).enable).toBe(false);
    expect((state.init!["procMacro"] as { enable: boolean }).enable).toBe(false);
    expect(state.answers[2]).toEqual([{ enable: false }, null]);
    const other = await started(FAKE_COMMAND, "pyright-langserver");
    const otherState = (await other.request("fake/state", {})) as { init: unknown };
    expect(otherState.init).toBeNull();
  });
});

describe("pool", () => {
  let project: Project;
  let pool: Pool;
  beforeEach(() => {
    project = makeProject();
    pool = fakePool();
  });
  afterEach(async () => {
    await pool.shutdown();
    project.cleanup();
  });

  test("acquire reuses a running client per language and root and lists it as active", async () => {
    const first = await pool.acquire("python", project.root);
    expect(await pool.acquire("python", project.root)).toBe(first);
    expect(pool.active()).toEqual([["python", project.root, first.name]]);
    const [again, same] = await Promise.all([pool.acquire("python", project.root + "/pkg"), pool.acquire("python", project.root + "/pkg")]);
    expect(again).toBe(same);
  });

  test("acquire restarts a dead client and reports a missing server as not_found", async () => {
    const first = await pool.acquire("python", project.root);
    await first.close();
    const second = await pool.acquire("python", project.root);
    expect(second).not.toBe(first);
    expect(second.alive).toBe(true);
    await expect(pool.acquire("go", project.root)).rejects.toMatchObject({ code: "not_found" });
  });

  test("capacity eviction closes the least recently used client", async () => {
    const second = project.root + "-b";
    const third = project.root + "-c";
    fs.mkdirSync(second);
    fs.mkdirSync(third);
    const restore = withEnv({ DANACO_TOOLS_LSP_MAX_SERVERS: "2" });
    try {
      const a = await pool.acquire("python", project.root);
      const b = await pool.acquire("python", second);
      a.lastUsed = systemClock.monotonicNow() - 100_000;
      await pool.acquire("python", third);
      expect(a.alive).toBe(false);
      expect(b.alive).toBe(true);
      expect(pool.active().length).toBe(2);
    } finally {
      restore();
    }
  });

  test("reap closes idle and dead clients and returns their number", async () => {
    const current = await pool.acquire("python", project.root);
    expect(await pool.reap()).toBe(0);
    const restore = withEnv({ DANACO_TOOLS_LSP_IDLE_S: "10" });
    try {
      expect(await pool.reap(systemClock.monotonicNow() + 60_000)).toBe(1);
    } finally {
      restore();
    }
    expect(current.alive).toBe(false);
    expect(pool.active()).toEqual([]);
    const dead = await pool.acquire("python", project.root);
    await dead.close();
    expect(await pool.reap()).toBe(1);
  });

  test("the background reaper closes an idle server and shutdown is idempotent", async () => {
    const events: string[] = [];
    const reaping = fakePool({ onEvent: (event) => events.push(event.event + ":" + event.language) });
    const restore = withEnv({ DANACO_TOOLS_LSP_IDLE_S: "1" });
    try {
      const current = await reaping.acquire("python", project.root);
      expect(await waitFor(() => !current.alive, 15_000)).toBe(true);
    } finally {
      restore();
    }
    expect(events).toEqual(["lsp_start:python"]);
    await reaping.shutdown();
    await reaping.shutdown();
    expect(reaping.active()).toEqual([]);
  });

  test("shutdown closes every client", async () => {
    const current = await pool.acquire("python", project.root);
    await pool.shutdown();
    expect(current.alive).toBe(false);
    expect(pool.active()).toEqual([]);
  });
});
