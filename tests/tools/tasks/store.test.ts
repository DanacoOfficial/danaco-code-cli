// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy magazynu zadań: odczyt i zapis pliku stanu, numeracja, rewizje, mutacje,
// zależności, historia, blokada pliku i haki zapisu.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../../src/tools/tool.ts";
import { findCycle, iso } from "../../../src/tools/tasks/graph.ts";
import { TaskStore } from "../../../src/tools/tasks/store.ts";
import { ASSIGNEE } from "../../../src/tools/tasks/validation.ts";
import { NOW, NOW_ISO, cleanup, fixedClock, makeStore, settings, tempDir } from "./support.ts";

/** Katalog tymczasowy bieżącego testu. */
let dir: string;
/** Zegar stały bieżącego testu. */
let clock: ReturnType<typeof fixedClock>;
/** Magazyn zadań bieżącego testu. */
let store: TaskStore;

beforeEach(() => {
  dir = tempDir();
  clock = fixedClock();
  store = makeStore(dir, clock);
});
afterEach(() => cleanup(dir));

/** Tworzy zadanie w magazynie i zwraca jego numer. */
async function add(subject: string, fields: Record<string, unknown> = {}): Promise<string> {
  return (await store.create([{ subject, ...fields }])).created[0]!;
}

/** Zwraca błąd narzędzia zgłoszony przez funkcję; brak błędu kończy test wyjątkiem. */
async function error(fn: () => Promise<unknown> | unknown): Promise<ToolError> {
  try {
    await fn();
  } catch (failure) {
    if (failure instanceof ToolError) return failure;
    throw failure;
  }
  throw new Error("expected a ToolError");
}

/** Ścieżka pliku stanu magazynu testowego. */
function stateFile(): string {
  return join(dir, "state", "s.json");
}

test("a missing state file gives a fresh state and ids are sequential and never reused", async () => {
  expect(store.snapshot()).toEqual({ version: 1, rev: 0, next_id: 1, tasks: {}, native: {} });
  expect([await add("a"), await add("b")]).toEqual(["1", "2"]);
  await store.update(["2"], { status: "deleted" });
  expect(await add("c")).toBe("3");
});

test("a new record has defaults, a created history entry and the clock time", async () => {
  const task = store.get([await add("subject", { description: "desc" })], 5)[0]!;
  expect([task.status, task["priority"], task["tags"], task.blockedBy, task.blocks]).toEqual(["pending", "normal", [], [], []]);
  expect(task["rev"]).toBe(1);
  expect((task["history"] as Array<{ event?: string }>)[0]!.event).toBe("created");
  expect(task["created_at"]).toBe(NOW_ISO);
  expect("grev" in task).toBe(false);
  expect(store.tasks()["1"]!.grev).toBe(1);
  const done = await add("done", { status: "completed" });
  expect(store.tasks()[done]!.closed_at).toBe(NOW_ISO);
  expect(iso(NOW)).toBe(NOW_ISO);
});

test("a batch resolves local refs including forward references and blocks on existing tasks", async () => {
  const outcome = await store.create([{ ref: "tests", subject: "tests", blockedBy: ["impl"] }, { ref: "impl", subject: "implementation", blocks: [] }]);
  expect(outcome.refs).toEqual({ tests: "1", impl: "2" });
  expect(store.get(["1"])[0]!.blockedBy).toEqual(["2"]);
  expect(store.get(["2"])[0]!.blocks).toEqual(["1"]);
  const target = await add("waits");
  const created = (await store.create([{ subject: "blocks", blocks: [target] }])).created[0]!;
  expect(store.get([target])[0]!.blockedBy).toEqual([created]);
  expect(store.get([target], 10)[0]!["history"]).toContainEqual(expect.objectContaining({ changes: { blockedBy: ["+" + created] } }));
  const result = await store.create([{ subject: "a", ref: "first" }, { subject: "b", ref: "second", blockedBy: ["first"] }, { subject: "c", parent_id: "first", blocks: ["second"] }]);
  expect(result.refs).toEqual({ first: "5", second: "6" });
  expect(store.tasks()["6"]!.blockedBy).toEqual(["5", "7"]);
  expect(store.tasks()["7"]!.parent_id).toBe("5");
});

