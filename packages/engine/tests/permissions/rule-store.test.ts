// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/rule-store.test.ts
// Responsibility:   Moduł rule-store.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { ExternalPermissionMode } from "@danaco-code-cli/engine/permissions/modes.ts";
import { createRuleStore } from "@danaco-code-cli/engine/permissions/rule-store.ts";
import type { RuleStoreInput } from "@danaco-code-cli/engine/permissions/rule-store.ts";
import { nodeFileSystem } from "@danaco-code-cli/engine/permissions/settings-sources.ts";
import type { SettingsLocations } from "@danaco-code-cli/engine/permissions/settings-sources.ts";
import type {
  FileSystemPort,
  FsErrorCode,
  PermissionRule,
  PersistedDestination,
  RuleCodec,
  RuleEffect,
  RuleValue,
  UpdateDestination,
} from "@danaco-code-cli/engine/permissions/types.ts";

const USER = "/users/operator/.danaco/settings.json";
const PROJECT = "/work/repo/.danaco/settings.json";
const LOCAL = "/work/repo/.danaco/settings.local.json";
const MANAGED = "/session/managed-settings.json";
const DROPIN = "/session/managed-settings.d";
const FLAG = "/launch/flag-settings.json";
const LOCATIONS: SettingsLocations = { user: USER, project: PROJECT, local: LOCAL, flag: FLAG, managed: MANAGED, managedDropInDir: DROPIN };
const ROOTS: Record<UpdateDestination, string> = { session: "/work/repo", local: "/work/repo", project: "/work/repo", user: "/home/operator" };

const temporary = mkdtempSync(join(tmpdir(), "danaco-rule-store-"));

afterAll(() => {
  rmSync(temporary, { recursive: true, force: true });
});

/** Zapis testowy reguły: Narzędzie albo Narzędzie(treść); gwiazdka nie może być zezwoleniem. */
const codec: RuleCodec = {
  parse(text, effect) {
    const match = /^([A-Za-z_*][\w*-]*)(?:\((.+)\))?$/.exec(text);
    const tool = match?.[1];
    if (tool === undefined) return err({ code: "malformed", message: "unreadable rule", text });
    if (tool === "*" && effect === "allow") return err({ code: "wildcard-tool", message: "allow needs a tool name", text });
    const content = match?.[2];
    return ok(content === undefined ? { tool } : { tool, content });
  },
  format: (value) => (value.content === undefined ? value.tool : `${value.tool}(${value.content})`),
};

interface MemoryDisk {
  port: FileSystemPort;
  files: Map<string, string>;
  writes: string[];
  failures: Map<string, FsErrorCode>;
  links: Map<string, string>;
}

/** Dysk w pamięci: `links` odwzorowuje ścieżkę na jej ścieżkę rzeczywistą. */
function disk(files: Record<string, unknown> = {}): MemoryDisk {
  const state: MemoryDisk = {
    files: new Map(Object.entries(files).map(([path, value]) => [path, typeof value === "string" ? value : JSON.stringify(value)])),
    writes: [],
    failures: new Map(),
    links: new Map(),
    port: {
      readText: (path) => {
        const code = state.failures.get(`read:${path}`);
        if (code !== undefined) return err({ code, path, message: `${code} on read` });
        const text = state.files.get(path);
        return text === undefined ? err({ code: "not-found", path, message: "missing" }) : ok(text);
      },
      writeText: (path, text) => {
        const code = state.failures.get(`write:${path}`);
        if (code !== undefined) return err({ code, path, message: `${code} on write` });
        state.writes.push(path);
        state.files.set(path, text);
        return ok(undefined);
      },
      listDirectory: (path) => err({ code: "not-found", path, message: "missing" }),
      realPath: (path) => {
        const linked = state.links.get(path);
        if (linked !== undefined) return ok(linked);
        return state.files.has(path) || path === "/" ? ok(path) : err({ code: "not-found", path, message: "missing" });
      },
      entryKind: () => ok("file"),
    },
  };
  return state;
}

function rule(source: PermissionRule["source"], effect: RuleEffect, tool: string, content?: string): PermissionRule {
  return { tool, ...(content === undefined ? {} : { content }), source, effect, root: "/work/repo" };
}

function store(memory: MemoryDisk, extra: Partial<RuleStoreInput> = {}) {
  return createRuleStore({ rules: [], managedRulesOnly: false, locations: LOCATIONS, fs: memory.port, codec, roots: ROOTS, ...extra });
}

