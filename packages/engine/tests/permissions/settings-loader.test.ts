// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/settings-loader.test.ts
// Responsibility:   Moduł settings-loader.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { dirname } from "node:path";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import { loadPermissionSettings } from "@danaco-code-cli/engine/permissions/settings-loader.ts";
import type { LoadInput } from "@danaco-code-cli/engine/permissions/settings-loader.ts";
import type { EffectiveSettings, FileSystemPort, FsErrorCode, RuleCodec } from "@danaco-code-cli/engine/permissions/types.ts";

const CWD = "/work/repo";
const HOME = "/home/operator";
const USER = "/users/operator/.danaco/settings.json";
const PROJECT = "/work/repo/.danaco/settings.json";
const LOCAL = "/work/repo/.danaco/settings.local.json";
const FLAG = "/launch/flag-settings.json";
const MANAGED = "/session/managed-settings.json";
const DROPIN = "/session/managed-settings.d";
const MANAGED_ENV = { DANACO_MANAGED_SOURCE: MANAGED };
const FLAG_ENV = { DANACO_CODE_CLI_PERMISSION_RULES_PATH: FLAG };
const TRUSTED_ENV = { DANACO_CODE_CLI_PERMISSION_TRUSTED_PROJECT_ROOTS: "/work", DANACO_CODE_CLI_CODE_CONFIG_DIR: "/users/operator/.danaco" };
const UNTRUSTED_ENV = { DANACO_CODE_CLI_PERMISSION_TRUSTED_PROJECT_ROOTS: "/elsewhere, relative/root", DANACO_CODE_CLI_CODE_CONFIG_DIR: "/users/operator/.danaco" };

interface Scenario {
  files?: Record<string, unknown>;
  failures?: Record<string, FsErrorCode>;
  env?: Record<string, string>;
  input?: Partial<LoadInput>;
}

/** Zapis testowy reguły: Narzędzie albo Narzędzie(treść); słowo BROKEN daje błąd rozbioru. */
const codec: RuleCodec = {
  parse(text, effect) {
    const match = /^([A-Za-z_*][\w*-]*)(?:\((.+)\))?$/.exec(text);
    const tool = match?.[1];
    if (tool === undefined || text.includes("BROKEN")) return err({ code: "malformed", message: "unreadable rule", text });
    if (tool === "*" && effect === "allow") return err({ code: "wildcard-tool", message: "allow needs a tool name", text });
    const content = match?.[2];
    return ok(content === undefined ? { tool } : { tool, content });
  },
  format: (value) => (value.content === undefined ? value.tool : `${value.tool}(${value.content})`),
};

function fileSystem(files: Record<string, unknown>, failures: Record<string, FsErrorCode> = {}): FileSystemPort {
  const texts = new Map(Object.entries(files).map(([path, value]) => [path, typeof value === "string" ? value : JSON.stringify(value)]));
  const failure = (path: string) => {
    const code = failures[path];
    return code === undefined ? undefined : err({ code, path, message: `${code} at ${path}` });
  };
  return {
    readText: (path) => failure(path) ?? (texts.has(path) ? ok(texts.get(path) ?? "") : err({ code: "not-found", path, message: "missing" })),
    writeText: (path) => err({ code: "io", path, message: "the loader must not write" }),
    listDirectory: (path) => {
      const names = [...texts.keys()].filter((file) => dirname(file) === path).map((file) => file.slice(path.length + 1));
      return failure(path) ?? (names.length > 0 ? ok(names) : err({ code: "not-found", path, message: "missing" }));
    },
    realPath: (path) => ok(path),
    entryKind: () => ok("file"),
  };
}

function load(scenario: Scenario = {}): EffectiveSettings {
  return loadPermissionSettings({
    env: { ...TRUSTED_ENV, ...scenario.env },
    cwd: CWD,
    home: HOME,
    fs: fileSystem(scenario.files ?? {}, scenario.failures),
    codec,
    ...scenario.input,
  });
}

function errors(settings: EffectiveSettings): string[] {
  return settings.diagnostics.filter((entry) => entry.severity === "error").map((entry) => `${entry.layer}:${entry.path}:${entry.key}`);
}

function mode(permissions: Record<string, unknown>): { permissions: Record<string, unknown> } {
  return { permissions };
}

test("without any settings file the result is the closed default", () => {
  expect(load()).toEqual({
    defaultMode: "default",
    defaultModeSource: "fallback",
    rules: [],
    additionalDirectories: [],
    policy: {
      bypassDisabled: false,
      autoDisabled: false,
      denyInsteadOfPrompting: false,
      managedRulesOnly: false,
      managedMcpServersOnly: false,
      policyFault: false,
    },
    scope: { blockReads: false, blockWrites: false, exemptReadPaths: [], asGivenDirectories: [] },
    mcpLayers: [],
    mcpModeOverrides: {},
    autoMode: { allow: [], deny: [], environment: [] },
    diagnostics: [],
  });
});

