// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/view/native-view.test.ts
// Responsibility:   Testy modelu widoku narzędzi natywnych: jeden przypadek na każdy rodzaj zdarzenia i wyniku.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { NATIVE_VIEW_SOURCE, deliveryView, duration, receiptView } from "@danaco-code-cli/engine/view/native-view.ts";
import type { DeliveryEvent, Receipt } from "@danaco-code-cli/engine/tools/native/core/index.ts";
import type { DiffNode, KeyValueNode, PanelNode, ProgressNode, TableNode, ViewNode } from "@danaco-code-cli/engine/view/view-model.ts";

const BASE = { id: "work-3", tool: "Edit", command: null, at: 1700 };

function result(extra: Record<string, unknown> = {}): DeliveryEvent {
  return { ...BASE, type: "result", text: "body", state: "done", isError: false, chars: 4, omitted: 0, resultPath: "/s/native/results/work-3.txt", durationMs: 1500, ...extra } as DeliveryEvent;
}

function rootOf(event: DeliveryEvent): PanelNode {
  return deliveryView(event).view.root as PanelNode;
}

function child<N extends ViewNode>(root: PanelNode, kind: N["kind"], index = 0): N {
  const found = (root.children ?? []).filter((node) => node.kind === kind)[index];
  if (found === undefined) throw new Error("no child of kind " + kind);
  return found as N;
}

function entry(node: KeyValueNode, key: string): string | undefined {
  return node.props.entries.find((item) => item.key === key)?.value;
}

test("an accepted receipt shows the work, its state and a stop action", () => {
  const receipt: Receipt = { accepted: true, id: "work-1", tool: "Bash", command: "run", state: "queued", text: "work-1 Bash run: w kolejce" };
  const built = receiptView(receipt);
  const root = built.view.root as PanelNode;
  expect(built.kind).toBe("receipt");
  expect(built.view.meta).toEqual({ source: NATIVE_VIEW_SOURCE });
  expect(root).toMatchObject({ id: "work-1", severity: "info", title: "work-1 Bash run — przyjęto", props: { body: receipt.text } });
  expect(entry(child<KeyValueNode>(root, "keyvalue"), "polecenie")).toBe("run");
  expect(entry(child<KeyValueNode>(root, "keyvalue"), "stan")).toBe("queued");
  expect(root.actions).toEqual([{ id: "stop-work-1", label: "stop", intent: "danger", tool: "Work", args: { action: "stop", id: "work-1" } }]);
});

test("a rejected receipt is an error view with the code, message, hint and definition file", () => {
  const receipt: Receipt = { accepted: false, id: null, tool: "Edit", command: null, state: "rejected", text: "ERR invalid_argument", error: { code: "invalid_argument", message: "brak file_path", hint: "podaj ścieżkę" }, definitionPath: "/s/native/catalog/Edit.md" };
  const built = receiptView(receipt);
  const root = built.view.root as PanelNode;
  const fields = child<KeyValueNode>(root, "keyvalue");
  expect(built.kind).toBe("rejected");
  expect(root).toMatchObject({ severity: "error", title: "Edit — odrzucono" });
  expect(root.actions).toBeUndefined();
  expect([entry(fields, "kod"), entry(fields, "komunikat"), entry(fields, "wskazówka"), entry(fields, "definicja")]).toEqual(["invalid_argument", "brak file_path", "podaj ścieżkę", "/s/native/catalog/Edit.md"]);
});

test("a status event shows work in progress with the share taken from the note", () => {
  const event: DeliveryEvent = { ...BASE, tool: "Bash", type: "status", text: "work-3 Bash: działa 12 s; 40% plików", state: "running", elapsedMs: 12000, note: "40% plików" };
  const built = deliveryView(event);
  const root = built.view.root as PanelNode;
  expect(built.kind).toBe("status");
  expect(built.view.meta).toEqual({ source: NATIVE_VIEW_SOURCE, createdAtMs: 1700 });
  expect(root).toMatchObject({ id: "work-3", severity: "info", title: "work-3 Bash — działa 12 s" });
  expect(child<ProgressNode>(root, "progress").props).toEqual({ value: 40, total: 100, label: "40% plików" });
  expect(root.actions?.[0]?.id).toBe("stop-work-3");
});