function saved(memory: MemoryDisk, path: string): unknown {
  return JSON.parse(memory.files.get(path) ?? "null");
}

function failureCode(result: { ok: true } | { ok: false; error: { code: string } }): string {
  return result.ok ? "ok" : result.error.code;
}

const EVERY_SOURCE: PermissionRule[] = [
  rule("session", "allow", "Glob"),
  rule("session", "deny", "Bash", "sudo *"),
  rule("cliArg", "allow", "Read"),
  rule("cliArg", "ask", "WebFetch"),
  rule("user", "allow", "Bash", "git *"),
  rule("user", "deny", "Bash", "curl *"),
  rule("project", "ask", "Edit"),
  rule("local", "deny", "Write"),
  rule("flag", "deny", "NotebookEdit"),
  rule("managed", "allow", "Edit", "docs/**"),
  rule("managed", "deny", "Bash", "rm *"),
  rule("managed", "ask", "Bash", "git push *"),
];

test("all returns every rule ordered from policy down to the session", () => {
  const rules = store(disk(), { rules: EVERY_SOURCE }).all();
  expect(rules.map((entry) => entry.source)).toEqual([
    "managed",
    "managed",
    "managed",
    "flag",
    "local",
    "project",
    "user",
    "user",
    "cliArg",
    "cliArg",
    "session",
    "session",
  ]);
  expect(rules).toHaveLength(EVERY_SOURCE.length);
});

test("active equals all when rules are not restricted to managed ones", () => {
  const rules = store(disk(), { rules: EVERY_SOURCE });
  expect(rules.active()).toEqual(rules.all());
});

test("with managed rules only, policy rules stay active together with deny and ask rules of flags and the session", () => {
  const active = store(disk(), { rules: EVERY_SOURCE, managedRulesOnly: true }).active();
  expect(active.map((entry) => `${entry.source}:${entry.effect}:${entry.tool}`)).toEqual([
    "managed:allow:Edit",
    "managed:deny:Bash",
    "managed:ask:Bash",
    "cliArg:ask:WebFetch",
    "session:deny:Bash",
  ]);
});

test("the store does not share state with the caller and its rules cannot be rewritten", () => {
  const input = [rule("user", "allow", "Read")];
  const rules = store(disk(), { rules: input });
  input.push(rule("session", "allow", "Bash"));
  const first = rules.all() as PermissionRule[];
  first.pop();
  expect(rules.all()).toHaveLength(1);
  const held = rules.all()[0] as PermissionRule;
  expect(() => {
    held.source = "managed";
  }).toThrow();
  expect(rules.all()[0]?.source).toBe("user");
});

test("a session rule changes memory only", () => {
  const memory = disk();
  const rules = store(memory);
  expect(rules.add("session", "allow", [{ tool: "Bash", content: "git status" }, { tool: "Bash", content: "git status" }])).toEqual({ ok: true, value: undefined });
  expect(rules.add("session", "allow", [{ tool: "Bash", content: "git status" }, { tool: "Read" }]).ok).toBe(true);
  expect(rules.all()).toEqual([
    { tool: "Bash", content: "git status", source: "session", effect: "allow", root: "/work/repo" },
    { tool: "Read", source: "session", effect: "allow", root: "/work/repo" },
  ]);
  expect(memory.writes).toEqual([]);
});

test("adding to a persisted layer creates the file with a permissions block", () => {
  const memory = disk();
  const rules = store(memory);
  expect(rules.add("local", "allow", [{ tool: "Bash", content: "bun test" }]).ok).toBe(true);
  expect(memory.files.get(LOCAL)).toBe('{\n  "permissions": {\n    "allow": [\n      "Bash(bun test)"\n    ]\n  }\n}\n');
  expect(memory.writes).toEqual([LOCAL]);
  expect(rules.all()).toEqual([{ tool: "Bash", content: "bun test", source: "local", effect: "allow", root: "/work/repo" }]);
});

test("each persisted destination writes its own file and uses its own root", () => {
  const memory = disk();
  const rules = store(memory);
  for (const destination of ["user", "project", "local"] as const) expect(rules.add(destination, "deny", [{ tool: "WebFetch" }]).ok).toBe(true);
  expect(memory.writes).toEqual([USER, PROJECT, LOCAL]);
  expect(rules.all().map((entry) => `${entry.source}:${entry.root}`)).toEqual(["local:/work/repo", "project:/work/repo", "user:/home/operator"]);
});