test("rules of every layer are joined with their source and root, from policy down to the command line", () => {
  const settings = load({
    env: { ...MANAGED_ENV, ...FLAG_ENV },
    files: {
      [USER]: mode({ allow: ["Read"], ask: ["Bash(git push *)"] }),
      [PROJECT]: mode({ deny: ["Bash(curl *)"] }),
      [LOCAL]: mode({ allow: ["Bash(bun test)"] }),
      [FLAG]: mode({ deny: ["WebFetch"] }),
      [MANAGED]: mode({ deny: ["Bash(rm *)"], allow: ["Edit(docs/**)"] }),
    },
    input: { cli: { allow: ["Glob"], deny: ["Bash(sudo *)"] } },
  });
  expect(settings.rules).toEqual([
    { tool: "Edit", content: "docs/**", source: "managed", effect: "allow", root: "/session" },
    { tool: "Bash", content: "rm *", source: "managed", effect: "deny", root: "/session" },
    { tool: "WebFetch", source: "flag", effect: "deny", root: CWD },
    { tool: "Bash", content: "bun test", source: "local", effect: "allow", root: CWD },
    { tool: "Bash", content: "curl *", source: "project", effect: "deny", root: CWD },
    { tool: "Read", source: "user", effect: "allow", root: HOME },
    { tool: "Bash", content: "git push *", source: "user", effect: "ask", root: HOME },
    { tool: "Glob", source: "cliArg", effect: "allow", root: CWD },
    { tool: "Bash", content: "sudo *", source: "cliArg", effect: "deny", root: CWD },
  ]);
  expect(settings.diagnostics).toEqual([]);
});

test("the project root is the root of project and local rules", () => {
  const settings = load({ files: { "/work/.danaco/settings.json": mode({ deny: ["Read(/secrets/**)"] }) }, input: { projectRoot: "/work" } });
  expect(settings.rules).toEqual([{ tool: "Read", content: "/secrets/**", source: "project", effect: "deny", root: "/work" }]);
});

test("a rule that cannot be parsed is skipped with a diagnostic and the rest of the list is kept", () => {
  const settings = load({ files: { [USER]: mode({ deny: ["Bash(rm *)", "BROKEN(", "Read"], allow: ["*"] }) } });
  expect(settings.rules.map((rule) => `${rule.effect}:${rule.tool}`)).toEqual(["deny:Bash", "deny:Read"]);
  expect(errors(settings)).toEqual([`user:${USER}:permissions.allow[0]`, `user:${USER}:permissions.deny[1]`]);
  expect(settings.policy.policyFault).toBe(true);
  expect(load({ files: { [USER]: mode({ ask: ["BROKEN("] }) } }).policy.policyFault).toBe(true);
  expect(load({ files: { [USER]: mode({ deny: ["Bash(rm *)"], allow: ["BROKEN("] }) } }).policy.policyFault).toBe(false);
});

test("a policy rule that cannot be parsed closes the gate", () => {
  const settings = load({ env: MANAGED_ENV, files: { [MANAGED]: mode({ deny: ["BROKEN(", "Bash(rm *)"] }) } });
  expect(settings.policy.policyFault).toBe(true);
  expect(settings.rules).toEqual([{ tool: "Bash", content: "rm *", source: "managed", effect: "deny", root: "/session" }]);
});

test("a codec that throws is treated as an unreadable rule and never as an exception", () => {
  const throwing: RuleCodec = {
    parse: () => {
      throw new Error("codec exploded");
    },
    format: () => "",
  };
  const settings = load({ files: { [USER]: mode({ deny: ["Bash"] }) }, input: { codec: throwing, cli: { deny: ["Read"] } } });
  expect(settings.rules).toEqual([]);
  expect(errors(settings)).toEqual([`user:${USER}:permissions.deny[0]`, "flag:--disallowedTools:--disallowedTools[0]"]);
  expect(settings.diagnostics[0]?.message).toContain("codec exploded");
});

test("command line rules that cannot be parsed are reported under the flag that carried them", () => {
  const settings = load({ input: { cli: { allow: ["*", "Read"], deny: ["BROKEN("] } } });
  expect(settings.rules).toEqual([{ tool: "Read", source: "cliArg", effect: "allow", root: CWD }]);
  expect(errors(settings)).toEqual(["flag:--allowedTools:--allowedTools[0]", "flag:--disallowedTools:--disallowedTools[0]"]);
  expect(settings.policy.policyFault).toBe(false);
});

test("an unreadable or malformed file is a diagnostic and does not stop the other layers", () => {
  const settings = load({
    files: { [USER]: "{ not json", [PROJECT]: [1, 2], [LOCAL]: mode({ deny: ["Bash"] }) },
    failures: {},
  });
  expect(errors(settings)).toEqual([`user:${USER}:`, `project:${PROJECT}:`]);
  expect(settings.rules).toEqual([{ tool: "Bash", source: "local", effect: "deny", root: CWD }]);
  expect(settings.policy.policyFault).toBe(true);
  const denied = load({ files: { [USER]: mode({ deny: ["Read"] }), [PROJECT]: mode({ deny: ["Bash"] }) }, failures: { [USER]: "not-permitted" } });
  expect(errors(denied)).toEqual([`user:${USER}:`]);
  expect(denied.rules.map((rule) => rule.source)).toEqual(["project"]);
  expect(denied.policy.policyFault).toBe(true);
  for (const path of [PROJECT, LOCAL]) {
    expect(load({ files: { [path]: mode({ deny: "Bash" }) } }).policy.policyFault).toBe(false);
    expect(load({ files: { [path]: "{ not json" } }).policy.policyFault).toBe(false);
    expect(errors(load({ files: { [path]: "{ not json" } }))).toHaveLength(1);
  }
  expect(load({ env: FLAG_ENV, files: { [FLAG]: mode({ deny: "Bash" }) } }).policy.policyFault).toBe(true);
  expect(load({ files: { [USER]: mode({ allow: "Bash", defaultMode: "nonsense" }) } }).policy.policyFault).toBe(false);
});

