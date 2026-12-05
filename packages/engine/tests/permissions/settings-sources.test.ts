// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/settings-sources.test.ts
// Responsibility:   Moduł settings-sources.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MANAGED_SOURCE_VARIABLE,
  guarded,
  layerRoot,
  managedPointer,
  nodeFileSystem,
  settingsLocations,
} from "@danaco-code-cli/engine/permissions/settings-sources.ts";
import type { SourceInput } from "@danaco-code-cli/engine/permissions/settings-sources.ts";

const root = mkdtempSync(join(tmpdir(), "danaco-permission-sources-"));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function source(env: Record<string, string> = {}, extra: Partial<SourceInput> = {}): SourceInput {
  return { env: { DANACO_CODE_CLI_CODE_CONFIG_DIR: "/users/operator/.danaco", ...env }, cwd: "/work/repo", home: "/home/operator", ...extra };
}

test("the default locations follow the home directory and the working directory", () => {
  expect(settingsLocations(source())).toEqual({
    user: "/users/operator/.danaco/settings.json",
    project: "/work/repo/.danaco/settings.json",
    local: "/work/repo/.danaco/settings.local.json",
  });
});

test("the project root replaces the working directory for the project and local files", () => {
  const locations = settingsLocations(source({}, { projectRoot: "/work" }));
  expect(locations.project).toBe("/work/.danaco/settings.json");
  expect(locations.local).toBe("/work/.danaco/settings.local.json");
  expect(locations.user).toBe("/users/operator/.danaco/settings.json");
});

test("the directory and file names come from the PERMISSION group", () => {
  const locations = settingsLocations(
    source({
      DANACO_CODE_CLI_PERMISSION_SETTINGS_DIR_NAME: ".config-x",
      DANACO_CODE_CLI_PERMISSION_SETTINGS_FILE: "perm.json",
      DANACO_CODE_CLI_PERMISSION_LOCAL_SETTINGS_FILE: "perm.local.json",
    }),
  );
  expect(locations).toEqual({
    user: "/users/operator/.danaco/perm.json",
    project: "/work/repo/.config-x/perm.json",
    local: "/work/repo/.config-x/perm.local.json",
  });
});

test("the RULES_PATH key names the flag layer file and a relative value is resolved against the working directory", () => {
  expect(settingsLocations(source({ DANACO_CODE_CLI_PERMISSION_RULES_PATH: "/etc/product/flag.json" })).flag).toBe("/etc/product/flag.json");
  expect(settingsLocations(source({ DANACO_CODE_CLI_PERMISSION_RULES_PATH: "conf/flag.json" })).flag).toBe("/work/repo/conf/flag.json");
  expect(settingsLocations(source({ DANACO_CODE_CLI_PERMISSION_RULES_PATH: "" })).flag).toBeUndefined();
});

test("the managed file comes from the group key and otherwise from the launcher variable", () => {
  const fromKey = settingsLocations(
    source({ DANACO_CODE_CLI_PERMISSION_MANAGED_SETTINGS_PATH: "/etc/product/managed.json", [MANAGED_SOURCE_VARIABLE]: "/session/managed-settings.json" }),
  );
  expect(fromKey.managed).toBe("/etc/product/managed.json");
  expect(fromKey.managedDropInDir).toBe("/etc/product/managed-settings.d");
  const fromLauncher = settingsLocations(source({ [MANAGED_SOURCE_VARIABLE]: " /session/managed-settings.json " }));
  expect(fromLauncher.managed).toBe("/session/managed-settings.json");
  expect(fromLauncher.managedDropInDir).toBe("/session/managed-settings.d");
});

test("the drop-in directory name is configurable and sits beside the managed file", () => {
  const locations = settingsLocations(
    source({ [MANAGED_SOURCE_VARIABLE]: "/session/a/../managed-settings.json", DANACO_CODE_CLI_PERMISSION_MANAGED_DROPIN_DIR_NAME: "policy.d" }),
  );
  expect(locations.managed).toBe("/session/managed-settings.json");
  expect(locations.managedDropInDir).toBe("/session/policy.d");
});

