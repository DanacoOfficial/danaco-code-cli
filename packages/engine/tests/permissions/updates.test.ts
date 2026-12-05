// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/updates.test.ts
// Responsibility:   Moduł updates.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import type { ModeConstraints } from "@danaco-code-cli/engine/permissions/modes.ts";
import type {
  PermissionUpdate,
  RuleStoreError,
  RuleValue,
  UpdateConstraints,
  UpdateErrorCode,
  UpdateOrigin,
  UpdateTargets,
} from "@danaco-code-cli/engine/permissions/types.ts";
import {
  DEFAULT_MAX_UPDATE_ITEMS,
  applyUpdates,
  formatWireUpdate,
  parseWireUpdate,
  parseWireUpdates,
  restrictiveOnly,
  validateUpdate,
} from "@danaco-code-cli/engine/permissions/updates.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";

const OPEN_MODES: ModeConstraints = {
  bypassDisabled: false,
  bypassAvailable: true,
  forRemoteExecution: false,
  autoDisabled: false,
  classifierEnabled: true,
};

const ORIGINS: UpdateOrigin[] = ["operator", "hook", "suggestion"];

function constraintsOf(overrides: Partial<UpdateConstraints> = {}, modes: Partial<ModeConstraints> = {}): UpdateConstraints {
  return { modes: { ...OPEN_MODES, ...modes }, managedRulesOnly: false, origin: "hook", ...overrides };
}

function codeOf(result: Result<unknown, { code: UpdateErrorCode }>): UpdateErrorCode | "ok" {
  return result.ok ? "ok" : result.error.code;
}

function forged(value: unknown): PermissionUpdate {
  return value as PermissionUpdate;
}

function rulesUpdate(
  type: "addRules" | "replaceRules" | "removeRules",
  behavior: "allow" | "deny" | "ask",
  rules: RuleValue[],
): PermissionUpdate {
  return { type, rules, behavior, destination: "session" };
}

interface MockOptions {
  failStoreAt?: number;
  failDirectory?: string;
  failPersistence?: boolean;
}

/** Mock celów zastosowania: zapisuje wywołania w kolejności i zwraca zadane błędy. */
function mockTargets(options: MockOptions = {}): { targets: UpdateTargets; calls: string[] } {
  const calls: string[] = [];
  let storeCalls = 0;
  const storeError: RuleStoreError = { code: "write-failed", message: "disk is full" };
  const record = (name: string, destination: string, effect: string, rules: readonly RuleValue[]): Result<void, RuleStoreError> => {
    storeCalls += 1;
    if (options.failStoreAt === storeCalls) return { ok: false, error: storeError };
    calls.push(`${name}:${destination}:${effect}:${rules.map((rule) => `${rule.tool}(${rule.content ?? ""})`).join(",")}`);
    return { ok: true, value: undefined };
  };
  const persisted = (entry: string): Result<void, RuleStoreError> => {
    if (options.failPersistence === true) return { ok: false, error: storeError };
    calls.push(entry);
    return { ok: true, value: undefined };
  };
  const targets: UpdateTargets = {
    rules: {
      all: () => [],
      active: () => [],
      add: (destination, effect, rules) => record("add", destination, effect, rules),
      replace: (destination, effect, rules) => record("replace", destination, effect, rules),
      remove: (destination, effect, rules) => record("remove", destination, effect, rules),
    },
    directories: {
      list: () => [],
      add: (path, source) => {
        if (path === options.failDirectory) {
          return { ok: false, error: { code: "not-found", path, message: "no such directory" } };
        }
        calls.push(`dir-add:${source}:${path}`);
        return { ok: true, value: { path, given: path, source, asGiven: false } };
      },
      remove: (path, source) => {
        if (path === options.failDirectory) {
          return { ok: false, error: { code: "read-only", path, message: "directory is fixed" } };
        }
        calls.push(`dir-remove:${source}:${path}`);
        return { ok: true, value: true };
      },
    },
    persistence: {
      saveDefaultMode: (destination, mode) => persisted(`save-mode:${destination}:${mode}`),
      saveDirectories: (destination, directories, change) =>
        persisted(`save-dirs:${destination}:${change}:${directories.join(",")}`),
    },
    setMode: (mode) => {
      calls.push(`set-mode:${mode}`);
    },
  };
  return { targets, calls };
}