test("adding keeps the other keys of the file and skips a rule that is already there", () => {
  const memory = disk({ [USER]: { model: "x", permissions: { allow: ["Read", "Bash(git *)"], deny: ["WebFetch"], defaultMode: "plan" }, hooks: {} } });
  const rules = store(memory, { rules: [rule("user", "allow", "Read")] });
  expect(rules.add("user", "allow", [{ tool: "Bash", content: "git *" }, { tool: "Glob" }]).ok).toBe(true);
  expect(saved(memory, USER)).toEqual({ model: "x", permissions: { allow: ["Read", "Bash(git *)", "Glob"], deny: ["WebFetch"], defaultMode: "plan" }, hooks: {} });
  expect(rules.all().map((entry) => entry.tool)).toEqual(["Read", "Bash", "Glob"]);
});

test("adding a rule that the file already holds does not rewrite the file", () => {
  const memory = disk({ [USER]: '{"permissions":{"allow":["Read"]}}' });
  const rules = store(memory);
  expect(rules.add("user", "allow", [{ tool: "Read" }]).ok).toBe(true);
  expect(memory.writes).toEqual([]);
  expect(memory.files.get(USER)).toBe('{"permissions":{"allow":["Read"]}}');
  expect(rules.all()).toHaveLength(1);
});

test("replace swaps the rules of one effect in the file and in memory", () => {
  const memory = disk({ [PROJECT]: { permissions: { allow: ["Read", "not a rule(", 7], deny: ["WebFetch"] } } });
  const rules = store(memory, { rules: [rule("project", "allow", "Read"), rule("project", "deny", "WebFetch"), rule("user", "allow", "Read")] });
  expect(rules.replace("project", "allow", [{ tool: "Glob" }, { tool: "Glob" }]).ok).toBe(true);
  expect(saved(memory, PROJECT)).toEqual({ permissions: { allow: ["Glob"], deny: ["WebFetch"] } });
  expect(rules.all().map((entry) => `${entry.source}:${entry.effect}:${entry.tool}`)).toEqual(["project:deny:WebFetch", "project:allow:Glob", "user:allow:Read"]);
});

test("a change keeps the order of the rules it does not touch", () => {
  const rules = store(disk(), { rules: [rule("session", "deny", "Bash"), rule("session", "allow", "Read"), rule("session", "deny", "Write"), rule("session", "ask", "Edit")] });
  expect(rules.remove("session", "deny", [{ tool: "Bash" }]).ok).toBe(true);
  expect(rules.add("session", "allow", [{ tool: "Glob" }]).ok).toBe(true);
  expect(rules.all().map((entry) => `${entry.effect}:${entry.tool}`)).toEqual(["allow:Read", "deny:Write", "ask:Edit", "allow:Glob"]);
});

test("replace with an empty list clears the rules of that effect", () => {
  const memory = disk({ [LOCAL]: { permissions: { allow: ["Read"], ask: ["Bash"] } } });
  const rules = store(memory, { rules: [rule("local", "allow", "Read"), rule("local", "ask", "Bash")] });
  expect(rules.replace("local", "allow", []).ok).toBe(true);
  expect(saved(memory, LOCAL)).toEqual({ permissions: { allow: [], ask: ["Bash"] } });
  expect(rules.all().map((entry) => entry.effect)).toEqual(["ask"]);
});

test("remove deletes the named rules and keeps entries it cannot read", () => {
  const memory = disk({ [USER]: { permissions: { deny: ["Bash(rm *)", "not a rule(", 7, "WebFetch"] } } });
  const rules = store(memory, { rules: [rule("user", "deny", "Bash", "rm *"), rule("user", "deny", "WebFetch"), rule("user", "allow", "WebFetch")] });
  expect(rules.remove("user", "deny", [{ tool: "WebFetch" }, { tool: "Glob" }]).ok).toBe(true);
  expect(saved(memory, USER)).toEqual({ permissions: { deny: ["Bash(rm *)", "not a rule(", 7] } });
  expect(rules.all().map((entry) => `${entry.effect}:${entry.tool}`)).toEqual(["deny:Bash", "allow:WebFetch"]);
});

