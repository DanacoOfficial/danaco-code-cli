// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy stanu hooków: nazwy plików, odciski narzędzi, zapis stanu guarda, blokady plików i
// serializacja JSON zgodna z serwerem.

import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileLockAvailable, flockFileLock } from "../../src/shared/file-lock.ts";
import { pythonJson } from "../../src/shared/python-json.ts";
import { HookState, STATE_ROOT_NAME, hooksStateDirectory, realPath, safeName, toolFingerprint } from "../../src/hooks/danaco/state.ts";

const SAFE_NAME_CASES: [unknown, string][] = [["","bez-sesji"],[null,"bez-sesji"],["abc","abc"],["a/b\\c","a_b_c"],["..ukryty..","ukryty"],["sesja żółw 😀","sesja____w__"],["xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx","xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"],["....","bez-sesji"],["a.b-c_d","a.b-c_d"],[".yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy","yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy"],["ok.","ok"],[0,"bez-sesji"],[5,"5"],["😀😀😀.","___"]];

const SAFE_NAME_LIMIT_CASES: [string, string][] = [["abcdefgh","abcde"],["ab..cdef","ab..c"],[".....","bez-sesji"]];

const FINGERPRINT_CASES: [string, unknown, string][] = [
  ["Bash",{"command":"ls -la","timeout":5000},"3b76320382bfcd866808c591e0e32f12"],
  ["Write",{"file_path":"/a/ż.ts","content":"x\ny\t\"z\"\\"},"1ea7d921e2119f19d8f69909d24112fc"],
  ["T",{"b":1,"a":[1,2,{"z":null,"y":true,"x":false}],"ż":"ą","A":0.5},"67452fa6507566ac8f89ca57f64d14f6"],
  ["T",{},"ec1360d48b9b9d4c5d084e07db69b465"],
  ["T",null,"3ae52a9f58d52c648c676f50e0517d09"],
  ["T",[],"d65326ef9772dd6ff5f8b9c6446722dc"],
  ["",{"\u0001":"\u001f"},"f3c8f6b2fb0e7a193770b3cd00e62510"],
  ["T",{"emoji":"😀","é":1,"z":2,"":3,"😀":4},"1b4d2cb101f9c856c1784972bbc4d1f5"],
  ["T","napis","857c2c4000bc55effaf22b5acd03124e"],
  ["T",7,"00d6a7d1ece7ba7fd9ebebdc3e57c0f2"],
];

const GUARD_STEPS: [string, Record<string, unknown>, string, string, Record<string, unknown>][] = [
  ["sesja/1",{"a":1},"guard/sesja_1.json","{\"a\": 1}",{"a":1}],
  ["sesja/1",{"b":{"ż":[1,2.5,null,true]}},"guard/sesja_1.json","{\"a\": 1, \"b\": {\"ż\": [1, 2.5, null, true]}}",{"a":1,"b":{"ż":[1,2.5,null,true]}}],
  ["sesja/1",{"a":"nadpisane \"x\"\n"},"guard/sesja_1.json","{\"a\": \"nadpisane \\\"x\\\"\\n\", \"b\": {\"ż\": [1, 2.5, null, true]}}",{"a":"nadpisane \"x\"\n","b":{"ż":[1,2.5,null,true]}}],
  ["",{"pusta":1e-7},"guard/bez-sesji.json","{\"pusta\": 1e-07}",{"pusta":1e-7}],
];

