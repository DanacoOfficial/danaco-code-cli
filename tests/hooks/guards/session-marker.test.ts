// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy modułu znacznika sesji: zakres z pliku cgroup, tryby decyzji, odblokowanie w znaczniku,
// listy kont w trybie `konto`, zapis i unieważnienie znaczników, znacznik nadzorcy i sprzątanie.
// Oczekiwane wartości pochodzą z uruchomienia skryptu `session_marker.py`.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  alwaysUnlocked,
  computerAccess,
  deadMarkers,
  decision,
  describe as describeDecision,
  invalidateUnlocks,
  logDecision,
  processScope,
  recordUnlock,
  save,
  supervisorResult,
  unlockedByMarker,
} from "../../../src/hooks/danaco/guards/session-marker.ts";
import type { SessionMarkerContext } from "../../../src/hooks/danaco/guards/session-marker.ts";
import { pythonJson } from "../../../src/shared/python-json.ts";

// Ta sekcja dotyczy tematu „Otoczenie prób”.
/** Katalog tymczasowy prób usuwany po testach. */
const ROOT = mkdtempSync(join(tmpdir(), "guards-marker-"));

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

/** Stały czas prób (sekundy). */
const NOW = 1_800_000_000.25;

/** Zakres sesji próbnej. */
const SCOPE = "danaco-agent-proj-prof-0123abcd";

/** Drugi zakres sesji próbnej. */
const OTHER = "danaco-agent-proj-prof-89abcdef";

/** Czas startu procesu próbnego zapisany w `stat`. */
const START = 31;