test("a status event without a share reports elapsed seconds, and a queued work is named as queued", () => {
  const root = rootOf({ ...BASE, type: "status", text: "t", state: "queued", elapsedMs: 2400, note: "" });
  expect(root.title).toBe("work-3 Edit — w kolejce 2 s");
  expect(child<ProgressNode>(root, "progress").props).toEqual({ value: 2, label: "czas pracy w sekundach" });
});

test("a timer event shows the elapsed time and the next report interval", () => {
  const built = deliveryView({ ...BASE, type: "timer", text: "work-3 Edit: działa 1 min 5 s", elapsedMs: 65000, intervalMs: 60000 });
  const root = built.view.root as PanelNode;
  const fields = child<KeyValueNode>(root, "keyvalue");
  expect(built.kind).toBe("timer");
  expect(root).toMatchObject({ severity: "notice", title: "work-3 Edit — timer 1 min 5 s" });
  expect([entry(fields, "czas pracy"), entry(fields, "następny stan za")]).toEqual(["1 min 5 s", "1 min 0 s"]);
  expect(child<ProgressNode>(root, "progress").props.value).toBe(65);
});

test("a plain result shows state, duration, exit code, size and the result file", () => {
  const built = deliveryView(result({ tool: "Bash", command: "run", exitCode: 0, omitted: 20 }));
  const root = built.view.root as PanelNode;
  const fields = child<KeyValueNode>(root, "keyvalue");
  expect(built.kind).toBe("result");
  expect(root).toMatchObject({ id: "work-3", severity: "success", title: "work-3 Bash run — done, 2 s", props: { body: "body" } });
  expect([entry(fields, "stan"), entry(fields, "czas"), entry(fields, "kod wyjścia"), entry(fields, "znaki"), entry(fields, "pełny wynik")]).toEqual(["done", "2 s", "0", "4 (pominięto 20)", "/s/native/results/work-3.txt"]);
});

test("a failed, a stopped and a foreign lost result differ by severity", () => {
  expect(rootOf(result({ state: "error", isError: true })).severity).toBe("error");
  expect(rootOf(result({ state: "stopped", signal: "SIGTERM" })).severity).toBe("warning");
  const lost = rootOf(result({ state: "lost", foreign: true }));
  expect(lost.severity).toBe("warning");
  expect(entry(child<KeyValueNode>(lost, "keyvalue"), "zlecający")).toBe("inna rozmowa");
});

test("a write alarm is highlighted as an error and offers no second step", () => {
  const built = deliveryView(result({ isError: true, state: "error", text: "ALARM: zmiana poza celem", data: { status: "blocked", operation: null, problems: [], impact: [] } }));
  const root = built.view.root as PanelNode;
  expect(built.kind).toBe("alarm");
  expect(root).toMatchObject({ severity: "error", title: "ALARM przed zapisem — work-3 Edit", props: { body: "ALARM: zmiana poza celem" } });
  expect(child<KeyValueNode>(root, "keyvalue", 1).props.entries[0]).toEqual({ key: "zapis", value: "wstrzymany", severity: "error" });
  expect(root.actions).toBeUndefined();
});

test("an alarm on a pending plan keeps the plan identifier and lists unconfirmed items", () => {
  const blockedDelete = deliveryView(result({ tool: "Delete", command: "apply", isError: true, data: { plan: "plan-4", blocked: true, references: [] } }));
  expect(blockedDelete.kind).toBe("alarm");
  expect(entry(child<KeyValueNode>(blockedDelete.view.root as PanelNode, "keyvalue", 1), "plan")).toBe("plan-4");
  const tasks = deliveryView(result({ tool: "TaskUpdate", isError: true, data: { blocked: true, unconfirmed: ["3", "5"] } }));
  expect(tasks.kind).toBe("alarm");
  expect(entry(child<KeyValueNode>(tasks.view.root as PanelNode, "keyvalue", 1), "niepotwierdzone")).toBe("3, 5");
});

test("a self-rollback after a failed check is a warning with the operation", () => {
  const built = deliveryView(result({ isError: true, data: { status: "rolled_back", operation: "op-9", problems: [], impact: [] } }));
  const root = built.view.root as PanelNode;
  expect(built.kind).toBe("rollback");
  expect(root).toMatchObject({ severity: "warning", title: "Samoczynne wycofanie — work-3 Edit" });
  expect(entry(child<KeyValueNode>(root, "keyvalue", 1), "operacja")).toBe("op-9");
});