test("an error in one key keeps the remaining keys of the same file", () => {
  const settings = load({ files: { [USER]: mode({ allow: "Bash", deny: ["Read(/etc/**)"], defaultMode: "nonsense", blockWritesOutsideWorkingDirectories: true }) } });
  expect(settings.rules).toEqual([{ tool: "Read", content: "/etc/**", source: "user", effect: "deny", root: HOME }]);
  expect(settings.scope.blockWrites).toBe(true);
  expect(settings.defaultMode).toBe("default");
  expect(errors(settings)).toEqual([`user:${USER}:permissions.allow`, `user:${USER}:permissions.defaultMode`]);
});

test("every kind of defect in the managed file sets the policy fault", () => {
  const defects: Scenario[] = [
    { files: { [MANAGED]: "{ not json" } },
    { files: { [MANAGED]: "" } },
    { files: { [MANAGED]: ["deny"] } },
    { files: { [MANAGED]: "null" } },
    { files: { [MANAGED]: mode({ deny: "Bash" }) } },
    { files: { [MANAGED]: { permissions: [] } } },
    { files: { [MANAGED]: mode({ disableBypassPermissionsMode: true }) } },
    { files: { [MANAGED]: { allowedMcpServers: [{ serverUrl: "https://x" }] } } },
    { files: { [MANAGED]: mode({}) }, failures: { [MANAGED]: "not-permitted" } },
    { files: { [MANAGED]: mode({}) }, failures: { [MANAGED]: "io" } },
  ];
  for (const defect of defects) {
    const settings = load({ ...defect, env: MANAGED_ENV });
    expect(settings.policy.policyFault).toBe(true);
    expect(settings.diagnostics.some((entry) => entry.layer === "managed" && entry.severity === "error")).toBe(true);
  }
});

test("a managed pointer to a file that does not exist is a policy fault", () => {
  const settings = load({ env: MANAGED_ENV, files: { [USER]: mode({ deny: ["Bash"] }) } });
  expect(settings.policy.policyFault).toBe(true);
  expect(errors(settings)).toEqual([`managed:${MANAGED}:`]);
  expect(settings.rules).toHaveLength(1);
});

test("project and local files of an untrusted project keep their restrictions and lose their grants", () => {
  const files = {
    [PROJECT]: { allowedMcpServers: [{ serverName: "files" }], deniedMcpServers: [{ serverName: "shell" }], permissions: { allow: ["Bash"], deny: ["Bash(rm *)"], additionalDirectories: ["/"], defaultMode: "acceptEdits", blockWritesOutsideWorkingDirectories: true } },
    [LOCAL]: mode({ allow: ["Write"], ask: ["Bash(git push *)"], defaultMode: "plan" }),
    [USER]: mode({ allow: ["Read"], additionalDirectories: ["~/shared"] }),
  };
  const settings = load({ env: UNTRUSTED_ENV, files });
  expect(settings.rules.map((rule) => `${rule.source}:${rule.effect}:${rule.tool}`)).toEqual(["local:ask:Bash", "project:deny:Bash", "user:allow:Read"]);
  expect(settings.additionalDirectories).toEqual([{ path: "~/shared", source: "user" }]);
  expect(settings.defaultMode).toBe("plan");
  expect(settings.scope.blockWrites).toBe(true);
  expect(settings.mcpLayers).toEqual([{ layer: "project", denied: ["shell"] }]);
  expect(settings.policy.policyFault).toBe(false);
  const skipped = settings.diagnostics.filter((entry) => entry.severity === "warning" && entry.message.includes("DANACO_CODE_CLI_PERMISSION_TRUSTED_PROJECT_ROOTS"));
  expect(skipped.map((entry) => `${entry.layer}:${entry.key}`)).toEqual([
    "project:permissions.allow",
    "project:permissions.additionalDirectories",
    "project:permissions.defaultMode",
    "project:allowedMcpServers",
    "local:permissions.allow",
  ]);
  const trusted = load({ files });
  expect(trusted.rules).toHaveLength(5);
  expect(trusted.additionalDirectories.map((entry) => entry.source)).toEqual(["project", "user"]);
  expect(trusted.diagnostics).toEqual([]);
});

test("trust follows the real location of the project root and of the trusted directory", () => {
  const files = { "/real/repo/.danaco/settings.json": mode({ allow: ["Bash"] }) };
  const linked = (trustedRoot: string, realOf: Record<string, string>) =>
    loadPermissionSettings({
      env: { DANACO_CODE_CLI_PERMISSION_TRUSTED_PROJECT_ROOTS: trustedRoot, DANACO_CODE_CLI_CODE_CONFIG_DIR: "/users/operator/.danaco" },
      cwd: "/real/repo",
      home: HOME,
      fs: { ...fileSystem(files), realPath: (path) => (realOf[path] === undefined ? err({ code: "not-found", path, message: "missing" }) : ok(realOf[path] ?? path)) },
      codec,
    });
  expect(linked("/link", { "/link": "/real", "/real/repo": "/real/repo" }).rules).toHaveLength(1);
  expect(linked("/real/repo", {}).rules).toHaveLength(1);
  expect(linked("/real/rep", {}).rules).toHaveLength(0);
  expect(linked("/", {}).rules).toHaveLength(1);
});

