// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/settings-schema.test.ts
// Responsibility:   Moduł settings-schema.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { validateSettingsFile } from "@danaco-code-cli/engine/permissions/settings-schema.ts";
import type { SettingsLayer } from "@danaco-code-cli/engine/permissions/types.ts";

const FILE = "/etc/product/settings.json";
const LAYERS: readonly SettingsLayer[] = ["user", "project", "local", "flag", "managed"];

function check(value: unknown, layer: SettingsLayer = "user") {
  return validateSettingsFile(value, layer, FILE);
}

function block(permissions: Record<string, unknown>, layer: SettingsLayer = "user") {
  return check({ permissions }, layer);
}

function keys(result: ReturnType<typeof check>, severity: "warning" | "error"): string[] {
  return result.diagnostics.filter((entry) => entry.severity === severity).map((entry) => entry.key);
}

test("a complete flag settings file is accepted without diagnostics", () => {
  const result = check(
    {
      permissions: {
        allow: ["Bash(git *)"],
        deny: ["Read(~/.ssh/**)"],
        ask: ["WebFetch(domain:*.example.com)"],
        defaultMode: "acceptEdits",
        additionalDirectories: ["/work/data"],
        disableBypassPermissionsMode: "disable",
        disableAutoMode: "disable",
        denyInsteadOfPrompting: true,
        blockReadsOutsideWorkingDirectories: true,
        blockWritesOutsideWorkingDirectories: false,
        blockReadsExemptPaths: ["/opt/tools"],
        workingDirectoriesAsGiven: ["/work/project"],
        mcpPermissionModeOverrides: { github: "plan" },
      },
      allowedMcpServers: [{ serverName: "github" }],
      deniedMcpServers: [{ serverName: "untrusted" }],
      disableAutoMode: "disable",
      autoMode: { allow: ["read docs"], deny: ["push"], environment: ["ci"] },
    },
    "flag",
  );
  expect(result.diagnostics).toEqual([]);
  expect(result.fault).toBe(false);
  expect(result.settings.permissions).toEqual({
    allow: ["Bash(git *)"],
    deny: ["Read(~/.ssh/**)"],
    ask: ["WebFetch(domain:*.example.com)"],
    defaultMode: "acceptEdits",
    additionalDirectories: ["/work/data"],
    disableBypassPermissionsMode: "disable",
    disableAutoMode: "disable",
    denyInsteadOfPrompting: true,
    blockReadsOutsideWorkingDirectories: true,
    blockWritesOutsideWorkingDirectories: false,
    blockReadsExemptPaths: ["/opt/tools"],
    workingDirectoriesAsGiven: ["/work/project"],
    mcpPermissionModeOverrides: { github: "plan" },
  });
  expect(result.settings.allowedMcpServers).toEqual([{ serverName: "github" }]);
  expect(result.settings.deniedMcpServers).toEqual([{ serverName: "untrusted" }]);
  expect(result.settings.disableAutoMode).toBe("disable");
  expect(result.settings.autoMode).toEqual({ allow: ["read docs"], deny: ["push"], environment: ["ci"] });
});

test("a diagnostic carries the layer, the file path, the key and the severity", () => {
  const result = block({ allow: "Bash" }, "local");
  expect(result.diagnostics).toEqual([
    { layer: "local", path: FILE, key: "permissions.allow", severity: "error", message: "expected an array of strings" },
  ]);
});

test("a value that is not a JSON object is an error and a policy fault only in the managed layer", () => {
  for (const value of [null, [], "text", 7, true, undefined]) {
    for (const layer of LAYERS) {
      const result = check(value, layer);
      expect(result.settings).toEqual({});
      expect(keys(result, "error")).toEqual([""]);
      expect(result.fault).toBe(layer === "managed");
    }
  }
});

test("a permissions block that is not an object is rejected and closes the managed layer", () => {
  for (const value of [null, [], "allow", 3]) {
    expect(keys(check({ permissions: value }), "error")).toEqual(["permissions"]);
    expect(check({ permissions: value }).settings.permissions).toBeUndefined();
    expect(check({ permissions: value }, "managed").fault).toBe(true);
  }
});

test("an empty object and an empty permissions block are valid in every layer", () => {
  for (const layer of LAYERS) {
    expect(check({}, layer)).toEqual({ settings: {}, diagnostics: [], fault: false });
    expect(check({ permissions: {} }, layer)).toEqual({ settings: { permissions: {} }, diagnostics: [], fault: false });
  }
});