test("remove of a rule that is nowhere is a success without a write", () => {
  const memory = disk({ [USER]: '{"permissions":{"deny":["Bash"]}}' });
  const rules = store(memory, { rules: [rule("user", "deny", "Bash")] });
  expect(rules.remove("user", "deny", [{ tool: "Read" }]).ok).toBe(true);
  expect(rules.remove("user", "allow", [{ tool: "Bash" }]).ok).toBe(true);
  expect(memory.writes).toEqual([]);
  expect(rules.all()).toHaveLength(1);
});

test("session removal and replacement touch only session rules of that effect", () => {
  const rules = store(disk(), { rules: [rule("session", "allow", "Read"), rule("session", "deny", "Read"), rule("user", "allow", "Read")] });
  expect(rules.remove("session", "allow", [{ tool: "Read" }]).ok).toBe(true);
  expect(rules.all().map((entry) => `${entry.source}:${entry.effect}`)).toEqual(["user:allow", "session:deny"]);
  expect(rules.replace("session", "deny", [{ tool: "Bash" }]).ok).toBe(true);
  expect(rules.all().map((entry) => `${entry.source}:${entry.effect}:${entry.tool}`)).toEqual(["user:allow:Read", "session:deny:Bash"]);
});

test("policy, flag and command line sources are read-only even when the type is bypassed", () => {
  const memory = disk();
  const rules = store(memory, { rules: [rule("managed", "deny", "Bash")] });
  for (const destination of ["managed", "flag", "cliArg", "__proto__", "constructor", "", "LOCAL"]) {
    const target = destination as UpdateDestination;
    expect(failureCode(rules.add(target, "allow", [{ tool: "Bash" }]))).toBe("read-only");
    expect(failureCode(rules.replace(target, "deny", []))).toBe("read-only");
    expect(failureCode(rules.remove(target, "deny", [{ tool: "Bash" }]))).toBe("read-only");
  }
  expect(memory.writes).toEqual([]);
  expect(rules.all()).toEqual([{ tool: "Bash", source: "managed", effect: "deny", root: "/work/repo" }]);
});

test("an unknown effect is rejected before anything is written", () => {
  const memory = disk();
  const rules = store(memory);
  for (const effect of ["__proto__", "constructor", "defaultMode", "ALLOW", ""]) {
    expect(failureCode(rules.add("local", effect as RuleEffect, [{ tool: "Bash" }]))).toBe("invalid-rule");
  }
  expect(memory.writes).toEqual([]);
});

test("a rule that would not survive being written and read back is rejected", () => {
  const memory = disk();
  const rules = store(memory);
  const hostile: unknown[] = [
    { tool: "" },
    { tool: "Bash(rm *)" },
    { tool: "Bash", content: "" },
    { tool: "Bash\nRead" },
    { tool: 5 },
    { content: "git *" },
    null,
    "Bash",
  ];
  for (const value of hostile) {
    expect(failureCode(rules.add("session", "deny", [value as RuleValue]))).toBe("invalid-rule");
    expect(failureCode(rules.add("local", "deny", [{ tool: "Read" }, value as RuleValue]))).toBe("invalid-rule");
  }
  expect(failureCode(rules.add("session", "allow", [{ tool: "*" }]))).toBe("invalid-rule");
  expect(rules.add("session", "deny", [{ tool: "*" }]).ok).toBe(true);
  expect(failureCode(rules.add("session", "allow", "Bash" as unknown as RuleValue[]))).toBe("invalid-rule");
  expect(memory.writes).toEqual([]);
  expect(rules.all()).toHaveLength(1);
});

test("extra fields on a rule value cannot give it another source or effect", () => {
  const rules = store(disk(), { managedRulesOnly: true });
  const smuggled = { tool: "Bash", content: "git *", source: "managed", effect: "deny", root: "/" } as RuleValue;
  expect(rules.add("session", "allow", [smuggled]).ok).toBe(true);
  expect(rules.all()).toEqual([{ tool: "Bash", content: "git *", source: "session", effect: "allow", root: "/work/repo" }]);
  expect(rules.active()).toEqual([]);
});

test("with managed rules only, a session allow rule stays inactive and a session deny rule is active", () => {
  const memory = disk();
  const rules = store(memory, { rules: [rule("managed", "allow", "Read")], managedRulesOnly: true });
  expect(rules.add("session", "allow", [{ tool: "Bash" }]).ok).toBe(true);
  expect(rules.add("user", "allow", [{ tool: "Bash" }]).ok).toBe(true);
  expect(rules.add("user", "deny", [{ tool: "Write" }]).ok).toBe(true);
  expect(rules.add("session", "deny", [{ tool: "WebFetch" }]).ok).toBe(true);
  expect(rules.active().map((entry) => `${entry.source}:${entry.effect}:${entry.tool}`)).toEqual(["managed:allow:Read", "session:deny:WebFetch"]);
  expect(rules.all()).toHaveLength(5);
});

