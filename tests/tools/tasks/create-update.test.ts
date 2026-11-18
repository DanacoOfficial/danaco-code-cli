// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzi TaskCreate i TaskUpdate: wynik, dane, walidacja wejścia, uprawnienia,
// zmienne grupy TOOLS_TASKS, tablica, kopia Code CLI i izolacja sesji.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolContext } from "../../../src/tools/tool.ts";
import type { ToolRegistry } from "../../../src/tools/tool.ts";
import { TASKS_TOOLS } from "../../../src/tools/tasks/index.ts";
import { ASSIGNEE } from "../../../src/tools/tasks/validation.ts";
import { call, cleanup, failure, makeContext, readState, registry, tempDir, withEnv } from "./support.ts";

/** Katalog tymczasowy bieżącego testu. */
let dir: string;
/** Kontekst narzędzia bieżącego testu. */
let ctx: ToolContext;
/** Rejestr z narzędziami zadań. */
let reg: ToolRegistry;

beforeEach(() => {
  dir = tempDir();
  ctx = makeContext(dir);
  reg = registry();
});
afterEach(() => cleanup(dir));

/** Tworzy zadanie narzędziem TaskCreate i zwraca jego numer. */
async function create(subject: string, fields: Record<string, unknown> = {}): Promise<string> {
  return ((await call(reg, ctx, "TaskCreate", { subject, ...fields })).data as { created: string[] }).created[0]!;
}

/** Treść pliku tablicy tasks.md w katalogu sesji. */
function board(): string {
  return readFileSync(join(ctx.session.dir, "tasks.md"), "utf8");
}

test("the registry exposes the four task tools with required fields and status enums matching the original", () => {
  expect(reg.names()).toEqual(["TaskCreate", "TaskGet", "TaskList", "TaskUpdate"]);
  expect(TASKS_TOOLS.map((t) => t.sideEffects)).toEqual(["write", "read", "read", "write"]);
  const wire = Object.fromEntries(reg.wire().map((t) => [t.name, t.input_schema]));
  expect(wire["TaskGet"]!.required).toEqual(["taskId"]);
  expect(wire["TaskUpdate"]!.required).toEqual(["taskId"]);
  expect(wire["TaskList"]!.required).toBeUndefined();
  expect(wire["TaskCreate"]!.properties["status"]!.enum).toEqual(["pending", "in_progress", "completed", "blocked", "cancelled"]);
  expect(wire["TaskUpdate"]!.properties["status"]!.enum).toEqual(["pending", "in_progress", "completed", "blocked", "cancelled", "deleted"]);
  for (const key of ["subject", "description", "activeForm", "metadata"]) expect(key in wire["TaskCreate"]!.properties).toBe(true);
  for (const key of ["taskId", "status", "subject", "description", "activeForm", ASSIGNEE, "metadata", "addBlockedBy"]) expect(key in wire["TaskUpdate"]!.properties).toBe(true);
  expect(() => { const other = registry(); for (const tool of TASKS_TOOLS) other.register(tool); }).not.toThrow();
});

test("a single task returns OK with its number, the builtin task shape and a confirmation view", async () => {
  const result = await call(reg, ctx, "TaskCreate", { subject: "Write tests", description: "full description", activeForm: "Writing tests" });
  expect(result.text).toBe("OK 1");
  const data = result.data as Record<string, unknown>;
  expect(data["task"]).toEqual({ id: "1", subject: "Write tests" });
  expect(data["created"]).toEqual(["1"]);
  expect("description" in data).toBe(false);
  expect(result.view.root.kind).toBe("panel");
  expect(result.view.root.children?.[0]?.kind).toBe("keyvalue");
  expect(result.text).not.toContain("full description");
});

