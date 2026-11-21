// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy modułu transkryptu: odczyt źródła wiadomości po `promptId`. Oczekiwane wartości pochodzą
// z uruchomienia skryptu `transcript.py`.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { originByPromptId } from "../../src/hooks/danaco/transcript.ts";
import { pythonJson } from "../../src/shared/python-json.ts";

// Ta sekcja dotyczy tematu „Katalog prób”.
/** Stała dotyczy: katalog tymczasowy prób usuwany po testach. */
const ROOT = mkdtempSync(join(tmpdir(), "transcript-"));

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

// Ta sekcja dotyczy tematu „Źródło wiadomości”.
test("The origin lookup returns the kind of the last matching user entry or the source field.", () => {
  const path = join(ROOT, "origin.jsonl");
  const rows = [
    pythonJson({ promptId: "p1", type: "user", origin: { kind: "human" } }),
    pythonJson({ promptId: "p1", type: "assistant", origin: { kind: "bad" } }),
    pythonJson({ promptId: "p2", source: "relay" }),
    pythonJson({ promptId: "p1", origin: { kind: "agent" } }) + "\r",
    'not json "promptId" p1',
    pythonJson({ promptId: "p3", type: null, origin: "str", source: "src3" }),
    pythonJson({ promptId: "p4", origin: { kind: "" } }),
    pythonJson(["promptId", "p5"]),
  ];
  writeFileSync(path, rows.join("\n"));
  expect(originByPromptId(path, "p1")).toBe("agent");
  expect(originByPromptId(path, "p2")).toBe("relay");
  expect(originByPromptId(path, "p3")).toBe("src3");
  expect(originByPromptId(path, "p4")).toBeNull();
  expect(originByPromptId(path, "p5")).toBeNull();
  expect(originByPromptId(path, "")).toBeNull();
  expect(originByPromptId(join(ROOT, "none"), "p1")).toBeNull();
});

test("The origin lookup reads at most four thousand lines.", () => {
  const path = join(ROOT, "many.jsonl");
  writeFileSync(path, [...Array<string>(4000).fill("{}"), pythonJson({ promptId: "late", source: "x" })].join("\n"));
  expect(originByPromptId(path, "late")).toBeNull();
});
