// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy operacji pul: polecenia klienta dla cyklu sesji, przesyłania plików, zrzutu ekranu,
// wejścia, emulatora android i sandboxa studia.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolRegistry } from "../../../src/tools/tool.ts";
import { callTool, installFakeVm, makeContext, makeRegistry, makeRoot, makeRuntime, removeRoot, textOf, writeJson, writeSkill } from "./support.ts";
import type { Probe } from "./support.ts";

/** Katalog tymczasowy bieżącej próby. */
let root = "";
/** Zapis emisji i próśb do bramki bieżącej próby. */
let probe: Probe;
/** Rejestr narzędzi vm bieżącej próby. */
let registry: ToolRegistry;

beforeEach(() => {
  root = makeRoot();
  installFakeVm(root);
  probe = { emitted: [], requests: [] };
  registry = makeRegistry(makeRuntime(root));
});

afterEach(() => {
  removeRoot(root);
});

/** Tekst wyniku udanego wywołania narzędzia. */
async function args(name: string, input: Record<string, unknown>): Promise<string> {
  const result = await callTool(registry, name, input, makeContext(root, probe));
  return textOf(result);
}

/** Kod i komunikat błędu nieudanego wywołania narzędzia. */
async function failure(name: string, input: Record<string, unknown>): Promise<string> {
  const result = await callTool(registry, name, input, makeContext(root, probe));
  if (result.ok) throw new Error("expected a failure, got: " + result.value.text);
  return result.error.code + ": " + result.error.message;
}

test("status, stop and exec build the client command with the pool verb, flags and the studio profile", async () => {
  expect(await args("VmLinuxStatus", { job: "j" })).toBe("args: --zadanie j linux stan");
  expect(await args("VmDesignStudioStop", { job: "j", profile: "web" })).toBe("args: --zadanie j design-studio stop --profil strony");
  expect(await args("VmLinuxExec", { job: "job1", command: "ls -la", timeout_s: 30 })).toBe("args: --zadanie job1 linux shell ls -la --czas 30");
  expect(await args("VmWindowsExec", { job: "j", command: "dir", desktop: true })).toBe("args: --zadanie j windows ssh dir --pulpit");
  expect(await args("VmWindowsExec", { job: "j", command: "dir" })).toBe("args: --zadanie j windows ssh dir");
  expect(await args("VmDesignStudioExec", { job: "j", command: "ls", profile: "3d" })).toBe("args: --zadanie j design-studio shell ls --profil 3d");
});

test("start maps public names to client arguments and design-studio requires profile and project", async () => {
  expect(await args("VmLinuxStart", { job: "j" })).toBe("args: --zadanie j linux start");
  expect(await args("VmLinuxStart", { job: "j", wait_s: 0 })).toBe("args: --zadanie j linux start --czekaj 0");
  expect(await args("VmDesignStudioStart", { job: "j", profile: "graphics", project: "/danaco-nexus/danaco-projects/x" })).toBe("args: --zadanie j design-studio start --profil grafika --projekt /danaco-nexus/danaco-projects/x");
  expect(await failure("VmDesignStudioStart", { job: "j", profile: "graphics" })).toBe("invalid_argument: project is required");
  expect(await failure("VmDesignStudioStart", { job: "j", profile: "graphics", project: "" })).toBe("invalid_argument: design-studio start requires fields profile and project");
  expect(await failure("VmDesignStudioStart", { job: "j", profile: "graphics", project: "-x" })).toContain("must not start with");
});

test("get and upload pass server paths, the target flag, the replace flag and limit the number of paths", async () => {
  const out = join(root, "out");
  mkdirSync(out);
  expect(await args("VmLinuxGet", { job: "j", paths: ["a.txt", "b/*"], target_dir: out })).toBe("args: --zadanie j linux pobierz a.txt b/* --do " + out);
  expect(await args("VmDesignStudioGet", { job: "j", paths: ["a"], target_dir: out, profile: "video" })).toBe("args: --zadanie j design-studio pobierz a --do " + out + " --profil wideo");
  expect(await args("VmLinuxUpload", { job: "j", source_dir: out, replace: true })).toBe("args: --zadanie j linux przeslij " + out + " --zastap");
  expect(await args("VmLinuxUpload", { job: "j", source_dir: out })).toBe("args: --zadanie j linux przeslij " + out);
  expect(await failure("VmLinuxGet", { job: "j", paths: ["-a"], target_dir: out })).toContain("field paths: a path must not start with");
  const many = Array.from({ length: 101 }, (_, index) => "f" + index);
  expect(await failure("VmLinuxGet", { job: "j", paths: many, target_dir: out })).toContain("invalid_argument");
  const small = makeRegistry(makeRuntime(root, { DANACO_TOOLS_VM_PATHS_MAX: "2" }));
  const limited = await callTool(small, "VmLinuxGet", { job: "j", paths: ["a", "b", "c"], target_dir: out }, makeContext(root, probe));
  expect(!limited.ok && limited.error.message).toBe("field paths must be a list of 1 to 2 paths");
});