test("a batch resolves refs, lists numbers up to ten and reports the count above, and is atomic on cycles", async () => {
  const text = (await call(reg, ctx, "TaskCreate", { tasks: [{ ref: "a", subject: "A" }, { ref: "b", subject: "B", blockedBy: ["a"] }, { subject: "C", blockedBy: ["b"], priority: "high" }] })).text;
  expect(text).toBe("OK 1,2,3");
  expect(((await call(reg, ctx, "TaskGet", { taskId: "2" })).data as { blockedBy: string[] }).blockedBy).toEqual(["1"]);
  const many = await call(reg, ctx, "TaskCreate", { tasks: Array.from({ length: 12 }, (_, i) => ({ subject: "task " + i })) });
  expect(many.text).toBe("OK 12");
  expect((many.data as { tasks: unknown[] }).tasks.length).toBe(12);
  expect((many.data as { refs?: unknown }).refs).toBeUndefined();
  const cycle = await failure(reg, ctx, "TaskCreate", { tasks: [{ ref: "x", subject: "X", blockedBy: ["y"] }, { ref: "y", subject: "Y", blockedBy: ["x"] }] });
  expect(cycle.code).toBe("invalid_argument");
  expect(cycle.message).toContain("cycle");
  expect(((await call(reg, ctx, "TaskList")).data as { total: number }).total).toBe(15);
});

test("single fields and a batch are mutually exclusive, the batch size is capped and an empty call is rejected", async () => {
  expect((await failure(reg, ctx, "TaskCreate", { subject: "a", tasks: [{ subject: "b" }] })).message).toBe("Field tasks excludes single-task fields (subject).");
  const empty = await failure(reg, ctx, "TaskCreate", {});
  expect(empty.code).toBe("invalid_argument");
  expect(empty.message).toBe("Give subject or tasks.");
  expect(empty.hint).toContain("subject=");
  expect((await failure(reg, ctx, "TaskCreate", { tasks: [] })).message).toBe("Field tasks must be a non-empty list of tasks.");
  expect((await failure(reg, ctx, "TaskCreate", { tasks: Array.from({ length: 201 }, (_, i) => ({ subject: "t" + i })) })).message).toContain("at most 200 tasks");
  expect((await failure(reg, ctx, "TaskCreate", { subject: "a", unknown: 1 })).code).toBe("invalid_argument");
  expect((await failure(reg, ctx, "TaskCreate", { subject: "a", tags: ["a b"] })).code).toBe("invalid_argument");
  expect((await failure(reg, ctx, "TaskCreate", { subject: "a", metadata: ["list"] })).code).toBe("invalid_argument");
});

test("progress is validated in single mode and in batch items while a digit string is accepted", async () => {
  for (const value of [101, -1, "x", true, 40.5]) {
    const single = await failure(reg, ctx, "TaskCreate", { subject: "a", progress: value });
    expect(single.code).toBe("invalid_argument");
    const batch = await failure(reg, ctx, "TaskCreate", { tasks: [{ subject: "a", progress: value }] });
    expect(batch.code).toBe("invalid_argument");
  }
  expect((await call(reg, ctx, "TaskCreate", { subject: "ok", progress: "40" })).text).toBe("OK 1");
  expect(((await call(reg, ctx, "TaskGet", { taskId: "1" })).data as { progress: number }).progress).toBe(40);
  expect((await call(reg, ctx, "TaskCreate", { tasks: [{ subject: "a", progress: 100 }, { subject: "b" }] })).text).toBe("OK 2,3");
  expect(readState(ctx).tasks["2"]!["status"]).toBe("pending");
  expect((await call(reg, ctx, "TaskList", {})).text).toContain("1\tpending\tnormal\tok [████░░░░░░] 40 %");
});

test("dedupe marks the duplicate from the argument or the variable and the explicit value wins", async () => {
  await create("The same subject");
  expect((await call(reg, ctx, "TaskCreate", { subject: "the same  subject", dedupe: true })).text).toBe("OK 1 dup=1");
  const data = (await call(reg, ctx, "TaskCreate", { subject: "the same  subject", dedupe: true })).data as Record<string, unknown>;
  expect([data["created"], data["duplicates"], data["task"]]).toEqual([[], ["1"], { id: "1", subject: "The same subject" }]);
  await withEnv(ctx, { DANACO_TOOLS_TASKS_DEDUPE: "1" }, async () => {
    expect((await call(reg, ctx, "TaskCreate", { subject: "THE SAME SUBJECT" })).text).toBe("OK 1 dup=1");
    expect((await call(reg, ctx, "TaskCreate", { subject: "THE SAME SUBJECT", dedupe: false })).text).toBe("OK 2");
  });
});