describe("parseWireUpdate", () => {
  test("maps rules and every writable destination from the wire shape", () => {
    const destinations = [
      ["userSettings", "user"],
      ["projectSettings", "project"],
      ["localSettings", "local"],
      ["session", "session"],
    ] as const;
    for (const [wire, destination] of destinations) {
      const parsed = parseWireUpdate({
        type: "addRules",
        rules: [{ toolName: "Bash", ruleContent: "git status" }, { toolName: "Read" }],
        behavior: "allow",
        destination: wire,
      });
      expect(parsed).toEqual({
        ok: true,
        value: {
          type: "addRules",
          rules: [{ tool: "Bash", content: "git status" }, { tool: "Read" }],
          behavior: "allow",
          destination,
        },
      });
    }
  });

  test("parses replaceRules with an empty list and removeRules", () => {
    expect(parseWireUpdate({ type: "replaceRules", rules: [], behavior: "deny", destination: "session" })).toEqual({
      ok: true,
      value: { type: "replaceRules", rules: [], behavior: "deny", destination: "session" },
    });
    expect(
      parseWireUpdate({ type: "removeRules", rules: [{ toolName: "Bash" }], behavior: "ask", destination: "localSettings" }),
    ).toEqual({ ok: true, value: { type: "removeRules", rules: [{ tool: "Bash" }], behavior: "ask", destination: "local" } });
  });

  test("parses setMode, trims the name and resolves the manual alias", () => {
    expect(parseWireUpdate({ type: "setMode", mode: "acceptEdits", destination: "session" })).toEqual({
      ok: true,
      value: { type: "setMode", mode: "acceptEdits", destination: "session" },
    });
    expect(parseWireUpdate({ type: "setMode", mode: " manual ", destination: "userSettings" })).toEqual({
      ok: true,
      value: { type: "setMode", mode: "default", destination: "user" },
    });
  });

  test("rejects the internal mode with its own code and unknown modes as invalid", () => {
    expect(codeOf(parseWireUpdate({ type: "setMode", mode: "bubble", destination: "session" }))).toBe("internal-mode");
    for (const mode of ["root", "", "Plan", "__proto__", "constructor", 3, null, undefined, ["plan"]]) {
      expect(codeOf(parseWireUpdate({ type: "setMode", mode, destination: "session" }))).toBe("invalid");
    }
  });

  test("parses directory updates", () => {
    expect(parseWireUpdate({ type: "addDirectories", directories: ["/work/data"], destination: "session" })).toEqual({
      ok: true,
      value: { type: "addDirectories", directories: ["/work/data"], destination: "session" },
    });
    expect(parseWireUpdate({ type: "removeDirectories", directories: ["/a", "/b"], destination: "projectSettings" })).toEqual({
      ok: true,
      value: { type: "removeDirectories", directories: ["/a", "/b"], destination: "project" },
    });
  });

  test("rejects policy, flag and argument destinations, unknown ones and names of object members", () => {
    const destinations = [
      "policySettings",
      "flagSettings",
      "cliArg",
      "command",
      "managed",
      "flag",
      "user",
      "local",
      "project",
      "Session",
      "__proto__",
      "constructor",
      "toString",
      "",
      undefined,
      null,
      1,
      ["session"],
    ];
    for (const destination of destinations) {
      const result = parseWireUpdate({ type: "addRules", rules: [{ toolName: "Bash" }], behavior: "deny", destination });
      expect(codeOf(result)).toBe("invalid");
    }
  });

  test("rejects values that are not objects", () => {
    for (const value of [null, undefined, "addRules", 5, true, [], [{ type: "setMode" }]]) {
      expect(codeOf(parseWireUpdate(value))).toBe("invalid");
    }
  });

  test("rejects unknown and missing types", () => {
    for (const type of ["grantAll", "setmode", "", "__proto__", "constructor", undefined, null, 2]) {
      expect(codeOf(parseWireUpdate({ type, mode: "default", rules: [], directories: [], destination: "session" }))).toBe(
        "invalid",
      );
    }
  });

  test("rejects a rule update with an unknown behavior", () => {
    for (const behavior of ["allowAll", "Allow", "", "constructor", "__proto__", undefined, null, 1]) {
      const result = parseWireUpdate({ type: "addRules", rules: [{ toolName: "Bash" }], behavior, destination: "session" });
      expect(codeOf(result)).toBe("invalid");
    }
  });

  test("rejects a rule list that is missing, not a list or holds a malformed rule", () => {
    const lists: unknown[] = [
      undefined,
      null,
      "Bash",
      { toolName: "Bash" },
      [null],
      ["Bash"],
      [{ tool: "Bash" }],
      [{ toolName: 7 }],
      [{ toolName: "Bash", ruleContent: 7 }],
      [{ toolName: "Bash", ruleContent: null }],
      [{ toolName: "Bash" }, { ruleContent: "git *" }],
      [[{ toolName: "Bash" }]],
    ];
    for (const rules of lists) {
      expect(codeOf(parseWireUpdate({ type: "addRules", rules, behavior: "allow", destination: "session" }))).toBe("invalid");
    }
  });

  test("rejects a directory list that is missing, not a list or holds a value that is not a string", () => {
    for (const directories of [undefined, null, "/srv", { 0: "/srv" }, ["/srv", 3], [null], [["/srv"]]]) {
      expect(codeOf(parseWireUpdate({ type: "addDirectories", directories, destination: "session" }))).toBe("invalid");
      expect(codeOf(parseWireUpdate({ type: "removeDirectories", directories, destination: "session" }))).toBe("invalid");
    }
  });

  test("rejects one update that holds more items than the limit", () => {
    const rules = [{ toolName: "A" }, { toolName: "B" }, { toolName: "C" }];
    expect(codeOf(parseWireUpdate({ type: "addRules", rules, behavior: "deny", destination: "session" }, 3))).toBe("invalid");
    expect(codeOf(parseWireUpdate({ type: "addRules", rules, behavior: "deny", destination: "session" }, 4))).toBe("ok");
    const directories = ["/a", "/b"];
    expect(codeOf(parseWireUpdate({ type: "addDirectories", directories, destination: "session" }, 2))).toBe("invalid");
  });

  test("counts both lists, so a short decoy list cannot hide a long one", () => {
    const directories = ["/a", "/b", "/c", "/d"];
    const decoy = { type: "addDirectories", rules: [], directories, destination: "session" };
    expect(codeOf(parseWireUpdate(decoy, 4))).toBe("invalid");
    expect(codeOf(parseWireUpdates([decoy], 4))).toBe("invalid");
    const reversed = { type: "addRules", rules: [{ toolName: "A" }, { toolName: "B" }], directories: [], behavior: "deny", destination: "session" };
    expect(codeOf(parseWireUpdate(reversed, 2))).toBe("invalid");
    expect(codeOf(parseWireUpdate(reversed, 3))).toBe("ok");
  });

  test("ignores members that do not belong to the update type", () => {
    const extra = { type: "setMode", mode: "plan", destination: "session", behavior: "allow", rules: "x" };
    expect(parseWireUpdate(extra)).toEqual({ ok: true, value: { type: "setMode", mode: "plan", destination: "session" } });
  });
});