test("a batch is atomic, refs must be unique and unknown dependencies are not_found", async () => {
  await add("existing");
  const failure = await error(() => store.create([{ subject: "good" }, { subject: "bad", blockedBy: ["99"] }]));
  expect(failure.code).toBe("not_found");
  expect(failure.message).toBe("Field blockedBy points to missing tasks: 99.");
  expect(Object.keys(store.tasks())).toEqual(["1"]);
  expect(store.snapshot().next_id).toBe(2);
  expect((await error(() => store.create([{ ref: "a", subject: "x" }, { ref: "a", subject: "y" }]))).message).toBe("Values of ref in a batch must be unique.");
  expect((await error(() => store.create([]))).message).toBe("The task batch must be a non-empty list.");
  const cycle = await error(() => store.create([{ ref: "x", subject: "x", blockedBy: ["y"] }, { ref: "y", subject: "y", blockedBy: ["x"] }]));
  expect(cycle.message).toContain("cycle");
  expect(Object.keys(store.tasks())).toEqual(["1"]);
});

test("dedupe returns the existing open task and maps its ref while closed tasks are not duplicates", async () => {
  const first = await add("Write  tests");
  const outcome = await store.create([{ subject: "write tests", ref: "r1" }], true);
  expect([outcome.created, outcome.duplicates, outcome.refs]).toEqual([[], [{ id: first, ref: "r1" }], { r1: first }]);
  expect(Object.keys(store.tasks()).length).toBe(1);
  await store.update([first], { status: "completed" });
  expect((await store.create([{ subject: "write tests" }], true)).created.length).toBe(1);
});

test("the task limit is enforced with the limit code and the store revision tracks changes", async () => {
  const small = new TaskStore({ path: join(dir, "small.json"), settings: { ...settings(), MAX: 2 }, clock });
  await small.create([{ subject: "a" }, { subject: "b" }]);
  const failure = await error(() => small.create([{ subject: "c" }]));
  expect(failure.code).toBe("limit");
  expect(failure.message).toContain("DANACO_TOOLS_TASKS_MAX");
  await add("a");
  await add("b");
  await store.update(["1"], { priority: "high" });
  expect(Object.fromEntries(Object.entries(store.tasks()).map(([id, t]) => [id, t.grev]))).toEqual({ "1": 3, "2": 2 });
  expect(store.snapshot().rev).toBe(3);
});

test("find_cycle reports paths and updates reject cycles and self dependencies without changing the state", async () => {
  expect(findCycle({ "1": ["2"], "2": ["3"], "3": [] })).toBeNull();
  expect(findCycle({ "1": ["2"], "2": ["1"] })).toEqual(["1", "2", "1"]);
  expect(findCycle({ "1": ["1"] })).toEqual(["1", "1"]);
  expect(findCycle({ "1": [], "2": ["3"], "3": ["4"], "4": ["2"] })).not.toBeNull();
  const [a, b, c] = [await add("a"), await add("b"), await add("c")];
  await store.update([b!], { addBlockedBy: [a!] });
  await store.update([c!], { addBlockedBy: [b!] });
  const before = store.snapshot();
  const failure = await error(() => store.update([a!], { addBlockedBy: [c!] }));
  expect(failure.code).toBe("invalid_argument");
  expect(failure.message).toBe("Dependencies form a cycle (1 → 3 → 2 → 1): 1 waits for 3, 3 waits for 2, 2 waits for 1.");
  expect(store.snapshot()).toEqual(before);
  expect((await error(() => store.update([a!], { addBlockedBy: [a!] }))).message).toBe("Task 1 cannot wait for itself.");
  expect((await error(() => store.update([a!], { addBlocks: [a!] }))).message).toBe("Task 1 cannot block itself.");
});

