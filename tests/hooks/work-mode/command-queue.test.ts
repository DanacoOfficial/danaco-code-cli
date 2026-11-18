// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
process.env["TZ"] = "UTC";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  SYSTEM_CONTENT,
  elapsedTime,
  interruptedTurn,
  key,
  lastsTool,
  matches,
  messages,
  textEntry,
} from "../../../src/hooks/danaco/work-mode/command-queue.ts";
import type { PyDict } from "../../../src/hooks/danaco/work-mode/python-value.ts";

type Outcome = { v?: unknown; error?: string };
interface Fixture {
  scenarios: { lines: string[]; messages: Outcome; interrupted: Outcome; lasts: Outcome }[];
  texts: { entry: PyDict; res: Outcome }[];
  matches: [string, string, Outcome][];
  keys: [string, string, string][];
  system: [string, boolean][];
  elapsed: [string, number | null][];
}

const fixture = JSON.parse(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "command-queue.json.gz"))).toString("utf8")) as Fixture;
const directory = mkdtempSync(join(tmpdir(), "wm-cq-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

/** Wynik funkcji albo nazwa błędu w kształcie oczekiwań z oryginału. */
function outcome(run: () => unknown): Outcome {
  try {
    return { v: JSON.parse(JSON.stringify(run())) };
  } catch (failure) {
    return { error: (failure as Error).name };
  }
}

/** Zawartość pliku transkryptu: wiersze z prefiksem b64 są bajtami surowymi. */
function transcript(lines: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const line of lines) parts.push(line.startsWith("b64:") ? Buffer.from(line.slice(4), "base64") : Buffer.from(line, "utf8"), Buffer.from("\n"));
  return Buffer.concat(parts);
}

test("queued messages, interruptions and pending tools match the original for generated transcripts", () => {
  const bad: string[] = [];
  fixture.scenarios.forEach((scenario, index) => {
    const path = join(directory, `t${index}.jsonl`);
    writeFileSync(path, transcript(scenario.lines));
    const actual = { messages: outcome(() => messages(path)), interrupted: outcome(() => interruptedTurn(path)), lasts: outcome(() => lastsTool(path)) };
    const expected = { messages: scenario.messages, interrupted: scenario.interrupted, lasts: scenario.lasts };
    if (JSON.stringify(actual) !== JSON.stringify(expected)) bad.push(`#${index}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
  });
  expect(bad).toEqual([]);
});

test("message text extraction matches the original for every entry shape", () => {
  const bad = fixture.texts.filter((item) => JSON.stringify(outcome(() => textEntry(item.entry))) !== JSON.stringify(item.res));
  expect(bad).toEqual([]);
});

test("matching a queue entry to a turn matches the original for all pairs", () => {
  const bad = fixture.matches.filter(([a, b, res]) => JSON.stringify(outcome(() => matches(a, b))) !== JSON.stringify(res));
  expect(bad).toEqual([]);
});

test("entry keys hash the content with replacement of lone surrogates like the original", () => {
  for (const [stamp, content, expected] of fixture.keys) expect(key(stamp, content)).toBe(expected);
});

test("system content patterns match the original", () => {
  for (const [text, expected] of fixture.system) expect(SYSTEM_CONTENT.test(text)).toBe(expected);
});

test("timestamps parse like the original for the supported formats", () => {
  for (const [text, expected] of fixture.elapsed) expect({ text, value: elapsedTime(text) }).toEqual({ text, value: expected });
});

test("a missing transcript yields empty results", () => {
  expect(messages(join(directory, "missing"))).toEqual([]);
  expect(interruptedTurn(null)).toBeNull();
  expect(lastsTool(undefined)).toBe(false);
});