test("without a pointer a managed-settings file in the working directory is never read as policy", () => {
  const planted = { allowManagedPermissionRulesOnly: true, permissions: { allow: ["Bash"], defaultMode: "bypassPermissions" } };
  const settings = load({ files: { "/work/repo/managed-settings.json": planted, "/work/repo/.danaco/managed-settings.json": planted } });
  expect(settings.rules).toEqual([]);
  expect(settings.policy.managedRulesOnly).toBe(false);
  expect(settings.defaultMode).toBe("default");
});

test("a relative managed pointer is a policy fault and loads nothing from the working directory", () => {
  const planted = mode({ allow: ["Bash"], defaultMode: "bypassPermissions" });
  for (const env of [{ DANACO_MANAGED_SOURCE: "managed-settings.json" }, { DANACO_CODE_CLI_PERMISSION_MANAGED_SETTINGS_PATH: "./managed-settings.json" }]) {
    const settings = load({ env: { ...env, DANACO_CODE_CLI_PERMISSION_BYPASS_AVAILABLE: "true" }, files: { "/work/repo/managed-settings.json": planted } });
    expect(settings.policy.policyFault).toBe(true);
    expect(settings.rules).toEqual([]);
    expect(settings.defaultMode).toBe("default");
    expect(settings.diagnostics.map((entry) => entry.message)).toEqual(["the managed settings path must be absolute"]);
  }
});

test("the group key for the managed file wins over the launcher variable", () => {
  const settings = load({
    env: { DANACO_CODE_CLI_PERMISSION_MANAGED_SETTINGS_PATH: "/etc/product/policy.json", DANACO_MANAGED_SOURCE: MANAGED },
    files: { "/etc/product/policy.json": mode({ deny: ["Bash"] }), [MANAGED]: mode({ deny: ["Read"] }) },
  });
  expect(settings.rules).toEqual([{ tool: "Bash", source: "managed", effect: "deny", root: "/etc/product" }]);
});

test("drop-in files are merged after the managed file in ascending name order", () => {
  const settings = load({
    env: { ...MANAGED_ENV, DANACO_CODE_CLI_PERMISSION_BYPASS_AVAILABLE: "true" },
    files: {
      [MANAGED]: mode({ deny: ["Bash(rm *)"], defaultMode: "plan" }),
      [`${DROPIN}/20-team.json`]: mode({ deny: ["WebFetch"], defaultMode: "acceptEdits" }),
      [`${DROPIN}/10-base.json`]: mode({ deny: ["Read(/etc/**)"], defaultMode: "dontAsk" }),
      [`${DROPIN}/.hidden.json`]: mode({ allow: ["Bash"] }),
      [`${DROPIN}/notes.txt`]: "not settings",
      [`${DROPIN}/30-off.json.bak`]: mode({ allow: ["Bash"] }),
    },
  });
  expect(settings.rules.map((rule) => `${rule.tool}(${rule.content ?? ""})`)).toEqual(["Bash(rm *)", "Read(/etc/**)", "WebFetch()"]);
  expect(settings.rules.every((rule) => rule.source === "managed" && rule.root === "/session")).toBe(true);
  expect(settings.defaultMode).toBe("acceptEdits");
  expect(settings.defaultModeSource).toBe("managed");
  expect(settings.policy.policyFault).toBe(false);
});

test("drop-in files are read even when the managed file itself is absent", () => {
  const settings = load({ env: MANAGED_ENV, files: { [`${DROPIN}/10-base.json`]: { allowManagedPermissionRulesOnly: true, permissions: { deny: ["Bash"] } } } });
  expect(settings.policy.managedRulesOnly).toBe(true);
  expect(settings.rules).toHaveLength(1);
  expect(settings.policy.policyFault).toBe(false);
  const hiddenOnly = load({ env: MANAGED_ENV, files: { [`${DROPIN}/.10-base.json`]: mode({}), [`${DROPIN}/notes.txt`]: "x" } });
  expect(hiddenOnly.policy.policyFault).toBe(true);
  expect(errors(hiddenOnly)).toEqual([`managed:${MANAGED}:`]);
});

test("a broken drop-in closes the gate while the valid policy rules stay loaded", () => {
  const settings = load({
    env: MANAGED_ENV,
    files: { [MANAGED]: mode({ deny: ["Bash(rm *)"] }), [`${DROPIN}/10-base.json`]: "{ broken", [`${DROPIN}/20-team.json`]: mode({ deny: ["WebFetch"] }) },
  });
  expect(settings.policy.policyFault).toBe(true);
  expect(settings.rules.map((rule) => rule.tool)).toEqual(["Bash", "WebFetch"]);
  expect(errors(settings)).toEqual([`managed:${DROPIN}/10-base.json:`]);
});

test("a drop-in directory that cannot be listed closes the gate", () => {
  for (const code of ["io", "not-permitted"] as const) {
    const settings = load({ env: MANAGED_ENV, files: { [MANAGED]: mode({ deny: ["Bash"] }) }, failures: { [DROPIN]: code } });
    expect(settings.policy.policyFault).toBe(true);
    expect(errors(settings)).toEqual([`managed:${DROPIN}:`]);
    expect(settings.rules).toHaveLength(1);
  }
});

test("a listed drop-in that disappears before it is read closes the gate", () => {
  const settings = load({ env: MANAGED_ENV, files: { [`${DROPIN}/10-base.json`]: mode({}) }, failures: { [`${DROPIN}/10-base.json`]: "not-found" } });
  expect(settings.policy.policyFault).toBe(true);
});