test("the task limit variable yields the limit code and the permission gate honours deny and ask", async () => {
  await withEnv(ctx, { DANACO_TOOLS_TASKS_MAX: "2" }, async () => {
    await create("a");
    await create("b");
    expect((await failure(reg, ctx, "TaskCreate", { subject: "c" })).code).toBe("limit");
  });
  const denied = makeContext(dir, { permission: async () => ({ behavior: "deny", reason: "no writes" }) });
  const deny = await failure(reg, denied, "TaskCreate", { subject: "x" });
  expect([deny.code, deny.message]).toEqual(["permission_denied", "no writes"]);
  expect((await failure(reg, denied, "TaskUpdate", { taskId: "1", priority: "high" })).code).toBe("permission_denied");
  const asked = makeContext(dir, { permission: async () => ({ behavior: "ask" }) });
  expect((await failure(reg, asked, "TaskCreate", { subject: "x" })).code).toBe("permission_required");
  expect((await call(reg, denied, "TaskList")).text).toBe("1\tpending\tnormal\ta\n2\tpending\tnormal\tb");
  expect(readState(ctx).tasks["3"]).toBeUndefined();
});

test("updates confirm with the revision, report the builtin result shape and the unblocked line follows AUTO_UNBLOCK", async () => {
  await create("a");
  await create("b", { blockedBy: ["1"] });
  const result = await call(reg, ctx, "TaskUpdate", { taskId: "1", status: "in_progress", [ASSIGNEE]: "agent 3" });
  expect(result.text).toBe("OK 1 r2");
  const data = result.data as Record<string, unknown>;
  expect([data["success"], data["taskId"], data["updatedFields"]]).toEqual([true, "1", [ASSIGNEE, "status"]]);
  expect(data["statusChange"]).toEqual({ from: "pending", to: "in_progress" });
  const done = await call(reg, ctx, "TaskUpdate", { taskId: "1", status: "completed", done_summary: "ready" });
  expect(done.text).toBe("OK 1 r3\nunblocked: 2");
  expect((done.data as { unblocked: string[] }).unblocked).toEqual(["2"]);
  expect((done.view.root.props as { body: string }).body).toBe("Completed: ready (unblocked 1)");
  await create("c");
  await create("d", { blockedBy: ["3"] });
  await withEnv(ctx, { DANACO_TOOLS_TASKS_AUTO_UNBLOCK: "0" }, async () => {
    const quiet = await call(reg, ctx, "TaskUpdate", { taskId: "3", status: "completed" });
    expect(quiet.text).toBe("OK 3 r2");
    expect("unblocked" in (quiet.data as Record<string, unknown>)).toBe(false);
  });
});

test("bulk updates, deletion, no-change calls and a missing taskId produce the expected texts and codes", async () => {
  for (const name of ["a", "b", "c"]) await create(name);
  expect((await call(reg, ctx, "TaskUpdate", { taskId: "1", ids: ["2"], status: "completed" })).text).toBe("OK 2");
  const deleted = await call(reg, ctx, "TaskUpdate", { taskId: "3", status: "deleted" });
  expect(deleted.text).toBe("OK 3 deleted");
  expect((deleted.data as { deleted: string[] }).deleted).toEqual(["3"]);
  expect((deleted.view.root.props as { body: string }).body).toBe("Removed a task");
  expect((await failure(reg, ctx, "TaskGet", { taskId: "3" })).code).toBe("not_found");
  expect((await call(reg, ctx, "TaskUpdate", { taskId: "1", priority: "normal" })).text).toBe("OK 1 r2");
  expect((await failure(reg, ctx, "TaskUpdate", { status: "completed" })).code).toBe("invalid_argument");
  expect((await failure(reg, ctx, "TaskUpdate", { taskId: "", status: "completed" })).message).toBe("Field taskId is required.");
  expect((await failure(reg, ctx, "TaskUpdate", { taskId: "9", progress: 10 })).code).toBe("not_found");
});