test("a two-step plan carries the plan identifier, the counts and the apply action", () => {
  const built = deliveryView(result({ command: "plan", data: { status: "planned", plan_id: "plan-2", files: ["/a", "/b"], replaced: 7, added: 3, removed: 1 } }));
  const root = built.view.root as PanelNode;
  const fields = child<KeyValueNode>(root, "keyvalue", 1);
  expect(built.kind).toBe("plan");
  expect(root).toMatchObject({ severity: "notice", title: "Plan plan-2 (krok 1 z 2) — work-3 Edit plan" });
  expect([entry(fields, "plan"), entry(fields, "pliki"), entry(fields, "zamiany"), entry(fields, "dodane wiersze"), entry(fields, "usunięte wiersze")]).toEqual(["plan-2", "2", "7", "3", "1"]);
  expect(root.actions).toEqual([{ id: "apply-plan-2", label: "apply", intent: "danger", tool: "Edit", args: { action: "apply", plan_id: "plan-2" } }]);
});

test("a plan of a tool without commands is applied with the plan identifier alone", () => {
  const built = deliveryView(result({ tool: "Undo", data: { plan: "plan-6", operations: ["op-1", "op-2"], steps: [], conflicts: [] } }));
  const root = built.view.root as PanelNode;
  expect(built.kind).toBe("plan");
  expect(entry(child<KeyValueNode>(root, "keyvalue", 1), "operacje")).toBe("2");
  expect(root.actions?.[0]).toMatchObject({ tool: "Undo", args: { plan_id: "plan-6" } });
});

test("a unified diff in the result text becomes one diff node per file", () => {
  const text = ["diff --git a/src/a.ts b/src/a.ts", "index 1..2 100644", "--- a/src/a.ts", "+++ b/src/a.ts", "@@ -1,2 +1,2 @@", " keep", "-old", "+new", "--- /dev/null", "+++ b/src/b.ts", "@@ -0,0 +1 @@", "+added"].join("\n");
  const built = deliveryView(result({ tool: "GitDiff", text }));
  const root = built.view.root as PanelNode;
  const first = child<DiffNode>(root, "diff");
  const second = child<DiffNode>(root, "diff", 1);
  expect(built.kind).toBe("diff");
  expect(first.props.path).toBe("src/a.ts");
  expect(first.props.hunks).toEqual([{ header: "@@ -1,2 +1,2 @@", lines: [{ kind: "ctx", text: "keep" }, { kind: "del", text: "old" }, { kind: "add", text: "new" }] }]);
  expect(second.props).toEqual({ path: "src/b.ts", hunks: [{ header: "@@ -0,0 +1 @@", lines: [{ kind: "add", text: "added" }] }] });
});

test("the numbered diff sample of a write tool becomes a diff node only for a write result", () => {
  const text = "OK /a.ts:2 +1 -1 sha=abc op=op-3\n-2 old line\n+2 new line";
  const built = deliveryView(result({ text, data: { status: "applied", operation: "op-3" } }));
  expect(built.kind).toBe("diff");
  expect(child<DiffNode>(built.view.root as PanelNode, "diff").props.hunks).toEqual([{ lines: [{ kind: "del", text: "2 old line" }, { kind: "add", text: "2 new line" }] }]);
  expect(deliveryView(result({ tool: "Bash", text })).kind).toBe("result");
});

test("a task list result becomes a board ordered from tasks in progress to closed ones", () => {
  const items = [
    { id: "1", status: "completed", priority: "normal", subject: "pierwsze" },
    { id: "2", status: "in_progress", priority: "high", subject: "drugie", owner: "agent-2", progress: 40 },
    { id: "3", status: "blocked", priority: "low", subject: "trzecie" },
  ];
  const built = deliveryView(result({ tool: "TaskList", data: { rev: 12, total: 3, items, next_cursor: null } }));
  const root = built.view.root as PanelNode;
  const board = child<TableNode>(root, "table");
  expect(built.kind).toBe("tasks");
  expect(root.title).toBe("Tablica zadań — work-3 TaskList");
  expect(board.props.columns.map((column) => column.key)).toEqual(["id", "status", "priority", "subject", "assignee", "progress"]);
  expect(board.props.rows).toEqual([
    ["#2", { text: "in_progress", severity: "info" }, "high", "drugie", "agent-2", "40%"],
    ["#3", { text: "blocked", severity: "warning" }, "low", "trzecie", null, null],
    ["#1", { text: "completed", severity: "success" }, "normal", "pierwsze", null, null],
  ]);
  expect(child<KeyValueNode>(root, "keyvalue", 1).props.entries).toContainEqual({ key: "blocked", value: "1", severity: "warning" });
});