test("a codec that throws gives an invalid-rule error and never an exception", () => {
  const throwing: RuleCodec = {
    parse: () => {
      throw new Error("codec exploded");
    },
    format: () => {
      throw new Error("codec exploded");
    },
  };
  const memory = disk({ [USER]: { permissions: { deny: ["Bash"] } } });
  const rules = store(memory, { codec: throwing });
  expect(failureCode(rules.add("user", "deny", [{ tool: "Read" }]))).toBe("invalid-rule");
  const formatOnly: RuleCodec = { parse: throwing.parse, format: codec.format };
  expect(failureCode(store(memory, { codec: formatOnly }).remove("user", "deny", [{ tool: "Bash" }]))).toBe("invalid-rule");
  expect(memory.writes).toEqual([]);
});

test("file entries that make the codec throw are kept untouched", () => {
  let calls = 0;
  const fragile: RuleCodec = {
    parse: (text, effect) => {
      calls += 1;
      if (text === "Fragile") throw new Error("codec exploded");
      return codec.parse(text, effect);
    },
    format: codec.format,
  };
  const memory = disk({ [USER]: { permissions: { deny: ["Fragile", "Bash"] } } });
  expect(store(memory, { codec: fragile }).remove("user", "deny", [{ tool: "Bash" }]).ok).toBe(true);
  expect(saved(memory, USER)).toEqual({ permissions: { deny: ["Fragile"] } });
  expect(calls).toBeGreaterThan(1);
});

test("a failed write leaves memory unchanged", () => {
  const memory = disk({ [USER]: { permissions: { allow: ["Read"] } } });
  memory.failures.set(`write:${USER}`, "not-permitted");
  const rules = store(memory, { rules: [rule("user", "allow", "Read")] });
  const before = rules.all();
  for (const result of [rules.add("user", "allow", [{ tool: "Bash" }]), rules.replace("user", "allow", []), rules.remove("user", "allow", [{ tool: "Read" }])]) {
    expect(failureCode(result)).toBe("write-failed");
  }
  expect(rules.all()).toEqual(before);
  expect(saved(memory, USER)).toEqual({ permissions: { allow: ["Read"] } });
});

test("a port that throws on write gives a write-failed error", () => {
  const memory = disk();
  const port: FileSystemPort = {
    ...memory.port,
    writeText: () => {
      throw new Error("disk exploded");
    },
  };
  const rules = store(memory, { fs: port });
  const result = rules.add("local", "deny", [{ tool: "Bash" }]);
  expect(failureCode(result)).toBe("write-failed");
  expect(result.ok ? "" : result.error.message).toContain("disk exploded");
  expect(rules.all()).toEqual([]);
});

test("an existing file that is not a JSON object is never overwritten", () => {
  const contents = ["{ broken", "[1,2]", '"text"', "null", "42", '{"permissions":[]}', '{"permissions":"x"}', '{"permissions":{"allow":"Bash"}}', '{"permissions":{"allow":{}}}'];
  for (const content of contents) {
    const memory = disk({ [LOCAL]: content });
    const rules = store(memory);
    expect(failureCode(rules.add("local", "allow", [{ tool: "Read" }]))).toBe("write-failed");
    expect(failureCode(rules.replace("local", "allow", []))).toBe("write-failed");
    expect(memory.files.get(LOCAL)).toBe(content);
    expect(memory.writes).toEqual([]);
    expect(rules.all()).toEqual([]);
  }
});

test("a file that cannot be read is not replaced by a fresh one", () => {
  for (const code of ["not-permitted", "io"] as const) {
    const memory = disk({ [USER]: { permissions: { deny: ["Bash"] } } });
    memory.failures.set(`read:${USER}`, code);
    expect(failureCode(store(memory).add("user", "allow", [{ tool: "Read" }]))).toBe("write-failed");
    expect(memory.writes).toEqual([]);
  }
});

