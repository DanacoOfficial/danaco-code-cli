// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy zdarzeń podglądu operatora: stany operacji sesji, pola zdarzenia i wyłączenie emisji.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import type { ToolRegistry } from "../../../src/tools/tool.ts";
import { clipLine, PREVIEW_NODE_ID } from "../../../src/tools/vm/preview.ts";
import type { PreviewEvent } from "../../../src/tools/vm/preview.ts";
import { callTool, installFakeVm, makeContext, makeRegistry, makeRoot, makeRuntime, removeRoot } from "./support.ts";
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

/** Wpisy wyemitowanych widoków podglądu jako słowniki. */
function entries(): Record<string, string>[] {
  return probe.emitted.map((view) => {
    expect(view.root.kind).toBe("keyvalue");
    expect(view.root.id).toBe(PREVIEW_NODE_ID);
    const record: Record<string, string> = {};
    if (view.root.kind === "keyvalue") for (const entry of view.root.props.entries) record[entry.key] = entry.value;
    return record;
  });
}

/** Zdarzenie podglądu z danych wyniku wywołania. */
async function previewOf(name: string, input: Record<string, unknown>): Promise<PreviewEvent | undefined> {
  const result = await callTool(registry, name, input, makeContext(root, probe));
  if (!result.ok) throw new Error(result.error.message);
  return (result.value.data as { preview?: PreviewEvent }).preview;
}

test("start emits running and then ok with the pool/job target and the output summary", async () => {
  const final = await previewOf("VmLinuxStart", { job: "sesja1" });
  const [running, finished] = entries();
  expect(running).toMatchObject({ tool: "VmLinuxStart", state: "running", target: "linux/sesja1", summary: "starting session, waiting for a slot" });
  expect(finished).toMatchObject({ tool: "VmLinuxStart", state: "ok", target: "linux/sesja1" });
  expect(finished!["summary"]).toContain("args: --zadanie sesja1 linux start");
  expect(final).toMatchObject({ kind: "vm", family: "Vm", tool: "VmLinuxStart", state: "ok", target: "linux/sesja1" });
  expect(probe.emitted).toHaveLength(2);
});

test("invalid start arguments emit nothing", async () => {
  const result = await callTool(registry, "VmDesignStudioStart", { job: "j", profile: "graphics", project: "" }, makeContext(root, probe));
  expect(result.ok).toBe(false);
  expect(probe.emitted).toEqual([]);
});

test("stop emits stopped on success and error on failure, status emits ok or error", async () => {
  expect(await previewOf("VmWindowsStop", { job: "j" })).toMatchObject({ tool: "VmWindowsStop", state: "stopped", target: "windows/j" });
  expect(await previewOf("VmWindowsStop", { job: "fail" })).toMatchObject({ state: "error" });
  expect(await previewOf("VmAndroidStatus", { job: "j" })).toMatchObject({ tool: "VmAndroidStatus", state: "ok" });
  const missing = makeRegistry(makeRuntime(root, {}, false));
  const failed = await callTool(missing, "VmLinuxStatus", { job: "j" }, makeContext(root, probe));
  const event = failed.ok ? (failed.value.data as { preview?: PreviewEvent }).preview : undefined;
  expect(event).toMatchObject({ tool: "VmLinuxStatus", state: "error" });
  expect(event?.summary).toContain("exit code: 127");
  expect(await previewOf("VmLinuxStatus", {})).toMatchObject({ target: "linux" });
});

test("screenshot, sheet and preview events carry the png path, the sheet target and the first http address", async () => {
  const target = join(root, "screen.png");
  expect(await previewOf("VmWindowsScreenshot", { job: "j", path: target })).toMatchObject({ tool: "VmWindowsScreenshot", state: "ok", screenshot: target });
  expect(await previewOf("VmDesignStudioSheet", { job: "j", target: join(root, "sheet") })).toMatchObject({ tool: "VmDesignStudioSheet", state: "ok", sheet: join(root, "sheet") });
  const preview = await previewOf("VmDesignStudioPreview", { job: "j" });
  expect(preview).toMatchObject({ tool: "VmDesignStudioPreview", url: "http://127.0.0.1:6080/vnc.html" });
  const last = entries().at(-1)!;
  expect(last["url"]).toBe("http://127.0.0.1:6080/vnc.html");
  expect(last["screenshot"]).toBeUndefined();
});

test("exec, upload, get, info and other operations emit nothing and carry no preview data", async () => {
  for (const [name, input] of [
    ["VmLinuxExec", { job: "j", command: "ls" }],
    ["VmLinuxUpload", { job: "j", source_dir: root }],
    ["VmLinuxGet", { job: "j", paths: ["a"], target_dir: root }],
    ["VmLinuxInfo", {}],
    ["VmAndroidUi", { job: "j" }],
    ["VmDesignStudioRender", { job: "j", list: true }],
  ] as [string, Record<string, unknown>][]) {
    expect(await previewOf(name, input)).toBeUndefined();
  }
  expect(probe.emitted).toEqual([]);
});

test("disabling the preview variable stops emission and preview data", async () => {
  const disabled = makeRegistry(makeRuntime(root, { DANACO_TOOLS_VM_PREVIEW_ENABLED: "0" }));
  const result = await callTool(disabled, "VmLinuxStart", { job: "j" }, makeContext(root, probe));
  expect(result.ok && (result.value.data as { preview?: PreviewEvent }).preview).toBeUndefined();
  expect(probe.emitted).toEqual([]);
});

test("the summary is a single line clipped at a word boundary with an ellipsis and limited by SUMMARY_CHARS", async () => {
  expect(clipLine("  a  b\n\nc ", 100)).toBe("a b c");
  expect(clipLine("alpha beta gamma delta", 12)).toBe("alpha beta…");
  expect(clipLine("abcdefghijklmnopqrstuvwxyz", 10)).toBe("abcdefghi…");
  expect(clipLine("", 5)).toBe("");
  const short = makeRegistry(makeRuntime(root, { DANACO_TOOLS_VM_SUMMARY_CHARS: "12" }));
  const result = await callTool(short, "VmLinuxStatus", { job: "j" }, makeContext(root, probe));
  const event = result.ok ? (result.value.data as { preview?: PreviewEvent }).preview : undefined;
  expect(event?.summary.length).toBeLessThanOrEqual(12);
  expect(event?.summary.endsWith("…")).toBe(true);
});