test("missing dependencies are not_found on add but allowed on remove, and both sides log the change", async () => {
  const [a, b] = [await add("a"), await add("b")];
  const failure = await error(() => store.update([a!], { addBlockedBy: ["99"] }));
  expect([failure.code, failure.message]).toEqual(["not_found", "Field addBlockedBy points to missing tasks: 99."]);
  expect((await error(() => store.update([a!], { addBlocks: ["98", "99"] }))).message).toBe("Field addBlocks points to missing tasks: 98, 99.");
  await store.update([a!], { removeBlockedBy: ["99"], removeBlocks: ["99"] });
  expect(store.get([a!])[0]!["rev"]).toBe(1);
  await store.update([a!], { addBlockedBy: [b!] });
  await store.update([a!], { removeBlockedBy: [b!] });
  await store.update([a!], { addBlocks: [b!] });
  const historyA = store.get([a!], 10)[0]!["history"] as Array<{ changes: unknown }>;
  expect(historyA.slice(1).map((e) => e.changes)).toEqual([{ blockedBy: ["+2"] }, { blockedBy: ["-2"] }, { blocks: ["+2"] }]);
  const historyB = store.get([b!], 10)[0]!["history"] as Array<{ changes: unknown }>;
  expect(historyB.slice(1).map((e) => e.changes)).toEqual([{ blockedBy: ["+1"] }]);
  await store.update([a!], { removeBlocks: [b!] });
  expect((store.get([b!], 10)[0]!["history"] as Array<{ changes: unknown }>).at(-1)!.changes).toEqual({ blockedBy: ["-1"] });
  expect(store.get([a!])[0]!.blocks).toEqual([]);
});

test("completing, cancelling or deleting a blocker unblocks waiting tasks and deletion detaches parents", async () => {
  const [a, b, c] = [await add("a"), await add("b", { blockedBy: ["1"] }), await add("c", { blockedBy: ["1", "2"] })];
  expect((await store.update([a!], { status: "completed" })).unblocked).toEqual([b]);
  expect((await store.update([b!], { status: "cancelled" })).unblocked).toEqual([c]);
  const d = await add("d");
  const e = await add("e", { blockedBy: [d] });
  const child = await add("child", { parent_id: e });
  const result = await store.update([d], { status: "deleted" });
  expect([result.deleted, result.unblocked]).toEqual([[d], [e]]);
  const entry = (store.get([e], 10)[0]!["history"] as Array<{ changes: unknown; comment?: string }>).at(-1)!;
  expect([entry.changes, entry.comment]).toEqual([{ blockedBy: ["-" + d] }, "task " + d + " deleted"]);
  await store.update([e], { status: "deleted" });
  expect("parent_id" in store.get([child])[0]!).toBe(false);
  expect((await error(() => store.get([d]))).code).toBe("not_found");
});

test("updates report status changes and fields, manage closed_at and keep the revision when nothing changes", async () => {
  const a = await add("a");
  const item = (await store.update([a], { status: "in_progress", [ASSIGNEE]: "agent-3" })).updated[0]!;
  expect(item.fields).toEqual([ASSIGNEE, "status"]);
  expect(item.statusChange).toEqual({ from: "pending", to: "in_progress" });
  expect(item.rev).toBe(2);
  clock.seconds = NOW + 60;
  const done = await store.update([a], { status: "completed", done_summary: "done", comment: "ready" });
  expect(done.updated[0]!.statusChange).toEqual({ from: "in_progress", to: "completed" });
  const task = store.tasks()["1"]!;
  expect(task.closed_at).toBe("2026-10-26T07:34:20Z");
  expect(task.history.at(-1)).toEqual({ rev: 3, ts: "2026-10-26T07:34:20Z", changes: { status: ["in_progress", "completed"], done_summary: ["", "done"] }, comment: "ready" });
  await store.update([a], { status: "pending" });
  expect("closed_at" in store.tasks()["1"]!).toBe(false);
  const rev = store.snapshot().rev;
  const unchanged = await store.update([a], { priority: "normal", status: "pending", subject: "a" });
  expect(unchanged.updated[0]!.fields).toEqual([]);
  expect(store.snapshot().rev).toBe(rev);
});

test("bulk updates refuse single-only fields and expect_rev while stale revisions are rejected", async () => {
  const [a, b] = [await add("a"), await add("b")];
  expect((await store.update([a!, b!], { status: "completed" })).updated.map((i) => i.id)).toEqual([a, b]);
  expect((await error(() => store.update([a!, b!], { subject: "x" }))).message).toBe("Fields subject are changed one task at a time; 2 tasks given.");
  expect((await error(() => store.update([a!, b!], { status: "pending" }, 1))).message).toBe("Field expect_rev applies to a single task.");
  await store.update([a!], { priority: "high" });
  const stale = await error(() => store.update([a!], { priority: "low" }, 1));
  expect([stale.code, stale.message]).toEqual(["stale", "Task 1 has revision 3, expected 1."]);
  await store.update([a!], { priority: "low" }, 3);
  expect((await error(() => store.update(["9"], { status: "pending" }))).code).toBe("not_found");
  expect((await error(() => store.update(["1", "7"], { priority: "low" }))).message).toBe("No such tasks: 7.");
  expect((await error(() => store.update([], { priority: "low" }))).code).toBe("invalid_argument");
  expect((await error(() => store.update([a!], { status: "done" }))).code).toBe("invalid_argument");
});

