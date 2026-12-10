// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/projects/projects.test.ts
// Responsibility:   Testy narzędzi projektów (Projects, SendToProject, SendToProjectContext) oraz wyzwalaczy zdalnych (RemoteTrigger, handler HTTP z podpisem HMAC, serwer webhooków).
// Dependencies:     bun:test; moduł tools/projects; pomocnik toolctx.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { TriggerStore, createTriggerHandler, parseListen, projectAndTriggerTools, signPayload, slugOf, startTriggerServer, validCron } from "@danaco-code-cli/engine/tools/projects/index.ts";
import type { ProjectMeta, Trigger, TriggerDispatch } from "@danaco-code-cli/engine/tools/projects/index.ts";
import type { ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
import { toolContext } from "../toolctx.ts";
import type { TestContext } from "../toolctx.ts";

const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temporary(): string {
  const dir = mkdtempSync(join(processEnvironment()["TMPDIR"] ?? tmpdir(), "danaco-projects-"));
  directories.push(dir);
  return dir;
}

interface Setup {
  root: string;
  ctx: TestContext;
  tools: ToolDefinition[];
  synced: ProjectMeta[];
  fired: Array<{ trigger: Trigger; payload: string }>;
  tool(name: string): ToolDefinition;
}

function setup(dispatch?: TriggerDispatch): Setup {
  const root = temporary();
  const synced: ProjectMeta[] = [];
  const fired: Array<{ trigger: Trigger; payload: string }> = [];
  const tools = projectAndTriggerTools(
    { root: () => join(root, "projects"), syncRoutines: (meta) => void synced.push(meta) },
    { root: () => join(root, "triggers"), dispatch: dispatch ?? ((trigger, _run, payload) => void fired.push({ trigger, payload })), baseUrl: () => "http://127.0.0.1:9/triggers" },
  );
  const ctx = toolContext({ behavior: "allow" }, { cwd: root, session: { dir: root, id: "s" } });
  return { root, ctx, tools, synced, fired, tool: (name) => tools.find((item) => item.name === name) as ToolDefinition };
}

test("slugOf i validCron", () => {
  expect(slugOf("Wydanie 1.1.1 — Łódź")).toBe("wydanie-1-1-1-lodz");
  expect(validCron("*/15 9-17 * * 1-5")).toBe(true);
  expect(validCron("0 9 * *")).toBe(false);
  expect(validCron("0 9 * * mon; rm")).toBe(false);
});

test("Projects: tworzenie, zmiana, informacje i wykaz", async () => {
  const { ctx, tool } = setup();
  const projects = tool("Projects");
  const created = await projects.run({ action: "create", name: "Wydanie 1.1.1", description: "Plan wydania", icon: "🚀", color: "#1F6FEB" }, ctx);
  expect((created.data as ProjectMeta).slug).toBe("wydanie-1-1-1");
  expect((created.data as ProjectMeta).color).toBe("#1f6feb");
  await expect(projects.run({ action: "create", name: "Wydanie 1.1.1" }, ctx)).rejects.toThrow(/already exists/);
  await expect(projects.run({ action: "create", name: "X", color: "red" }, ctx)).rejects.toThrow(/#RRGGBB/);
  await expect(projects.run({ action: "create", name: "Y", icon: "<script>" }, ctx)).rejects.toThrow(/icon/);
  await expect(projects.run({ action: "create" }, ctx)).rejects.toThrow(/name is required/);
  const updated = await projects.run({ action: "update", project: "Wydanie 1.1.1", description: "Nowy opis" }, ctx);
  expect((updated.data as ProjectMeta).description).toBe("Nowy opis");
  const listed = await projects.run({ action: "list" }, ctx);
  expect(listed.text).toContain("🚀 Wydanie 1.1.1 (wydanie-1-1-1) — Nowy opis");
  await expect(projects.run({ action: "info", project: "brak" }, ctx)).rejects.toThrow(/No project/);
});

test("Projects: dokumenty, ochrona ścieżki, wyszukiwanie i pamięć", async () => {
  const { ctx, tool } = setup();
  const projects = tool("Projects");
  await projects.run({ action: "create", name: "Silnik" }, ctx);
  await projects.run({ action: "write", project: "silnik", path: "notes/plan.md", content: "Zadanie: narzędzia modelu\nTermin piątek" }, ctx);
  expect((await projects.run({ action: "read", project: "silnik", path: "notes/plan.md" }, ctx)).text).toContain("Termin piątek");
  await expect(projects.run({ action: "read", project: "silnik", path: "../project.json" }, ctx)).rejects.toThrow(/inside the project documents/);
  await expect(projects.run({ action: "write", project: "silnik", path: "/etc/passwd", content: "x" }, ctx)).rejects.toThrow(/inside the project documents/);
  const memory = await projects.run({ action: "memory_add", project: "silnik", text: "Użytkownik chce raportów bez komentarzy" }, ctx);
  const memoryId = (memory.data as { id: string }).id;
  const hits = await projects.run({ action: "search", query: "NARZĘDZIA modelu" }, ctx);
  expect(hits.text).toContain("silnik/documents/notes/plan.md:1: Zadanie: narzędzia modelu");
  expect((await projects.run({ action: "search", project: "silnik", query: "raportów" }, ctx)).text).toContain("memory/" + memoryId);
  expect((await projects.run({ action: "memory_list", project: "silnik" }, ctx)).text).toContain(memoryId);
  await projects.run({ action: "memory_delete", project: "silnik", id: memoryId }, ctx);
  expect((await projects.run({ action: "memory_list", project: "silnik" }, ctx)).text).toBe("Pamięć projektu jest pusta.");
  await projects.run({ action: "delete_document", project: "silnik", path: "notes/plan.md" }, ctx);
  await expect(projects.run({ action: "read", project: "silnik", path: "notes/plan.md" }, ctx)).rejects.toThrow(/No document/);
});

test("Projects: rutyny trafiają do harmonogramu, usunięcie wymaga potwierdzenia i przenosi do kosza", async () => {
  const { ctx, tool, synced, root } = setup();
  const projects = tool("Projects");
  await projects.run({ action: "create", name: "Raporty" }, ctx);
  const added = await projects.run({ action: "routine_add", project: "raporty", cron: "0 8 * * 1-5", prompt: "Zbierz wyniki CI" }, ctx);
  expect(added.text).toContain("routine-1");
  expect(synced.at(-1)?.routines).toHaveLength(1);
  await expect(projects.run({ action: "routine_add", project: "raporty", cron: "co godzinę", prompt: "x" }, ctx)).rejects.toThrow(/5 fields/);
  await projects.run({ action: "routine_add", project: "raporty", cron: "30 * * * *", prompt: "Drugi" }, ctx);
  await projects.run({ action: "routine_remove", project: "raporty", id: "routine-1" }, ctx);
  expect((await projects.run({ action: "routine_list", project: "raporty" }, ctx)).text).toBe("routine-2 · 30 * * * * · Drugi");
  await expect(projects.run({ action: "delete", project: "raporty" }, ctx)).rejects.toThrow(/confirm=true/);
  const deleted = await projects.run({ action: "delete", project: "raporty", confirm: true }, ctx);
  expect(existsSync((deleted.data as { trashed: string }).trashed)).toBe(true);
  expect(existsSync(join(root, "projects", "raporty"))).toBe(false);
  expect(synced.at(-1)?.routines).toEqual([]);
});

test("SendToProject i SendToProjectContext", async () => {
  const { ctx, tool } = setup();
  await tool("Projects").run({ action: "create", name: "Silnik" }, ctx);
  writeFileSync(join(ctx.cwd, "wynik.txt"), "1126 pass\n");
  const sent = await tool("SendToProject").run({ project: "Silnik", title: "Wyniki testów", path: "wynik.txt" }, ctx);
  const written = (sent.data as { path: string }).path;
  expect(readFileSync(written, "utf8")).toContain("# Wyniki testów\n\nŹródło: `wynik.txt`\n\n1126 pass");
  await expect(tool("SendToProject").run({ project: "Silnik", title: "Pusto" }, ctx)).rejects.toThrow(/content or path/);
  await tool("SendToProjectContext").run({ project: "silnik", content: "Cel: parzystość silnika." }, ctx);
  await tool("SendToProjectContext").run({ project: "silnik", content: "Platformy: Linux x64, Windows x64." }, ctx);
  const info = await tool("Projects").run({ action: "info", project: "silnik" }, ctx);
  expect(info.text).toMatch(/Cel: parzystość silnika\.\n\n## \d{4}-\d{2}-\d{2}\n\nPlatformy: Linux x64, Windows x64\./);
  expect(info.text).toContain("skrzynka: 1");
  await tool("SendToProjectContext").run({ project: "silnik", content: "Nowy kontekst.", mode: "replace" }, ctx);
  expect((await tool("Projects").run({ action: "info", project: "silnik" }, ctx)).text).toContain("Kontekst projektu:\nNowy kontekst.");
});

test("RemoteTrigger: tworzenie bez ujawniania sekretu w wykazie, ręczny przebieg, historia i logi", async () => {
  const { ctx, tool, fired } = setup();
  const trigger = tool("RemoteTrigger");
  const created = await trigger.run({ action: "create", name: "deploy-done", prompt: "Sprawdź wdrożenie" }, ctx);
  const secret = (created.data as { secret: string }).secret;
  expect(secret).toMatch(/^[0-9a-f]{64}$/);
  const listed = await trigger.run({ action: "list" }, ctx);
  expect(listed.text).toContain("deploy-done");
  expect(listed.text).toContain("http://127.0.0.1:9/triggers/deploy-done");
  expect(JSON.stringify(listed.data)).not.toContain(secret);
  const run = await trigger.run({ action: "run", trigger: "deploy-done", payload: "{\"ok\":true}" }, ctx);
  expect(fired[0]?.payload).toBe("{\"ok\":true}");
  const runId = (run.data as { id: string }).id;
  expect((await trigger.run({ action: "runs", trigger: "deploy-done" }, ctx)).text).toContain(runId + " · ");
  expect((await trigger.run({ action: "logs", run_id: runId }, ctx)).text).toContain("state: delivered");
  await trigger.run({ action: "update", trigger: "deploy-done", enabled: false }, ctx);
  const rejected = await trigger.run({ action: "run", trigger: "deploy-done" }, ctx);
  expect(rejected.isError).toBe(true);
  const rotated = await trigger.run({ action: "rotate_secret", trigger: "deploy-done" }, ctx);
  expect((rotated.data as { secret: string }).secret).not.toBe(secret);
  await expect(trigger.run({ action: "create", name: "Zła Nazwa", prompt: "x" }, ctx)).rejects.toThrow(/name must match/);
  await trigger.run({ action: "delete", trigger: "deploy-done" }, ctx);
  expect((await trigger.run({ action: "list" }, ctx)).text).toBe("Brak wyzwalaczy.");
});

test("handler webhooków: podpis, znacznik czasu, metoda, rozmiar, wyłączenie i błąd odbiorcy", async () => {
  const root = temporary();
  const store = new TriggerStore(root);
  const created = store.create("ci", "Sprawdź CI", 1_000);
  let fail = false;
  const seen: string[] = [];
  const handler = createTriggerHandler(store, (_trigger, _run, payload) => {
    if (fail) throw new Error("brak sesji");
    seen.push(payload);
  }, { now: () => 1_000_000 });
  const request = (body: string, headers: Record<string, string>, method = "POST", path = "/triggers/ci"): Request => new Request("http://localhost" + path, { method, body: method === "GET" ? null : body, headers });
  const signed = (body: string, timestamp = "1000000"): Record<string, string> => ({ "x-danaco-timestamp": timestamp, "x-danaco-signature": signPayload(created.secret, timestamp, body) });
  expect((await handler(request("{}", signed("{}")))).status).toBe(202);
  expect(seen).toEqual(["{}"]);
  expect((await handler(request("{}", { ...signed("{}"), "x-danaco-signature": "sha256=00" }))).status).toBe(401);
  expect((await handler(request("{}", signed("{}", "1"), ))).status).toBe(401);
  expect((await handler(request("", {}, "GET"))).status).toBe(405);
  expect((await handler(request("{}", signed("{}"), "POST", "/triggers/none"))).status).toBe(404);
  expect((await handler(request("{}", signed("{}"), "POST", "/other/ci"))).status).toBe(404);
  const big = "x".repeat(256 * 1024 + 1);
  expect((await handler(request(big, signed(big)))).status).toBe(413);
  fail = true;
  expect((await handler(request("{}", signed("{}")))).status).toBe(502);
  store.update(created.id, { enabled: false });
  expect((await handler(request("{}", signed("{}")))).status).toBe(409);
  const states = store.runs(created.id, 100).map((run) => run.state);
  expect(states).toEqual(["rejected", "failed", "rejected", "rejected", "delivered"]);
  expect(store.get("ci").runs).toBe(1);
});

test("serwer webhooków przyjmuje podpisane żądanie przez HTTP", async () => {
  const root = temporary();
  const store = new TriggerStore(root);
  const created = store.create("hook", "Polecenie", Date.now());
  const seen: string[] = [];
  const server = startTriggerServer("127.0.0.1:0", store, (_trigger, _run, payload) => void seen.push(payload));
  try {
    const timestamp = String(Date.now());
    const response = await fetch(server.url + "/hook", { method: "POST", body: "dane", headers: { "x-danaco-timestamp": timestamp, "x-danaco-signature": signPayload(created.secret, timestamp, "dane") } });
    expect(response.status).toBe(202);
    expect(seen).toEqual(["dane"]);
  } finally {
    server.stop();
  }
  expect(parseListen("[::1]:8787")).toEqual({ hostname: "::1", port: 8787 });
  expect(() => parseListen("localhost")).toThrow(/host:port/);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