describe("parseWireUpdates", () => {
  test("parses a list in order and accepts an empty list", () => {
    expect(parseWireUpdates([])).toEqual({ ok: true, value: [] });
    const parsed = parseWireUpdates([
      { type: "setMode", mode: "plan", destination: "session" },
      { type: "addRules", rules: [{ toolName: "Bash" }], behavior: "deny", destination: "session" },
    ]);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.map((update) => update.type)).toEqual(["setMode", "addRules"]);
  });

  test("rejects anything that is not a list", () => {
    for (const value of [undefined, null, {}, "[]", 0, { length: 0 }]) {
      expect(codeOf(parseWireUpdates(value))).toBe("invalid");
    }
  });

  test("rejects the whole list when one entry is malformed", () => {
    const result = parseWireUpdates([
      { type: "addRules", rules: [{ toolName: "Bash" }], behavior: "deny", destination: "session" },
      { type: "setMode", mode: "bubble", destination: "session" },
    ]);
    expect(codeOf(result)).toBe("internal-mode");
    expect(codeOf(parseWireUpdates([{ type: "addRules", rules: [{ toolName: "Bash" }], behavior: "allow", destination: "policySettings" }]))).toBe("invalid");
  });

  test("counts updates, rules and directories together against the limit", () => {
    const entry = { type: "addRules", rules: [{ toolName: "A" }, { toolName: "B" }], behavior: "deny", destination: "session" };
    expect(codeOf(parseWireUpdates([entry, entry], 6))).toBe("ok");
    expect(codeOf(parseWireUpdates([entry, entry], 5))).toBe("invalid");
    const modes = Array.from({ length: 4 }, () => ({ type: "setMode", mode: "plan", destination: "session" }));
    expect(codeOf(parseWireUpdates(modes, 3))).toBe("invalid");
    expect(codeOf(parseWireUpdates(["x", "y", "z"], 2))).toBe("invalid");
  });

  test("rejects everything when the limit is not a usable number", () => {
    const entry = { type: "setMode", mode: "plan", destination: "session" };
    for (const limit of [Number.NaN, 0, -1]) {
      expect(codeOf(parseWireUpdate(entry, limit))).toBe("invalid");
      expect(codeOf(parseWireUpdates([entry], limit))).toBe("invalid");
    }
  });

  test("uses the reference limit by default", () => {
    expect(DEFAULT_MAX_UPDATE_ITEMS).toBe(4096);
    const flood = Array.from({ length: DEFAULT_MAX_UPDATE_ITEMS }, () => ({ toolName: "Bash" }));
    const result = parseWireUpdates([{ type: "addRules", rules: flood, behavior: "allow", destination: "session" }]);
    expect(codeOf(result)).toBe("invalid");
    if (!result.ok) expect(result.error.message).toContain("4096");
  });
});

describe("formatWireUpdate", () => {
  const samples: PermissionUpdate[] = [
    { type: "addRules", rules: [{ tool: "Bash", content: "git *" }, { tool: "Read" }], behavior: "allow", destination: "local" },
    { type: "replaceRules", rules: [], behavior: "deny", destination: "user" },
    { type: "removeRules", rules: [{ tool: "WebFetch", content: "domain:example.com" }], behavior: "ask", destination: "project" },
    { type: "setMode", mode: "acceptEdits", destination: "session" },
    { type: "addDirectories", directories: ["/work/data"], destination: "session" },
    { type: "removeDirectories", directories: ["/work/data", "/tmp/x"], destination: "local" },
  ];

  test("writes the wire names of rules and destinations", () => {
    expect(formatWireUpdate(samples[0] as PermissionUpdate)).toEqual({
      type: "addRules",
      rules: [{ toolName: "Bash", ruleContent: "git *" }, { toolName: "Read" }],
      behavior: "allow",
      destination: "localSettings",
    });
    expect(formatWireUpdate(samples[3] as PermissionUpdate)).toEqual({
      type: "setMode",
      mode: "acceptEdits",
      destination: "session",
    });
    expect(formatWireUpdate(samples[5] as PermissionUpdate)).toEqual({
      type: "removeDirectories",
      directories: ["/work/data", "/tmp/x"],
      destination: "localSettings",
    });
  });

  test("round-trips every update type through the wire shape", () => {
    for (const sample of samples) {
      expect(parseWireUpdate(formatWireUpdate(sample))).toEqual({ ok: true, value: sample });
    }
  });

  test("does not hand out the lists of the update it formats", () => {
    const update: PermissionUpdate = { type: "addDirectories", directories: ["/srv"], destination: "session" };
    const wire = formatWireUpdate(update);
    (wire["directories"] as string[]).push("/");
    expect(update.directories).toEqual(["/srv"]);
  });
});