test("cycles, stale revisions, bad statuses and invalid progress are rejected without changing the task", async () => {
  await create("a");
  await create("b", { blockedBy: ["1"] });
  const cycle = await failure(reg, ctx, "TaskUpdate", { taskId: "1", addBlockedBy: ["2"] });
  expect(cycle.message.startsWith("Dependencies form a cycle")).toBe(true);
  await call(reg, ctx, "TaskUpdate", { taskId: "1", priority: "high" });
  const stale = await failure(reg, ctx, "TaskUpdate", { taskId: "1", priority: "low", expect_rev: 1 });
  expect(stale.code).toBe("stale");
  expect((await failure(reg, ctx, "TaskUpdate", { taskId: "1", status: "done" })).code).toBe("invalid_argument");
  await call(reg, ctx, "TaskUpdate", { taskId: "1", progress: 20 });
  for (const value of [101, -1, 5.5, true, "x"]) expect((await failure(reg, ctx, "TaskUpdate", { taskId: "1", progress: value })).code).toBe("invalid_argument");
  expect(readState(ctx).tasks["1"]!["progress"]).toBe(20);
  expect((await failure(reg, ctx, "TaskUpdate", { taskId: "1", progress: 90, expect_rev: 1 })).code).toBe("stale");
  expect(readState(ctx).tasks["1"]!["progress"]).toBe(20);
  expect((await failure(reg, ctx, "TaskUpdate", { taskId: "1", expect_rev: -1 })).code).toBe("invalid_argument");
});

test("dependencies, tags, metadata and progress change through TaskUpdate and progress is independent of status", async () => {
  for (const name of ["a", "b", "c"]) await create(name);
  await call(reg, ctx, "TaskUpdate", { taskId: "1", addBlocks: ["2", "3"], add_tags: ["x"], metadata: { k: 1 } });
  expect(((await call(reg, ctx, "TaskGet", { taskId: "1" })).data as { blocks: string[] }).blocks).toEqual(["2", "3"]);
  await call(reg, ctx, "TaskUpdate", { taskId: "1", removeBlocks: ["3"], remove_tags: ["x"], metadata: { k: null } });
  const card = (await call(reg, ctx, "TaskGet", { taskId: "1" })).data as Record<string, unknown>;
  expect([card["blocks"], card["tags"]]).toEqual([["2"], []]);
  expect("metadata" in card).toBe(false);
  const progress = await call(reg, ctx, "TaskUpdate", { taskId: "1", progress: 70 });
  expect(progress.text.startsWith("OK 1 r")).toBe(true);
  expect(readState(ctx).tasks["1"]!["progress"]).toBe(70);
  await call(reg, ctx, "TaskUpdate", { taskId: "1", status: "completed" });
  expect(readState(ctx).tasks["1"]!["progress"]).toBe(70);
  await call(reg, ctx, "TaskUpdate", { taskId: "2", ids: ["3"], progress: "100" });
  expect([readState(ctx).tasks["2"]!["status"], readState(ctx).tasks["2"]!["progress"], readState(ctx).tasks["3"]!["progress"]]).toEqual(["pending", 100, 100]);
  expect((await call(reg, ctx, "TaskUpdate", { taskId: "2", status: "in_progress" })).text).toBe("OK 2 r4");
});

test("the board file follows every change, strikes through completed tasks and can be disabled", async () => {
  await create("First", { priority: "high" });
  await create("Second", { blockedBy: ["1"] });
  let text = board();
  expect(text.split("\n")[0]).toBe("# Session tasks sess-tasks");
  expect(text).toContain("Counter: **open 2 · in progress 0 · done 0** · blocked 0 · cancelled 0 · progress 0%");
  await call(reg, ctx, "TaskUpdate", { taskId: "1", status: "completed", done_summary: "done" });
  text = board();
  expect(text).toContain("**open 1 · in progress 0 · done 1**");
  expect(text).toContain("- [x] **1** ~~First~~ — priority high · done");
  expect(text).toContain("- [ ] **2** Second");
  await call(reg, ctx, "TaskUpdate", { taskId: "2", status: "cancelled" });
  expect(board()).toContain("- [-] **2** Second");
  const other = makeContext(dir, { session: "other-session" });
  await withEnv(other, { DANACO_TOOLS_TASKS_BOARD_SYNC: "0" }, async () => {
    await call(reg, other, "TaskCreate", { subject: "a" });
  });
  expect(existsSync(join(other.session.dir, "tasks.md"))).toBe(true);
  expect(board()).not.toContain("**3**");
});