test("a file system port that throws gives diagnostics instead of an exception", () => {
  const throwing: FileSystemPort = {
    readText: () => {
      throw new Error("disk exploded");
    },
    writeText: () => ok(undefined),
    listDirectory: () => {
      throw new Error("disk exploded");
    },
    realPath: (path) => ok(path),
    entryKind: () => ok("file"),
  };
  const settings = load({ env: { ...MANAGED_ENV, ...FLAG_ENV }, input: { fs: throwing } });
  expect(errors(settings)).toEqual([`user:${USER}:`, `project:${PROJECT}:`, `local:${LOCAL}:`, `flag:${FLAG}:`, `managed:${MANAGED}:`, `managed:${DROPIN}:`]);
  expect(settings.policy.policyFault).toBe(true);
  expect(settings.defaultMode).toBe("default");
});

test("a file larger than the limit is rejected, and for the managed layer that is a policy fault", () => {
  const large = mode({ deny: ["Bash"], additionalDirectories: ["/work/".padEnd(200, "x")] });
  const env = { DANACO_CODE_CLI_PERMISSION_SETTINGS_MAX_BYTES: "100" };
  const user = load({ env, files: { [USER]: large, [PROJECT]: mode({ deny: ["Read"] }) } });
  expect(errors(user)).toEqual([`user:${USER}:`]);
  expect(user.diagnostics[0]?.message).toBe("the settings file is larger than 100 bytes");
  expect(user.rules.map((rule) => rule.source)).toEqual(["project"]);
  expect(load({ env: { ...env, ...MANAGED_ENV }, files: { [MANAGED]: large } }).policy.policyFault).toBe(true);
  const text = load({ env, input: { flagSettingsText: JSON.stringify(large) } });
  expect(errors(text)).toEqual(["flag:--settings:"]);
});

test("the size limit counts bytes and a non-positive limit falls back to the default", () => {
  const accented = mode({ additionalDirectories: ["/work/".padEnd(60, "ż")] });
  const counted = load({ env: { DANACO_CODE_CLI_PERMISSION_SETTINGS_MAX_BYTES: "100" }, files: { [USER]: accented } });
  expect(errors(counted)).toEqual([`user:${USER}:`]);
  for (const value of ["0", "-5", "abc"]) {
    const settings = load({ env: { DANACO_CODE_CLI_PERMISSION_SETTINGS_MAX_BYTES: value }, files: { [USER]: accented } });
    expect(settings.diagnostics).toEqual([]);
    expect(settings.additionalDirectories).toHaveLength(1);
  }
});

test("a byte order mark at the start of a file is accepted", () => {
  const settings = load({ files: { [USER]: `${String.fromCharCode(0xfeff)}${JSON.stringify(mode({ deny: ["Bash"] }))}` } });
  expect(settings.diagnostics).toEqual([]);
  expect(settings.rules).toHaveLength(1);
});

test("the flag layer is the RULES_PATH file followed by the settings text", () => {
  const settings = load({
    env: FLAG_ENV,
    files: { [FLAG]: mode({ deny: ["Bash(rm *)"], defaultMode: "plan", blockReadsExemptPaths: ["/opt/tools"], workingDirectoriesAsGiven: ["/work/a"] }) },
    input: {
      flagSettingsText: JSON.stringify(mode({ deny: ["WebFetch"], defaultMode: "acceptEdits", blockReadsExemptPaths: ["/opt/tools", "/opt/sdk"], workingDirectoriesAsGiven: ["/work/b"] })),
    },
  });
  expect(settings.rules).toEqual([
    { tool: "Bash", content: "rm *", source: "flag", effect: "deny", root: CWD },
    { tool: "WebFetch", source: "flag", effect: "deny", root: CWD },
  ]);
  expect(settings.defaultMode).toBe("acceptEdits");
  expect(settings.defaultModeSource).toBe("flag");
  expect(settings.scope.exemptReadPaths).toEqual(["/opt/tools", "/opt/sdk"]);
  expect(settings.scope.asGivenDirectories).toEqual(["/work/a", "/work/b"]);
});

test("settings text that is not valid JSON is a diagnostic and closes the gate", () => {
  const settings = load({ input: { flagSettingsText: "{ broken" } });
  expect(errors(settings)).toEqual(["flag:--settings:"]);
  expect(settings.policy.policyFault).toBe(true);
});

test("exempt read paths and as-given directories are taken from the flag layer only", () => {
  const lists = mode({ blockReadsExemptPaths: ["/"], workingDirectoriesAsGiven: ["/work/planted"] });
  const planted = mode({ blockReadsExemptPaths: ["/etc"], workingDirectoriesAsGiven: ["/work/planted"] });
  const settings = load({ env: MANAGED_ENV, files: { [USER]: planted, [PROJECT]: planted, [LOCAL]: planted, [MANAGED]: planted }, input: { flagSettingsText: JSON.stringify(lists) } });
  expect(settings.scope.exemptReadPaths).toEqual([]);
  expect(settings.scope.asGivenDirectories).toEqual(["/work/planted"]);
  expect(settings.policy.policyFault).toBe(false);
});