describe("validateUpdate: modes", () => {
  test("accepts a mode that is available", () => {
    for (const mode of ["default", "plan", "acceptEdits", "dontAsk", "auto", "bypassPermissions"] as const) {
      const update: PermissionUpdate = { type: "setMode", mode, destination: "session" };
      expect(validateUpdate(update, constraintsOf())).toEqual({ ok: true, value: update });
    }
  });

  test("rejects bypassPermissions disabled by policy, for every origin and destination", () => {
    for (const origin of ORIGINS) {
      for (const destination of ["session", "local", "project", "user"] as const) {
        const update: PermissionUpdate = { type: "setMode", mode: "bypassPermissions", destination };
        const result = validateUpdate(update, constraintsOf({ origin }, { bypassDisabled: true }));
        expect(codeOf(result)).toBe("mode-unavailable");
        if (!result.ok) {
          expect(result.error.update).toEqual(update);
          expect(result.error.message).toContain(origin);
        }
      }
    }
  });

  test("rejects bypassPermissions that is not enabled or would run remotely", () => {
    const update: PermissionUpdate = { type: "setMode", mode: "bypassPermissions", destination: "session" };
    expect(codeOf(validateUpdate(update, constraintsOf({}, { bypassAvailable: false })))).toBe("mode-unavailable");
    expect(codeOf(validateUpdate(update, constraintsOf({}, { forRemoteExecution: true })))).toBe("mode-unavailable");
  });

  test("rejects auto disabled by policy or without the classifier, for every origin", () => {
    const update: PermissionUpdate = { type: "setMode", mode: "auto", destination: "session" };
    for (const origin of ORIGINS) {
      expect(codeOf(validateUpdate(update, constraintsOf({ origin }, { autoDisabled: true })))).toBe("mode-unavailable");
      expect(codeOf(validateUpdate(update, constraintsOf({ origin }, { classifierEnabled: false })))).toBe("mode-unavailable");
    }
  });

  test("rejects a forged internal or unknown mode and normalises the alias", () => {
    expect(codeOf(validateUpdate(forged({ type: "setMode", mode: "bubble", destination: "session" }), constraintsOf()))).toBe(
      "internal-mode",
    );
    for (const mode of ["root", "BypassPermissions", "", 4, null, undefined]) {
      const result = validateUpdate(forged({ type: "setMode", mode, destination: "session" }), constraintsOf());
      expect(codeOf(result)).toBe("invalid");
    }
    const aliased = validateUpdate(forged({ type: "setMode", mode: "manual", destination: "session" }), constraintsOf());
    expect(aliased).toEqual({ ok: true, value: { type: "setMode", mode: "default", destination: "session" } });
  });

  test("does not let a padded name slip past the availability check", () => {
    const update = forged({ type: "setMode", mode: " bypassPermissions ", destination: "session" });
    expect(codeOf(validateUpdate(update, constraintsOf({}, { bypassDisabled: true })))).toBe("mode-unavailable");
  });
});

