// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/session/agents-identity.test.ts
// Responsibility:   Testy zakresu agents-identity: tożsamość i historia tur jądra sesji odtwarzane z `events.jsonl` i z obrazów `$ROOT/<id>/images`, rozwidlenie z wierszem `session.image`, blokada `session.lock` oraz środowisko i odmowa wznowienia procesu Code CLI agenta w tle.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import { VirtualClock } from "@danaco-code-cli/engine/core/clock.ts";
import { EventBus } from "@danaco-code-cli/engine/core/event-bus.ts";
import { openJournal } from "@danaco-code-cli/engine/core/journal.ts";
import type { AppendOnlyJournal } from "@danaco-code-cli/engine/core/journal.ts";
import { resolveCoreConfig } from "@danaco-code-cli/engine/core/keys.ts";
import type { CoreConfig } from "@danaco-code-cli/engine/core/keys.ts";
import { SessionKernel } from "@danaco-code-cli/engine/core/session-kernel.ts";
import { historyStore, sessionIdentityStore } from "@danaco-code-cli/engine/core/history.ts";
import type { HistoryState, SessionIdentityState } from "@danaco-code-cli/engine/core/history.ts";
import { IMAGE_EVENT, IMAGES_DIRECTORY, SessionImages } from "@danaco-code-cli/engine/session/images.ts";
import { forkedKernel } from "@danaco-code-cli/engine/session/kernel.ts";
import { LOCK_FILE, SessionLock, lockHolder, lockRefusal } from "@danaco-code-cli/engine/session/lock.ts";
import { AgentRun } from "@danaco-code-cli/engine/tools/agents/runner.ts";
import { AgentStore, readAgentsSettings } from "@danaco-code-cli/engine/tools/agents/index.ts";
import type { AgentRecord } from "@danaco-code-cli/engine/tools/agents/index.ts";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "danaco-identity-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function journalOf(id: string): AppendOnlyJournal {
  return openJournal("jsonl", join(root, id, "events.jsonl"));
}

function kernelOf(id: string, journal: AppendOnlyJournal, config: CoreConfig): SessionKernel {
  const kernel = new SessionKernel(id, new EventBus(journal, new VirtualClock("wall", systemClock), "block", 100), config);
  kernel.register(sessionIdentityStore);
  kernel.register(historyStore);
  return kernel;
}

function turn(kernel: SessionKernel, turnId: string): void {
  expect(kernel.dispatch("history", { type: "history.beginTurn", payload: { turnId }, actor: "operator" }).ok).toBe(true);
  expect(kernel.dispatch("history", { type: "history.attachRequest", payload: { requestId: "request-" + turnId }, actor: "model" }).ok).toBe(true);
  expect(kernel.dispatch("history", { type: "history.endTurn", payload: {}, actor: "system" }).ok).toBe(true);
}

/** Nowa sesja jak przy otwarciu z zapisem: identyfikator UUID i katalog roboczy w jądrze sesji. */
function openNew(id: string, config: CoreConfig): { kernel: SessionKernel; journal: AppendOnlyJournal } {
  const journal = journalOf(id);
  const kernel = kernelOf(id, journal, config);
  expect(kernel.dispatch("session", { type: "session.identify", payload: { id }, actor: "system" }).ok).toBe(true);
  const cwd = join(root, "work");
  expect(kernel.dispatch("session", { type: "session.setProject", payload: { originalCwd: cwd, projectRoot: cwd, cwd }, actor: "system" }).ok).toBe(true);
  return { kernel, journal };
}

/** Wznowienie jak przy otwarciu sesji: najnowszy obraz sesji i zdarzenia po nim albo cały dziennik. */
async function resume(id: string, config: CoreConfig): Promise<{ kernel: SessionKernel; imageSeq: number | undefined }> {
  const journal = journalOf(id);
  await journal.load();
  const kernel = kernelOf(id, journal, config);
  const images = new SessionImages(root, config);
  const image = images.latest(id);
  if (image !== undefined) kernel.restore(image, images.store);
  kernel.replay(journal.replay((image?.seq ?? 0) + 1));
  return { kernel, imageSeq: image?.seq };
}