test("tags are replaced, removed then added within the limit and metadata merges with null removing keys", async () => {
  const a = await add("a", { tags: ["x", "y"], metadata: { k: 1, z: 2 } });
  await store.update([a], { add_tags: ["z"], remove_tags: ["x"] });
  expect(store.get([a])[0]!["tags"]).toEqual(["y", "z"]);
  await store.update([a], { tags: ["q"] });
  expect(store.get([a])[0]!["tags"]).toEqual(["q"]);
  await store.update([a], { add_tags: ["x"], remove_tags: ["x"] });
  expect(store.get([a])[0]!["tags"]).toEqual(["q", "x"]);
  expect((await error(() => store.update([a], { add_tags: Array.from({ length: 20 }, (_, i) => "t" + i) }))).message).toBe("A task may have at most 20 tags.");
  await store.update([a], { metadata: { k: null, n: 3 } });
  expect(store.get([a])[0]!["metadata"]).toEqual({ z: 2, n: 3 });
  expect(store.tasks()["1"]!.history.at(-1)!.changes).toEqual({ metadata: ["k", "n"] });
  await store.update([a], { metadata: { z: null, n: null } });
  expect("metadata" in store.get([a])[0]!).toBe(false);
  await store.update([a], { [ASSIGNEE]: "x" });
  await store.update([a], { [ASSIGNEE]: "" });
  expect(ASSIGNEE in store.get([a])[0]!).toBe(false);
});

test("parent changes are validated, logged, cleared and a parent loop is rejected", async () => {
  const [a, b] = [await add("a"), await add("b")];
  expect((await error(() => store.update([a!], { parent_id: "9" }))).code).toBe("not_found");
  await store.update([b!], { parent_id: a! });
  expect(store.tasks()["2"]!.parent_id).toBe("1");
  expect(store.tasks()["2"]!.history.at(-1)!.changes).toEqual({ parent_id: ["", "1"] });
  expect((await error(() => store.update([a!], { parent_id: b! }))).message).toContain("loop of parent tasks");
  await store.update([b!], { parent_id: "" });
  expect("parent_id" in store.tasks()["2"]!).toBe(false);
});

test("history is trimmed to HISTORY_KEEP entries and get honours the history argument", async () => {
  const short = new TaskStore({ path: join(dir, "short.json"), settings: { ...settings(), HISTORY_KEEP: 3 }, clock });
  const a = (await short.create([{ subject: "a" }])).created[0]!;
  for (let index = 0; index < 6; index++) await short.update([a], { priority: index % 2 ? "high" : "low", comment: "k" + index });
  const history = short.get([a], 10)[0]!["history"] as Array<{ comment?: string; changes: Record<string, unknown> }>;
  expect(history.length).toBe(3);
  expect(history.at(-1)!.comment).toBe("k5");
  expect(history.at(-1)!.changes["priority"]).toEqual(["low", "high"]);
  const b = await add("b");
  for (const priority of ["high", "low", "normal"]) await store.update([b], { priority });
  expect((store.get([b], 2)[0]!["history"] as unknown[]).length).toBe(2);
  expect("history" in store.get([b], 0)[0]!).toBe(false);
  expect((store.get([b], null)[0]!["history"] as unknown[]).length).toBe(4);
  const failure = await error(() => store.get(["1", "5", "6"]));
  expect([failure.code, failure.message]).toEqual(["not_found", "No such tasks: 5, 6."]);
});

test("invalid JSON is reported on reads and moved aside with the clock time only by a mutation", async () => {
  await add("a");
  writeFileSync(stateFile(), "{broken", "utf8");
  for (const read of [() => store.snapshot(), () => store.tasks(), () => store.get(["1"])]) {
    const failure = await error(read);
    expect(failure.code).toBe("invalid_argument");
    expect(failure.message).toContain("will be moved aside on the next change");
    expect(failure.hint).toContain("TaskCreate or TaskUpdate");
  }
  expect(readFileSync(stateFile(), "utf8")).toBe("{broken");
  const failure = await error(() => store.create([{ subject: "b" }]));
  expect(failure.code).toBe("invalid_argument");
  expect(failure.message).toContain("moved aside");
  expect(existsSync(join(dir, "state", "s.json.corrupt-" + NOW))).toBe(true);
  expect(store.tasks()).toEqual({});
});

