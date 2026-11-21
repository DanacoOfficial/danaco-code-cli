// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy modułu znacznika sesji: zakres z pliku cgroup, tryby decyzji i znacznik nadzorcy.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decision, processScope, supervisorResult } from "../../src/hooks/danaco/session-marker.ts";
import type { SessionMarkerContext } from "../../src/hooks/danaco/session-marker.ts";
import { pythonJson } from "../../src/shared/python-json.ts";

// Ta sekcja dotyczy tematu „Otoczenie prób”.
/** Stała dotyczy: katalog tymczasowy prób usuwany po testach. */
const ROOT = mkdtempSync(join(tmpdir(), "session-marker-"));

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

/** Stały czas prób (sekundy). */
const NOW = 1_800_000_000.25;

/** Stała dotyczy: zakres sesji próbnej. */
const SCOPE = "danaco-agent-proj-prof-0123abcd";

/** Stała dotyczy: drugi zakres sesji próbnej. */
const OTHER = "danaco-agent-proj-prof-89abcdef";

/** Stała dotyczy: czas startu procesu próbnego zapisany w `stat`. */
const START = 31;

/** Tworzy otoczenie z własnym katalogiem `/proc` i plikiem cgroup. */
function setup(name: string): { context: SessionMarkerContext; markers: string; cgroup: (text: string) => void } {
  const base = join(ROOT, name);
  const markers = join(base, "markers");
  mkdirSync(join(base, "proc", "1"), { recursive: true });
  mkdirSync(markers, { recursive: true });
  const fields = Array.from({ length: 30 }, (_, index) => String(index === 19 ? START : 0)).join(" ");
  writeFileSync(join(base, "proc", "1", "stat"), "1 (init (x)) " + fields + "\n");
  const cgroupFile = join(base, "cgroup");
  const context: SessionMarkerContext = {
    directory: markers,
    procRoot: join(base, "proc"),
    cgroupFile,
    requireRoot: false,
    now: () => NOW,
  };
  return { context, markers, cgroup: (text) => writeFileSync(cgroupFile, text) };
}

// Ta sekcja dotyczy tematu „Zakres procesu”.
test("The process scope is taken from the last path field of a cgroup line ending with a session scope.", () => {
  const { context, cgroup } = setup("scope");
  const cases: [string, string | null][] = [
    ["0::/user.slice/danaco-agent-proj-prof-0123abcd.scope\n", SCOPE],
    ["0::/system.slice/other.service\n", null],
    ["1:name=x:/a/danaco-agent-proj-prof-0123abcd.scope\n2::/b", SCOPE],
    ["  0::/x/danaco-agent-Q_.:z.scope  \n", "danaco-agent-Q_.:z"],
    ["0::/danaco-agent-proj-prof-0123abcd.scope/sub\n", null],
  ];
  for (const [text, expected] of cases) {
    cgroup(text);
    expect(processScope(context)).toBe(expected);
  }
});

// Ta sekcja dotyczy tematu „Tryby decyzji”.
test("A valid marker gives the marker mode with fields taken from the marker.", () => {
  const { context, markers, cgroup } = setup("valid");
  cgroup("0::/user.slice/" + SCOPE + ".scope\n");
  writeFileSync(join(markers, SCOPE), pythonJson({ scope: SCOPE, pid: 1, start: START, profile: "danaco-official/p" }));
  const value = decision(context);
  expect(value.mode).toBe("znacznik");
  expect([value.scope, value.marker?.["profile"]]).toEqual([SCOPE, "danaco-official/p"]);
});

test("An invalid marker in a session scope gives the mode without a marker.", () => {
  const { context, markers, cgroup } = setup("invalid");
  cgroup("0::/user.slice/" + SCOPE + ".scope\n");
  const raw: string[] = [
    pythonJson({ scope: OTHER, pid: 1, start: START }),
    pythonJson({ scope: SCOPE, pid: true, start: START }),
    '{"scope": "' + SCOPE + '", "pid": 1, "start": ' + String(START) + ".0}",
    pythonJson({ scope: SCOPE, pid: 1, start: START + 1 }),
    "[1, 2]",
    "{bad json",
  ];
  for (const text of raw) {
    writeFileSync(join(markers, SCOPE), text);
    const value = decision(context);
    expect([value.mode, value.marker]).toEqual(["brak-znacznika", null]);
    expect(value.scope).toBe(SCOPE);
  }
});

test("A marker reached through a symbolic link or not owned by root is rejected.", () => {
  const { context, markers, cgroup } = setup("link");
  cgroup("0::/user.slice/" + SCOPE + ".scope\n");
  writeFileSync(join(markers, "target"), pythonJson({ scope: SCOPE, pid: 1, start: START }));
  symlinkSync(join(markers, "target"), join(markers, SCOPE));
  expect(decision(context).mode).toBe("brak-znacznika");
  rmSync(join(markers, SCOPE));
  writeFileSync(join(markers, SCOPE), pythonJson({ scope: SCOPE, pid: 1, start: START }));
  expect(decision(context).mode).toBe("znacznik");
  expect(decision(context, "self", markers, null, true).mode).toBe("brak-znacznika");
});

test("A process outside a session scope gets the account mode without a marker.", () => {
  const { context, cgroup } = setup("account");
  cgroup("0::/system.slice/x.service\n");
  const value = decision(context);
  expect([value.mode, value.scope, value.marker]).toEqual(["konto", null, null]);
});

// Ta sekcja dotyczy tematu „Znacznik nadzorcy”.
test("A supervisor marker requires the verifier profile, a true pipe flag and a result hash.", () => {
  const { context, markers } = setup("supervisor");
  const scope = "danaco-agent-supervisor-0123abcd";
  const hash = "a".repeat(64);
  const cases: [Record<string, unknown>, boolean][] = [
    [{ scope, profile: "danaco-official/subagent-verifier-x1", pipe: true, result_sha256: hash }, true],
    [{ scope, profile: "danaco-official/subagent-verifier-x1", pipe: 1, result_sha256: hash }, false],
    [{ scope, profile: "danaco-official/other", pipe: true, result_sha256: hash }, false],
    [{ scope, profile: "danaco-official/subagent-verifier-x1\n", pipe: true, result_sha256: hash + "\n" }, true],
  ];
  for (const [data, accepted] of cases) {
    writeFileSync(join(markers, scope), pythonJson(data));
    expect(supervisorResult(context, scope) !== null).toBe(accepted);
  }
  expect(supervisorResult(context, "danaco-agent-supervisor-xyz")).toBeNull();
});