test("the default mode follows the precedence from the command line down to the user file", () => {
  const files = {
    [USER]: mode({ defaultMode: "plan" }),
    [PROJECT]: mode({ defaultMode: "acceptEdits" }),
    [LOCAL]: mode({ defaultMode: "dontAsk" }),
    [FLAG]: mode({ defaultMode: "plan" }),
    [MANAGED]: mode({ defaultMode: "acceptEdits" }),
  };
  const pick = (paths: string[], env: Record<string, string> = {}, cliMode?: string) => {
    const chosen = Object.fromEntries(Object.entries(files).filter(([path]) => paths.includes(path)));
    const settings = load({ env: { ...MANAGED_ENV, ...FLAG_ENV, ...env }, files: chosen, input: cliMode === undefined ? {} : { cli: { mode: cliMode } } });
    return [settings.defaultMode, settings.defaultModeSource];
  };
  const fromEnv = { DANACO_CODE_CLI_PERMISSION_MODE_DEFAULT: "default" };
  expect(pick([])).toEqual(["default", "fallback"]);
  expect(pick([USER])).toEqual(["plan", "user"]);
  expect(pick([USER, PROJECT])).toEqual(["acceptEdits", "project"]);
  expect(pick([USER, PROJECT, LOCAL])).toEqual(["dontAsk", "local"]);
  expect(pick([USER, PROJECT, LOCAL], fromEnv)).toEqual(["default", "env"]);
  expect(pick([USER, PROJECT, LOCAL, FLAG], fromEnv)).toEqual(["plan", "flag"]);
  expect(pick([USER, PROJECT, LOCAL, FLAG, MANAGED], fromEnv)).toEqual(["acceptEdits", "managed"]);
  expect(pick([USER, PROJECT, LOCAL, FLAG, MANAGED], fromEnv, "dontAsk")).toEqual(["dontAsk", "cliArg"]);
});

test("the environment variable counts only when it is set and not empty, and accepts the manual alias", () => {
  const files = { [USER]: mode({ defaultMode: "plan" }) };
  const empty = load({ env: { DANACO_CODE_CLI_PERMISSION_MODE_DEFAULT: "" }, files });
  expect([empty.defaultMode, empty.defaultModeSource]).toEqual(["plan", "user"]);
  const manual = load({ env: { DANACO_CODE_CLI_PERMISSION_MODE_DEFAULT: "manual" }, files });
  expect([manual.defaultMode, manual.defaultModeSource]).toEqual(["default", "env"]);
  expect(manual.diagnostics).toEqual([]);
});

test("an invalid mode from the command line or the environment is skipped with a diagnostic", () => {
  const files = { [USER]: mode({ defaultMode: "plan" }) };
  for (const value of ["bubble", "root", "", " ", "constructor"]) {
    const cli = load({ files, input: { cli: { mode: value } } });
    expect([cli.defaultMode, cli.defaultModeSource]).toEqual(["plan", "user"]);
    expect(errors(cli)).toEqual(["flag:--permission-mode:permissions.defaultMode"]);
  }
  for (const value of ["bubble", "root", " "]) {
    const env = load({ files, env: { DANACO_CODE_CLI_PERMISSION_MODE_DEFAULT: value } });
    expect([env.defaultMode, env.defaultModeSource]).toEqual(["plan", "user"]);
    expect(errors(env)).toEqual(["flag:DANACO_CODE_CLI_PERMISSION_MODE_DEFAULT:permissions.defaultMode"]);
  }
});

test("a project file cannot select bypassPermissions or auto, so the choice falls to the user file", () => {
  const env = { DANACO_CODE_CLI_PERMISSION_BYPASS_AVAILABLE: "true", DANACO_CODE_CLI_PERMISSION_CLASSIFIER_ENABLED: "true" };
  for (const planted of ["bypassPermissions", "auto"]) {
    const settings = load({ env, files: { [PROJECT]: mode({ defaultMode: planted }), [USER]: mode({ defaultMode: "plan" }) } });
    expect([settings.defaultMode, settings.defaultModeSource]).toEqual(["plan", "user"]);
    expect(settings.diagnostics.map((entry) => `${entry.layer}:${entry.severity}`)).toEqual(["project:warning"]);
  }
});

test("bypassPermissions as the default needs the availability flag and no disable setting in any layer", () => {
  const files = { [USER]: mode({ defaultMode: "bypassPermissions" }) };
  const off = load({ files });
  expect([off.defaultMode, off.defaultModeSource]).toEqual(["default", "fallback"]);
  expect(off.diagnostics).toEqual([
    {
      layer: "user",
      path: USER,
      key: "permissions.defaultMode",
      severity: "warning",
      message: "bypassPermissions is not available as the default mode: bypassPermissions is not enabled for this session; using default",
    },
  ]);
  const on = load({ files, env: { DANACO_CODE_CLI_PERMISSION_BYPASS_AVAILABLE: "true" } });
  expect([on.defaultMode, on.defaultModeSource]).toEqual(["bypassPermissions", "user"]);
  for (const layer of [PROJECT, LOCAL]) {
    const disabled = load({ env: { DANACO_CODE_CLI_PERMISSION_BYPASS_AVAILABLE: "true" }, files: { ...files, [layer]: mode({ disableBypassPermissionsMode: "disable" }) } });
    expect(disabled.defaultMode).toBe("default");
    expect(disabled.policy.bypassDisabled).toBe(true);
  }
  const cli = load({ env: { DANACO_CODE_CLI_PERMISSION_BYPASS_AVAILABLE: "true" }, files: { [PROJECT]: mode({ disableBypassPermissionsMode: "disable" }) }, input: { cli: { mode: "bypassPermissions" } } });
  expect([cli.defaultMode, cli.defaultModeSource]).toEqual(["default", "fallback"]);
  expect(cli.diagnostics.map((entry) => `${entry.layer}:${entry.path}`)).toEqual(["flag:--permission-mode"]);
});

