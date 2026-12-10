// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/design/design.test.ts
// Responsibility:   Testy narzędzi DesignSync i ClaudeDesign: odczyty, plan zatwierdzony przez użytkownika, zapisy i usunięcia w granicach planu, zasoby i raport walidacji.
// Dependencies:     bun:test; moduł design/tools, toolctx.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { designTools, matches, projectPath } from "@danaco-code-cli/engine/tools/design/tools.ts";
import type { DesignApi } from "@danaco-code-cli/engine/tools/design/tools.ts";
import type { ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
import { toolContext } from "../toolctx.ts";

let work = "";
let requests: { method: string; path: string; body: unknown }[] = [];
let asked: string[] = [];

const api: DesignApi = {
  async request(method, path, body) {
    requests.push({ method, path, body });
    if (path === "/v1/design/projects" && method === "GET") return { projects: [{ id: "p1", type: "PROJECT_TYPE_DESIGN_SYSTEM" }] };
    if (path.includes("/files/content")) return { data: Buffer.from("<p>cześć</p>").toString("base64"), mime_type: "text/html" };
    if (path.includes("/files?") || path.endsWith("/files")) return method === "GET" ? { files: [{ path: "a.html" }, { path: "b.css" }] } : { ok: true };
    return { ok: true };
  },
};

function load(gateway = true): Map<string, ToolDefinition> {
  return new Map(designTools(gateway ? { gateway: () => api } : {}).map((tool) => [tool.name, tool]));
}

function context(allow = true) {
  return toolContext(
    { behavior: allow ? "allow" : "deny", reason: "Odmowa użytkownika." },
    { cwd: work, session: { dir: join(work, "session"), id: "s1" }, permission: async (request) => (asked.push(String(request.target)), allow ? { behavior: "allow" as const } : { behavior: "deny" as const, reason: "Odmowa użytkownika." }) },
  );
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "danaco-design-"));
  requests = [];
  asked = [];
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

describe("reads", () => {
  test("list, get and download need no approval", async () => {
    const sync = load().get("DesignSync")!;
    expect((await sync.run({ method: "list_projects" }, context())).text).toContain("PROJECT_TYPE_DESIGN_SYSTEM");
    expect((await sync.run({ method: "list_files", projectId: "p1" }, context())).text).toBe("a.html\nb.css");
    expect((await sync.run({ method: "get_file", projectId: "p1", path: "a.html" }, context())).text).toBe("<p>cześć</p>");
    const saved = await sync.run({ method: "get_file", projectId: "p1", path: "x/a.html", localDir: join(work, "out") }, context());
    expect(readFileSync(join(work, "out", "x", "a.html"), "utf8")).toBe("<p>cześć</p>");
    expect(saved.text).toContain("Zapisano");
    expect(asked).toEqual([]);
  });

  test("without a gateway the tools report unavailable and a bad path is refused", async () => {
    await expect(load(false).get("DesignSync")!.run({ method: "list_projects" }, context())).rejects.toThrow("gateway connection");
    await expect(load().get("DesignSync")!.run({ method: "get_file", projectId: "p1", path: "../x" }, context())).rejects.toThrow("relative path");
    expect(projectPath("a/b.css", "p")).toBe("a/b.css");
  });
});

describe("plan and writes", () => {
  test("one approval of a plan covers writes inside its patterns only", async () => {
    mkdirSync(join(work, "bundle", "components"), { recursive: true });
    writeFileSync(join(work, "bundle", "components", "A.html"), "<b>A</b>");
    writeFileSync(join(work, "bundle", "secret.txt"), "x");
    const sync = load().get("DesignSync")!;
    const plan = await sync.run({ method: "finalize_plan", projectId: "p1", localDir: "bundle", writes: ["components/**"], deletes: ["components/**"] }, context());
    const planId = (plan.data as { planId: string }).planId;
    expect(asked).toEqual(["p1"]);
    const written = await sync.run({ method: "write_files", projectId: "p1", planId, files: [{ path: "components/A.html", localPath: "components/A.html" }] }, context());
    expect(written.text).toContain("1 plików");
    expect(asked).toEqual(["p1"]);
    const body = requests.at(-1)?.body as { files: { path: string; data: string; mime_type: string }[] };
    expect(Buffer.from(body.files[0]!.data, "base64").toString()).toBe("<b>A</b>");
    expect(body.files[0]!.mime_type).toBe("text/html");
    await expect(sync.run({ method: "write_files", projectId: "p1", planId, files: [{ path: "secret.txt", localPath: "secret.txt" }] }, context())).rejects.toThrow("not covered");
    await expect(sync.run({ method: "write_files", projectId: "p1", planId, files: [{ path: "components/B.html", localPath: "../outside.txt" }] }, context())).rejects.toThrow("leaves the local directory");
    await sync.run({ method: "delete_files", projectId: "p1", planId, paths: ["components/old.html"] }, context());
    await expect(sync.run({ method: "delete_files", projectId: "p1", planId, paths: ["README.md"] }, context())).rejects.toThrow("not covered");
    await expect(sync.run({ method: "write_files", projectId: "other", planId, files: [{ path: "components/A.html", data: "x" }] }, context())).rejects.toThrow("belongs to project");
    expect(asked).toEqual(["p1"]);
  });

  test("a denied plan, writes without a plan and the generic tool", async () => {
    mkdirSync(join(work, "d"));
    const tools = load();
    await expect(tools.get("DesignSync")!.run({ method: "finalize_plan", projectId: "p1", localDir: "d", writes: ["**"] }, context(false))).rejects.toThrow("Odmowa");
    await tools.get("DesignSync")!.run({ method: "write_files", projectId: "p1", files: [{ path: "n.txt", data: "aGk=", encoding: "base64" }] }, context());
    expect(asked).toEqual(["p1", "p1"]);
    expect(((requests.at(-1)?.body as { files: { data: string }[] }).files[0])?.data).toBe("aGk=");
    const generic = await tools.get("ClaudeDesign")!.run({ operation: "get_project", arguments: { projectId: "p1" } }, context());
    expect(generic.text).toContain("ok");
    await expect(tools.get("ClaudeDesign")!.run({ operation: "get_project", arguments: [] }, context())).rejects.toThrow("object");
  });

  test("assets, project creation and the validation report", async () => {
    const sync = load().get("DesignSync")!;
    await sync.run({ method: "create_project", name: "System" }, context());
    expect(requests.at(-1)).toMatchObject({ method: "POST", path: "/v1/design/projects", body: { name: "System" } });
    await sync.run({ method: "register_assets", projectId: "p1", assets: [{ name: "Button", path: "components/Button.html", viewport: { width: 320 } }] }, context());
    expect((requests.at(-1)?.body as { assets: { path: string }[] }).assets[0]?.path).toBe("components/Button.html");
    await sync.run({ method: "unregister_assets", projectId: "p1", paths: ["components/Button.html"] }, context());
    await sync.run({ method: "report_validate", projectId: "p1", counts: { total: 3, bad: 0, thin: 1, variantsIdentical: 0, iterations: 2 } }, context());
    expect(requests.at(-1)?.path).toBe("/v1/design/projects/p1/validate-report");
    await expect(sync.run({ method: "report_validate", projectId: "p1", counts: { total: 1 } }, context())).rejects.toThrow("counts.bad");
    expect(existsSync(join(work, "session"))).toBe(false);
  });

  test("glob matching uses full project paths", () => {
    expect(matches(["components/**", "styles.css"], "components/a/B.html")).toBe(true);
    expect(matches(["components/**"], "tokens/a.json")).toBe(false);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