test("without a pointer there is no managed layer", () => {
  for (const env of [{}, { [MANAGED_SOURCE_VARIABLE]: "" }, { [MANAGED_SOURCE_VARIABLE]: "   " }]) {
    const locations = settingsLocations(source(env));
    expect(locations.managed).toBeUndefined();
    expect(locations.managedDropInDir).toBeUndefined();
    expect(managedPointer(env)).toBeUndefined();
  }
});

test("a relative managed pointer gives no location, so the working directory cannot supply a policy file", () => {
  for (const env of [{ [MANAGED_SOURCE_VARIABLE]: "managed-settings.json" }, { DANACO_CODE_CLI_PERMISSION_MANAGED_SETTINGS_PATH: "./managed.json" }]) {
    const locations = settingsLocations(source(env));
    expect(locations.managed).toBeUndefined();
    expect(locations.managedDropInDir).toBeUndefined();
    expect(managedPointer(env)).toBeDefined();
  }
});

test("layerRoot gives the root of every rule source", () => {
  const input = source({ [MANAGED_SOURCE_VARIABLE]: "/session/managed-settings.json" }, { projectRoot: "/work" });
  const locations = settingsLocations(input);
  expect(layerRoot("user", input, locations)).toBe("/home/operator");
  expect(layerRoot("project", input, locations)).toBe("/work");
  expect(layerRoot("local", input, locations)).toBe("/work");
  expect(layerRoot("flag", input, locations)).toBe("/work/repo");
  expect(layerRoot("managed", input, locations)).toBe("/session");
  expect(layerRoot("cliArg", input, locations)).toBe("/work/repo");
  expect(layerRoot("session", input, locations)).toBe("/work/repo");
});

test("layerRoot falls back to the working directory without a project root or a managed file", () => {
  const input = source();
  const locations = settingsLocations(input);
  expect(layerRoot("project", input, locations)).toBe("/work/repo");
  expect(layerRoot("managed", input, locations)).toBe("/work/repo");
});

test("guarded turns a throwing port into an io error and passes results through", () => {
  const thrown = guarded<string>("/x", () => {
    throw new Error("port exploded");
  });
  expect(thrown).toEqual({ ok: false, error: { code: "io", path: "/x", message: "port exploded" } });
  const text = guarded<string>("/x", () => {
    throw "plain text";
  });
  expect(text.ok ? "" : text.error.message).toBe("plain text");
  expect(guarded("/x", () => nodeFileSystem.readText(join(root, "absent.json"))).ok).toBe(false);
  expect(guarded("/x", () => ({ ok: true as const, value: 5 }))).toEqual({ ok: true, value: 5 });
});

test("readText returns the content of a regular file", () => {
  const path = join(root, "plain.json");
  writeFileSync(path, '{"permissions":{}}');
  expect(nodeFileSystem.readText(path)).toEqual({ ok: true, value: '{"permissions":{}}' });
});

test("readText reports a missing file and a missing parent as not-found", () => {
  const missing = nodeFileSystem.readText(join(root, "absent.json"));
  expect(missing.ok ? "" : missing.error.code).toBe("not-found");
  expect(missing.ok ? "" : missing.error.path).toBe(join(root, "absent.json"));
  const file = join(root, "a-file");
  writeFileSync(file, "x");
  const underFile = nodeFileSystem.readText(join(file, "settings.json"));
  expect(underFile.ok ? "" : underFile.error.code).toBe("not-found");
});

test("readText refuses a directory and a device instead of blocking or reading without end", () => {
  const directory = nodeFileSystem.readText(root);
  expect(directory.ok ? "" : directory.error.code).toBe("io");
  const device = nodeFileSystem.readText("/dev/null");
  expect(device.ok ? "" : device.error.code).toBe("io");
  expect(device.ok ? "" : device.error.message).toContain("not a regular file");
});