describe("validateUpdate: rules", () => {
  test("rejects added and replaced allow rules under managed rules only, for every origin", () => {
    for (const origin of ORIGINS) {
      const constraints = constraintsOf({ origin, managedRulesOnly: true });
      expect(codeOf(validateUpdate(rulesUpdate("addRules", "allow", [{ tool: "Bash" }]), constraints))).toBe("managed-only");
      expect(codeOf(validateUpdate(rulesUpdate("replaceRules", "allow", [{ tool: "Bash" }]), constraints))).toBe("managed-only");
      expect(codeOf(validateUpdate(rulesUpdate("replaceRules", "allow", []), constraints))).toBe("managed-only");
    }
  });

  test("accepts deny and ask rules and every removal under managed rules only", () => {
    const constraints = constraintsOf({ managedRulesOnly: true, origin: "operator" });
    expect(codeOf(validateUpdate(rulesUpdate("addRules", "deny", [{ tool: "Bash" }]), constraints))).toBe("ok");
    expect(codeOf(validateUpdate(rulesUpdate("addRules", "ask", [{ tool: "Bash" }]), constraints))).toBe("ok");
    expect(codeOf(validateUpdate(rulesUpdate("replaceRules", "deny", [{ tool: "Bash" }]), constraints))).toBe("ok");
    expect(codeOf(validateUpdate(rulesUpdate("removeRules", "allow", [{ tool: "Bash" }]), constraints))).toBe("ok");
    expect(codeOf(validateUpdate(rulesUpdate("removeRules", "deny", [{ tool: "Bash" }]), constraints))).toBe("ok");
  });

  test("a hook adds restrictions but cannot remove or replace deny and ask rules", () => {
    const hook = constraintsOf({ origin: "hook" });
    for (const behavior of ["deny", "ask"] as const) {
      expect(codeOf(validateUpdate(rulesUpdate("addRules", behavior, [{ tool: "Bash" }]), hook))).toBe("ok");
      expect(codeOf(validateUpdate(rulesUpdate("removeRules", behavior, [{ tool: "Bash" }]), hook))).toBe("not-permitted");
      expect(codeOf(validateUpdate(rulesUpdate("replaceRules", behavior, []), hook))).toBe("not-permitted");
      for (const origin of ["operator", "suggestion"] as const) {
        expect(codeOf(validateUpdate(rulesUpdate("replaceRules", behavior, []), constraintsOf({ origin })))).toBe("ok");
      }
    }
    expect(codeOf(validateUpdate(rulesUpdate("replaceRules", "allow", [{ tool: "Read" }]), hook))).toBe("ok");
    expect(codeOf(validateUpdate(rulesUpdate("removeRules", "allow", [{ tool: "Read" }]), hook))).toBe("ok");
  });

  test("a hook cannot add the file system root as a working directory", () => {
    const hook = constraintsOf({ origin: "hook" });
    for (const root of ["/", "//", "/.", " / ", "/a/.."]) {
      const refused = validateUpdate({ type: "addDirectories", directories: ["/work/data", root], destination: "session" }, hook);
      expect(codeOf(refused)).toBe("not-permitted");
    }
    expect(codeOf(validateUpdate({ type: "addDirectories", directories: ["/work/data"], destination: "session" }, hook))).toBe("ok");
    expect(codeOf(validateUpdate({ type: "removeDirectories", directories: ["/"], destination: "session" }, hook))).toBe("ok");
    expect(codeOf(validateUpdate({ type: "addDirectories", directories: ["/"], destination: "session" }, constraintsOf({ origin: "operator" })))).toBe("ok");
  });

  test("a hook update that drops the deny rules of the operator is refused as a whole and nothing is applied", () => {
    const { targets, calls } = mockTargets();
    const updates: PermissionUpdate[] = [
      rulesUpdate("addRules", "allow", [{ tool: "Bash" }]),
      { type: "replaceRules", rules: [], behavior: "deny", destination: "user" },
      { type: "addDirectories", directories: ["/"], destination: "session" },
    ];
    const applied = applyUpdates(updates, targets, constraintsOf({ origin: "hook" }));
    expect(codeOf(applied)).toBe("not-permitted");
    expect(calls).toEqual([]);
  });

  test("needs at least one rule to add or remove, and lets replaceRules clear a list", () => {
    expect(codeOf(validateUpdate(rulesUpdate("addRules", "deny", []), constraintsOf()))).toBe("invalid");
    expect(codeOf(validateUpdate(rulesUpdate("removeRules", "allow", []), constraintsOf()))).toBe("invalid");
    expect(validateUpdate(rulesUpdate("replaceRules", "allow", []), constraintsOf())).toEqual({
      ok: true,
      value: rulesUpdate("replaceRules", "allow", []),
    });
  });

  test("rejects a tool name that would read as a different rule once written to a settings file", () => {
    const names = ["", " ", "Bash(rm -rf *)", "Bash(", "Bash)", "Bash rm", "Bash\nRead", "Bash\u0000", "Ba sh", "Bash,Read", "Bash\\"];
    for (const tool of names) {
      for (const behavior of ["allow", "deny", "ask"] as const) {
        expect(codeOf(validateUpdate(rulesUpdate("addRules", behavior, [{ tool }]), constraintsOf()))).toBe("invalid");
      }
    }
  });

  test("rejects a wildcard allow rule that is not scoped to one MCP server", () => {
    const names = ["*", "**", "B*", "*ash", "Bash*", "mcp__*", "mcp__*__read", "mcp__srv*", "mcp__srv_*", "mcp____*", "mcp_*__x"];
    for (const tool of names) {
      expect(codeOf(validateUpdate(rulesUpdate("addRules", "allow", [{ tool }]), constraintsOf()))).toBe("invalid");
      expect(codeOf(validateUpdate(rulesUpdate("replaceRules", "allow", [{ tool }]), constraintsOf()))).toBe("invalid");
    }
  });

  test("accepts a wildcard allow rule after a literal MCP server prefix", () => {
    for (const tool of ["mcp__srv__*", "mcp__srv__get_*", "mcp__my_server__*"]) {
      expect(codeOf(validateUpdate(rulesUpdate("addRules", "allow", [{ tool }]), constraintsOf()))).toBe("ok");
    }
  });

  test("accepts a wildcard anywhere in deny and ask rules and in removals", () => {
    for (const tool of ["*", "B*sh", "mcp__*"]) {
      expect(codeOf(validateUpdate(rulesUpdate("addRules", "deny", [{ tool }]), constraintsOf()))).toBe("ok");
      expect(codeOf(validateUpdate(rulesUpdate("addRules", "ask", [{ tool }]), constraintsOf()))).toBe("ok");
      expect(codeOf(validateUpdate(rulesUpdate("removeRules", "allow", [{ tool }]), constraintsOf()))).toBe("ok");
    }
  });

  test("rejects an empty specifier and a specifier on an MCP tool", () => {
    for (const content of ["", " ", "\t\n"]) {
      expect(codeOf(validateUpdate(rulesUpdate("addRules", "deny", [{ tool: "Bash", content }]), constraintsOf()))).toBe("invalid");
    }
    const mcp = rulesUpdate("addRules", "allow", [{ tool: "mcp__srv__read", content: "anything" }]);
    expect(codeOf(validateUpdate(mcp, constraintsOf()))).toBe("invalid");
  });

  test("rejects an allow rule whose specifier is a lone star, which a settings file would store as the whole tool", () => {
    const update = rulesUpdate("addRules", "allow", [{ tool: "Bash", content: "*" }]);
    expect(codeOf(validateUpdate(update, constraintsOf()))).toBe("invalid");
    expect(codeOf(validateUpdate(rulesUpdate("replaceRules", "allow", [{ tool: "Bash", content: "*" }]), constraintsOf()))).toBe(
      "invalid",
    );
  });

  test("normalises a lone star specifier to the whole tool for restrictive rules and removals", () => {
    const deny = validateUpdate(rulesUpdate("addRules", "deny", [{ tool: "Bash", content: "*" }]), constraintsOf());
    expect(deny).toEqual({ ok: true, value: rulesUpdate("addRules", "deny", [{ tool: "Bash" }]) });
    const removal = validateUpdate(rulesUpdate("removeRules", "allow", [{ tool: "mcp__srv", content: "*" }]), constraintsOf());
    expect(removal).toEqual({ ok: true, value: rulesUpdate("removeRules", "allow", [{ tool: "mcp__srv" }]) });
  });

  test("rejects forged rule lists, rules and behaviors", () => {
    const base = { type: "addRules", behavior: "allow", destination: "session" };
    const lists: unknown[] = [undefined, null, "Bash", { 0: { tool: "Bash" } }, [null], ["Bash"], [{ toolName: "Bash" }], [{ tool: 1 }]];
    for (const rules of lists) {
      expect(codeOf(validateUpdate(forged({ ...base, rules }), constraintsOf()))).toBe("invalid");
    }
    expect(codeOf(validateUpdate(forged({ ...base, rules: [{ tool: "Bash", content: 5 }] }), constraintsOf()))).toBe("invalid");
    for (const behavior of ["allowAll", "", undefined, "constructor"]) {
      const update = forged({ type: "addRules", rules: [{ tool: "Bash" }], behavior, destination: "session" });
      expect(codeOf(validateUpdate(update, constraintsOf({ managedRulesOnly: true })))).toBe("invalid");
    }
  });

  test("returns a copy, so a list changed after validation does not change what was validated", () => {
    const rules: RuleValue[] = [{ tool: "Bash", content: "git status" }];
    const update: PermissionUpdate = { type: "addRules", rules, behavior: "allow", destination: "session" };
    const result = validateUpdate(update, constraintsOf());
    rules.push({ tool: "*" });
    (rules[0] as RuleValue).tool = "*";
    expect(result).toEqual({
      ok: true,
      value: { type: "addRules", rules: [{ tool: "Bash", content: "git status" }], behavior: "allow", destination: "session" },
    });
  });

  test("drops members a rule should not have", () => {
    const rule = { tool: "Bash", content: "git status", source: "managed", effect: "allow" } as RuleValue;
    const result = validateUpdate(rulesUpdate("addRules", "deny", [rule]), constraintsOf());
    expect(result).toEqual({ ok: true, value: rulesUpdate("addRules", "deny", [{ tool: "Bash", content: "git status" }]) });
  });
});

