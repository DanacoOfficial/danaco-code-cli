// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { createHash } from "node:crypto";
import { expect, test } from "bun:test";
import { EXEC, FLAG_KEYS, HUBS } from "../../../src/hooks/danaco/work-mode/exec-table.ts";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map((item) => canonical(item)).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + canonical(item)).join(",") + "}";
  }
  return JSON.stringify(value);
}

test("the executor table has the same entries as the original, checked by canonical digest", () => {
  expect(Object.keys(EXEC).length).toBe(129);
  expect(createHash("sha256").update(canonical(EXEC)).digest("hex")).toBe("468568ffea2c85700558b1f3e5ffb94bb6d5e720d770d4e3921822b3f59febc5");
});

test("the executor table keeps the original insertion order of identifiers", () => {
  const keys = Object.keys(EXEC);
  expect(keys.slice(0, 3)).toEqual(["account-list", "account-info", "account-usage"]);
  expect(keys.slice(-3)).toEqual(["hub-track", "hub-gate", "hub-res"]);
});

test("flag entries, program entries and internal entries carry the original detail fields", () => {
  expect(EXEC["account-reset"]).toEqual({"rodzaj": "flag", "grupa": "GATE", "program": "stan sesji", "klasa": "natychmiastowe", "potwierdz": true, "key": ["konto_preferowane", "konto_przypiete"], "value": null, "arg": "", "required": false});
  expect(EXEC["gateway-logs"]).toEqual({"rodzaj": "program", "grupa": "GATE", "program": "journalctl", "klasa": "widok", "potwierdz": false, "argv": ["--no-pager", "-q", "-n", "{n}", "-u", "danaco-api-gateway"], "timeout": 15, "n_default": 30});
  expect(EXEC["vm-stop"]).toEqual({"rodzaj": "internal", "grupa": "RESOURCES", "program": "danaco-vm", "klasa": "widok", "potwierdz": true, "funkcja": "vm_operation", "operacja": "stop"});
  expect(EXEC["hub-res"]).toEqual({"rodzaj": "internal", "grupa": "RESOURCES", "program": "command-catalog.json", "klasa": "widok", "potwierdz": false, "funkcja": "hub", "grupa_huba": "RESOURCES"});
});

test("the flag keys are the sorted unique keys of all flag entries", () => {
  expect([...FLAG_KEYS]).toEqual(["account_switch", "billing_alert", "billing_limit", "billing_reset_od", "gateway_direct", "konto_preferowane", "konto_przypiete", "log_level", "model_fallback", "model_limit", "model_przypiety", "model_wybrany", "program_sandbox", "vm_share"]);
});

test("the hub table maps every group hub to its notice group", () => {
  expect(HUBS).toEqual({"hub-mode": "MODE", "hub-access": "ACCESS", "hub-guard": "GUARD", "hub-sup": "SUPERVISION", "hub-ses": "SESSION", "hub-track": "TRACKER", "hub-gate": "GATE", "hub-res": "RESOURCES"});
});
