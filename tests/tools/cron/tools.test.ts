// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzi CronCreate, CronList i CronDelete: definicje, schematy, grupa ustawień, wyniki,
// kody błędów, bramka uprawnień i maskowanie poświadczeń.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { ToolContext, ToolResult } from "../../../src/tools/tool.ts";
import { CRON_TOOLS, TOOLS_CRON, cachedResolver, createCronTools, readCronSettings, registerCron } from "../../../src/tools/cron/index.ts";
import { commandEnvironment, isCredentialName } from "../../../src/tools/cron/environment.ts";
import { groupNames } from "../../../src/config/index.ts";
import type { ViewModel } from "../../../src/view/index.ts";
import { makeContext, makeSession } from "./helpers.ts";
import type { Session } from "./helpers.ts";

/** Sesja bieżącego testu, usuwana po każdym teście. */
let session: Session;
afterEach(() => session?.dispose());

/** Buduje rejestr z narzędziami cron działającymi na usłudze sesji testowej. */
function registryFor(session: Session): ToolRegistry {
  const registry = new ToolRegistry();
  registerCron(registry, createCronTools(session.env, () => session.service));
  return registry;
}

/** Wywołuje narzędzie z rejestru i zwraca wynik wykonania. */
async function call(registry: ToolRegistry, context: ToolContext, name: string, input: Record<string, unknown>) {
  return registry.call(name, input, context);
}

describe("registration and settings", () => {
  test("It exposes the three tools in the original order and registers them, stopping on a duplicate.", () => {
    expect(CRON_TOOLS.map((tool) => tool.name)).toEqual(["CronCreate", "CronList", "CronDelete"]);
    const registry = new ToolRegistry();
    expect(registerCron(registry).ok).toBe(true);
    expect(registry.names()).toEqual(["CronCreate", "CronDelete", "CronList"]);
    const duplicate = registerCron(registry);
    expect(!duplicate.ok && duplicate.error.code).toBe("duplicate_tool");
  });

  test("Descriptions follow the house style and the schemas carry the original fields and limits.", () => {
    for (const tool of CRON_TOOLS) {
      expect(tool.description).toContain("# Instrukcje");
      expect(tool.description).toContain("NIE należy używać");
      expect(tool.description).toContain("Przykład:");
    }
    const create = CRON_TOOLS[0]!;
    expect(Object.keys(create.inputSchema.properties)).toEqual(["schedule", "command", "message", "confirm_command", "timeout_s", "cwd", "max_runs", "expires", "name"]);
    expect(create.inputSchema.required).toEqual(["schedule"]);
    expect(create.inputSchema.properties["timeout_s"]).toMatchObject({ minimum: 1, maximum: 86400 });
    expect(create.inputSchema.properties["max_runs"]).toMatchObject({ maximum: 100000 });
    expect(create.inputSchema.properties["name"]).toMatchObject({ maxLength: 80 });
    expect(create.description).toContain("confirm_command");
    expect(create.description).toContain("NIE przechodzi przez hooki");
    expect(create.description).toContain("timeout_s");
    expect(create.description).toContain("pomijany");
    expect(CRON_TOOLS[1]!.inputSchema.properties["state"]).toMatchObject({ enum: ["all", "active", "completed", "expired"] });
    expect(CRON_TOOLS[2]!.inputSchema.required).toEqual(["id"]);
    expect(CRON_TOOLS[1]!.annotations).toMatchObject({ readOnlyHint: true });
    expect(CRON_TOOLS[2]!.annotations).toMatchObject({ destructiveHint: true });
  });

  test("Every numeric constant is a TOOLS_CRON variable with the original default.", () => {
    const names = groupNames(TOOLS_CRON);
    expect(names[0]).toBe("DANACO_CODE_CLI_TOOLS_CRON");
    expect(names).toContain("DANACO_TOOLS_CRON_MAX_JOBS");
    expect(names).toContain("DANACO_TOOLS_CRON_TIMEOUT_S");
    const settings = readCronSettings({});
    expect(settings).toMatchObject({ maxJobs: 50, tickS: 1, timeoutS: 900, maxTimeoutS: 86400, killGraceS: 3, exitGraceS: 1, missedGraceS: 120, minIntervalS: 30, maxIntervalS: 366 * 86400, searchDays: 1830, maxCommand: 4000, maxText: 2000, maxRunsLimit: 100000, maxName: 80, maxId: 64, keepLogsPerJob: 10, tailLines: 5, tailLineChars: 200, previewCommandChars: 120, commandShaChars: 16, lockWaitMs: 5000, lockRetryMs: 10, protectedRoots: ["/etc/danaco/secrets"] });
    expect(readCronSettings({ DANACO_TOOLS_CRON_TIMEOUT_S: "999999" }).timeoutS).toBe(86400);
    expect(readCronSettings({ DANACO_TOOLS_CRON_TIMEOUT_S: "0" }).timeoutS).toBe(1);
  });
});

