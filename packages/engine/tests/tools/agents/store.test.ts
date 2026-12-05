// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/store.test.ts
// Responsibility:   Testy magazynu stanu agentów w tle: układ pliku `agent.json`, skrzynka, plik wyniku, czas pracy i poprawka stanu po śmierci procesu w tle.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "@danaco-code-cli/engine/tools/tool.ts";
import { AgentStore, FILES, duration, fromDisk, isoNow, processAlive, safeSession, secondsOf, toDisk, truncate } from "@danaco-code-cli/engine/tools/agents/store.ts";
import type { AgentRecord } from "@danaco-code-cli/engine/tools/agents/store.ts";
import { dataHome } from "@danaco-code-cli/config/platform.ts";
import { readAgentsSettings } from "@danaco-code-cli/engine/tools/agents/config.ts";
import { makeTestEnv } from "./helpers.ts";
import type { AgentsTestEnv } from "./helpers.ts";

/** Środowisko bieżącego testu. */
let env: AgentsTestEnv;
beforeEach(() => { env = makeTestEnv(); });
afterEach(() => env.cleanup());

/** Wpis przykładowy w stanie `working` z pid procesu, który nie istnieje. */
function sample(number: number, overrides: Partial<AgentRecord> = {}): AgentRecord {
  return {
    number, id: "id-" + String(number), session: "s1", type: "ogolny", model: "m", description: "goal", task: "task text that is long enough",
    state: "working", startedAt: "2026-11-18T10:00:00Z", endedAt: null, systemAccount: "user", modelAccount: null, workingDirectory: "/tmp",
    lastStep: "", result: "", error: "", turns: 0, runnerPid: 999999, processPid: null, role: "", roleName: "", effort: "", maxTurns: 0,
    budgetUsd: 0, writeScope: [], worktree: false, remote: false, totalCostUsd: 0, notify: "finish", resumes: 0, cliSession: "", cliSessionCreated: false,
    channelKey: "abcd", lastRequest: null, ...overrides,
  };
}

test("safeSession replaces unsafe characters, trims dots, caps the length and names an empty session", () => {
  expect(safeSession("abc/../x y")).toBe("abc_.._x_y");
  expect(safeSession("..hidden..")).toBe("hidden");
  expect(safeSession("")).toBe("bez-sesji");
  expect(safeSession("a".repeat(200)).length).toBe(120);
});

test("truncate collapses whitespace and shortens to limit minus one plus an ellipsis", () => {
  expect(truncate("  a   b\n c ", 10)).toBe("a b c");
  expect(truncate("abcdefghij", 5)).toBe("abcd…");
  expect(truncate(null, 5)).toBe("");
});

test("duration renders M:SS below an hour, H:MM:SS from an hour, counts to the end for final states and dashes without a start", () => {
  const now = Date.parse("2026-11-18T10:05:07Z");
  expect(duration(sample(1), now)).toBe("5:07");
  expect(duration(sample(1), Date.parse("2026-11-18T11:02:03Z"))).toBe("1:02:03");
  expect(duration(sample(1, { state: "finished", endedAt: "2026-11-18T10:00:30Z" }), now)).toBe("0:30");
  expect(duration(sample(1, { startedAt: "" }), now)).toBe("-");
  expect(secondsOf("garbage")).toBeNull();
  expect(isoNow(now)).toBe("2026-11-18T10:05:07Z");
});

test("toDisk writes the original Polish keys and fromDisk restores the record including the state mapping", () => {
  const record = sample(2, { state: "ready", writeScope: ["/a/b"], lastRequest: { at: "t", text: "q" } });
  const disk = toDisk(record);
  expect(disk["nr"]).toBe(2);
  expect(disk["stan"]).toBe("gotowy");
  expect(disk["koszt_laczny_usd"]).toBe(0);
  expect(disk["ostatnia_prosba"]).toEqual({ czas: "t", tekst: "q" });
  expect(fromDisk(disk)).toEqual(record);
  expect(fromDisk({ stan: "nieznany" }).state).toBe("error");
});