function identityOf(kernel: SessionKernel): SessionIdentityState {
  return kernel.state<SessionIdentityState>(sessionIdentityStore.id);
}

function historyOf(kernel: SessionKernel): HistoryState {
  return kernel.state<HistoryState>(historyStore.id);
}

function rows(path: string): Record<string, unknown>[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function mode(path: string): number {
  return statSync(path).mode & 0o777;
}

describe("session kernel identity", () => {
  test("the identity and the turn history are rebuilt from events.jsonl alone and from the newest image with the later events", async () => {
    const config = resolveCoreConfig({ DANACO_CODE_CLI_SNAPSHOT_EVERY_N_TURNS: "1" });
    const id = randomUUID();
    const { kernel, journal } = openNew(id, config);
    const images = new SessionImages(root, config);
    turn(kernel, "turn-a");
    images.afterTurn(kernel, 1);
    turn(kernel, "turn-b");
    await journal.flush();
    await images.flush();

    const fromImage = await resume(id, config);
    expect(fromImage.imageSeq).toBeGreaterThan(0);
    expect(fromImage.imageSeq).toBeLessThan(journal.lastSeq);
    expect(identityOf(fromImage.kernel)).toEqual(identityOf(kernel));
    expect(historyOf(fromImage.kernel)).toEqual(historyOf(kernel));

    const imageRow = rows(join(root, id, "events.jsonl")).find((row) => row["type"] === IMAGE_EVENT);
    const imageHash = String((imageRow?.["payload"] as Record<string, unknown>)["imageHash"]);
    expect(imageRow?.["payload"]).toEqual({ imageHash, parentSessionId: null });
    expect(mode(join(root, id, IMAGES_DIRECTORY))).toBe(0o700);
    expect(mode(join(root, id, IMAGES_DIRECTORY, imageHash + ".json"))).toBe(0o600);

    rmSync(join(root, id, IMAGES_DIRECTORY), { recursive: true });
    const fromJournal = await resume(id, config);
    expect(fromJournal.imageSeq).toBeUndefined();
    expect(identityOf(fromJournal.kernel)).toEqual(identityOf(kernel));
    expect(historyOf(fromJournal.kernel)).toEqual(historyOf(kernel));
    const transition = fromJournal.kernel.dispatch("session", { type: "session.transition", payload: { kind: "resume", nextId: id }, actor: "system" });
    expect(transition.ok).toBe(true);
    expect(identityOf(fromJournal.kernel).id).toBe(id);
    expect(fromJournal.kernel.invariants().ok).toBe(true);
    await fromJournal.kernel.bus.idle();
  });

  test("periodic images follow DANACO_CODE_CLI_SNAPSHOT_EVERY_N_TURNS and an unchanged closing image is skipped", async () => {
    const config = resolveCoreConfig({ DANACO_CODE_CLI_SNAPSHOT_EVERY_N_TURNS: "2" });
    const id = randomUUID();
    const { kernel, journal } = openNew(id, config);
    const images = new SessionImages(root, config);
    const imageRows = (): number => journal.replay().filter((event) => event.type === IMAGE_EVENT).length;
    turn(kernel, "turn-a");
    images.afterTurn(kernel, 1);
    expect(imageRows()).toBe(0);
    turn(kernel, "turn-b");
    images.afterTurn(kernel, 2);
    expect(imageRows()).toBe(1);
    images.seal(kernel);
    expect(imageRows()).toBe(1);
    turn(kernel, "turn-c");
    images.seal(kernel);
    expect(imageRows()).toBe(2);
    const disabled = new SessionImages(root, resolveCoreConfig({ DANACO_CODE_CLI_SNAPSHOT_EVERY_N_TURNS: "0" }));
    disabled.afterTurn(kernel, 4);
    expect(imageRows()).toBe(2);
    await journal.flush();
    await images.flush();
  });

  test("a fork starts its events journal with session.image and keeps kind fork with the parent session after its resume", async () => {
    const config = resolveCoreConfig({ DANACO_CODE_CLI_SNAPSHOT_EVERY_N_TURNS: "1" });
    const sourceId = randomUUID();
    const source = openNew(sourceId, config);
    const sourceImages = new SessionImages(root, config);
    turn(source.kernel, "turn-a");
    sourceImages.afterTurn(source.kernel, 1);
    turn(source.kernel, "turn-b");
    await source.journal.flush();
    await sourceImages.flush();
    const sourceJournal = readFileSync(join(root, sourceId, "events.jsonl"), "utf8");
    const sourceImageFiles = readdirSync(join(root, sourceId, IMAGES_DIRECTORY)).sort();

    const newId = randomUUID();
    const images = new SessionImages(root, config);
    expect(images.latest(sourceId)?.sessionId).toBe(sourceId);
    const targetJournal = journalOf(newId);
    const target = { sessionId: newId, journal: targetJournal, transition: "fork" as const };
    const child = await forkedKernel(sourceId, journalOf(sourceId), target, { DANACO_CODE_CLI_SNAPSHOT_EVERY_N_TURNS: "1" }, "/w", images);
    expect(identityOf(child).transitions.map((transition) => [transition.kind, transition.fromId, transition.toId])).toEqual([["fork", newId, newId]]);
    turn(child, "turn-c");
    await targetJournal.flush();
    await images.flush();

    const first = rows(join(root, newId, "events.jsonl"))[0];
    expect(first?.["type"]).toBe(IMAGE_EVENT);
    expect(first?.["seq"]).toBe(1);
    const forkImage = first?.["payload"] as Record<string, unknown>;
    expect(forkImage["parentSessionId"]).toBe(sourceId);
    expect(existsSync(join(root, newId, IMAGES_DIRECTORY, String(forkImage["imageHash"]) + ".json"))).toBe(true);
    expect(readdirSync(join(root, sourceId, IMAGES_DIRECTORY)).sort()).toEqual(sourceImageFiles);
    expect(identityOf(child)).toMatchObject({ id: newId, kind: "fork", parentId: sourceId, rootId: sourceId });
    expect(historyOf(child).turns.map((entry) => entry.turnId)).toEqual(["turn-a", "turn-b", "turn-c"]);
    expect(readFileSync(join(root, sourceId, "events.jsonl"), "utf8")).toBe(sourceJournal);

    const resumed = await resume(newId, config);
    expect(identityOf(resumed.kernel)).toEqual(identityOf(child));
    expect(historyOf(resumed.kernel)).toEqual(historyOf(child));
    expect(resumed.kernel.dispatch("session", { type: "session.transition", payload: { kind: "resume", nextId: newId }, actor: "system" }).ok).toBe(true);
    expect(identityOf(resumed.kernel)).toMatchObject({ id: newId, kind: "fork", parentId: sourceId });
    expect(resumed.kernel.invariants().ok).toBe(true);
    await resumed.kernel.bus.idle();
  });
});

describe("session lock", () => {
  test("a session held by a live process is refused with the documented message and released by its holder", () => {
    const id = randomUUID();
    const dir = join(root, id);
    mkdirSync(dir, { recursive: true });
    const first = new SessionLock();
    first.acquire(dir, id);
    const record = JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8")) as Record<string, unknown>;
    expect(record).toMatchObject({ pid: process.pid, hostname: hostname(), sessionId: id });
    expect(typeof record["startedAt"]).toBe("string");
    expect(mode(join(dir, LOCK_FILE))).toBe(0o600);
    expect(lockHolder(dir)?.pid).toBe(process.pid);

    const message = `Error: Session ${id} is open in process ${process.pid}.`;
    expect(() => new SessionLock().acquire(dir, id)).toThrow(message);
    expect(lockRefusal("noise\n" + message + "\n")).toEqual({ sessionId: id, pid: process.pid });
    expect(lockRefusal("Error: something else")).toBeUndefined();

    first.release();
    expect(existsSync(join(dir, LOCK_FILE))).toBe(false);
    expect(lockHolder(dir)).toBeUndefined();
    const second = new SessionLock();
    second.acquire(dir, id);
    second.release();
    expect(readdirSync(dir)).toEqual([]);
  });

  test("a lock of an ended process or of another host is replaced, and release keeps a lock it does not own", () => {
    const id = randomUUID();
    const dir = join(root, id);
    mkdirSync(dir, { recursive: true });
    const ended = Bun.spawnSync(["true"]).pid;
    const write = (pid: number, host: string): void =>
      writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid, startedAt: new Date(0).toISOString(), hostname: host, sessionId: id }));
    write(ended, hostname());
    expect(lockHolder(dir)).toBeUndefined();
    const lock = new SessionLock();
    lock.acquire(dir, id);
    expect(lockHolder(dir)?.pid).toBe(process.pid);
    write(process.pid, "another-host");
    expect(lockHolder(dir)).toBeUndefined();
    lock.release();
    expect(existsSync(join(dir, LOCK_FILE))).toBe(true);
    const replacing = new SessionLock();
    replacing.acquire(dir, id);
    expect(lockHolder(dir)?.hostname).toBe(hostname());
    replacing.release();
  });
});

