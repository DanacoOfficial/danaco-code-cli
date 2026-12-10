// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/browser-test/vet.test.ts
// Responsibility:   Testy kontroli wywołań narzędzi przeglądarki: odmowy, sekrety, klawisze, kliknięcia, pliki i adresy.
// Dependencies:     bun:test; moduł browser-test/vet.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { newVetState, pressKeyProblem, resetBrowserContext, vetBrowserCall } from "@danaco-code-cli/engine/browser-test/vet.ts";

const config = { projectDir: "/work/app", runsDir: "/work/app/.danaco-test/runs", allowedOrigins: ["https://app.example.com", "http://localhost:3000"] };

function call(name: string, args: Record<string, unknown>, id: number | null = 1): unknown {
  return { jsonrpc: "2.0", ...(id === null ? {} : { id }), method: "tools/call", params: { name, arguments: args } };
}

test("batches and dangerous tools are refused, other methods pass", () => {
  const state = newVetState();
  expect(vetBrowserCall([call("browser_click", {})], config, state)).toContain("batch");
  for (const name of ["browser_drop", "browser_file_upload", "browser_install", "browser_run_code_unsafe", "browser_route", "browser_unroute"]) expect(vetBrowserCall(call(name, {}), config, state)).toContain("refused");
  expect(vetBrowserCall({ method: "tools/list" }, config, state)).toBeNull();
  expect(vetBrowserCall(call("browser_snapshot", {}), config, state)).toBeNull();
});

test("a secret goes only into a text field named by its snapshot ref", () => {
  const state = newVetState(["haslo123"]);
  expect(vetBrowserCall(call("browser_type", { text: "haslo123", target: "#pass" }), config, state)).toContain("snapshot ref");
  expect(vetBrowserCall(call("browser_type", { text: "haslo123", target: "e12", submit: true }), config, state)).toContain("submit");
  expect(vetBrowserCall(call("browser_type", { text: "haslo123", target: "e12", slowly: true }), config, state)).toContain("key by key");
  expect(vetBrowserCall(call("browser_type", { text: "haslo123", target: "e12" }, null), config, state)).toContain("request id");
  expect(state.secretTyped).toBe(false);
  expect(vetBrowserCall(call("browser_type", { text: "haslo123", target: "e12" }), config, state)).toBeNull();
  expect(state.secretTyped && state.secretEver).toBe(true);
  expect(vetBrowserCall(call("browser_fill_form", { fields: [{ type: "slider", value: "haslo123", target: "e3" }] }), config, newVetState(["haslo123"]))).toContain("not a slider");
});

test("after a secret the page cannot be probed until the browser is closed", () => {
  const state = newVetState(["x-secret"]);
  vetBrowserCall(call("browser_type", { text: "x-secret", target: "f1e2" }), config, state);
  expect(vetBrowserCall(call("browser_evaluate", { function: "() => 1" }), config, state)).toContain("page script");
  expect(vetBrowserCall(call("browser_find", { text: "a" }), config, state)).toContain("browser_find");
  expect(vetBrowserCall(call("browser_wait_for", { text: "ok" }), config, state)).toContain("wait_for");
  expect(vetBrowserCall(call("browser_network_request", { index: 1 }), config, state)).toContain("request details");
  expect(vetBrowserCall(call("browser_click", { target: "button.ok" }), config, state)).toContain("snapshot ref only");
  expect(vetBrowserCall(call("browser_click", { target: "e5" }), config, state)).toBeNull();
  expect(vetBrowserCall(call("browser_drag", {}), config, state)).toContain("browser_drag");
  resetBrowserContext(state);
  expect(vetBrowserCall(call("browser_evaluate", { function: "() => 1" }), config, state)).toBeNull();
  expect(vetBrowserCall(call("browser_drag", {}), config, state)).toContain("browser_drag");
});

test("a script that ran earlier blocks typing a secret in the same context", () => {
  const state = newVetState(["s3cret"]);
  expect(vetBrowserCall(call("browser_evaluate", { function: "() => 1" }), config, state)).toBeNull();
  expect(vetBrowserCall(call("browser_type", { text: "s3cret", target: "e1" }), config, state)).toContain("already ran");
});

test("key names, clipboard chords and mouse buttons are checked", () => {
  expect(pressKeyProblem("Control+A", false)).toBeNull();
  expect(pressKeyProblem("Foo+A", false)).toBe("malformed");
  expect(pressKeyProblem("Control+KeyC", true)).toBe("clipboard");
  expect(pressKeyProblem("Shift+Insert", true)).toBe("clipboard");
  expect(pressKeyProblem("Enter", true)).toBeNull();
  const headed = newVetState([], { headed: true });
  expect(vetBrowserCall(call("browser_press_key", { key: "Control+V" }), config, headed)).toContain("window on this desktop");
  expect(vetBrowserCall(call("browser_press_key", { key: "Bogus" }), config, headed)).toContain("is not one");
  expect(vetBrowserCall(call("browser_click", { target: "e1", button: "middle" }), config, headed)).toContain("left-button");
  expect(vetBrowserCall(call("browser_click", { target: "e1", button: "middle" }), config, newVetState())).toBeNull();
});

test("files must stay under the runs directory and carry an id; urls obey origins", () => {
  const state = newVetState();
  expect(vetBrowserCall(call("browser_take_screenshot", { filename: ".danaco-test/runs/r1/a.png" }), config, state)).toBeNull();
  expect(vetBrowserCall(call("browser_take_screenshot", { filename: ".danaco-test/runs/../../etc/x.png" }), config, state)).toContain("must be a file under");
  expect(vetBrowserCall(call("browser_take_screenshot", { filename: "/tmp/x.png" }), config, state)).toContain("must be a file under");
  expect(vetBrowserCall(call("browser_take_screenshot", { filename: ".danaco-test/runs/r1/a.png" }, null), config, state)).toContain("request id");
  expect(vetBrowserCall(call("browser_file_list", { paths: ["/etc/passwd"] }), config, state)).toContain("paths");
  expect(vetBrowserCall(call("browser_navigate", { url: "https://app.example.com/login" }), config, state)).toBeNull();
  expect(vetBrowserCall(call("browser_navigate", { url: "localhost:3000/x" }), config, state)).toBeNull();
  expect(vetBrowserCall(call("browser_navigate", { url: "about:blank" }), config, state)).toBeNull();
  expect(vetBrowserCall(call("browser_navigate", { url: "https://evil.example.org" }), config, state)).toContain("not an allowed origin");
  expect(vetBrowserCall(call("browser_navigate", { url: "https://app.example.com/\n.evil" }), config, state)).toContain("control character");
  expect(vetBrowserCall(call("browser_navigate", { url: "javascript:alert(1)" }), config, state)).toContain("not an allowed origin");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