/** Tworzy otoczenie z własnym katalogiem `/proc`, plikiem cgroup i dziennikiem w pamięci. */
function setup(name: string): { context: SessionMarkerContext; markers: string; cgroup: (text: string) => void; logs: string[] } {
  const base = join(ROOT, name);
  const markers = join(base, "markers");
  mkdirSync(join(base, "proc", "1"), { recursive: true });
  mkdirSync(markers, { recursive: true });
  const fields = Array.from({ length: 30 }, (_, index) => String(index === 19 ? START : 0)).join(" ");
  writeFileSync(join(base, "proc", "1", "stat"), "1 (init (x)) " + fields + "\n");
  const cgroupFile = join(base, "cgroup");
  const logs: string[] = [];
  const context: SessionMarkerContext = {
    directory: markers,
    procRoot: join(base, "proc"),
    cgroupFile,
    requireRoot: false,
    now: () => NOW,
    syslog: (_ident, _facility, _priority, text) => logs.push(text),
    accounts: {
      alwaysUnlocked: (account) => account === "alwaysuser",
      computerAccess: () => ["tester"],
      sshPasswordAccount: () => "sshacct",
      identityGroups: () => ["idgroup"],
    },
  };
  return { context, markers, cgroup: (text) => writeFileSync(cgroupFile, text), logs };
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
  const { context, markers, cgroup, logs } = setup("valid");
  cgroup("0::/user.slice/" + SCOPE + ".scope\n");
  writeFileSync(join(markers, SCOPE), pythonJson({ scope: SCOPE, pid: 1, start: START, profile: "danaco-official/p", always_unlocked: true, computer: 0, unlocked_until: NOW + 10 }));
  const value = decision(context);
  expect(value.mode).toBe("znacznik");
  expect(unlockedByMarker(context, value)).toBe(true);
  expect(unlockedByMarker(context, value, NOW + 11)).toBe(false);
  expect(alwaysUnlocked(context, "tester", value)).toBe(true);
  expect(computerAccess(context, "tester", value)).toBe(false);
  expect(describeDecision(value)).toBe("tryb=znacznik zakres=" + SCOPE + " profile=danaco-official/p");
  logDecision(context, value, "tester", "odblokowana=nie");
  expect(logs).toEqual(["tryb=znacznik zakres=" + SCOPE + " profile=danaco-official/p konto=tester odblokowana=nie"]);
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
    expect(alwaysUnlocked(context, "alwaysuser", value)).toBe(false);
    expect(computerAccess(context, "tester", value)).toBe(false);
    expect(describeDecision(value)).toBe("tryb=brak-znacznika zakres=" + SCOPE + " profile=-");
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

test("A process outside a session scope uses the account lists of the guards.", () => {
  const { context, cgroup } = setup("account");
  cgroup("0::/system.slice/x.service\n");
  const value = decision(context);
  expect([value.mode, alwaysUnlocked(context, "alwaysuser", value), computerAccess(context, "tester", value), describeDecision(value)])
    .toEqual(["konto", true, true, "tryb=konto zakres=- profile=-"]);
  expect(computerAccess(context, "nobody", value)).toBe(false);
});

test("An unlock time stored as a boolean is not a valid unlock and a null profile is described as None.", () => {
  const { context, markers, cgroup } = setup("until");
  cgroup("0::/user.slice/" + SCOPE + ".scope\n");
  writeFileSync(join(markers, SCOPE), pythonJson({ scope: SCOPE, pid: 1, start: START, unlocked_until: true }));
  expect(unlockedByMarker(context, decision(context))).toBe(false);
  writeFileSync(join(markers, SCOPE), pythonJson({ scope: SCOPE, pid: 1, start: START, unlocked_until: NOW + 0.5, profile: null }));
  const value = decision(context);
  expect(unlockedByMarker(context, value)).toBe(true);
  expect(describeDecision(value)).toBe("tryb=znacznik zakres=" + SCOPE + " profile=None");
});

// Ta sekcja dotyczy tematu „Zapis i unieważnienie”.
test("Recording an unlock stores the truncated expiry time in the marker of the client scope.", () => {
  const { context, markers, cgroup } = setup("record");
  cgroup("0::/user.slice/" + SCOPE + ".scope\n");
  writeFileSync(join(markers, SCOPE), pythonJson({ scope: SCOPE, pid: 1, start: START, name: "zażółć" }));
  expect(recordUnlock(context, 4242, 3600.7)).toBe(true);
  expect(readFileSync(join(markers, SCOPE), "utf8")).toBe(pythonJson({ scope: SCOPE, pid: 1, start: START, name: "zażółć", unlocked_until: Math.trunc(NOW + 3600.7) }));
  expect(() => save("bad name", {}, markers)).toThrow("zła nazwa zakresu: bad name");
});

test("Invalidating unlocks clears the expiry time in every other marker that has one.", () => {
  const { context, markers } = setup("invalidate");
  writeFileSync(join(markers, SCOPE), pythonJson({ scope: SCOPE, unlocked_until: 9 }));
  writeFileSync(join(markers, OTHER), pythonJson({ scope: OTHER, unlocked_until: 5, name: "zażółć" }));
  writeFileSync(join(markers, "danaco-agent-proj-prof-00000000"), pythonJson({ unlocked_until: null }));
  writeFileSync(join(markers, "danaco-agent-proj-prof-11111111"), "[");
  writeFileSync(join(markers, "not-a-scope"), pythonJson({ unlocked_until: 9 }));
  expect(invalidateUnlocks(context, SCOPE)).toBe(1);
  expect(readFileSync(join(markers, OTHER), "utf8")).toBe('{"scope": "' + OTHER + '", "unlocked_until": null, "name": "zażółć"}');
  expect(readFileSync(join(markers, SCOPE), "utf8")).toContain('"unlocked_until": 9');
});

// Ta sekcja dotyczy tematu „Znacznik nadzorcy i sprzątanie”.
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

test("Dead markers include stale temporary files and markers without a live process or recent result.", () => {
  const { context, markers } = setup("dead");
  writeFileSync(join(markers, "danaco-agent-proj-prof-00000000"), pythonJson({ unlocked_until: null }));
  writeFileSync(join(markers, "danaco-agent-proj-prof-11111111"), "[");
  writeFileSync(join(markers, "danaco-agent-proj-prof-22222222"), pythonJson({ pid: 1, start: START + 5, result_sha256: "x", end: NOW - 100 }));
  writeFileSync(join(markers, "danaco-agent-proj-prof-33333333"), pythonJson({ pid: 1, start: START + 5, result_sha256: "x", end: NOW - 90000 }));
  writeFileSync(join(markers, "danaco-agent-proj-prof-44444444"), pythonJson({ pid: 1, start: START }));
  writeFileSync(join(markers, ".danaco-agent-proj-prof-55555555.tmp"), "{}");
  utimesSync(join(markers, ".danaco-agent-proj-prof-55555555.tmp"), NOW - 7200, NOW - 7200);
  writeFileSync(join(markers, ".danaco-agent-proj-prof-66666666.tmp"), "{}");
  utimesSync(join(markers, ".danaco-agent-proj-prof-66666666.tmp"), NOW - 60, NOW - 60);
  expect(deadMarkers(context).sort()).toEqual([
    ".danaco-agent-proj-prof-55555555.tmp",
    "danaco-agent-proj-prof-00000000",
    "danaco-agent-proj-prof-11111111",
    "danaco-agent-proj-prof-33333333",
  ]);
});