describe("tool calls", () => {
  test("Create, list and delete make a round trip with text rows, data and views.", async () => {
    session = makeSession();
    const registry = registryFor(session);
    const emitted: ViewModel[] = [];
    const context = makeContext(session, { behavior: "allow" }, emitted);
    const created = await call(registry, context, "CronCreate", { schedule: "every 10m", message: "sprawdź kompilację", max_runs: 3, name: "build" });
    expect(created.ok).toBe(true);
    const result = (created as { value: ToolResult }).value;
    expect(result.text).toBe("cron-1 | active | every 10m | next 2026-11-08T20:41:45 | last - | runs 0/3 | message: sprawdź kompilację");
    expect(result.data).toMatchObject({ job: { id: "cron-1", max_runs: 3, name: "build" }, id: "cron-1", action: "message: sprawdź kompilację" });
    expect(result.view.root.kind).toBe("panel");
    expect(result.view.root.children?.map((node) => node.kind)).toEqual(["keyvalue", "timeline"]);
    expect(emitted).toHaveLength(1);
    expect(session.sink.ofKind("task").map((event) => [event.tool, event.state, event.target])).toEqual([["CronCreate", "ok", "cron-1"]]);
    expect(session.sink.ofKind("task")[0]!.fields["next_run"]).toBe("2026-11-08T20:41:45");

    const listed = await call(registry, context, "CronList", {});
    const listResult = (listed as { value: ToolResult }).value;
    expect(listResult.data).toMatchObject({ count: 1 });
    expect((listResult.data as { jobs: Array<Record<string, unknown>> }).jobs[0]!["max_runs"]).toBe(3);
    expect(listResult.view.root.kind).toBe("table");
    expect(listResult.text).toContain("cron-1 | active");

    const deleted = await call(registry, context, "CronDelete", { id: "cron-1" });
    const deleteResult = (deleted as { value: ToolResult }).value;
    expect(deleteResult.text).toBe("deleted cron-1");
    expect(deleteResult.data).toEqual({ id: "cron-1", deleted: true });
    expect(session.sink.ofKind("task").map((event) => [event.tool, event.state])).toEqual([["CronCreate", "ok"], ["CronDelete", "stopped"]]);

    const empty = (await call(registry, context, "CronList", {})) as { value: ToolResult };
    expect(empty.value.text).toBe("No cron jobs.");
    expect(empty.value.view.root.kind).toBe("panel");
    expect(empty.value.data).toEqual({ jobs: [], count: 0 });
  });

  test("It maps job errors to their codes: invalid_argument, not_found, limit and protected_path.", async () => {
    session = makeSession({ DANACO_TOOLS_CRON_MAX_JOBS: "1" });
    const registry = registryFor(session);
    const context = makeContext(session);
    const cases: Array<[string, Record<string, unknown>, string]> = [
      ["CronCreate", { schedule: "bad", message: "x" }, "invalid_argument"],
      ["CronCreate", { schedule: "every 1m" }, "invalid_argument"],
      ["CronCreate", { schedule: "every 1m", command: "true" }, "invalid_argument"],
      ["CronDelete", { id: "cron-77" }, "not_found"],
      ["CronDelete", { id: "   " }, "invalid_argument"],
      ["CronDelete", { id: "x".repeat(65) }, "invalid_argument"],
      ["CronList", { state: "unknown" }, "invalid_argument"],
      ["CronCreate", { schedule: "every 1m", command: "ls", cwd: "/etc/danaco/secrets", confirm_command: true }, "protected_path"],
    ];
    for (const [name, input, code] of cases) {
      const result = await call(registry, context, name, input);
      expect(!result.ok && result.error.code).toBe(code);
    }
    expect((await call(registry, context, "CronCreate", { schedule: "every 1m", message: "a" })).ok).toBe(true);
    const limited = await call(registry, context, "CronCreate", { schedule: "every 1m", message: "b" });
    expect(!limited.ok && limited.error.code).toBe("limit");
    const listTool = createCronTools(session.env, () => session.service)[1]!;
    const blank = await listTool.run({ state: "" }, context);
    expect(blank.data).toMatchObject({ count: 1 });
  });

  test("It honours the permission gate: deny and ask block creation and deletion, allow proceeds.", async () => {
    session = makeSession();
    const registry = registryFor(session);
    const denied = await call(registry, makeContext(session, { behavior: "deny", reason: "no" }), "CronCreate", { schedule: "every 1m", command: "true", confirm_command: true });
    expect(!denied.ok && denied.error.code).toBe("permission_denied");
    expect(!denied.ok && denied.error.message).toBe("no");
    const asked = await call(registry, makeContext(session, { behavior: "ask" }), "CronCreate", { schedule: "every 1m", message: "m" });
    expect(!asked.ok && asked.error.code).toBe("permission_required");
    expect(session.service.store.snapshot()).toEqual([]);
    expect((await call(registry, makeContext(session), "CronCreate", { schedule: "every 1m", message: "m" })).ok).toBe(true);
    const deleteDenied = await call(registry, makeContext(session, { behavior: "deny" }), "CronDelete", { id: "cron-1" });
    expect(!deleteDenied.ok && deleteDenied.error.code).toBe("permission_denied");
    expect(session.service.store.snapshot()).toHaveLength(1);
  });

  test("It masks credentials in create and list text and shows - for empty cells.", async () => {
    session = makeSession();
    const registry = registryFor(session);
    const context = makeContext(session);
    const token = "sk-ant-api03-" + "a".repeat(40);
    const created = (await call(registry, context, "CronCreate", { schedule: "every 1m", command: "curl -H 'Authorization: Bearer " + token + "'", confirm_command: true })) as { value: ToolResult };
    expect(created.value.text).not.toContain(token);
    expect(created.value.text).toContain("[redacted:");
    const listed = (await call(registry, context, "CronList", { state: "active" })) as { value: ToolResult };
    expect(listed.value.text).not.toContain(token);
    const root = listed.value.view.root as { props: { rows: unknown[][]; columns: Array<{ key: string }> } };
    const row = root.props.rows[0]!;
    expect(row[root.props.columns.findIndex((column) => column.key === "last_run")]).toBe("-");
    expect(String(row[root.props.columns.findIndex((column) => column.key === "action")])).not.toContain(token);
  });

  test("It reports a corrupted store as unavailable-style tool failure once and recovers on the next call.", async () => {
    session = makeSession();
    const registry = registryFor(session);
    const context = makeContext(session);
    mkdirSync(join(session.dir, "cron"));
    writeFileSync(join(session.dir, "cron", "jobs.json"), "{zepsuty");
    const broken = await call(registry, context, "CronList", {});
    expect(!broken.ok && broken.error.message).toContain("corrupted");
    expect((await call(registry, context, "CronList", {})).ok).toBe(true);
  });

  test("A failing emit channel does not turn a successful create into an error.", async () => {
    session = makeSession();
    session.sink.event = () => {
      throw new Error("no space");
    };
    const registry = registryFor(session);
    const context = { ...makeContext(session), emit: () => { throw new Error("no space"); } };
    const result = await call(registry, context, "CronCreate", { schedule: "every 1m", message: "x" });
    expect(result.ok).toBe(true);
  });

  test("The default resolver reads the settings group from the context environment and starts the scheduler.", async () => {
    session = makeSession();
    const registry = new ToolRegistry();
    const resolve = cachedResolver();
    registerCron(registry, createCronTools({}, resolve));
    const context: ToolContext = { ...makeContext(session), env: { DANACO_TOOLS_CRON_MAX_JOBS: "1" } };
    expect((await call(registry, context, "CronCreate", { schedule: "every 1m", message: "a" })).ok).toBe(true);
    const limited = await call(registry, context, "CronCreate", { schedule: "every 1m", message: "b" });
    expect(!limited.ok && limited.error.code).toBe("limit");
    const listed = await call(registry, context, "CronList", {});
    expect(listed.ok && (listed.value.data as { count: number }).count).toBe(1);
    const service = resolve(context);
    expect(service.settings.maxJobs).toBe(1);
    expect(service.scheduler.start()).toBe(false);
    service.scheduler.stop();
  });

  test("The command environment keeps host system variables and drops credentials and settings.", () => {
    const source = { PATH: "/bin", HOME: "/h", LC_TIME: "C", LC_AUTH: "x", GITHUB_TOKEN: "t", DANACO_TOOLS_CRON_TICK_S: "1", OTHER: undefined };
    expect(commandEnvironment(source)).toEqual({ PATH: "/bin", HOME: "/h", LC_TIME: "C" });
    expect(isCredentialName("MAX_MCP_OUTPUT_TOKENS")).toBe(false);
    expect(isCredentialName("DANACO_TOOLS_AGENTS_BUDGET_TOKENS")).toBe(false);
    expect(isCredentialName("DANACO_TOOLS_WEB_API_KEY")).toBe(true);
    expect(isCredentialName("MY_PASSWORD")).toBe(true);
  });
});