test("android install, run, ui and logcat build their client commands", async () => {
  expect(await args("VmAndroidInstall", { job: "j", file: "app.apk" })).toBe("args: --zadanie j android instaluj app.apk");
  expect(await args("VmAndroidRun", { job: "j", package: "pl.danaco.app" })).toBe("args: --zadanie j android uruchom pl.danaco.app");
  expect(await args("VmAndroidRun", { job: "j", package: "pl.danaco.app", activity: ".Main" })).toBe("args: --zadanie j android uruchom pl.danaco.app .Main");
  expect(await args("VmAndroidUi", { job: "j" })).toBe("args: --zadanie j android ui");
  expect(await args("VmAndroidLogcat", { job: "j" })).toBe("args: --zadanie j android logcat");
  expect(await args("VmAndroidLogcat", { job: "j", package: "pl.x", lines: 200, filter: "flutter:V *:S" })).toBe("args: --zadanie j android logcat pl.x --linie 200 --filtr flutter:V *:S");
  expect(await failure("VmAndroidInstall", { job: "j" })).toBe("invalid_argument: file is required");
});

test("logcat returns a log view with the output lines", async () => {
  const result = await callTool(registry, "VmAndroidLogcat", { job: "j" }, makeContext(root, probe));
  expect(result.ok && result.value.view.root.kind).toBe("log");
  expect(result.ok && result.value.view.root.kind === "log" && result.value.view.root.props.lines).toEqual(["args: --zadanie j android logcat"]);
});

test("render accepts exactly one mode and maps every option to a client flag", async () => {
  expect(await args("VmDesignStudioRender", { job: "j", list: true })).toBe("args: --zadanie j design-studio renderuj --lista");
  expect(await args("VmDesignStudioRender", { job: "j", list: true, all: true, wait_s: 10, profile: "3d" })).toBe("args: --zadanie j design-studio renderuj --lista --wszystkie --czekaj 10 --profil 3d");
  expect(await args("VmDesignStudioRender", { job: "j", cancel_id: "r1" })).toBe("args: --zadanie j design-studio renderuj --anuluj r1");
  const out = join(root, "out");
  mkdirSync(out);
  expect(await args("VmDesignStudioRender", { job: "j", fetch_id: "r1", target_dir: out })).toBe("args: --zadanie j design-studio renderuj --pobierz r1 --do " + out);
  expect(await failure("VmDesignStudioRender", { job: "j", fetch_id: "r1" })).toBe("invalid_argument: field target_dir is required");
  expect(await args("VmDesignStudioRender", { job: "j", path: "scene.blend", samples: 64, resolution: "1920x1080", frames: "1-10", format: "png", quality: "looks", fps: 24, crf: 18 })).toBe(
    "args: --zadanie j design-studio renderuj scene.blend --probki 64 --rozdzielczosc 1920x1080 --klatki 1-10 --format png --jakosc looks --fps 24 --crf 18",
  );
  expect(await args("VmDesignStudioRender", { job: "j", path: "a.blend", crf: 0 })).toBe("args: --zadanie j design-studio renderuj a.blend --crf 0");
  expect(await failure("VmDesignStudioRender", { job: "j" })).toBe("invalid_argument: provide exactly one of: path (render order), list, cancel_id, fetch_id");
  expect(await failure("VmDesignStudioRender", { job: "j", path: "a", list: true })).toContain("exactly one");
  expect(await failure("VmDesignStudioRender", { job: "j", path: "a", format: "gif" })).toContain("invalid_argument");
  expect(await failure("VmDesignStudioRender", { job: "j", path: "a", quality: "ultra" })).toContain("invalid_argument");
});