test("readText reports an unreadable file as not-permitted", () => {
  const path = join(root, "locked.json");
  writeFileSync(path, "{}");
  chmodSync(path, 0o000);
  const result = nodeFileSystem.readText(path);
  chmodSync(path, 0o600);
  if (result.ok) expect(process.getuid?.()).toBe(0);
  else expect(result.error.code).toBe("not-permitted");
});

test("writeText creates missing parent directories and leaves no temporary file", () => {
  const directory = join(root, "nested", "deeper");
  const path = join(directory, "settings.json");
  expect(nodeFileSystem.writeText(path, "first\n")).toEqual({ ok: true, value: undefined });
  expect(nodeFileSystem.writeText(path, "second\n").ok).toBe(true);
  expect(readFileSync(path, "utf8")).toBe("second\n");
  expect(readdirSync(directory)).toEqual(["settings.json"]);
});

test("writeText keeps the access mode of the file it replaces", () => {
  const path = join(root, "private.json");
  writeFileSync(path, "{}", { mode: 0o600 });
  chmodSync(path, 0o600);
  expect(nodeFileSystem.writeText(path, '{"a":1}\n').ok).toBe(true);
  expect(statSync(path).mode & 0o777).toBe(0o600);
});

test("writeText replaces a symbolic link with a file and does not write through it", () => {
  const target = join(root, "link-target.json");
  const link = join(root, "link.json");
  writeFileSync(target, "target");
  symlinkSync(target, link);
  expect(nodeFileSystem.writeText(link, "replaced").ok).toBe(true);
  expect(readFileSync(target, "utf8")).toBe("target");
  expect(readFileSync(link, "utf8")).toBe("replaced");
  expect(nodeFileSystem.entryKind(link)).toEqual({ ok: true, value: "file" });
});

test("writeText reports a failure when the parent cannot be a directory", () => {
  const file = join(root, "blocker");
  writeFileSync(file, "x");
  const result = nodeFileSystem.writeText(join(file, "child", "settings.json"), "{}");
  expect(result.ok).toBe(false);
});

test("listDirectory returns entry names and reports a missing directory as not-found", () => {
  const directory = join(root, "listing");
  mkdirSync(directory);
  writeFileSync(join(directory, "b.json"), "{}");
  writeFileSync(join(directory, "a.json"), "{}");
  const listed = nodeFileSystem.listDirectory(directory);
  expect(listed.ok ? [...listed.value].sort() : []).toEqual(["a.json", "b.json"]);
  const missing = nodeFileSystem.listDirectory(join(root, "no-such-directory"));
  expect(missing.ok ? "" : missing.error.code).toBe("not-found");
  const notDirectory = nodeFileSystem.listDirectory(join(directory, "a.json"));
  expect(notDirectory.ok ? "" : notDirectory.error.code).toBe("not-found");
});

test("realPath resolves links and reports a missing path", () => {
  const target = join(root, "real-target");
  const link = join(root, "real-link");
  mkdirSync(target);
  symlinkSync(target, link);
  const resolved = nodeFileSystem.realPath(join(link, "."));
  const direct = nodeFileSystem.realPath(target);
  expect(resolved.ok && direct.ok ? resolved.value : "a").toBe(direct.ok ? direct.value : "b");
  const missing = nodeFileSystem.realPath(join(root, "ghost"));
  expect(missing.ok ? "" : missing.error.code).toBe("not-found");
});

test("entryKind does not follow the final link", () => {
  const file = join(root, "kind-file");
  const directory = join(root, "kind-directory");
  const link = join(root, "kind-link");
  writeFileSync(file, "x");
  mkdirSync(directory);
  symlinkSync(directory, link);
  expect(nodeFileSystem.entryKind(file)).toEqual({ ok: true, value: "file" });
  expect(nodeFileSystem.entryKind(directory)).toEqual({ ok: true, value: "directory" });
  expect(nodeFileSystem.entryKind(link)).toEqual({ ok: true, value: "other" });
  const missing = nodeFileSystem.entryKind(join(root, "kind-ghost"));
  expect(missing.ok ? "" : missing.error.code).toBe("not-found");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