test("items of another tool are not taken for a task board", () => {
  expect(deliveryView(result({ tool: "SearchFile", data: { items: [{ id: "1", status: "x" }] } })).kind).toBe("result");
  expect(deliveryView(result({ tool: "TaskList", data: { items: [] } })).kind).toBe("result");
});

test("a machine result shows the pool, the machine session and its state", () => {
  const built = deliveryView(result({ tool: "VmLinuxStart", data: { pool: "linux", vm_session: "main", state: "running", slot: 2, resumed: true } }));
  const root = built.view.root as PanelNode;
  const fields = child<KeyValueNode>(root, "keyvalue", 1);
  expect(built.kind).toBe("vm");
  expect(root.title).toBe("Maszyna linux/main — work-3 VmLinuxStart");
  expect(fields.props.entries).toEqual([
    { key: "pula", value: "linux" },
    { key: "sesja maszyny", value: "main" },
    { key: "stan maszyny", value: "running", severity: "success" },
    { key: "slot", value: "2" },
    { key: "wznowiona", value: "tak" },
  ]);
  const stopped = rootOf(result({ tool: "VmLinuxStop", data: { pool: "linux", vm_session: "main", state: "stopped" } }));
  expect(child<KeyValueNode>(stopped, "keyvalue", 1).props.entries[2]).toEqual({ key: "stan maszyny", value: "stopped", severity: "notice" });
});

test("a notice event shows its topic and the file with the full text", () => {
  const built = deliveryView({ ...BASE, tool: "Monitor", type: "notice", text: "nowy wiersz", topic: "match", chars: 11, omitted: 5, noticePath: "/s/native/notices/n-1.txt" });
  const root = built.view.root as PanelNode;
  const fields = child<KeyValueNode>(root, "keyvalue");
  expect(built.kind).toBe("notice");
  expect(root).toMatchObject({ severity: "notice", title: "work-3 Monitor — powiadomienie", props: { body: "nowy wiersz" } });
  expect([entry(fields, "temat"), entry(fields, "pełna treść"), entry(fields, "pominięto znaków")]).toEqual(["match", "/s/native/notices/n-1.txt", "5"]);
});

test("an operator message is shown under the Operator title with its sender", () => {
  const built = deliveryView({ id: "prompt-2", tool: "PromptQuery", command: null, at: 5, type: "operator", text: "zrób przegląd", chars: 13, messagePath: "" });
  const root = built.view.root as PanelNode;
  expect(built.kind).toBe("operator");
  expect(root).toMatchObject({ id: "prompt-2", title: "Operator prompt-2", props: { body: "zrób przegląd" } });
  expect(child<KeyValueNode>(root, "keyvalue").props.entries).toEqual([{ key: "nadawca", value: "PromptQuery" }]);
});

test("a definition event names the plugin, the reason and the definition file without repeating the schema", () => {
  const built = deliveryView({ id: "work-3", tool: "Edit", command: null, at: 5, type: "definition", text: "# Edit\nlong schema", plugin: "files-write", reason: "first_call", chars: 18, omitted: 0, definitionPath: "/s/native/catalog/Edit.md", skill: true });
  const root = built.view.root as PanelNode;
  const fields = child<KeyValueNode>(root, "keyvalue");
  expect(built.kind).toBe("definition");
  expect(root.props).toEqual({});
  expect([entry(fields, "plugin"), entry(fields, "powód"), entry(fields, "skill"), entry(fields, "pełna definicja")]).toEqual(["files-write", "first_call", "tak", "/s/native/catalog/Edit.md"]);
});

test("durations are written in milliseconds, seconds or minutes with seconds", () => {
  expect([duration(4), duration(999), duration(1500), duration(59400), duration(125000)]).toEqual(["4 ms", "999 ms", "2 s", "59 s", "2 min 5 s"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
