// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { createHash } from "node:crypto";
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import * as D from "../../../src/hooks/danaco/work-mode/decisions.ts";
import { PythonFloat } from "../../../src/hooks/danaco/work-mode/python-value.ts";

type Any = Record<string, any>;
const fixture = JSON.parse(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "decisions-original.json.gz"))).toString("utf8")) as Any;
const expected = fixture["expected"] as Any;
const states = fixture["states"] as Any;
const root = mkdtempSync(join(tmpdir(), "wm-decisions-"));
const clock = { now: () => 1763467200000, monotonicNow: () => 0, setTimeout: () => () => {} };
let knobs: Any = {};
const source = (id: string, key: string) => ({ ID_ISSUES: id, issue: () => knobs[key] ?? null });
const deps = (env: Record<string, string> = {}): D.DecisionDeps => ({
  messages: danacoMessages(),
  env,
  pid: process.pid,
  clock,
  supervisor: source("e1", "sup"),
  loopGuard: source("k1", "loop"),
  resume: source("r1", "res"),
});
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const outcome = (fn: () => unknown): unknown => {
  try {
    return { ok: fn() };
  } catch (failure) {
    return { err: (failure as Error).name };
  }
};
const clean = (value: unknown): unknown => JSON.parse(JSON.stringify(value).replaceAll(root, "BASE"));

afterAll(() => rmSync(root, { recursive: true, force: true }));

test("the pending issues of every sample state match the original list for all supervisor, loop and resume sources", () => {
  (fixture["collect"] as Any[]).forEach((item, index) => {
    knobs = item["knobs"];
    const state = clone(states[item["state"]]);
    expect({ index, received: outcome(() => D.collectIssues(deps(), state, item["unread"])) }).toEqual({ index, received: expected["collect"][String(index)] });
  });
  knobs = {};
});

test("the issue view lists a header, the columns, one row per issue and the range hint, or the empty text", () => {
  expect((fixture["view_lists"] as Any[]).map((list) => D.textView(deps(), list as never))).toEqual(expected["view"]);
});

test("synchronising issues remembers when they appeared and moves closed ones into the resolved list", () => {
  const life: unknown[] = [];
  const state = clone(states["plan_escalated"]);
  knobs = { loop: { summary: "pętla" } };
  life.push(outcome(() => D.syncIssues(deps(), state, D.collectIssues(deps(), state, 1), "2025-01-01T00:00:00Z")));
  D.noteAction(state, ["plan", "s1", "zbędny"], "accepted");
  state["praca"]["dowod"] = clone(states["points"]["praca"]["dowod"]);
  knobs = {};
  life.push(outcome(() => D.syncIssues(deps(), state, D.collectIssues(deps(), state, 0), "2025-01-02T00:00:00Z")));
  life.push(clone(state["decisions"]));
  for (let n = 0; n < 25; n++) life.push(outcome(() => D.syncIssues(deps(), state, [{ id: `x${n}`, kind: "limit", title: `T${n}`, summary: "", command: "c" }])));
  life.push(clone(state["decisions"]));
  const second: Any = { decisions: { seen: {} } };
  life.push(outcome(() => D.syncIssues(deps(), second, [{ id: "a1", kind: "k", title: "t", summary: "s", command: "c" }], "T")));
  life.push(clone(second["decisions"]));
  life.push(outcome(() => D.issuesState({ decisions: "zle" } as never)));
  expect(life).toEqual(expected["life"]);
});

test("the export document, its fingerprint and its validation result match the original for every sample state", () => {
  const documents: unknown[] = [];
  for (const name of ["empty", "plan_escalated", "points", "points_agents", "limit_pending", "inactive_both"]) {
    for (const work of [false, true]) {
      const state = clone(states[name]);
      state["praca"]["wlaczona"] = work;
      knobs = name === "points" ? { loop: { summary: "x" } } : {};
      const issues = D.syncIssues(deps(), state, D.collectIssues(deps(), state, 0), "2025-01-01T00:00:00Z");
      const document = D.exportDocument(state, state["sesja"] ?? "", issues, "acct", "profil", "Tytuł", "2025-11-18T12:00:00Z");
      documents.push([name, work, document, D.fingerprint(document), D.validate(deps(), document, fixture["schema"])]);
    }
  }
  knobs = {};
  expect(documents).toEqual(expected["documents"]);
});

test("a document with a wrong version, status, id, pattern, option or extra field is reported by the schema validator", () => {
  const good = (expected["documents"] as Any[])[2]?.[2];
  const mutations: ((document: Any) => void)[] = [
    (d) => (d["version"] = 2), (d) => delete d["pending"], (d) => (d["session"].status = "zly"), (d) => (d["session"].id = ""), (d) => (d["updated_at"] = "2025-11-18"),
    (d) => (d["extra"] = 1), (d) => (d["pending"][0].point_nr = 0), (d) => (d["pending"][0].point_nr = "a"), (d) => (d["pending"][0].id = "ZZ"),
    (d) => (d["pending"][0].options = ["bad"]), (d) => (d["pending"][0].irreversible = "yes"), (d) => (d["resolved_recent"] = Array(21).fill({ id: 1 })),
    (d) => (d["resolved_recent"] = [{ id: "a", kind: "k", title: "t", resolution: "zly", resolved_at: "x" }]), (d) => (d["pending"] = "nie lista"),
    (d) => delete d["session"].title, (d) => (d["session"] = []),
  ];
  const received = mutations.map((mutate) => {
    const document = clone(good);
    mutate(document);
    return outcome(() => D.validate(deps(), document, fixture["schema"]));
  });
  expect(received).toEqual(expected["mutants"]);
});