test("sheet requires exactly one of target and state and passes file, waiting and profile", async () => {
  const sheet = join(root, "sheet");
  expect(await args("VmDesignStudioSheet", { job: "j", target: sheet })).toBe("args: --zadanie j design-studio arkusz --do " + sheet);
  expect(await args("VmDesignStudioSheet", { job: "j", state: true, file: "a.kra", wait_s: 5, profile: "graphics" })).toBe("args: --zadanie j design-studio arkusz --stan --plik a.kra --czekaj 5 --profil grafika");
  expect(await failure("VmDesignStudioSheet", { job: "j" })).toContain("provide exactly one of: target");
  expect(await failure("VmDesignStudioSheet", { job: "j", target: sheet, state: true })).toContain("provide exactly one of: target");
});

test("preview and profile build their client commands and reject unknown profiles", async () => {
  expect(await args("VmDesignStudioPreview", { job: "j", profile: "web" })).toBe("args: --zadanie j design-studio podglad --profil strony\ntunnel: http://127.0.0.1:6080/vnc.html.");
  expect(await args("VmDesignStudioProfile", { job: "j", new_profile: "video", profile: "graphics" })).toBe("args: --zadanie j design-studio zmien-profil wideo --profil grafika");
  expect(await failure("VmDesignStudioProfile", { job: "j", new_profile: "music" })).toContain("invalid_argument");
  expect(await failure("VmDesignStudioProfile", { job: "j" })).toBe("invalid_argument: new_profile is required");
});

test("screenshot writes a PNG, returns the image as base64 with a preview view and uses unique default paths", async () => {
  const target = join(root, "screen.png");
  const result = await callTool(registry, "VmWindowsScreenshot", { job: "j", path: target }, makeContext(root, probe));
  expect(result.ok && result.value.isError).toBe(false);
  expect(result.ok && result.value.text).toBe("args: --zadanie j windows ekran " + target + "\nscreenshot: " + target);
  const data = result.ok ? (result.value.data as { image?: { mimeType: string; base64: string }; screenshot?: string }) : {};
  expect(data.image?.mimeType).toBe("image/png");
  expect(Buffer.from(data.image!.base64, "base64").toString()).toBe("PNG");
  expect(data.screenshot).toBe(target);
  expect(result.ok && result.value.view.root.kind).toBe("preview");
  expect(result.ok && result.value.view.root.kind === "preview" && result.value.view.root.props.uri).toBe("file://" + target);
  const paths: string[] = [];
  for (let index = 0; index < 3; index++) paths.push(/^screenshot: (.+)$/m.exec(await args("VmWindowsScreenshot", { job: "j" }))![1]!);
  expect(new Set(paths).size).toBe(3);
  for (const path of paths) expect(readFileSync(path).toString()).toBe("PNG");
});

test("a screenshot above the image limit or with a failed client carries no image", async () => {
  const limited = makeRegistry(makeRuntime(root, { DANACO_TOOLS_VM_IMAGE_LIMIT_BYTES: "2" }));
  const result = await callTool(limited, "VmWindowsScreenshot", { job: "j", path: join(root, "a.png") }, makeContext(root, probe));
  expect(result.ok && (result.value.data as { image?: unknown }).image).toBeUndefined();
  expect(result.ok && result.value.text).toContain("screenshot: " + join(root, "a.png"));
  const failed = await callTool(registry, "VmWindowsScreenshot", { job: "fail", path: join(root, "b.png") }, makeContext(root, probe));
  expect(failed.ok && failed.value.isError).toBe(true);
  expect(failed.ok && failed.value.text).not.toContain("screenshot:");
  expect(failed.ok && failed.value.view.root.kind).toBe("panel");
});

