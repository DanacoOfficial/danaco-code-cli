// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/commands/cache-command.test.ts
// Responsibility:   Testy polecenia /cache, panelu cache w widoku Code CLI i wiersza statusu protokołu usługi na danych wzorcowych dziennika i żądań.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import type { CommandContext } from "@danaco-code-cli/engine/commands/index.ts";
import { runCache } from "@danaco-code-cli/engine/commands/builtin/cache.ts";
import { createCacheInspector } from "@danaco-code-cli/engine/cache/inspection.ts";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { SNAPSHOT_FILE } from "@danaco-code-cli/engine/cache/request-snapshot.ts";
import { CACHE_PANEL_ID, cacheStatusRow } from "@danaco-code-cli/engine/view/cache-panel.ts";
import type { ViewNode } from "@danaco-code-cli/engine/view/index.ts";
import { goldenJournal, goldenRequest } from "../cache/golden-journal.ts";

const dir = mkdtempSync(join(tmpdir(), "danaco-cache-command-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const NOW = 6000;
const inspector = createCacheInspector({ keys: resolveCacheKeys({}), planner: "prototype", file: () => join(dir, SNAPSHOT_FILE), now: () => NOW });
inspector.observe(goldenRequest("v1"));
inspector.observe(goldenRequest("v2", [{ role: "assistant", content: "odpowiedź" }]));

function context(withCache = true): CommandContext {
  return {
    model: "m",
    permissionMode: "default",
    cwd: dir,
    sessionId: "s-1",
    danacoVersion: "1.1.0",
    protocolVersion: "1",
    tools: [],
    skills: [],
    slashCommands: [],
    mcpServers: [],
    memoryFiles: [],
    hooks: [],
    models: [],
    costUsd: 0,
    turns: 0,
    contextTokens: 0,
    contextLimit: 0,
    ...(withCache ? { cache: inspector.inspect(goldenJournal()) } : {}),
  };
}

test("/cache is registered and reports a session without cache data", async () => {
  const parsed = createBuiltinRegistry().parse("/cache");
  expect(parsed?.command.name).toBe("cache");
  expect((await parsed!.command.run("", context(false))).text).toBe("Dane cache promptu są niedostępne w tej sesji.");
});

test("/cache shows the journal numbers, the markers of the last request, the invalidation and the policy simulation", () => {
  const result = runCache("", context(), NOW);
  const lines = result.text.split("\n");
  expect(lines[0]).toContain("Prompt cache (main): 2 requests · 3% of input tokens from cache");
  expect(lines[0]).toContain("likely cause: system prompt changed");
  expect(lines).toContain("Planista: prototype");
  expect(lines).toContain("Odczyt: 200");
  expect(lines).toContain("Zapis: 5900 (1h: 3000)");
  expect(lines).toContain("Wynik ostatniego żądania: miss");
  expect(lines).toContain("Ostatnie chybienie: system prompt changed (1 s temu)");
  expect(lines).toContain("Wybór TTL: 1h (subscriber, repl_main_thread)");
  expect(lines).toContain("Degradacja: retry:beta-rejected:prompt_caching_scope → scopeRefused");
  expect(lines).toContain("Znaczniki ostatniego żądania (2):");
  expect(lines).toContain("  system[0] · 1h · global · system[0] · T0");
  expect(lines).toContain("  messages[0] · 5m · messages[0] · T2");
  expect(result.text).toContain("Unieważnienie: Powód: edited, Pierwszy zmieniony blok: system[1]");
  const start = lines.findIndex((line) => line.startsWith("Symulacja polityk"));
  expect(lines[start + 1]).toBe("  Plan | Znaczniki | Zysk | Różnica | TTL");
  const simulation = lines.slice(start + 2).filter((line) => line.startsWith("  ") && !line.includes("plan bazowy allocatora:"));
  expect(simulation.map((line) => line.trim().split(" | ")[0])).toEqual(["żądanie (prototype)", "economical", "balanced", "aggressive"]);
});

test("/cache returns the panel view with status, markers, invalidation and simulation nodes", () => {
  const view = runCache("", context(), NOW).view as { root: ViewNode };
  expect(view.root.kind).toBe("panel");
  expect(view.root.id).toBe(CACHE_PANEL_ID);
  expect(view.root.severity).toBe("warning");
  expect(view.root.children?.map((node) => node.title)).toEqual(["Stan", "Znaczniki ostatniego żądania", "Unieważnienie", expect.stringContaining("Symulacja polityk") as unknown as string]);
  const markers = view.root.children?.[1];
  expect(markers?.kind === "table" ? markers.props.rows.length : 0).toBe(2);
});

test("/cache subcommands show one section, the status line or the planner", () => {
  const ctx = context();
  expect(runCache("status", ctx, NOW).text).toBe(ctx.cache!.status.statusLine);
  expect(runCache("explain", ctx, NOW).text.startsWith("Unieważnienie: Powód: edited")).toBe(true);
  expect(runCache("simulate", ctx, NOW).text.startsWith("Symulacja polityk")).toBe(true);
  expect(runCache("markers", ctx, NOW).text.startsWith("Znaczniki ostatniego żądania (2):")).toBe(true);
  expect(runCache("planner", ctx, NOW).text).toContain("Planista znaczników: prototype.");
  expect(runCache("inne", ctx, NOW).text).toBe("Użycie: /cache [status | markers | explain | simulate | planner]");
});

test("the service status row carries the same status line and numbers as the panel", () => {
  const inspection = context().cache!;
  const row = cacheStatusRow(inspection, "u-1", "s-1", NOW);
  expect(row.type).toBe("system");
  expect(row.subtype).toBe("cache_status");
  expect(row.status_line).toBe(inspection.status.statusLine);
  expect(row.cache.totals).toEqual(inspection.status.totals);
  expect(row.view.root.id).toBe(CACHE_PANEL_ID);
  expect(row.session_id).toBe("s-1");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