test("a rule list keeps its string entries and reports every other entry by index", () => {
  const result = block({ deny: ["Bash(rm *)", 5, null, "", "   ", { tool: "Bash" }, "Read"] });
  expect(result.settings.permissions?.deny).toEqual(["Bash(rm *)", "Read"]);
  expect(keys(result, "error")).toEqual([
    "permissions.deny[1]",
    "permissions.deny[2]",
    "permissions.deny[3]",
    "permissions.deny[4]",
    "permissions.deny[5]",
  ]);
});

test("a rule list of the wrong type is skipped while the other lists are still loaded", () => {
  const result = block({ allow: { tool: "Bash" }, deny: ["Bash(curl *)"], ask: null });
  expect(result.settings.permissions).toEqual({ deny: ["Bash(curl *)"] });
  expect(keys(result, "error")).toEqual(["permissions.allow", "permissions.ask"]);
});

test("a malformed deny entry in the managed layer is a policy fault", () => {
  const result = block({ deny: ["Bash(rm *)", 42] }, "managed");
  expect(result.fault).toBe(true);
  expect(result.settings.permissions?.deny).toEqual(["Bash(rm *)"]);
});

test("defaultMode accepts every external mode and the manual alias", () => {
  for (const mode of ["default", "plan", "acceptEdits", "dontAsk", "auto", "bypassPermissions"]) {
    expect(block({ defaultMode: mode }, "user").settings.permissions?.defaultMode).toBe(mode as "default");
  }
  expect(block({ defaultMode: "manual" }).settings.permissions?.defaultMode).toBe("default");
  expect(block({ defaultMode: " plan " }).settings.permissions?.defaultMode).toBe("plan");
});

test("defaultMode rejects the internal mode, unknown names and prototype property names", () => {
  for (const mode of ["bubble", "root", "", "Plan", "constructor", "toString", "__proto__", 4, null, ["plan"], { mode: "plan" }]) {
    const result = block({ defaultMode: mode });
    expect(result.settings.permissions?.defaultMode).toBeUndefined();
    expect(keys(result, "error")).toEqual(["permissions.defaultMode"]);
  }
});

test("a project file and a local project file cannot make bypassPermissions or auto the default mode", () => {
  for (const mode of ["bypassPermissions", "auto"]) {
    for (const layer of ["project", "local"] as const) {
      const result = block({ defaultMode: mode }, layer);
      expect(result.settings.permissions?.defaultMode).toBeUndefined();
      expect(keys(result, "warning")).toEqual(["permissions.defaultMode"]);
      expect(result.diagnostics[0]?.message).toContain(`from ${layer} settings`);
    }
    expect(block({ defaultMode: mode }, "user").settings.permissions?.defaultMode).toBe(mode as "auto");
  }
  expect(block({ defaultMode: "plan" }, "project").settings.permissions?.defaultMode).toBe("plan");
  expect(block({ defaultMode: "acceptEdits" }, "project").settings.permissions?.defaultMode).toBe("acceptEdits");
});

test("the disable switches accept only the exact value disable", () => {
  for (const key of ["disableBypassPermissionsMode", "disableAutoMode"] as const) {
    expect(block({ [key]: "disable" }, "project").settings.permissions?.[key]).toBe("disable");
    for (const value of [true, false, "disabled", "DISABLE", " disable", "enable", 1, null, ["disable"]]) {
      const result = block({ [key]: value });
      expect(result.settings.permissions?.[key]).toBeUndefined();
      expect(keys(result, "error")).toEqual([`permissions.${key}`]);
    }
  }
});

test("a mistyped disable switch in the managed layer closes the gate instead of being ignored", () => {
  const result = block({ disableBypassPermissionsMode: "disabled" }, "managed");
  expect(result.settings.permissions?.disableBypassPermissionsMode).toBeUndefined();
  expect(result.fault).toBe(true);
});

test("the top-level disableAutoMode key works in every layer and rejects other values", () => {
  for (const layer of LAYERS) expect(check({ disableAutoMode: "disable" }, layer).settings.disableAutoMode).toBe("disable");
  const result = check({ disableAutoMode: true });
  expect(result.settings.disableAutoMode).toBeUndefined();
  expect(keys(result, "error")).toEqual(["disableAutoMode"]);
});