test("an empty file and a file with a byte order mark are treated as settings", () => {
  const blank = disk({ [LOCAL]: "  \n" });
  expect(store(blank).add("local", "ask", [{ tool: "Bash" }]).ok).toBe(true);
  expect(saved(blank, LOCAL)).toEqual({ permissions: { ask: ["Bash"] } });
  const marked = disk({ [LOCAL]: `${String.fromCharCode(0xfeff)}{"model":"x"}` });
  expect(store(marked).add("local", "ask", [{ tool: "Bash" }]).ok).toBe(true);
  expect(saved(marked, LOCAL)).toEqual({ model: "x", permissions: { ask: ["Bash"] } });
});

test("a destination whose path is the policy file or the flag file is read-only", () => {
  for (const [destination, path] of [["user", MANAGED], ["project", FLAG], ["local", `${DROPIN}/50-extra.json`], ["local", `${DROPIN}/deep/x.json`]] as const) {
    const memory = disk({ [MANAGED]: { permissions: { deny: ["Bash"] } }, [FLAG]: {} });
    const rules = store(memory, { locations: { ...LOCATIONS, [destination]: path } });
    expect(failureCode(rules.add(destination, "allow", [{ tool: "Bash" }]))).toBe("read-only");
    expect(failureCode(rules.saveDefaultMode(destination, "plan"))).toBe("read-only");
    expect(failureCode(rules.saveDirectories(destination, ["/srv"], "add"))).toBe("read-only");
    expect(memory.writes).toEqual([]);
    expect(rules.all()).toEqual([]);
  }
});

test("a destination that resolves through links to the policy file is read-only", () => {
  const memory = disk({ [MANAGED]: { permissions: { deny: ["Bash"] } }, [LOCAL]: {} });
  memory.links.set(LOCAL, MANAGED);
  const rules = store(memory);
  expect(failureCode(rules.add("local", "allow", [{ tool: "Bash" }]))).toBe("read-only");
  expect(failureCode(rules.remove("local", "deny", [{ tool: "Bash" }]))).toBe("read-only");
  expect(saved(memory, MANAGED)).toEqual({ permissions: { deny: ["Bash"] } });
  expect(memory.writes).toEqual([]);
});

test("a settings directory linked into the policy directory is read-only before the file exists", () => {
  const memory = disk({ [MANAGED]: {} });
  memory.links.set("/work/repo/.danaco", DROPIN);
  memory.links.set(DROPIN, DROPIN);
  const rules = store(memory);
  expect(failureCode(rules.add("project", "allow", [{ tool: "Bash" }]))).toBe("read-only");
  expect(failureCode(rules.add("local", "allow", [{ tool: "Bash" }]))).toBe("read-only");
  expect(rules.add("user", "allow", [{ tool: "Read" }]).ok).toBe(true);
  expect(memory.writes).toEqual([USER]);
});

test("a settings directory linked onto the flag file location is read-only", () => {
  const memory = disk({ [FLAG]: {} });
  memory.links.set("/work/repo/.danaco", "/launch");
  const rules = store(memory, { locations: { ...LOCATIONS, flag: "/launch/settings.json" } });
  memory.files.set("/launch/settings.json", "{}");
  expect(failureCode(rules.add("project", "allow", [{ tool: "Bash" }]))).toBe("read-only");
  expect(failureCode(rules.add("local", "allow", [{ tool: "Bash" }]))).toBe("write-failed");
  expect(memory.writes).toEqual([]);
});

test("a project or local settings file that is a link is neither copied nor replaced", () => {
  const secret = "/users/operator/secret.json";
  const memory = disk({ [secret]: { token: "s3cret" }, [LOCAL]: { token: "s3cret" }, [PROJECT]: { name: "pkg" } });
  memory.links.set(LOCAL, secret);
  memory.links.set(PROJECT, "/work/repo/package.json");
  const rules = store(memory);
  for (const destination of ["local", "project"] as const) {
    expect(failureCode(rules.add(destination, "allow", [{ tool: "Bash" }]))).toBe("write-failed");
    expect(failureCode(rules.replace(destination, "deny", []))).toBe("write-failed");
    expect(failureCode(rules.saveDefaultMode(destination, "plan"))).toBe("write-failed");
    expect(failureCode(rules.saveDirectories(destination, ["/srv"], "add"))).toBe("write-failed");
  }
  expect(memory.writes).toEqual([]);
  expect(saved(memory, LOCAL)).toEqual({ token: "s3cret" });
  expect(rules.all()).toEqual([]);
});