describe("agent worker session", () => {
  const clock: Clock = systemClock;

  function agentRun(session: string): { run: AgentRun; directory: string } {
    const env = { HOME: join(root, "home"), USER: "tester", DANACO_CODE_CLI_TOOLS_AGENTS_BASE_DIR_TEMPLATE: join(root, "state", "{user}") };
    const store = new AgentStore(readAgentsSettings(env), session, "tester");
    const record: AgentRecord = {
      number: 1, id: randomUUID(), session, type: "ogolny", model: "", description: "task", task: "task", state: "starting",
      startedAt: new Date().toISOString(), endedAt: null, systemAccount: "tester", modelAccount: null, workingDirectory: "",
      lastStep: "", result: "", error: "", turns: 0, runnerPid: null, processPid: null, role: "", roleName: "", effort: "",
      maxTurns: 0, budgetUsd: 0, writeScope: [], worktree: false, totalCostUsd: 0, notify: "finish", resumes: 0, cliSession: "",
      cliSessionCreated: false, channelKey: "channel", lastRequest: null,
    };
    store.save(record);
    return { run: new AgentRun(store, record, readAgentsSettings(env), clock, env), directory: store.agentDir(1) };
  }

  test("the Code CLI process of an agent runs as a background session of the session that started it", () => {
    const parent = randomUUID();
    const { run } = agentRun(parent);
    expect(run.cliEnvironment()).toMatchObject({ DANACO_CODE_CLI_SESSION_KIND: "bg", DANACO_PARENT_SESSION: parent, DANACO_AGENT_NUMBER: "1" });
  });

  test("a Code CLI refusal of a session open in another process is reported as resume_session_live_elsewhere", () => {
    const { run, directory } = agentRun(randomUUID());
    writeFileSync(join(directory, "stderr.log"), `Error: Session ${randomUUID()} is open in process 4242.\n`);
    expect(run.exitFailure(1)).toStartWith("resume_session_live_elsewhere: This conversation is already open in another running Danaco Code session");
    expect(run.exitFailure(1)).toEndWith("(process 4242)");
    writeFileSync(join(directory, "stderr.log"), "other failure\n");
    expect(run.exitFailure(3)).toBe("Code CLI exited with code 3 without a turn result");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
