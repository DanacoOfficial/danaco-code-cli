// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { createHash } from "node:crypto";
import { afterAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  DEFAULT_RATES,
  LABELS,
  LIMIT_IDENTIFIERS,
  costUsage,
  incrementCost,
  loadRates,
  modelLabel,
  tokensUsage,
  transcriptSize,
} from "../../../src/hooks/danaco/work-mode/cost.ts";
import { PythonFloat, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict } from "../../../src/hooks/danaco/work-mode/python-value.ts";

type Step = Record<string, unknown> & { op: string };
type Expected = string | number | { sha256: string; length: number } | { err: string; state: string | null } | Record<string, unknown>;

const fixture = JSON.parse(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "cost-original.json.gz"))).toString("utf8")) as {
  files: Record<string, string>;
  steps: Step[];
  expected: Expected[];
  states: Record<string, Expected>;
};

const root = mkdtempSync(join(tmpdir(), "wm-cost-"));
const empty = join(root, "no-rates-here");
mkdirSync(join(root, "f"), { recursive: true });
mkdirSync(empty);
for (const [name, hex] of Object.entries(fixture.files)) writeFileSync(join(root, "f", name), Buffer.from(hex, "hex"));

afterAll(() => rmSync(root, { recursive: true, force: true }));

const dump = (value: unknown): string => pythonDumps(value as never, false, false);
const clean = (text: string): string => text.replaceAll(root, "@BASE@");
const digest = (text: string): { sha256: string; length: number } => ({ sha256: createHash("sha256").update(text).digest("hex"), length: text.length });
const shrink = (text: string): string | { sha256: string; length: number } => (text.length > 3000 ? digest(text) : text);
const newState = (): PyDict => ({ usd: new PythonFloat(0), tokens: 0, turns: 0, offsets: {}, ids: {}, by_model: {} });

function replay(): { results: unknown[]; states: Record<string, unknown> } {
  const states: Record<string, PyDict> = {};
  const results: unknown[] = [];
  for (const step of fixture.steps) {
    const rates = step["env_rates"] as string | undefined;
    const deps = { env: rates ? { DANACO_COST_RATES: join(root, "f", rates) } : {}, codeDirectory: empty };
    const file = typeof step["file"] === "string" ? (step["file"] as string) : "";
    try {
      if (step.op === "write") {
        writeFileSync(join(root, "f", file), Buffer.from(fixture.files[step["src"] as string] as string, "hex"));
        results.push("ok");
      } else if (step.op === "append") {
        appendFileSync(join(root, "f", file), Buffer.from(fixture.files[step["src"] as string] as string, "hex"));
        results.push("ok");
      } else if (step.op === "increment") {
        const key = step["state"] as string;
        states[key] ??= newState();
        const increase = incrementCost(deps, file ? join(root, "f", file) : "", states[key] as PyDict);
        results.push(shrink(clean(dump([increase, states[key]]))));
      } else if (step.op === "size") {
        results.push(transcriptSize(join(root, "f", file)));
      } else if (step.op === "stawki") {
        results.push(JSON.parse(dump(loadRates(deps))));
      } else if (step.op === "label") {
        results.push(modelLabel(step["model"] as never));
      } else if (step.op === "cost_usage") {
        results.push(dump(costFloat(deps, step)));
      } else if (step.op === "tokens") {
        results.push(tokensUsage(step["usage"] as PyDict));
      }
    } catch (failure) {
      const key = step["state"] as string | undefined;
      const state = key !== undefined && key in states ? clean(dump(states[key])) : null;
      results.push({ err: (failure as Error).name, state: state !== null && state.length > 3000 ? null : state });
    }
  }
  const final = Object.fromEntries(Object.entries(states).map(([key, value]) => [key, shrink(clean(dump(value)))]));
  return { results, states: final };
}

function costFloat(deps: { env: Record<string, string>; codeDirectory: string }, step: Step): number | PythonFloat {
  const value = costUsage(deps, step["label"] as string, step["usage"] as PyDict);
  return Number.isInteger(value) ? new PythonFloat(value) : value;
}