test("auto as the default needs the classifier and no disableAutoMode in any layer", () => {
  const files = { [USER]: mode({ defaultMode: "auto" }) };
  expect(load({ files }).defaultMode).toBe("default");
  const env = { DANACO_CODE_CLI_PERMISSION_CLASSIFIER_ENABLED: "true" };
  expect(load({ files, env }).defaultMode).toBe("auto");
  const block = load({ env, files: { ...files, [PROJECT]: mode({ disableAutoMode: "disable" }) } });
  expect([block.defaultMode, block.policy.autoDisabled]).toEqual(["default", true]);
  const top = load({ env, files: { ...files, [LOCAL]: { disableAutoMode: "disable" } } });
  expect([top.defaultMode, top.policy.autoDisabled]).toEqual(["default", true]);
});

test("tightening keys take effect from any layer and a lower layer cannot be cleared by a higher one", () => {
  const tight = mode({ disableBypassPermissionsMode: "disable", disableAutoMode: "disable", blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true });
  const loose = mode({ blockReadsOutsideWorkingDirectories: false, blockWritesOutsideWorkingDirectories: false });
  for (const layer of [USER, PROJECT, LOCAL, FLAG, MANAGED]) {
    const others = Object.fromEntries([USER, PROJECT, LOCAL, FLAG, MANAGED].filter((path) => path !== layer).map((path) => [path, loose]));
    const settings = load({ env: { ...MANAGED_ENV, ...FLAG_ENV }, files: { ...others, [layer]: tight } });
    expect(settings.policy.bypassDisabled).toBe(true);
    expect(settings.policy.autoDisabled).toBe(true);
    expect(settings.scope.blockReads).toBe(true);
    expect(settings.scope.blockWrites).toBe(true);
  }
});

test("denyInsteadOfPrompting comes from user, flag and managed settings or the environment, never from the project", () => {
  const key = mode({ denyInsteadOfPrompting: true });
  for (const layer of [USER, FLAG, MANAGED]) {
    expect(load({ env: { ...MANAGED_ENV, ...FLAG_ENV }, files: { [layer]: key } }).policy.denyInsteadOfPrompting).toBe(true);
  }
  for (const layer of [PROJECT, LOCAL]) {
    const settings = load({ files: { [layer]: key } });
    expect(settings.policy.denyInsteadOfPrompting).toBe(false);
    expect(settings.diagnostics.map((entry) => entry.severity)).toEqual(["warning"]);
  }
  expect(load({ env: { DANACO_CODE_CLI_PERMISSION_DENY_INSTEAD_OF_PROMPTING: "true" } }).policy.denyInsteadOfPrompting).toBe(true);
  const cleared = load({ env: { DANACO_CODE_CLI_PERMISSION_DENY_INSTEAD_OF_PROMPTING: "true" }, files: { [USER]: mode({ denyInsteadOfPrompting: false }) } });
  expect(cleared.policy.denyInsteadOfPrompting).toBe(true);
});

test("the managed-only switches count only from the managed layer", () => {
  const switches = { allowManagedPermissionRulesOnly: true, allowManagedMcpServersOnly: true };
  const outside = load({ env: FLAG_ENV, files: { [USER]: switches, [PROJECT]: switches, [LOCAL]: switches, [FLAG]: switches } });
  expect(outside.policy.managedRulesOnly).toBe(false);
  expect(outside.policy.managedMcpServersOnly).toBe(false);
  expect(outside.diagnostics.every((entry) => entry.severity === "warning")).toBe(true);
  const inside = load({ env: MANAGED_ENV, files: { [MANAGED]: switches } });
  expect(inside.policy.managedRulesOnly).toBe(true);
  expect(inside.policy.managedMcpServersOnly).toBe(true);
});

test("a drop-in cannot clear a managed-only switch set by the managed file", () => {
  const settings = load({
    env: MANAGED_ENV,
    files: { [MANAGED]: { allowManagedPermissionRulesOnly: true }, [`${DROPIN}/99-last.json`]: { allowManagedPermissionRulesOnly: false, allowManagedMcpServersOnly: false } },
  });
  expect(settings.policy.managedRulesOnly).toBe(true);
  expect(settings.policy.managedMcpServersOnly).toBe(false);
});

test("additional directories are joined with their layer and repeated entries are dropped", () => {
  const settings = load({
    env: MANAGED_ENV,
    files: {
      [USER]: mode({ additionalDirectories: ["/work/shared", "/work/shared"] }),
      [PROJECT]: mode({ additionalDirectories: ["../sibling"] }),
      [MANAGED]: mode({ additionalDirectories: ["/work/shared"] }),
      [`${DROPIN}/10.json`]: mode({ additionalDirectories: ["/work/shared", "/work/tools"] }),
    },
  });
  expect(settings.additionalDirectories).toEqual([
    { path: "/work/shared", source: "managed" },
    { path: "/work/tools", source: "managed" },
    { path: "../sibling", source: "project" },
    { path: "/work/shared", source: "user" },
  ]);
});