test("the schema validator supports types, constants, enumerations, patterns, lengths, minimums, requirements and references", () => {
  const cases: [Any, unknown[]][] = [
    [{ type: ["string", "null"] }, [null, "a", 5]], [{ type: "integer" }, [1, new PythonFloat(1), true, "1", 2.5]], [{ type: "number" }, [1, 1.5, true, "x"]],
    [{ type: "boolean" }, [true, 1]], [{ type: "array", maxItems: 2, items: { type: "integer" } }, [[1, 2], [1, 2, 3], [1, "a"], "x"]],
    [{ const: 1 }, [1, new PythonFloat(1), true, 2, "1"]], [{ enum: ["a", 1, null] }, ["a", 1, true, null, "b", 2]], [{ enum: [[1, 2], { a: 1 }] }, [[1, 2], { a: 1 }, [2, 1]]],
    [{ type: "string", pattern: "^a+$", minLength: 2 }, ["aa", "a", "b", "aa\n", "ąą"]], [{ type: "integer", minimum: 5 }, [4, 5, 6, true]],
    [{ type: "object", required: ["a"], properties: { a: { type: "string" } }, additionalProperties: false }, [{ a: "x" }, {}, { a: 1 }, { a: "x", b: 2 }, []]],
    [{ $ref: "#/$defs/x", $defs: { x: { type: "string" } } }, ["a", 1]], [{ type: "wrong" }, [1]], [{ $ref: "#/$defs/nie" }, [1]],
    [{ const: "it's" }, ["it's", "x"]], [{ const: 'a"b' }, ["x"]], [{ enum: ["tab\t", "nl\n"] }, ["zle"]], [{ const: [1, "a", null, true, 1.5] }, [[]]],
  ];
  const received = cases.flatMap(([schema, values]) => values.map((value) => outcome(() => D.validate(deps(), value as never, schema as never))));
  expect(received).toEqual(expected["synthetic"]);
});

test("exporting writes the document to the system and session directories once and repeats only after a change", () => {
  mkdirSync(join(root, "x", "system"), { recursive: true });
  mkdirSync(join(root, "x", "session"), { recursive: true });
  const system = join(root, "x", "system");
  const sessionDirectory = join(root, "x", "session");
  const snapshot = (path: string): Any =>
    Object.fromEntries(readdirSync(path).sort().map((name) => {
      const raw = readFileSync(join(path, name));
      return [name, [createHash("sha256").update(raw).digest("hex"), raw.toString("utf8"), statSync(join(path, name)).mode & 0o7777]];
    }));
  const received: unknown[] = [];
  let state = clone(states["points"]);
  knobs = { loop: { summary: "x" } };
  const issues = D.syncIssues(deps(), state, D.collectIssues(deps(), state, 0), "2025-01-01T00:00:00Z");
  for (const [directory, session] of [[system, sessionDirectory], [system, sessionDirectory], ["off", sessionDirectory], [join(root, "x", "missing"), sessionDirectory], [system, join(root, "x", "missing2")], ["off", ""]] as const) {
    received.push(clean(outcome(() => D.exportIssues(deps({ DANACO_DECISIONS_DIR: directory }), state, "ab-12 cd_efgh9", issues, "acct", "profil", "Tytuł", session))));
    received.push(state["decisions"]["digest"]);
  }
  state = clone(states["empty"]);
  knobs = {};
  received.push(clean(outcome(() => D.exportIssues(deps({ DANACO_DECISIONS_DIR: system }), state, "!!!", [], "acct2", "", "", sessionDirectory))));
  received.push(clean(outcome(() => D.exportIssues(deps({ DANACO_DECISIONS_DIR: system }), state, "!!!", [], "acct2", "", "", sessionDirectory))));
  expect(received).toEqual(expected["export"]);
  expect(snapshot(system)).toEqual(expected["export_system_files"]);
  expect(snapshot(sessionDirectory)).toEqual(expected["export_session_files"]);
});

test("the export file name, the export directory variable and the constants match the original", () => {
  expect([D.exportFileName("a", "xyz"), D.exportFileName("a", "!!"), D.exportFileName("a", "abcdefghijkl"), D.exportFileName("a", "ąęż12")]).toEqual(expected["file_name"]);
  expect(["/tmp/xyz", "off"].map((value) => D.directorySystem({ DANACO_DECISIONS_DIR: value }))).toEqual(expected["directory_system"]);
  expect([D.VERSION, D.RESOLVED_LIMIT, D.PERMISSIONS_FILE, [...D.KINDS]]).toEqual(expected["constants"]);
});

test("atomic writing replaces the target with the serialised document, applies the requested permissions and leaves no temporary file", () => {
  const directory = mkdtempSync(join(root, "atomic-"));
  const target = join(directory, "document.json");
  D.writeAtomically({ pid: 4242 }, target, { version: 1, items: [] }, 0o600);
  expect(readFileSync(target, "utf8")).toBe('{\n "version": 1,\n "items": []\n}\n');
  expect(statSync(target).mode & 0o7777).toBe(0o600);
  expect(readdirSync(directory)).toEqual(["document.json"]);
});

test("atomic writing closes the temporary file and removes it when serialising the document fails", () => {
  const directory = mkdtempSync(join(root, "atomic-"));
  const target = join(directory, "document.json");
  const failing: Any = {};
  Object.defineProperty(failing, "field", {
    enumerable: true,
    get: () => {
      throw new Error("serialisation failure");
    },
  });
  const openDescriptors = (): number => readdirSync("/proc/self/fd").length;
  const before = openDescriptors();
  for (let attempt = 0; attempt < 20; attempt++) {
    expect(() => D.writeAtomically({ pid: 4242 }, target, failing as never)).toThrow("serialisation failure");
  }
  expect(openDescriptors()).toBe(before);
  expect(readdirSync(directory)).toEqual([]);
});