test("denyInsteadOfPrompting is honored in user, flag and managed settings only", () => {
  for (const layer of ["user", "flag", "managed"] as const) {
    expect(block({ denyInsteadOfPrompting: true }, layer).settings.permissions?.denyInsteadOfPrompting).toBe(true);
  }
  for (const layer of ["project", "local"] as const) {
    const result = block({ denyInsteadOfPrompting: true }, layer);
    expect(result.settings.permissions?.denyInsteadOfPrompting).toBeUndefined();
    expect(keys(result, "warning")).toEqual(["permissions.denyInsteadOfPrompting"]);
    expect(keys(result, "error")).toEqual([]);
  }
});

test("boolean keys reject strings and numbers that only look like booleans", () => {
  const names = ["denyInsteadOfPrompting", "blockReadsOutsideWorkingDirectories", "blockWritesOutsideWorkingDirectories"] as const;
  for (const key of names) {
    expect(block({ [key]: false }).settings.permissions?.[key]).toBe(false);
    for (const value of ["true", "false", 1, 0, null, "yes"]) {
      const result = block({ [key]: value });
      expect(result.settings.permissions?.[key]).toBeUndefined();
      expect(keys(result, "error")).toEqual([`permissions.${key}`]);
    }
  }
});

test("the block keys for reads and writes outside the working directories work in every layer", () => {
  for (const layer of LAYERS) {
    const result = block({ blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true }, layer);
    expect(result.settings.permissions).toEqual({ blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true });
    expect(result.diagnostics).toEqual([]);
  }
});

test("blockReadsExemptPaths drops entries that could widen the exemption", () => {
  const result = block(
    { blockReadsExemptPaths: ["/opt/tools", "~/secrets", "/work/../etc", " /work/data", "/work/data ", "relative/path", "/", "//", "/.", "..", "/work/shared/"] },
    "flag",
  );
  expect(result.settings.permissions?.blockReadsExemptPaths).toEqual(["/opt/tools", "/work/shared/"]);
  expect(keys(result, "error")).toHaveLength(9);
  expect(result.diagnostics.map((entry) => entry.message)).toContain('entry "/" is the file system root');
  expect(result.diagnostics.map((entry) => entry.message)).toContain('entry "~/secrets" must not start with ~');
  expect(result.diagnostics.map((entry) => entry.message)).toContain('entry "/work/../etc" contains a .. segment');
});

test("the flag-only path lists are ignored with a warning in every other layer", () => {
  for (const layer of ["user", "project", "local", "managed"] as const) {
    const result = block({ blockReadsExemptPaths: ["/opt/tools"], workingDirectoriesAsGiven: ["/work/project"] }, layer);
    expect(result.settings.permissions).toEqual({});
    expect(keys(result, "warning")).toEqual(["permissions.blockReadsExemptPaths", "permissions.workingDirectoriesAsGiven"]);
    expect(result.fault).toBe(false);
  }
});

test("workingDirectoriesAsGiven keeps only normalized absolute paths", () => {
  const result = block(
    { workingDirectoriesAsGiven: ["/work/project", "/", "/work/project/", "/work/./project", "/work//project", "/work/a/../project", "project", "~/project"] },
    "flag",
  );
  expect(result.settings.permissions?.workingDirectoriesAsGiven).toEqual(["/work/project", "/"]);
  expect(keys(result, "error")).toHaveLength(6);
});

test("a flag-only path list of the wrong type is skipped with an error", () => {
  const result = block({ blockReadsExemptPaths: "/opt/tools", workingDirectoriesAsGiven: { path: "/srv" } }, "flag");
  expect(result.settings.permissions).toEqual({});
  expect(keys(result, "error")).toEqual(["permissions.blockReadsExemptPaths", "permissions.workingDirectoriesAsGiven"]);
});

test("additionalDirectories keeps non-empty strings from any layer", () => {
  for (const layer of LAYERS) {
    const result = block({ additionalDirectories: ["/work/data", "", 7, "../sibling"] }, layer);
    expect(result.settings.permissions?.additionalDirectories).toEqual(["/work/data", "../sibling"]);
    expect(keys(result, "error")).toEqual(["permissions.additionalDirectories[1]", "permissions.additionalDirectories[2]"]);
  }
});

