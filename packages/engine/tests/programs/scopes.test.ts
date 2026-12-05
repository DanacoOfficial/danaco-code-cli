// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/scopes.test.ts
// Responsibility:   Testy zakresów serwerów MCP: ustawienia włączeń, stan zatwierdzenia serwera projektu oraz trwały magazyn zatwierdzeń w pamięci i w pliku z prawami 0600.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  approvalStorePath,
  expandHome,
  fileApprovalStore,
  memoryApprovalStore,
  openApprovalStore,
  projectApproval,
  readScopeSettings,
} from "@danaco-code-cli/engine/programs/scopes.ts";
import type { ScopeSettings } from "@danaco-code-cli/engine/programs/scopes.ts";

const root = mkdtempSync(join(tmpdir(), "danaco-scopes-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function settings(partial: Partial<ScopeSettings>): ScopeSettings {
  return { enabledJsonServers: [], disabledJsonServers: [], enableAllProject: false, ...partial };
}

describe("readScopeSettings", () => {
  test("reads enabled, disabled and enable-all keys from the environment", () => {
    const parsed = readScopeSettings({
      DANACO_CODE_CLI_PROGRAMS_ENABLED_JSON_SERVERS: "a, b",
      DANACO_CODE_CLI_PROGRAMS_DISABLED_JSON_SERVERS: "c",
      DANACO_CODE_CLI_PROGRAMS_ENABLE_ALL_PROJECT: "true",
    });
    expect(parsed).toEqual({ enabledJsonServers: ["a", "b"], disabledJsonServers: ["c"], enableAllProject: true });
  });
});

describe("projectApproval", () => {
  const empty = { approved: new Set<string>(), rejected: new Set<string>() };

  test("a disabled server wins over every approving source", () => {
    const state = projectApproval("x", settings({ disabledJsonServers: ["x"], enableAllProject: true }), empty);
    expect(state).toBe("disabled");
  });

  test("an explicit rejection wins over the enabled list", () => {
    const state = projectApproval("x", settings({ enabledJsonServers: ["x"] }), { approved: new Set(), rejected: new Set(["x"]) });
    expect(state).toBe("rejected");
  });

  test("enable-all, the enabled list or the store all approve the server", () => {
    expect(projectApproval("x", settings({ enableAllProject: true }), empty)).toBe("approved");
    expect(projectApproval("x", settings({ enabledJsonServers: ["x"] }), empty)).toBe("approved");
    expect(projectApproval("x", settings({}), { approved: new Set(["x"]), rejected: new Set() })).toBe("approved");
  });

  test("an unknown server is pending", () => {
    expect(projectApproval("x", settings({}), empty)).toBe("pending");
  });
});

describe("memoryApprovalStore", () => {
  test("approve and reject are mutually exclusive and survive in the snapshot", () => {
    const store = memoryApprovalStore();
    store.approve("/p", "a");
    store.reject("/p", "a");
    const afterReject = store.snapshot("/p");
    expect([...afterReject.approved]).toEqual([]);
    expect([...afterReject.rejected]).toEqual(["a"]);
    store.approve("/p", "a");
    const afterApprove = store.snapshot("/p");
    expect([...afterApprove.approved]).toEqual(["a"]);
    expect([...afterApprove.rejected]).toEqual([]);
  });

  test("resetProject clears only the given project", () => {
    const store = memoryApprovalStore({ "/p": { approved: ["a"], rejected: [] }, "/q": { approved: ["b"], rejected: [] } });
    store.resetProject("/p");
    expect([...store.snapshot("/p").approved]).toEqual([]);
    expect([...store.snapshot("/q").approved]).toEqual(["b"]);
  });
});

describe("fileApprovalStore", () => {
  test("decisions persist across store instances and the file is owner-only", () => {
    const path = join(root, "approvals.json");
    const first = fileApprovalStore(path);
    expect(first.approve("/proj", "srv").ok).toBe(true);
    const mode = statSync(path).mode & 0o777;
    expect(mode).toBe(0o600);
    const second = fileApprovalStore(path);
    expect([...second.snapshot("/proj").approved]).toEqual(["srv"]);
  });

  test("openApprovalStore resolves the configured path and a corrupt file reads empty", () => {
    const path = join(root, "nested", "store.json");
    const store = openApprovalStore({ DANACO_CODE_CLI_PROGRAMS_APPROVALS_STORE: path }, "/home/u");
    expect(store.reject("/p", "s").ok).toBe(true);
    const reopened = fileApprovalStore(path);
    expect([...reopened.snapshot("/p").rejected]).toEqual(["s"]);
    const corrupt = join(root, "corrupt-approvals.json");
    writeFileSync(corrupt, "{ not json");
    expect([...fileApprovalStore(corrupt).snapshot("/p").approved]).toEqual([]);
  });
});

describe("fileApprovalStore with a non-object file", () => {
  test("a JSON array file is treated as missing data and replaced by an object on write", () => {
    const path = join(root, "array-approvals.json");
    writeFileSync(path, JSON.stringify([{ approved: ["stray"], rejected: [] }]));
    const store = fileApprovalStore(path);
    expect([...store.snapshot("0").approved]).toEqual([]);
    expect([...store.snapshot("/p").approved]).toEqual([]);
    expect(store.approve("/p", "srv").ok).toBe(true);
    const persisted: unknown = JSON.parse(readFileSync(path, "utf8"));
    expect(Array.isArray(persisted)).toBe(false);
    expect(persisted).toEqual({ "/p": { approved: ["srv"], rejected: [] } });
  });
});

describe("path helpers", () => {
  test("expandHome replaces a leading tilde only", () => {
    expect(expandHome("~/x", "/home/u")).toBe("/users/u/x");
    expect(expandHome("~", "/home/u")).toBe("/home/u");
    expect(expandHome("/abs/~", "/home/u")).toBe("/abs/~");
  });

  test("approvalStorePath expands the configured default", () => {
    expect(approvalStorePath({}, "/home/u")).toBe("/users/u/.config/danaco-code/mcp-approvals.json");
    expect(approvalStorePath({ DANACO_CODE_CLI_PROGRAMS_APPROVALS_STORE: "/x/a.json" }, "/home/u")).toBe("/x/a.json");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