test("a failed board copy and a foreign mirror file surface as warn lines after the confirmation", async () => {
  const target = join(dir, "danaco-session");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(join(target, "tasks.md"), { recursive: true });
  await withEnv(ctx, { DANACO_SESSION: target }, async () => {
    const text = (await call(reg, ctx, "TaskCreate", { subject: "a" })).text;
    expect(text.split("\n")[0]).toBe("OK 1");
    expect(text.split("\n")[1]!.startsWith("warn: board tasks.md was not written")).toBe(true);
  });
  const native = join(dir, "native");
  await withEnv(ctx, { DANACO_TOOLS_TASKS_NATIVE_DIR: native }, async () => {
    await create("mine");
    const file = join(native, ctx.session.id, "2.json");
    expect(existsSync(file)).toBe(true);
    writeFileSync(file, '{"id":"2","subject":"foreign"}', "utf8");
    const text = (await call(reg, ctx, "TaskUpdate", { taskId: "2", priority: "high" })).text;
    expect(text.split("\n")[0]).toBe("OK 2 r2");
    expect(text.split("\n")[1]!.startsWith("warn: task 2: the file in the Code CLI store has foreign content")).toBe(true);
    expect((await call(reg, ctx, "TaskCreate", { subject: "next" })).text).toBe("OK 3");
  });
  await withEnv(ctx, { DANACO_TOOLS_TASKS_NATIVE_DIR: native, DANACO_TOOLS_TASKS_NATIVE_SYNC: "0" }, async () => {
    await create("unmirrored");
    expect(existsSync(join(native, ctx.session.id, "4.json"))).toBe(false);
  });
});

test("sessions are isolated by file name and the state directory follows DIR or the session directory", async () => {
  await create("in the first session");
  const other = makeContext(dir, { session: "other/session:1" });
  expect((await call(reg, other, "TaskList")).text).toBe("0");
  expect(((await call(reg, other, "TaskCreate", { subject: "second" })).data as { created: string[] }).created).toEqual(["1"]);
  expect(existsSync(join(other.session.dir, "tasks", "other_session_1.json"))).toBe(true);
  expect((await call(reg, ctx, "TaskList")).text.split("\n").length).toBe(1);
  const explicit = join(dir, "explicit");
  await withEnv(ctx, { DANACO_TOOLS_TASKS_DIR: explicit }, async () => {
    await call(reg, ctx, "TaskCreate", { subject: "elsewhere" });
    expect(existsSync(join(explicit, "sess-tasks.json"))).toBe(true);
  });
});

test("the mirror directory defaults to the tasks directory under DANACO_CONFIG_DIR and is off without any base", async () => {
  const config = join(dir, "config");
  await create("without a base directory");
  expect(existsSync(join(config, "tasks"))).toBe(false);
  await withEnv(ctx, { DANACO_CONFIG_DIR: config }, async () => {
    await create("mirrored by default");
    expect(existsSync(join(config, "tasks", ctx.session.id, "2.json"))).toBe(true);
  });
  const explicit = join(dir, "explicit-native");
  await withEnv(ctx, { DANACO_CONFIG_DIR: config, DANACO_TOOLS_TASKS_NATIVE_DIR: explicit }, async () => {
    await create("explicit directory wins");
    expect(existsSync(join(explicit, ctx.session.id, "3.json"))).toBe(true);
    expect(existsSync(join(config, "tasks", ctx.session.id, "3.json"))).toBe(false);
  });
});

test("a tool reads its settings only from the context environment", async () => {
  const limited = makeContext(dir, { env: { DANACO_TOOLS_TASKS_MAX: "1" } });
  await call(reg, limited, "TaskCreate", { subject: "only one" });
  expect((await failure(reg, limited, "TaskCreate", { subject: "too many" })).code).toBe("limit");
  expect((await call(reg, ctx, "TaskCreate", { subject: "default limit" })).text).toBe("OK 2");
});