test("a working agent whose runner process is dead is reported as an error with an end time", () => {
  const store = new AgentStore(env.settings, "s1", "tester");
  store.save(sample(1));
  const loaded = store.load(1, Date.parse("2026-11-18T10:05:00Z"));
  expect(loaded.state).toBe("error");
  expect(loaded.error).toBe("the background process ended without saving its state");
  expect(loaded.endedAt).toBe("2026-11-18T10:05:00Z");
  expect(processAlive(999999)).toBe(false);
  expect(processAlive(process.pid)).toBe(true);
  expect(processAlive(null)).toBe(false);
});

test("loading an unknown agent number raises not_found and numbers are sorted ascending", () => {
  const store = new AgentStore(env.settings, "s1", "tester");
  expect(store.numbers()).toEqual([]);
  store.save(sample(3));
  store.save(sample(1));
  expect(store.numbers()).toEqual([1, 3]);
  expect(readdirSync(store.sessionDir()).sort()).toEqual(["001", "003"]);
  let caught: unknown;
  try {
    store.load(7, 0);
  } catch (failure) {
    caught = failure;
  }
  expect(caught).toBeInstanceOf(ToolError);
  expect((caught as ToolError).code).toBe("not_found");
  expect((caught as ToolError).message).toBe("Agent #7 does not exist in this session.");
});

test("mailbox messages are numbered after existing json and odebrane files and pending detection sees only json", () => {
  const store = new AgentStore(env.settings, "s1", "tester");
  store.save(sample(1));
  expect(store.hasPendingMessage(1)).toBe(false);
  const first = store.appendMessage(1, "main agent", "hello", 0);
  expect(first.endsWith(join(FILES.mailbox, "0001.json"))).toBe(true);
  expect(JSON.parse(readFileSync(first, "utf8"))).toMatchObject({ od: "main agent", tekst: "hello" });
  expect(store.hasPendingMessage(1)).toBe(true);
  const second = store.appendMessage(1, "x", "y", 0);
  expect(second.endsWith("0002.json")).toBe(true);
});

test("the result file is written atomically with mode 0600 and markers can be set, checked and removed", () => {
  const store = new AgentStore(env.settings, "s1", "tester");
  store.save(sample(1));
  const path = store.writeResultFile(1, "full result");
  expect(path).toBe(store.resultPath(1));
  expect(readFileSync(path, "utf8")).toBe("full result");
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(store.hasResultFile(1)).toBe(true);
  expect(existsSync(path + "." + String(process.pid) + ".nowy")).toBe(false);
  store.writeMarker(1, FILES.stopMarker, "now");
  expect(store.hasMarker(1, FILES.stopMarker)).toBe(true);
  store.removeMarker(1, FILES.stopMarker);
  expect(store.hasMarker(1, FILES.stopMarker)).toBe(false);
  store.remove(1);
  expect(store.numbers()).toEqual([]);
});

test("domyślny katalog stanu agentów jest neutralny i zależy od katalogu danych produktu", () => {
  const defaults = readAgentsSettings({});
  expect(defaults.BASE_DIR_TEMPLATE).toBe("{data}/agents/{user}");
  const store = new AgentStore(defaults, "s-default", "tester");
  expect(store.sessionDir().startsWith(dataHome())).toBe(true);
  expect(store.sessionDir()).toContain(join("agents", "tester"));
});

test("oczekujący w kolejce agent nie jest uznawany za martwy, a skrzynka odrzuconego agenta jest opróżniana", () => {
  const store = new AgentStore(env.settings, "s-queue", "tester");
  store.save(sample(1, { state: "queued", runnerPid: null, remote: true }));
  store.appendMessage(1, "main", "task text that is long enough", Date.now());
  expect(store.load(1, Date.now()).state).toBe("queued");
  expect(store.hasPendingMessage(1)).toBe(true);
  expect(store.discardPending(1)).toBe(1);
  expect(store.hasPendingMessage(1)).toBe(false);
  expect(store.discardPending(2)).toBe(0);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
