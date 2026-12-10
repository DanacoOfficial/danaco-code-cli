// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/runners/runners.test.ts
// Responsibility:   Testy narzędzi self_hosted_runner_*, Poll, OfferChromeSetup i request_computer oraz serwera stanu programu wykonawczego.
// Dependencies:     bun:test; moduły runners, host/requests, cloud/runner-health, toolctx.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunnerMetrics, renderMetrics, startHealthServer } from "@danaco-code-cli/engine/cloud/runner-health.ts";
import { askHostRequestPorts } from "@danaco-code-cli/engine/engine/conversation-ports.ts";
import { hostRequestTools } from "@danaco-code-cli/engine/tools/host/requests.ts";
import { postInbox } from "@danaco-code-cli/engine/tools/conversation/index.ts";
import { runnerTools } from "@danaco-code-cli/engine/tools/runners/index.ts";
import type { PoolApi, RunnerPorts } from "@danaco-code-cli/engine/tools/runners/index.ts";
import type { ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
import { toolContext } from "../toolctx.ts";

let work = "";
let spawned: { command: readonly string[]; env: Record<string, string> }[] = [];

const api: PoolApi = {
  getPool: async (pool) => ({ id: pool, name: "Pula" }),
  listRunners: async () => ({ runners: [{ id: "r1" }] }),
  listSecrets: async () => ({ secrets: [{ name: "KLUCZ", value: "tajne", created: "2026-12-01" }] }),
  listSessions: async (_pool, status) => ({ status: status ?? null, sessions: [] }),
  requeue: async (runner, session) => ({ runner, session, requeued: true }),
};

function ports(overrides: Partial<RunnerPorts> = {}): RunnerPorts {
  return {
    pools: () => api,
    launch: () => ["danaco-code"],
    stateDirectory: () => join(work, "state"),
    spawn: (command, options) => {
      spawned.push({ command, env: options.env });
      return { pid: 4242 };
    },
    ...overrides,
  };
}

function tools(runner: RunnerPorts): Map<string, ToolDefinition> {
  return new Map(runnerTools(runner).map((tool) => [tool.name, tool]));
}

function context() {
  return toolContext({ behavior: "allow" }, { cwd: work, session: { dir: join(work, "session"), id: "s1" } });
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "danaco-runners-"));
  spawned = [];
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

describe("pool tools", () => {
  test("return gateway answers and hide secret values", async () => {
    const all = tools(ports());
    expect((await all.get("self_hosted_runner_get_pool")!.run({ pool_id: "p1" }, context())).text).toContain("Pula");
    expect((await all.get("self_hosted_runner_list_runners")!.run({ pool_id: "p1" }, context())).text).toContain("r1");
    const secrets = await all.get("self_hosted_runner_list_secrets")!.run({ pool_id: "p1" }, context());
    expect(secrets.text).toContain("KLUCZ");
    expect(secrets.text).not.toContain("tajne");
    expect((await all.get("self_hosted_runner_list_sessions")!.run({ pool_id: "p1", status_filter: "running" }, context())).text).toContain("running");
    expect((await all.get("self_hosted_runner_requeue_session")!.run({ session_id: "s", runner_id: "r" }, context())).text).toContain("requeued");
  });

  test("without a gateway the pool tools report unavailable", async () => {
    const { pools: _pools, ...withoutPools } = ports();
    const all = tools(withoutPools);
    await expect(all.get("self_hosted_runner_get_pool")!.run({ pool_id: "p1" }, context())).rejects.toThrow("gateway connection");
    expect(all.size).toBe(9);
  });
});