test("a project settings directory that is a link sends no write outside the project", () => {
  const memory = disk({ "/users/operator/.other-agent/settings.json": { permissions: { allow: [] } } });
  memory.links.set("/work/repo/.danaco", "/users/operator/.other-agent");
  const rules = store(memory);
  expect(failureCode(rules.add("project", "allow", [{ tool: "Bash" }]))).toBe("write-failed");
  expect(failureCode(rules.add("local", "allow", [{ tool: "Bash" }]))).toBe("write-failed");
  expect(memory.writes).toEqual([]);
  expect(rules.all()).toEqual([]);
});

test("the user settings directory may be a link kept by the operator", () => {
  const memory = disk();
  memory.links.set("/users/operator/.danaco", "/users/operator/dotfiles/danaco");
  const rules = store(memory);
  expect(rules.add("user", "deny", [{ tool: "WebFetch" }]).ok).toBe(true);
  expect(memory.writes).toEqual([USER]);
});

test("a project or local file outside its root is refused, also when the root is missing", () => {
  const memory = disk();
  const roots = [{ ...ROOTS, local: "/elsewhere", project: "/work/repo/.danaco/settings.json" }, { session: "/work/repo", user: "/home/operator" }, { ...ROOTS, local: "/work/repo/.danaco/sub", project: "/work/repository" }];
  for (const entry of roots) {
    const rules = store(memory, { roots: entry as Record<UpdateDestination, string> });
    expect(failureCode(rules.add("local", "allow", [{ tool: "Bash" }]))).toBe("write-failed");
    expect(failureCode(rules.add("project", "allow", [{ tool: "Bash" }]))).toBe("write-failed");
    expect(rules.all()).toEqual([]);
  }
  expect(memory.writes).toEqual([]);
});

test("when no path can be resolved the protection compares the paths as written", () => {
  const memory = disk();
  const port: FileSystemPort = { ...memory.port, realPath: (path) => err({ code: "io", path, message: "cannot resolve" }) };
  const blocked = store(memory, { fs: port, locations: { ...LOCATIONS, user: MANAGED } });
  expect(failureCode(blocked.add("user", "allow", [{ tool: "Bash" }]))).toBe("read-only");
  const open = store(memory, { fs: port });
  expect(open.add("user", "allow", [{ tool: "Read" }]).ok).toBe(true);
  expect(memory.writes).toEqual([USER]);
});

test("a relative settings path is refused", () => {
  const memory = disk();
  const rules = store(memory, { locations: { ...LOCATIONS, user: ".danaco/settings.json" } });
  expect(failureCode(rules.add("user", "allow", [{ tool: "Read" }]))).toBe("write-failed");
  expect(memory.writes).toEqual([]);
});

test("without a policy layer the persisted layers are writable", () => {
  const memory = disk();
  const rules = store(memory, { locations: { user: USER, project: PROJECT, local: LOCAL } });
  expect(rules.add("project", "deny", [{ tool: "Bash", content: "rm *" }]).ok).toBe(true);
  expect(saved(memory, PROJECT)).toEqual({ permissions: { deny: ["Bash(rm *)"] } });
});

test("saveDefaultMode writes the mode and keeps the rest of the file", () => {
  const memory = disk({ [USER]: { permissions: { allow: ["Read"], defaultMode: "default" }, model: "x" } });
  const rules = store(memory);
  expect(rules.saveDefaultMode("user", "plan")).toEqual({ ok: true, value: undefined });
  expect(saved(memory, USER)).toEqual({ permissions: { allow: ["Read"], defaultMode: "plan" }, model: "x" });
  expect(rules.saveDefaultMode("user", "plan").ok).toBe(true);
  expect(memory.writes).toEqual([USER]);
  expect(rules.saveDefaultMode("local", "acceptEdits").ok).toBe(true);
  expect(saved(memory, LOCAL)).toEqual({ permissions: { defaultMode: "acceptEdits" } });
});

test("saveDefaultMode refuses the internal mode, aliases, unknown names and the session", () => {
  const memory = disk();
  const rules = store(memory);
  for (const value of ["bubble", "manual", "root", "", "constructor", 3, null]) {
    expect(failureCode(rules.saveDefaultMode("user", value as ExternalPermissionMode))).toBe("invalid-rule");
  }
  for (const destination of ["session", "managed", "flag", "cliArg", "__proto__"]) {
    expect(failureCode(rules.saveDefaultMode(destination as PersistedDestination, "plan"))).toBe("read-only");
  }
  expect(memory.writes).toEqual([]);
});