describe("validateUpdate: directories and destinations", () => {
  test("accepts directory lists and returns a copy", () => {
    const directories = ["/work/data", "relative/dir"];
    const update: PermissionUpdate = { type: "addDirectories", directories, destination: "local" };
    const result = validateUpdate(update, constraintsOf());
    directories.push("/");
    expect(result).toEqual({
      ok: true,
      value: { type: "addDirectories", directories: ["/work/data", "relative/dir"], destination: "local" },
    });
    expect(codeOf(validateUpdate({ type: "removeDirectories", directories: ["/srv"], destination: "session" }, constraintsOf()))).toBe("ok");
  });

  test("rejects an empty list and empty, blank, null-byte or forged entries", () => {
    const lists: unknown[] = [[], [""], ["  "], ["/srv\u0000/etc"], ["/srv", ""], [7], [null], undefined, "/srv", { 0: "/srv" }];
    for (const directories of lists) {
      for (const type of ["addDirectories", "removeDirectories"]) {
        expect(codeOf(validateUpdate(forged({ type, directories, destination: "session" }), constraintsOf()))).toBe("invalid");
      }
    }
  });

  test("rejects a forged destination that is not writable, whatever the update type", () => {
    const destinations = ["managed", "flag", "cliArg", "policySettings", "flagSettings", "userSettings", "__proto__", "constructor", "", undefined, null, 3];
    for (const destination of destinations) {
      const updates = [
        forged({ type: "addRules", rules: [{ tool: "Bash" }], behavior: "allow", destination }),
        forged({ type: "setMode", mode: "acceptEdits", destination }),
        forged({ type: "addDirectories", directories: ["/srv"], destination }),
      ];
      for (const update of updates) {
        for (const origin of ORIGINS) {
          expect(codeOf(validateUpdate(update, constraintsOf({ origin })))).toBe("read-only");
        }
      }
    }
  });

  test("rejects values that are not updates", () => {
    for (const value of [null, undefined, "setMode", 1, []]) {
      expect(codeOf(validateUpdate(forged(value), constraintsOf()))).toBe("invalid");
    }
    for (const type of ["grantAll", undefined, "__proto__"]) {
      expect(codeOf(validateUpdate(forged({ type, destination: "session" }), constraintsOf()))).toBe("invalid");
    }
  });
});