describe("local runner", () => {
  test("spawn passes only the key file path, then health, metrics and log are read", async () => {
    const key = join(work, "runner.key");
    writeFileSync(key, "klucz-testowy");
    const server = startHealthServer(0, createRunnerMetrics(2));
    try {
      const fetched: string[] = [];
      const all = tools(ports({ fetch: async (url) => (fetched.push(url), { status: 200, text: url.endsWith("/healthz") ? "{\"status\":\"ok\"}" : "danaco_runner_capacity 2\n" }) }));
      const spawn = await all.get("self_hosted_runner_spawn_local")!.run({ secret_file_path: key, capacity: 2, base_dir: join(work, "base"), health_port: server.port }, context());
      expect((spawn.data as { pid: number }).pid).toBe(4242);
      expect(spawned[0]?.command).toEqual(["danaco-code", "runner", "--max-sessions", "2", "--work-dir", join(work, "base"), "--health-port", String(server.port)]);
      expect(spawned[0]?.env["DANACO_CODE_CLI_ACCESS_KEY_FILE"]).toBe(key);
      expect(JSON.stringify(spawn.data)).not.toContain("klucz-testowy");
      expect((await all.get("self_hosted_runner_read_health")!.run({}, context())).text).toContain("ok");
      expect((await all.get("self_hosted_runner_read_metrics")!.run({ health_port: server.port }, context())).text).toContain("capacity");
      expect(fetched[0]).toBe("http://127.0.0.1:" + String(server.port) + "/healthz");
      writeFileSync(join(work, "r.log"), "a\nb\nc\n");
      expect((await all.get("self_hosted_runner_tail_log")!.run({ log_path: join(work, "r.log"), bytes: 4 }, context())).text).toBe("b\nc\n");
    } finally {
      server.stop();
    }
  });

  test("spawn refuses an empty or relative key path and a bad capacity", async () => {
    const all = tools(ports());
    const spawn = all.get("self_hosted_runner_spawn_local")!;
    await expect(spawn.run({ secret_file_path: "key" }, context())).rejects.toThrow("absolute");
    writeFileSync(join(work, "empty"), "");
    await expect(spawn.run({ secret_file_path: join(work, "empty") }, context())).rejects.toThrow("non-empty");
    writeFileSync(join(work, "k"), "x");
    await expect(spawn.run({ secret_file_path: join(work, "k"), capacity: 0 }, context())).rejects.toThrow("capacity");
    await expect(all.get("self_hosted_runner_read_health")!.run({}, context())).rejects.toThrow("health_port");
  });

  test("the health server answers /healthz and /metrics on loopback", async () => {
    const metrics = createRunnerMetrics(3);
    metrics.runnerId = "r-9";
    metrics.completed = 2;
    const server = startHealthServer(0, metrics);
    try {
      const health = (await (await fetch("http://127.0.0.1:" + String(server.port) + "/healthz")).json()) as { status: string; runner_id: string };
      expect(health).toMatchObject({ status: "ok", runner_id: "r-9" });
      const text = await (await fetch("http://127.0.0.1:" + String(server.port) + "/metrics")).text();
      expect(text).toContain("danaco_runner_sessions_completed_total 2");
      expect((await fetch("http://127.0.0.1:" + String(server.port) + "/nope")).status).toBe(404);
      expect(renderMetrics(metrics, metrics.startedAt)).toContain("danaco_runner_capacity 3");
    } finally {
      server.stop();
    }
  });
});

describe("host request tools", () => {
  function requests(ports: Parameters<typeof hostRequestTools>[0]): Map<string, ToolDefinition> {
    return new Map(hostRequestTools(ports).map((tool) => [tool.name, tool]));
  }

  test("Poll reports works and only new inbox entries", async () => {
    const all = requests({ works: () => [{ id: "host-1", tool: "Bash", state: "running" }] });
    const ctx = context();
    postInbox(ctx.session.dir, { kind: "message", from: "ola", title: "", text: "cześć", files: [] });
    const first = await all.get("Poll")!.run({}, ctx);
    expect(first.text).toContain("host-1");
    expect(first.text).toContain("cześć");
    expect((await all.get("Poll")!.run({}, ctx)).text).toContain("Nowe wpisy skrzynki: brak.");
  });

  test("OfferChromeSetup and request_computer use the host ports and remember refusals", async () => {
    const offered: string[] = [];
    const all = requests({ offerChromeSetup: async (reason) => (offered.push(reason), "declined"), requestComputer: async (task) => ({ granted: task === "ok", note: "n" }) });
    const ctx = context();
    expect((await all.get("OfferChromeSetup")!.run({ reason: "formularz" }, ctx)).text).toContain("declined");
    await expect(all.get("OfferChromeSetup")!.run({ reason: "znowu" }, ctx)).rejects.toThrow("declined");
    expect(offered).toEqual(["formularz"]);
    expect((await all.get("request_computer")!.run({ task: "ok" }, ctx)).text).toContain("Zgoda");
    expect((await all.get("request_computer")!.run({ task: "no" }, ctx)).text).toContain("Brak dostępu");
    await expect(all.get("request_computer")!.run({}, ctx)).rejects.toThrow("task");
    const bare = requests({});
    expect((await bare.get("OfferChromeSetup")!.run({}, toolContext({ behavior: "allow" }, { cwd: work, session: { dir: join(work, "other"), id: "s2" } }))).text).toContain("nie została pokazana");
  });
});

describe("host request ports built on the question port", () => {
  test("an accepted offer and a granted request, and a refusal", async () => {
    const answer = (label: string) => async (questions: readonly { header?: string }[]) => ({ answers: [{ header: questions[0]?.header ?? "", selected: [label] }] });
    const yes = askHostRequestPorts(answer("Skonfiguruj") as never);
    expect(await yes.offerChromeSetup!("formularz", context())).toBe("accepted");
    const allow = askHostRequestPorts(answer("Zezwól") as never);
    expect(await allow.requestComputer!("arkusz", context())).toEqual({ granted: true });
    const no = askHostRequestPorts(answer("Odmów") as never);
    expect(await no.requestComputer!("arkusz", context())).toMatchObject({ granted: false });
    expect(await no.offerChromeSetup!("", context())).toBe("declined");
    expect(askHostRequestPorts(undefined)).toEqual({});
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