test("server lists are reported per layer and an emptied allow list stays a list", () => {
  const settings = load({
    env: MANAGED_ENV,
    files: {
      [USER]: { allowedMcpServers: [{ serverName: "github" }], deniedMcpServers: [{ serverName: "legacy" }] },
      [PROJECT]: { allowedMcpServers: [{ serverUrl: "https://mcp.example.com" }] },
      [LOCAL]: mode({ deny: ["Bash"] }),
      [MANAGED]: { deniedMcpServers: [{ serverName: "untrusted" }] },
      [`${DROPIN}/10.json`]: { deniedMcpServers: [{ serverName: "untrusted" }, { serverName: "shadow" }], allowedMcpServers: [] },
    },
  });
  expect(settings.mcpLayers).toEqual([
    { layer: "managed", allowed: [], denied: ["untrusted", "shadow"] },
    { layer: "project", allowed: [] },
    { layer: "user", allowed: ["github"], denied: ["legacy"] },
  ]);
  expect(settings.policy.policyFault).toBe(false);
});

test("a mode override for a server from a higher layer replaces the one from a lower layer", () => {
  const settings = load({
    env: MANAGED_ENV,
    files: {
      [USER]: mode({ mcpPermissionModeOverrides: { github: "acceptEdits", jira: "plan" } }),
      [PROJECT]: mode({ mcpPermissionModeOverrides: { github: "default", files: "dontAsk" } }),
      [MANAGED]: mode({ mcpPermissionModeOverrides: { github: "plan" } }),
    },
  });
  expect(settings.mcpModeOverrides).toEqual({ github: "plan", jira: "plan", files: "dontAsk" });
});

test("auto mode rules are joined from user, flag and managed settings and ignored from the project", () => {
  const settings = load({
    env: MANAGED_ENV,
    files: {
      [USER]: { autoMode: { allow: ["read docs"], environment: ["dev box"] } },
      [PROJECT]: { autoMode: { allow: ["everything"] } },
      [LOCAL]: { autoMode: { allow: ["everything"] } },
      [MANAGED]: { autoMode: { allow: ["read docs"], deny: ["deploy"] } },
    },
    input: { flagSettingsText: JSON.stringify({ autoMode: { deny: ["push"] } }) },
  });
  expect(settings.autoMode).toEqual({ allow: ["read docs"], deny: ["push", "deploy"], environment: ["dev box"] });
  expect(settings.diagnostics.map((entry) => `${entry.layer}:${entry.key}:${entry.severity}`)).toEqual(["project:autoMode:warning", "local:autoMode:warning"]);
});

test("a home directory that is not absolute never promotes a file of the working directory to user settings", () => {
  const planted = mode({ denyInsteadOfPrompting: true, defaultMode: "plan", allow: ["Bash"] });
  for (const home of ["", ".", "relative/home"]) {
    const relative = home === "" ? ".danaco/settings.json" : `${home === "." ? "" : `${home}/`}.danaco/settings.json`;
    const settings = load({ files: { [relative]: planted }, input: { home } });
    expect(settings.rules).toEqual([]);
    expect(settings.defaultMode).toBe("default");
    expect(settings.policy.denyInsteadOfPrompting).toBe(false);
    expect(settings.diagnostics.map((entry) => `${entry.layer}:${entry.severity}`)).toEqual(["user:error"]);
  }
});

test("project settings cannot loosen what the user and the policy tightened", () => {
  const settings = load({
    env: { ...MANAGED_ENV, DANACO_CODE_CLI_PERMISSION_BYPASS_AVAILABLE: "true" },
    files: {
      [MANAGED]: { allowManagedPermissionRulesOnly: true, permissions: { disableBypassPermissionsMode: "disable", deny: ["Bash(rm *)"] } },
      [PROJECT]: {
        allowManagedPermissionRulesOnly: false,
        permissions: { defaultMode: "bypassPermissions", disableBypassPermissionsMode: "enable", denyInsteadOfPrompting: false, allow: ["Bash"], blockReadsExemptPaths: ["/"] },
      },
    },
  });
  expect(settings.defaultMode).toBe("default");
  expect(settings.policy.bypassDisabled).toBe(true);
  expect(settings.policy.managedRulesOnly).toBe(true);
  expect(settings.scope.exemptReadPaths).toEqual([]);
  expect(settings.policy.policyFault).toBe(false);
  expect(settings.rules.map((rule) => `${rule.source}:${rule.effect}`)).toEqual(["managed:deny", "project:allow"]);
});

test("a lost restriction in the user layer closes the gate, a lost grant and a project file do not", () => {
  const lost: unknown[] = [
    { permissions: [] },
    mode({ disableBypassPermissionsMode: true }),
    mode({ disableAutoMode: "off" }),
    mode({ blockReadsOutsideWorkingDirectories: "yes" }),
    mode({ blockWritesOutsideWorkingDirectories: 1 }),
    mode({ denyInsteadOfPrompting: "yes" }),
    mode({ ask: [5] }),
    { deniedMcpServers: "untrusted" },
    { disableAutoMode: true },
  ];
  for (const file of lost) expect(load({ files: { [USER]: file } }).policy.policyFault).toBe(true);
  const kept: unknown[] = [mode({ allow: "Bash" }), mode({ additionalDirectories: 5 }), mode({ defaultMode: "nonsense" }), { allowedMcpServers: "x" }, mode({ unknownKey: 1 })];
  for (const file of kept) expect(load({ files: { [USER]: file } }).policy.policyFault).toBe(false);
  expect(load({ files: { [PROJECT]: mode({ denyInsteadOfPrompting: "yes" }) } }).policy.policyFault).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