describe("restrictiveOnly", () => {
  test("keeps added deny and ask rules, removed allow rules and removed directories", () => {
    const kept: PermissionUpdate[] = [
      rulesUpdate("addRules", "deny", [{ tool: "Bash" }]),
      rulesUpdate("addRules", "ask", [{ tool: "Bash" }]),
      rulesUpdate("removeRules", "allow", [{ tool: "Bash" }]),
      { type: "removeDirectories", directories: ["/srv"], destination: "session" },
    ];
    const dropped: PermissionUpdate[] = [
      rulesUpdate("addRules", "allow", [{ tool: "Bash" }]),
      rulesUpdate("replaceRules", "allow", []),
      rulesUpdate("replaceRules", "deny", []),
      rulesUpdate("replaceRules", "ask", [{ tool: "Bash" }]),
      rulesUpdate("removeRules", "deny", [{ tool: "Bash" }]),
      rulesUpdate("removeRules", "ask", [{ tool: "Bash" }]),
      { type: "setMode", mode: "plan", destination: "session" },
      { type: "setMode", mode: "bypassPermissions", destination: "session" },
      { type: "addDirectories", directories: ["/"], destination: "session" },
    ];
    const mixed = [dropped[0], kept[0], dropped[1], kept[1], dropped[4], kept[2], dropped[6], kept[3], ...dropped.slice(7)];
    expect(restrictiveOnly(mixed as PermissionUpdate[])).toEqual(kept);
    expect(restrictiveOnly(dropped)).toEqual([]);
    expect(restrictiveOnly([])).toEqual([]);
  });

  test("drops an added rule whose behavior is forged and entries that are not updates", () => {
    const update = forged({ type: "addRules", rules: [{ tool: "Bash" }], behavior: "allowAll", destination: "session" });
    expect(restrictiveOnly([update])).toEqual([]);
    expect(restrictiveOnly([forged(null), forged("removeDirectories"), forged(undefined)])).toEqual([]);
  });
});