test("an invalid structure is refused, missing keys are filled and unreadable files map to permission", async () => {
  mkdirSync(join(dir, "state"), { recursive: true });
  writeFileSync(stateFile(), JSON.stringify([1, 2]), "utf8");
  expect((await error(() => store.snapshot())).message).toBe("The task state file has an invalid structure.");
  writeFileSync(stateFile(), JSON.stringify({ tasks: {} }), "utf8");
  const snapshot = store.snapshot();
  expect([snapshot.version, snapshot.rev, snapshot.next_id, snapshot.native]).toEqual([1, 0, 1, {}]);
  if (process.getuid && process.getuid() !== 0) {
    await add("a");
    const before = readFileSync(stateFile());
    chmodSync(stateFile(), 0o000);
    const failure = await error(() => store.snapshot());
    expect(failure.code).toBe("permission");
    expect(failure.message).toContain("unreadable");
    expect((await error(() => store.update(["1"], { priority: "high" }))).code).toBe("permission");
    chmodSync(stateFile(), 0o660);
    expect(readFileSync(stateFile())).toEqual(before);
    expect(readdirSync(join(dir, "state")).filter((n) => !n.endsWith(".lock"))).toEqual(["s.json"]);
  }
});

test("writes are atomic without leftover temp files and concurrent stores produce consecutive ids", async () => {
  await add("a");
  expect(readdirSync(join(dir, "state")).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  const stores = Array.from({ length: 4 }, () => makeStore(dir, clock));
  await Promise.all(stores.map((s, index) => Promise.all(Array.from({ length: 5 }, (_, step) => s.create([{ subject: "w" + index + "-" + step }])))));
  const data = JSON.parse(readFileSync(stateFile(), "utf8"));
  expect(Object.keys(data.tasks).map(Number).sort((x, y) => x - y)).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
  expect(data.next_id).toBe(22);
  expect(new Set(Object.values(data.tasks).map((t) => (t as { subject: string }).subject)).size).toBe(21);
  expect(existsSync(stateFile() + ".lock")).toBe(false);
});

test("the change hook runs after save under the lock, its warnings are returned and its failure does not undo the save", async () => {
  const seen: Array<[number, string[]]> = [];
  const hooked = makeStore(dir, clock, { onChange: (state) => { seen.push([state.rev, Object.keys(state.tasks).sort()]); return ["warning"]; } });
  const outcome = await hooked.create([{ subject: "a" }]);
  expect(seen).toEqual([[1, ["1"]]]);
  expect(outcome.warnings).toEqual(["warning"]);
  hooked.get(["1"]);
  expect(seen.length).toBe(1);
  const broken = makeStore(dir, clock, { onChange: () => { throw new Error("hook"); } });
  const result = await broken.update(["1"], { priority: "low" });
  expect(result.updated[0]!.id).toBe("1");
  expect(result.warnings[0]).toContain("the task board was not refreshed: Error: hook");
  expect(broken.tasks()["1"]!.priority).toBe("low");
});

test("a stale or unreadable lock file is removed and a fresh lock makes the mutation fail with busy after the timeout", async () => {
  mkdirSync(join(dir, "state"), { recursive: true });
  writeFileSync(stateFile() + ".lock", String(NOW * 1000), "utf8");
  clock.seconds = NOW + 3600;
  expect(await add("after stale lock")).toBe("1");
  writeFileSync(stateFile() + ".lock", "garbage", "utf8");
  expect(await add("after unreadable lock")).toBe("2");
  const quick = new TaskStore({ path: stateFile(), settings: { ...settings(), LOCK_TIMEOUT_MS: 50, LOCK_RETRY_MS: 5 }, clock });
  writeFileSync(stateFile() + ".lock", String(clock.seconds * 1000), "utf8");
  const failure = await error(() => quick.create([{ subject: "blocked" }]));
  expect(failure.code).toBe("busy");
  expect(Object.keys(quick.tasks()).length).toBe(2);
});