function withDirectory(action: (directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "danaco-hook-state-"));
  try {
    action(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("safeName turns an identifier into the same state file name as the server", () => {
  for (const [value, wanted] of SAFE_NAME_CASES) expect(safeName(value)).toBe(wanted);
  for (const [value, wanted] of SAFE_NAME_LIMIT_CASES) expect(safeName(value, 5)).toBe(wanted);
});

test("toolFingerprint yields the same fingerprint as the server for a tool name and its input", () => {
  for (const [name, input, wanted] of FINGERPRINT_CASES) expect(toolFingerprint(name, input)).toBe(wanted);
});

test("toolFingerprint does not depend on the order of keys in the tool input", () => {
  expect(toolFingerprint("T", { a: 1, b: 2 })).toBe(toolFingerprint("T", { b: 2, a: 1 }));
});

test("pythonJson writes separators, small fractions and non-ASCII text the way the server does", () => {
  expect(pythonJson({ b: [1, 2.5, null, true], "ż": "ą\n" })).toBe('{"b": [1, 2.5, null, true], "ż": "ą\\n"}');
  expect(pythonJson({ n: 1e-7, m: 0.0001, k: -2.5e-10 })).toBe('{"n": 1e-07, "m": 0.0001, "k": -2.5e-10}');
  expect(pythonJson({ b: 1, a: 2, "😀": 3, "é": 4 }, true)).toBe('{"a": 2, "b": 1, "é": 4, "😀": 3}');
});

test("updateGuardState writes the same file bytes as the server after each change", () => {
  withDirectory((directory) => {
    const state = new HookState(directory);
    for (const [session, step, path, bytes, read] of GUARD_STEPS) {
      const returned = state.updateGuardState(session, (current) => Object.assign(current, step));
      const file = state.guardStatePath(session);
      expect(relative(directory, file)).toBe(path);
      expect(readFileSync(file, "utf8")).toBe(bytes);
      expect(state.readGuardState(session)).toEqual(read);
      expect(returned).toEqual(read);
      expect(existsSync(file + ".lock")).toBe(true);
    }
  });
});

test("readGuardState returns an empty state when the file is missing or does not hold an object", () => {
  withDirectory((directory) => {
    const state = new HookState(directory);
    expect(state.readGuardState("missing")).toEqual({});
    const file = state.guardStatePath("invalid");
    mkdirSync(dirname(file), { recursive: true });
    for (const text of ["[1, 2]", '"text"', "{broken"]) {
      writeFileSync(file, text);
      expect(state.readGuardState("invalid")).toEqual({});
    }
  });
});

test("hooksStateDirectory prefers the configured variable and otherwise uses the account configuration directory", () => {
  withDirectory((directory) => {
    expect(hooksStateDirectory({ DANACO_HOOKS_STATE: join(directory, "explicit") }, "/unused")).toBe(realPath(join(directory, "explicit")));
    expect(hooksStateDirectory({}, directory)).toBe(join(realPath(directory), STATE_ROOT_NAME));
  });
});

test("realPath keeps the part of a path that does not exist yet", () => {
  withDirectory((directory) => {
    expect(realPath(join(directory, "a", "b"))).toBe(join(realPath(directory), "a", "b"));
  });
});

test("the file lock runs the action, returns its result and releases the lock after a failure", () => {
  withDirectory((directory) => {
    const lock = join(directory, "state.lock");
    expect(flockFileLock.exclusive(lock, () => 7)).toBe(7);
    expect(() => flockFileLock.exclusive(lock, () => { throw new Error("boom"); })).toThrow("boom");
    expect(flockFileLock.exclusive(lock, () => 8)).toBe(8);
    expect(typeof fileLockAvailable()).toBe("boolean");
  });
});

test("tryExclusive refuses at once while the lock is held and succeeds after it is released", () => {
  withDirectory((directory) => {
    const lock = join(directory, "state.lock");
    const inner = flockFileLock.exclusive(lock, () => flockFileLock.tryExclusive(lock, () => "ran"));
    expect(inner).toEqual(fileLockAvailable() ? { ok: false } : { ok: true, value: "ran" });
    expect(flockFileLock.tryExclusive(lock, () => "ran")).toEqual({ ok: true, value: "ran" });
    expect(() => flockFileLock.tryExclusive(lock, () => { throw new Error("boom"); })).toThrow("boom");
    expect(flockFileLock.tryExclusive(lock, () => 1)).toEqual({ ok: true, value: 1 });
  });
});