describe("applyUpdates", () => {
  test("applies rule updates in list order through the rule store", () => {
    const { targets, calls } = mockTargets();
    const updates: PermissionUpdate[] = [
      { type: "addRules", rules: [{ tool: "Bash", content: "git *" }], behavior: "allow", destination: "local" },
      { type: "replaceRules", rules: [], behavior: "ask", destination: "user" },
      { type: "removeRules", rules: [{ tool: "Read" }], behavior: "deny", destination: "session" },
    ];
    const result = applyUpdates(updates, targets, constraintsOf({ origin: "operator" }));
    expect(result).toEqual({ ok: true, value: { applied: updates } });
    expect(calls).toEqual(["add:local:allow:Bash(git *)", "replace:user:ask:", "remove:session:deny:Read()"]);
  });

  test("hands the store the normalised rules", () => {
    const { targets, calls } = mockTargets();
    const update = rulesUpdate("addRules", "deny", [{ tool: "Bash", content: "*" }]);
    const result = applyUpdates([update], targets, constraintsOf());
    expect(calls).toEqual(["add:session:deny:Bash()"]);
    expect(result).toEqual({ ok: true, value: { applied: [rulesUpdate("addRules", "deny", [{ tool: "Bash" }])] } });
  });

  test("sets the session mode without touching settings for the session destination", () => {
    const { targets, calls } = mockTargets();
    const result = applyUpdates([{ type: "setMode", mode: "acceptEdits", destination: "session" }], targets, constraintsOf());
    expect(calls).toEqual(["set-mode:acceptEdits"]);
    expect(result.ok && result.value.mode).toBe("acceptEdits");
  });

  test("persists the default mode before changing the session mode and reports the last mode set", () => {
    const { targets, calls } = mockTargets();
    const updates: PermissionUpdate[] = [
      { type: "setMode", mode: "plan", destination: "user" },
      { type: "setMode", mode: "acceptEdits", destination: "project" },
    ];
    const result = applyUpdates(updates, targets, constraintsOf());
    expect(calls).toEqual(["save-mode:user:plan", "set-mode:plan", "save-mode:project:acceptEdits", "set-mode:acceptEdits"]);
    expect(result).toEqual({ ok: true, value: { applied: updates, mode: "acceptEdits" } });
  });

  test("leaves the session mode alone when the default mode cannot be persisted", () => {
    const { targets, calls } = mockTargets({ failPersistence: true });
    const update: PermissionUpdate = { type: "setMode", mode: "acceptEdits", destination: "local" };
    const result = applyUpdates([update], targets, constraintsOf());
    expect(codeOf(result)).toBe("store-failed");
    expect(calls).toEqual([]);
    if (!result.ok) {
      expect(result.error.update).toEqual(update);
      expect(result.error.message).toContain("update 1 of 1");
      expect(result.error.message).toContain("disk is full");
    }
  });

  test("adds session directories without persistence", () => {
    const { targets, calls } = mockTargets();
    const update: PermissionUpdate = { type: "addDirectories", directories: ["/work/a", "/work/b"], destination: "session" };
    expect(codeOf(applyUpdates([update], targets, constraintsOf()))).toBe("ok");
    expect(calls).toEqual(["dir-add:session:/work/a", "dir-add:session:/work/b"]);
  });

  test("persists directories of a settings destination after the directory set accepted them", () => {
    const { targets, calls } = mockTargets();
    const updates: PermissionUpdate[] = [
      { type: "addDirectories", directories: ["/work/a"], destination: "local" },
      { type: "removeDirectories", directories: ["/work/b", "/work/c"], destination: "user" },
    ];
    expect(codeOf(applyUpdates(updates, targets, constraintsOf()))).toBe("ok");
    expect(calls).toEqual([
      "dir-add:local:/work/a",
      "save-dirs:local:add:/work/a",
      "dir-remove:user:/work/b",
      "dir-remove:user:/work/c",
      "save-dirs:user:remove:/work/b,/work/c",
    ]);
  });

  test("stops at a directory the set refuses and persists nothing for that update", () => {
    const { targets, calls } = mockTargets({ failDirectory: "/missing" });
    const update: PermissionUpdate = { type: "addDirectories", directories: ["/work/a", "/missing", "/work/c"], destination: "local" };
    const result = applyUpdates([update], targets, constraintsOf());
    expect(codeOf(result)).toBe("directory-failed");
    expect(calls).toEqual(["dir-add:local:/work/a"]);
    if (!result.ok) expect(result.error.message).toContain("not-found");
    const removal = applyUpdates(
      [{ type: "removeDirectories", directories: ["/missing"], destination: "session" }],
      targets,
      constraintsOf(),
    );
    expect(codeOf(removal)).toBe("directory-failed");
  });

  test("reports a failed directory persistence as a store failure", () => {
    const { targets, calls } = mockTargets({ failPersistence: true });
    const update: PermissionUpdate = { type: "addDirectories", directories: ["/work/a"], destination: "project" };
    expect(codeOf(applyUpdates([update], targets, constraintsOf()))).toBe("store-failed");
    expect(calls).toEqual(["dir-add:project:/work/a"]);
  });

  test("keeps earlier updates applied and names the position when the store fails", () => {
    const { targets, calls } = mockTargets({ failStoreAt: 2 });
    const updates: PermissionUpdate[] = [
      rulesUpdate("addRules", "deny", [{ tool: "Bash" }]),
      rulesUpdate("addRules", "ask", [{ tool: "Read" }]),
      { type: "setMode", mode: "plan", destination: "session" },
    ];
    const result = applyUpdates(updates, targets, constraintsOf());
    expect(codeOf(result)).toBe("store-failed");
    expect(calls).toEqual(["add:session:deny:Bash()"]);
    if (!result.ok) {
      expect(result.error.update).toEqual(updates[1] as PermissionUpdate);
      expect(result.error.message).toContain("update 2 of 3");
      expect(result.error.message).toContain("write-failed");
    }
  });

  test("applies nothing when a later update fails validation", () => {
    const { targets, calls } = mockTargets();
    const updates: PermissionUpdate[] = [
      rulesUpdate("addRules", "deny", [{ tool: "Bash" }]),
      { type: "addDirectories", directories: ["/srv"], destination: "session" },
      { type: "setMode", mode: "bypassPermissions", destination: "session" },
    ];
    const result = applyUpdates(updates, targets, constraintsOf({}, { bypassDisabled: true }));
    expect(codeOf(result)).toBe("mode-unavailable");
    expect(calls).toEqual([]);
  });

  test("applies nothing when a hook hides an allow rule behind a removal under managed rules only", () => {
    const { targets, calls } = mockTargets();
    const updates: PermissionUpdate[] = [
      rulesUpdate("removeRules", "allow", [{ tool: "Bash" }]),
      rulesUpdate("addRules", "allow", [{ tool: "Bash" }]),
    ];
    const result = applyUpdates(updates, targets, constraintsOf({ managedRulesOnly: true }));
    expect(codeOf(result)).toBe("managed-only");
    expect(calls).toEqual([]);
  });

  test("applies nothing when a wire update smuggles a specifier inside the tool name", () => {
    const { targets, calls } = mockTargets();
    const parsed = parseWireUpdates([
      { type: "addRules", rules: [{ toolName: "Bash(rm -rf *)" }], behavior: "allow", destination: "userSettings" },
    ]);
    expect(parsed.ok).toBe(true);
    const result = applyUpdates(parsed.ok ? parsed.value : [], targets, constraintsOf());
    expect(codeOf(result)).toBe("invalid");
    expect(calls).toEqual([]);
  });

  test("accepts an empty list and rejects a value that is not a list", () => {
    const { targets, calls } = mockTargets();
    expect(applyUpdates([], targets, constraintsOf())).toEqual({ ok: true, value: { applied: [] } });
    const forgedList = { length: 1, 0: { type: "setMode", mode: "plan", destination: "session" } };
    expect(codeOf(applyUpdates(forgedList as unknown as PermissionUpdate[], targets, constraintsOf()))).toBe("invalid");
    expect(calls).toEqual([]);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