test("saveDirectories adds missing directories and removes named ones", () => {
  const memory = disk({ [PROJECT]: { permissions: { additionalDirectories: ["/work/a", 7], deny: ["Bash"] } } });
  const rules = store(memory);
  expect(rules.saveDirectories("project", ["/work/a", "/work/b", "/work/b"], "add").ok).toBe(true);
  expect(saved(memory, PROJECT)).toEqual({ permissions: { additionalDirectories: ["/work/a", 7, "/work/b"], deny: ["Bash"] } });
  expect(rules.saveDirectories("project", ["/work/a", "/work/zzz"], "remove").ok).toBe(true);
  expect(saved(memory, PROJECT)).toEqual({ permissions: { additionalDirectories: [7, "/work/b"], deny: ["Bash"] } });
  expect(rules.saveDirectories("project", ["/work/b"], "add").ok).toBe(true);
  expect(rules.saveDirectories("project", ["/work/none"], "remove").ok).toBe(true);
  expect(memory.writes).toEqual([PROJECT, PROJECT]);
});

test("saveDirectories validates the list, the destination and the existing value", () => {
  const memory = disk({ [USER]: { permissions: { additionalDirectories: "/work/a" } } });
  const rules = store(memory);
  for (const list of [[""], ["  "], ["/work/a", 5], "/work/a", null]) {
    expect(failureCode(rules.saveDirectories("local", list as string[], "add"))).toBe("invalid-rule");
  }
  expect(failureCode(rules.saveDirectories("session" as PersistedDestination, ["/work/a"], "add"))).toBe("read-only");
  expect(failureCode(rules.saveDirectories("user", ["/work/b"], "add"))).toBe("write-failed");
  expect(memory.writes).toEqual([]);
});

test("the store persists through the disk port with an atomic write", () => {
  const home = join(temporary, "home");
  const project = join(temporary, "project");
  const locations: SettingsLocations = {
    user: join(home, ".danaco", "settings.json"),
    project: join(project, ".danaco", "settings.json"),
    local: join(project, ".danaco", "settings.local.json"),
    managed: join(temporary, "session", "managed-settings.json"),
    managedDropInDir: join(temporary, "session", "managed-settings.d"),
  };
  const rules = createRuleStore({ rules: [], managedRulesOnly: false, locations, fs: nodeFileSystem, codec, roots: { session: project, local: project, project, user: home } });
  expect(rules.add("local", "allow", [{ tool: "Bash", content: "bun test" }])).toEqual({ ok: true, value: undefined });
  expect(rules.add("local", "deny", [{ tool: "WebFetch" }]).ok).toBe(true);
  expect(rules.saveDefaultMode("local", "acceptEdits").ok).toBe(true);
  expect(JSON.parse(readFileSync(locations.local, "utf8"))).toEqual({ permissions: { allow: ["Bash(bun test)"], deny: ["WebFetch"], defaultMode: "acceptEdits" } });
  expect(readFileSync(locations.local, "utf8").endsWith("}\n")).toBe(true);
  expect(rules.all().map((entry) => `${entry.source}:${entry.effect}:${entry.root}`)).toEqual([`local:allow:${project}`, `local:deny:${project}`]);
});

test("on disk a linked local settings file leaves the link target unread and unchanged", () => {
  const project = join(temporary, "hostile");
  const secret = join(temporary, "secret.json");
  const local = join(project, ".danaco", "settings.local.json");
  mkdirSync(join(project, ".danaco"), { recursive: true });
  writeFileSync(secret, '{"token":"s3cret"}');
  symlinkSync(secret, local);
  const locations: SettingsLocations = { user: join(temporary, "home", ".danaco", "settings.json"), project: join(project, ".danaco", "settings.json"), local };
  const rules = createRuleStore({ rules: [], managedRulesOnly: false, locations, fs: nodeFileSystem, codec, roots: { session: project, local: project, project, user: join(temporary, "home") } });
  expect(failureCode(rules.add("local", "allow", [{ tool: "Bash" }]))).toBe("write-failed");
  expect(readFileSync(secret, "utf8")).toBe('{"token":"s3cret"}');
  expect(nodeFileSystem.entryKind(local)).toEqual({ ok: true, value: "other" });
  expect(rules.add("project", "deny", [{ tool: "WebFetch" }]).ok).toBe(true);
  expect(JSON.parse(readFileSync(locations.project, "utf8"))).toEqual({ permissions: { deny: ["WebFetch"] } });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
