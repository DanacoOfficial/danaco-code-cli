// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/view/view.test.ts
// Responsibility:   Testy kontraktu widoku: konstruktory węzłów, widok błędu API oraz poprawki i ich scalanie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { cards, diff, errorPanel, keyValue, log, markdown, panel, progress, table, timeline, tree, viewModel, withActions, withId } from "@danaco-code-cli/engine/view/builders.ts";
import { appendPatch, coalescePatches, propsPatch, removePatch, replacePatch } from "@danaco-code-cli/engine/view/patch.ts";

test("viewModel wraps a root node as a version 1 contract", () => {
  const model = viewModel(panel("Title", "body"), { source: "test", turn: 1 });
  expect(model.version).toBe(1);
  expect(model.root.kind).toBe("panel");
  expect(model.meta?.source).toBe("test");
});

test("constructors set only the optional fields that were provided", () => {
  const bare = progress(3);
  expect(bare.props.value).toBe(3);
  expect("total" in bare.props).toBe(false);
  const full = progress(3, 10, "progress");
  expect(full.props.total).toBe(10);
  expect(full.props.label).toBe("progress");
});

test("errorPanel carries error severity and the full set of error fields", () => {
  const node = errorPanel({ status: 429, requestId: "req_1", type: "rate_limit", message: "slow down", retryable: true });
  expect(node.kind).toBe("keyvalue");
  expect(node.severity).toBe("error");
  const keys = node.props.entries.map((entry) => entry.key);
  expect(keys).toEqual(["status", "type", "requestId", "retryable", "message"]);
});

test("table and diff produce well formed nodes", () => {
  const t = table([{ key: "a", label: "A" }], [["x"]]);
  expect(t.kind).toBe("table");
  expect(t.props.rows[0]?.[0]).toBe("x");
  const d = diff([{ lines: [{ kind: "add", text: "new line" }] }], "file.ts");
  expect(d.props.path).toBe("file.ts");
});

test("coalescePatches merges consecutive props patches on the same target", () => {
  const merged = coalescePatches([
    propsPatch("channel", "n1", { a: 1 }),
    propsPatch("channel", "n1", { b: 2 }),
    appendPatch("channel", panel("x")),
  ]);
  expect(merged.length).toBe(2);
  expect(merged[0]?.props).toEqual({ a: 1, b: 2 });
});

test("the remaining constructors produce nodes of the right kind", () => {
  expect(markdown("# x").kind).toBe("markdown");
  expect(tree([{ id: "n1", label: "a" }]).kind).toBe("tree");
  expect(keyValue([{ key: "k", value: "v" }]).kind).toBe("keyvalue");
  expect(cards([{ title: "c" }]).kind).toBe("cards");
  expect(timeline([{ at: 1, label: "e" }]).kind).toBe("timeline");
  const l = log(["line"], true);
  expect(l.props.follow).toBe(true);
});

test("withId and withActions preserve the node kind", () => {
  const node = withActions(withId(panel("t"), "n9"), [{ id: "a1", label: "Action" }]);
  expect(node.kind).toBe("panel");
  expect(node.id).toBe("n9");
  expect(node.actions?.[0]?.id).toBe("a1");
});

test("replacePatch and removePatch produce the right operations", () => {
  const r = replacePatch("channel", panel("t"), "n1");
  expect(r.op).toBe("replace");
  expect(r.targetId).toBe("n1");
  const d = removePatch("channel", "n1");
  expect(d.op).toBe("remove");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