const replayed = replay();
const indexOf = (op: string, extra?: (step: Step) => boolean): number[] =>
  fixture.steps.map((step, index) => (step.op === op && (extra?.(step) ?? true) ? index : -1)).filter((index) => index >= 0);

function sameAsOriginal(indexes: number[]): void {
  for (const index of indexes) {
    const expected = fixture.expected[index] as Expected;
    const received = replayed.results[index];
    if (typeof expected === "object" && expected !== null && "err" in expected && "state" in expected) {
      const failure = received as { err: string; state: string | null };
      const original = expected as { err: string; state: string | null };
      expect(failure.err).toBe(original.err);
      if (original.state !== null && failure.state !== null) expect(failure.state).toBe(original.state);
    } else {
      expect(received).toEqual(expected as never);
    }
  }
}

test("the replayed transcript increments reproduce the original results and states byte for byte", () => {
  sameAsOriginal(indexOf("increment", (step) => ["A", "B", "C", "H"].includes(step["state"] as string)));
  for (const key of ["A", "B", "C", "H"]) expect(replayed.states[key]).toEqual(fixture.states[key] as never);
});

test("a repeated read of an unchanged transcript adds nothing and an incomplete last line waits for its end", () => {
  sameAsOriginal(indexOf("increment", (step) => step["file"] === "t1.jsonl" && step["state"] === "A"));
});

test("a missing transcript, an empty path and a size query behave as in the original", () => {
  sameAsOriginal([...indexOf("size"), ...indexOf("increment", (step) => step["state"] === "C")]);
});

test("a response written several times is counted once and a fuller entry corrects the earlier amount", () => {
  const state = newState();
  const path = join(root, "f", "dedupe.jsonl");
  const line = (out: number): string =>
    JSON.stringify({ type: "assistant", message: { id: "m1", model: "opus-5-5", usage: { input_tokens: 10, output_tokens: out } } }) + "\n";
  writeFileSync(path, line(5) + line(20));
  const first = incrementCost({ env: {}, codeDirectory: empty }, path, state);
  expect([first["tokens"], first["turns"]]).toEqual([30, 1]);
  appendFileSync(path, line(50));
  const second = incrementCost({ env: {}, codeDirectory: empty }, path, state);
  expect([second["tokens"], second["turns"], state["turns"]]).toEqual([30, 0, 1]);
});

test("crashing entries raise the same error classes as the original and keep earlier answers counted", () => {
  const crashes = indexOf("increment", (step) => ["D", "E", "F"].includes(step["state"] as string));
  expect(crashes.length).toBe(3);
  sameAsOriginal(crashes);
});

test("more than the identifier limit of distinct responses keeps only the newest identifiers", () => {
  expect(LIMIT_IDENTIFIERS).toBe(400);
  sameAsOriginal(indexOf("increment", (step) => step["state"] === "G"));
  expect(replayed.states["G"]).toEqual(fixture.states["G"] as never);
});

test("carriage return line endings and invalid UTF-8 bytes in a transcript are handled like the original", () => {
  sameAsOriginal(indexOf("increment", (step) => step["state"] === "I"));
});

test("pricing files that are invalid, empty or partial fall back to defaults exactly as the original does", () => {
  sameAsOriginal([...indexOf("stawki"), ...indexOf("increment", (step) => String(step["state"]).startsWith("R:"))]);
});

test("model identifiers map to price labels and unknown models get the other prefix", () => {
  sameAsOriginal(indexOf("label"));
  expect([...LABELS]).toEqual(["sonnet-5-5", "opus-5-5", "opus-4-8", "haiku"]);
});

test("the cost of a response and its token total match the original for every label and usage shape", () => {
  sameAsOriginal([...indexOf("cost_usage"), ...indexOf("tokens")]);
  expect(DEFAULT_RATES["unknown_model_rates"]).toBe("sonnet-5-5");
});