test("vnc input sends one command with action tokens and validates actions", async () => {
  const actions = [
    { action: "move", x: 10, y: 20 },
    { action: "click" },
    { action: "click", button: 3 },
    { action: "type", text: "hi" },
    { action: "paste", text: "p" },
    { action: "key", key: "Return" },
    { action: "pause" },
    { action: "pause", seconds: 2 },
  ];
  expect(await args("VmWindowsInput", { job: "j", actions })).toBe("args: --zadanie j windows vnc move 10 20 click 1 click 3 type hi paste p key Return pause 1 pause 2");
  expect(await args("VmDesignStudioInput", { job: "j", actions: [{ action: "key", key: "a" }], profile: "web" })).toBe("args: --zadanie j design-studio vnc key a --profil strony");
  expect(await failure("VmWindowsInput", { job: "j", actions: [{ action: "tap", x: 1, y: 1 }] })).toBe("invalid_argument: each action needs field action with a value: move, click, type, paste, key, pause");
  expect(await failure("VmWindowsInput", { job: "j", actions: [{}] })).toContain("each action needs field action");
  expect(await failure("VmWindowsInput", { job: "j", actions: [{ action: "move", x: 20000, y: 1 }] })).toContain("must be an integer from 0 to 10000");
  expect(await failure("VmWindowsInput", { job: "j", actions: [{ action: "click", button: 4 }] })).toContain("from 1 to 3");
  expect(await failure("VmWindowsInput", { job: "j", actions: [] })).toContain("invalid_argument");
  const small = makeRegistry(makeRuntime(root, { DANACO_TOOLS_VM_ACTIONS_MAX: "1" }));
  const tooMany = await callTool(small, "VmWindowsInput", { job: "j", actions: [{ action: "pause" }, { action: "pause" }] }, makeContext(root, probe));
  expect(!tooMany.ok && tooMany.error.message).toBe("field actions must be a list of 1 to 1 actions");
});

test("android input runs every touch action as its own command and stops at the first failure", async () => {
  const actions = [{ action: "tap", x: 1, y: 2 }, { action: "swipe", x: 1, y: 2, x2: 3, y2: 4 }, { action: "type", text: "abc" }, { action: "key", key: "home" }];
  expect(await args("VmAndroidInput", { job: "j", actions })).toBe(
    "dotknij: code 0\nargs: --zadanie j android dotknij 1 2\nprzesun: code 0\nargs: --zadanie j android przesun 1 2 3 4\npisz: code 0\nargs: --zadanie j android pisz abc\nklawisz: code 0\nargs: --zadanie j android klawisz home",
  );
  const result = await callTool(registry, "VmAndroidInput", { job: "j", actions: [{ action: "key", key: "fail" }, { action: "key", key: "home" }] }, makeContext(root, probe));
  expect(result.ok && result.value.isError).toBe(true);
  expect(result.ok && result.value.text).toBe("klawisz: code 3\nargs: --zadanie j android klawisz fail\nboom");
  expect(await failure("VmAndroidInput", { job: "j", actions: [{ action: "move", x: 1, y: 1 }] })).toBe("invalid_argument: each action needs field action with a value: tap, swipe, type, key");
});

test("info lists the pool machines from vms.json, the skill path and the skill text, and reports missing files in text", async () => {
  const catalog = join(root, "catalog");
  writeJson(join(catalog, "vms.json"), {
    vms: {
      linux: { system: "Debian 13", slots: 2, skill: "maszyna-linux", description: "Linux.", limits: { command_max_s: 60 }, permissions: "root" },
      "ds-a": { system: "Debian 13", slots: 1, skill: "vm-design-studio", profiles: ["gimp"] },
    },
    groups: { "design-studio": ["ds-a", "ds-missing"] },
  });
  writeSkill(catalog, "maszyna-linux", "Linux rules.");
  const text = await args("VmLinuxInfo", {});
  expect(text).toContain("Pool linux: Debian 13, slots: 2, skill: maszyna-linux");
  expect(text).toContain("  description: Linux.");
  expect(text).toContain('  limits: {"command_max_s":60}');
  expect(text).toContain("  permissions: root");
  expect(text).toContain("Machine skill: " + join(catalog, "skills", "maszyna-linux", "SKILL.md") + "; shared rules: skill maszyny-wirtualne.");
  expect(text).toContain("--- SKILL ---\n---\nname: maszyna-linux\n---\nLinux rules.");
  const studio = await args("VmDesignStudioInfo", { include_skill: false });
  expect(studio).toContain("Pool ds-a: Debian 13, slots: 1, skill: vm-design-studio");
  expect(studio).toContain("  profiles: gimp");
  expect(studio).not.toContain("--- SKILL ---");
  expect(studio).not.toContain("skill unreadable: ");
  expect(await args("VmDesignStudioInfo", {})).toContain("skill unreadable: ");
  writeFileSync(join(catalog, "vms.json"), "{broken", "utf8");
  expect(await args("VmLinuxInfo", { include_skill: false })).toContain("machine listing (vms.json) unavailable: ");
  const ok = await callTool(registry, "VmLinuxInfo", {}, makeContext(root, probe));
  expect(ok.ok && ok.value.isError).toBe(false);
  expect(probe.emitted).toEqual([]);
});