test("mcpPermissionModeOverrides keeps valid entries and reports the rest", () => {
  const result = block({ mcpPermissionModeOverrides: { github: "plan", jira: "manual", files: "bubble", shell: "root", mail: 3, "": "plan" } });
  expect(result.settings.permissions?.mcpPermissionModeOverrides).toEqual({ github: "plan", jira: "default" });
  expect(keys(result, "error")).toEqual([
    "permissions.mcpPermissionModeOverrides.files",
    "permissions.mcpPermissionModeOverrides.shell",
    "permissions.mcpPermissionModeOverrides.mail",
    "permissions.mcpPermissionModeOverrides.",
  ]);
  for (const value of [["github"], "plan", null]) {
    const rejected = block({ mcpPermissionModeOverrides: value });
    expect(rejected.settings.permissions?.mcpPermissionModeOverrides).toBeUndefined();
    expect(keys(rejected, "error")).toEqual(["permissions.mcpPermissionModeOverrides"]);
  }
});

test("a __proto__ server name in the overrides does not change any prototype", () => {
  const parsed: unknown = JSON.parse('{"permissions":{"mcpPermissionModeOverrides":{"__proto__":"bypassPermissions","github":"plan"}}}');
  const overrides = check(parsed).settings.permissions?.mcpPermissionModeOverrides ?? {};
  expect(Object.getPrototypeOf(overrides)).toBe(Object.prototype);
  expect(Object.keys(overrides).sort()).toEqual(["__proto__", "github"]);
  expect(({} as Record<string, unknown>)["github"]).toBeUndefined();
  expect(Object.hasOwn(overrides, "constructor")).toBe(false);
});

test("keys reachable only through the prototype chain are not read", () => {
  const inherited = Object.create({ permissions: { allow: ["Bash"] }, allowManagedPermissionRulesOnly: true }) as Record<string, unknown>;
  const result = check(inherited, "managed");
  expect(result.settings).toEqual({});
  expect(result.diagnostics).toEqual([]);
});

test("an unknown key in the permissions block is a warning and never a policy fault", () => {
  for (const layer of LAYERS) {
    const result = block({ allowAll: true, constructor: "x", allow: ["Read"] }, layer);
    expect(result.settings.permissions).toEqual({ allow: ["Read"] });
    expect(keys(result, "warning")).toEqual(["permissions.allowAll", "permissions.constructor"]);
    expect(result.fault).toBe(false);
  }
});

test("unknown top-level keys belong to other sectors and give no diagnostics", () => {
  const result = check({ hooks: { PreToolUse: [] }, model: "x", env: { A: "1" } }, "managed");
  expect(result).toEqual({ settings: {}, diagnostics: [], fault: false });
});

test("the managed-only switches are read from the top level of a managed file", () => {
  const result = check({ allowManagedPermissionRulesOnly: true, allowManagedMcpServersOnly: false }, "managed");
  expect(result.settings).toEqual({ allowManagedPermissionRulesOnly: true, allowManagedMcpServersOnly: false });
  expect(result.diagnostics).toEqual([]);
});

test("the managed-only switches are accepted inside the permissions block of a managed file", () => {
  const result = block({ allowManagedPermissionRulesOnly: true, allowManagedMcpServersOnly: true }, "managed");
  expect(result.settings.allowManagedPermissionRulesOnly).toBe(true);
  expect(result.settings.allowManagedMcpServersOnly).toBe(true);
  expect(result.diagnostics).toEqual([]);
});

test("a managed-only switch set to true in one place is not cleared by false in the other", () => {
  const topTrue = check({ allowManagedPermissionRulesOnly: true, permissions: { allowManagedPermissionRulesOnly: false } }, "managed");
  expect(topTrue.settings.allowManagedPermissionRulesOnly).toBe(true);
  const blockTrue = check({ allowManagedMcpServersOnly: false, permissions: { allowManagedMcpServersOnly: true } }, "managed");
  expect(blockTrue.settings.allowManagedMcpServersOnly).toBe(true);
});

test("the managed-only switches are ignored with a warning outside the managed layer", () => {
  for (const layer of ["user", "project", "local", "flag"] as const) {
    const result = check(
      { allowManagedPermissionRulesOnly: true, permissions: { allowManagedMcpServersOnly: true, allowManagedPermissionRulesOnly: true } },
      layer,
    );
    expect(result.settings).toEqual({ permissions: {} });
    expect(keys(result, "warning")).toEqual([
      "allowManagedPermissionRulesOnly",
      "permissions.allowManagedMcpServersOnly",
      "permissions.allowManagedPermissionRulesOnly",
    ]);
  }
});

test("a managed-only switch of the wrong type is a policy fault", () => {
  for (const value of ["true", 1, null, "disable"]) {
    const result = check({ allowManagedPermissionRulesOnly: value }, "managed");
    expect(result.settings.allowManagedPermissionRulesOnly).toBeUndefined();
    expect(result.fault).toBe(true);
  }
});

test("an allowed server list keeps only exact name entries and stays a list when emptied", () => {
  const result = check({
    allowedMcpServers: [{ serverName: "github" }, { serverUrl: "https://mcp.example.com" }, { serverCommand: ["npx", "x"] }, { serverName: "jira", serverUrl: "https://x" }, "github", null, { serverName: "" }, { serverName: 5 }],
  });
  expect(result.settings.allowedMcpServers).toEqual([{ serverName: "github" }]);
  expect(keys(result, "error")).toEqual([
    "allowedMcpServers[1]",
    "allowedMcpServers[2]",
    "allowedMcpServers[3]",
    "allowedMcpServers[4]",
    "allowedMcpServers[5]",
    "allowedMcpServers[6]",
    "allowedMcpServers[7]",
  ]);
  const emptied = check({ allowedMcpServers: [{ serverUrl: "https://mcp.example.com" }] });
  expect(emptied.settings.allowedMcpServers).toEqual([]);
  expect(check({ allowedMcpServers: [] }).settings.allowedMcpServers).toEqual([]);
});

test("a denied server keeps its name even when the entry carries extra keys", () => {
  const result = check({ deniedMcpServers: [{ serverName: "untrusted", serverUrl: "https://x" }, { serverUrl: "https://y" }, { serverName: "other" }] });
  expect(result.settings.deniedMcpServers).toEqual([{ serverName: "untrusted" }, { serverName: "other" }]);
  expect(keys(result, "error")).toEqual(["deniedMcpServers[0]", "deniedMcpServers[1]"]);
});

test("a server list of the wrong type is skipped, and in the managed layer it is a policy fault", () => {
  for (const key of ["allowedMcpServers", "deniedMcpServers"] as const) {
    for (const value of [{ serverName: "github" }, "github", null, 3]) {
      const result = check({ [key]: value });
      expect(result.settings[key]).toBeUndefined();
      expect(keys(result, "error")).toEqual([key]);
      expect(check({ [key]: value }, "managed").fault).toBe(true);
    }
  }
  expect(check({ allowedMcpServers: [{ serverUrl: "https://x" }] }, "managed").fault).toBe(true);
});

test("autoMode is honored in user, flag and managed settings and ignored in project and local", () => {
  const value = { allow: ["read docs"], deny: ["deploy"], environment: ["staging"], unknown: 1 };
  for (const layer of ["user", "flag", "managed"] as const) {
    const result = check({ autoMode: value }, layer);
    expect(result.settings.autoMode).toEqual({ allow: ["read docs"], deny: ["deploy"], environment: ["staging"] });
    expect(result.diagnostics).toEqual([]);
  }
  for (const layer of ["project", "local"] as const) {
    const result = check({ autoMode: value }, layer);
    expect(result.settings.autoMode).toBeUndefined();
    expect(keys(result, "warning")).toEqual(["autoMode"]);
  }
});

test("autoMode of the wrong shape is reported key by key", () => {
  expect(keys(check({ autoMode: ["allow"] }), "error")).toEqual(["autoMode"]);
  const result = check({ autoMode: { allow: "everything", deny: ["push", 3] } });
  expect(result.settings.autoMode).toEqual({ deny: ["push"] });
  expect(keys(result, "error")).toEqual(["autoMode.allow", "autoMode.deny[1]"]);
});

test("warnings alone never set the policy fault in the managed layer", () => {
  const result = check({ permissions: { blockReadsExemptPaths: ["/opt"], futureKey: 1 } }, "managed");
  expect(keys(result, "warning")).toHaveLength(2);
  expect(result.fault).toBe(false);
});

test("an error in a layer other than managed never sets the policy fault", () => {
  for (const layer of ["user", "project", "local", "flag"] as const) {
    expect(block({ deny: "Bash", disableBypassPermissionsMode: true }, layer).fault).toBe(false);
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
