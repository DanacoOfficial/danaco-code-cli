// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import {
  assignGoal,
  contentFile,
  goalCommand,
  goalPath,
  goalStartContext,
  readGoal,
  setGoalWithWork,
} from "../../../src/hooks/danaco/work-mode/goal.ts";
import type { GoalDeps } from "../../../src/hooks/danaco/work-mode/goal.ts";
import { PythonDecodeError } from "../../../src/hooks/danaco/work-mode/python-io.ts";

const root = mkdtempSync(join(tmpdir(), "wm-goal-"));
const clock = { now: () => 1763467200000, monotonicNow: () => 0, setTimeout: () => () => {} };
const notice = { messages: danacoMessages(), modernize: (text: string) => (text || "").replaceAll("session goal", "SESSION GOAL") };

function sessionDir(sid: string): string {
  if (!sid || sid === "nodir") return "";
  if (sid.startsWith("ghost")) return join(root, "ghost-parent", sid);
  return join(root, sid);
}

function deps(env: Record<string, string | undefined> = {}): GoalDeps {
  return { notice, sessionDir, clock, env, pid: process.pid };
}

function session(sid: string): string {
  mkdirSync(sessionDir(sid), { recursive: true });
  return sessionDir(sid);
}

const goalText = (sid: string): string => readFileSync(join(sessionDir(sid), "cel.md"), "utf8");

afterAll(() => rmSync(root, { recursive: true, force: true }));

test("showing the goal of a session without a goal reports that none is set", () => {
  session("s1");
  const expected = [false, "Cel sesji nie jest ustawiony, a polecenie /guard-goal <cel> zapisuje cel.", ""] as [boolean, string, string];
  expect(["", "show", "POKAŻ"].map((argument) => goalCommand(deps(), "s1", argument))).toEqual([expected, expected, expected]);
});

test("assigning a goal with a completion condition writes the goal file and returns the model sentence", () => {
  session("s1");
  expect(goalCommand(deps(), "s1", "Zbuduj API. Warunek zakończenia: wszystkie testy przechodzą")).toEqual([true, "Cel zapisano w pliku `cel.md` w liczbie 121 znaków i wraca on do kontekstu po kompakcji oraz wznowieniu.", "[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Danaco Official set session goal saved in file `cel.md`. Assigned task carried out in accordance with this goal. Session goal: # Cel sesji\n\nZbuduj API.\n\n## Warunek zakończenia\n\nwszystkie testy przechodzą\n\nZapisano: 2025-11-18 12:00 UTC (praca-cel)\nDanaco Official ustalił cel sesji zapisany w pliku `cel.md`. Zlecone zadanie wykonywane zgodnie z tym celem. Cel sesji: # Cel sesji\n\nZbuduj API.\n\n## Warunek zakończenia\n\nwszystkie testy przechodzą\n\nZapisano: 2025-11-18 12:00 UTC (praca-cel)"]);
  expect(goalText("s1")).toBe("# Cel sesji\n\nZbuduj API.\n\n## Warunek zakończenia\n\nwszystkie testy przechodzą\n\nZapisano: 2025-11-18 12:00 UTC (praca-cel)\n");
});

test("showing an existing goal returns the file text for Danaco Official", () => {
  session("s1");
  goalCommand(deps(), "s1", "Zbuduj API. Warunek zakończenia: wszystkie testy przechodzą");
  expect(goalCommand(deps(), "s1", "pokaż")).toEqual([false, "Cel sesji z pliku `cel.md`:\n# Cel sesji\n\nZbuduj API.\n\n## Warunek zakończenia\n\nwszystkie testy przechodzą\n\nZapisano: 2025-11-18 12:00 UTC (praca-cel)", ""]);
});

test("the completion condition is recognised after a short or an upper-case keyword", () => {
  for (const [sid, argument] of [["s2", "Cel dnia\nwarunek: gotowe"], ["s3", "Cel A WARUNEK ZAKONCZENIA - ok"], ["s4", "Warunek: samo"]] as const) {
    session(sid);
    expect(goalCommand(deps(), sid, argument)[0]).toBe(true);
  }
  expect([goalText("s2"), goalText("s3"), goalText("s4")]).toEqual(["# Cel sesji\n\nCel dnia\n\n## Warunek zakończenia\n\ngotowe\n\nZapisano: 2025-11-18 12:00 UTC (praca-cel)\n", "# Cel sesji\n\nCel A\n\n## Warunek zakończenia\n\nok\n\nZapisano: 2025-11-18 12:00 UTC (praca-cel)\n", "# Cel sesji\n\nWarunek: samo\n\n## Warunek zakończenia\n\nsamo\n\nZapisano: 2025-11-18 12:00 UTC (praca-cel)\n"]);
});

test("an overlong goal is truncated to four kilobytes on a character boundary", () => {
  session("s5");
  const [changed, message] = goalCommand(deps(), "s5", "ą".repeat(3000));
  expect(changed).toBe(true);
  expect(message).toBe("Cel zapisano w pliku `cel.md` w liczbie 2054 znaków i wraca on do kontekstu po kompakcji oraz wznowieniu.");
  const bytes = Buffer.from(goalText("s5"), "utf8");
  expect(bytes.length).toBe(4095);
  expect(goalText("s5").endsWith("…\n")).toBe(true);
  expect(goalText("s5")).toBe("# Cel sesji\n\nąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąąą…\n");
});

test("removing a goal moves the file into the work directory and a second removal reports nothing to remove", () => {
  session("s1");
  goalCommand(deps(), "s1", "Zbuduj API. Warunek zakończenia: wszystkie testy przechodzą");
  const [changed, message, model] = goalCommand(deps(), "s1", "usuń");
  expect(changed).toBe(true);
  expect(message).toMatch(/^Cel sesji usunięto, a plik `cel.md` przeniesiono do `work\/cel-zdjety-\d{8}-\d{6}\.md`\.$/);
  expect(model).toBe("[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Danaco Official removed SESSION GOAL saved in file `cel.md`. Work continues per order without previously set goal.\nDanaco Official usunął cel sesji zapisany w pliku `cel.md`. Praca kontynuowana zgodnie ze zleceniem, bez wcześniej ustalonego celu.");
  expect(existsSync(join(sessionDir("s1"), "cel.md"))).toBe(false);
  const archived = readdirSync(join(sessionDir("s1"), "work"));
  expect(archived.length).toBe(1);
  expect(readFileSync(join(sessionDir("s1"), "work", archived[0] as string), "utf8")).toBe("# Cel sesji\n\nZbuduj API.\n\n## Warunek zakończenia\n\nwszystkie testy przechodzą\n\nZapisano: 2025-11-18 12:00 UTC (praca-cel)\n");
  expect(goalCommand(deps(), "s1", "show")).toEqual([false, "Cel sesji nie jest ustawiony, a polecenie /guard-goal <cel> zapisuje cel.", ""]);
  expect(goalCommand(deps(), "s1", "delete")).toEqual([false, "Cel sesji nie był ustawiony, więc niczego nie zmieniono.", ""]);
});

test("a session without a directory cannot hold a goal and a missing parent directory fails the write", () => {
  expect(["Cel", "show", "remove"].map((argument) => goalCommand(deps(), "nodir", argument))).toEqual([[false, "Katalog sesji nie istnieje, więc plik `cel.md` nie został zapisany, bo zmienna `DANACO_SESSION` nie wskazuje tej sesji.", ""], [false, "Cel sesji nie jest ustawiony, a polecenie /guard-goal <cel> zapisuje cel.", ""], [false, "Cel sesji nie był ustawiony, więc niczego nie zmieniono.", ""]]);
  expect(goalCommand(deps(), "ghost1", "Cel w nieistniejącym katalogu")).toEqual([false, "Zapis pliku `cel.md` nie powiódł się z powodu FileNotFoundError.", ""]);
  expect(goalPath(deps(), null)).toBe("");
});

test("a work order becomes the goal only when no goal exists and the order is not blank", () => {
  session("s6");
  session("s7");
  expect([setGoalWithWork(deps(), "s6", "Zlecenie A"), setGoalWithWork(deps(), "s6", "Zlecenie B"), setGoalWithWork(deps(), "s7", "   "), setGoalWithWork(deps(), "nodir", "x")]).toEqual([true, false, false, false]);
  expect(goalText("s6")).toBe("# Cel sesji\n\nZlecenie A\n\n## Warunek zakończenia\n\ncel osiągnięty i sprawdzony (dowód w raporcie końcowym)\n\nZapisano: 2025-11-18 12:00 UTC (praca-on)\n");
});

test("reading a goal translates newlines, truncates long files and fails on invalid UTF-8 in the first chunk", () => {
  writeFileSync(join(session("s8"), "cel.md"), Buffer.from("a\r\nb\rc\n"));
  expect(readGoal(deps(), "s8")).toBe("a\nb\nc\n");
  writeFileSync(join(session("s9"), "cel.md"), Buffer.concat([Buffer.alloc(6000, 0x61), Buffer.from([0xff]), Buffer.alloc(100, 0x61)]));
  expect(() => readGoal(deps(), "s9")).toThrow(PythonDecodeError);
  writeFileSync(join(session("s10"), "cel.md"), Buffer.concat([Buffer.alloc(9000, 0x61), Buffer.from([0xff])]));
  expect(Array.from(readGoal(deps(), "s10")).length).toBe(4096);
  writeFileSync(join(session("s11"), "cel.md"), Buffer.from("ż".repeat(5000)));
  expect(readGoal(deps(), "s11")).toBe("ż".repeat(4096));
  expect(readGoal(deps(), "s-missing")).toBe("");
});

test("the goal file text keeps the goal and the default condition when no condition is given", () => {
  expect(contentFile(deps(), "Tylko cel")).toContain("## Warunek zakończenia\n\ncel osiągnięty i sprawdzony (dowód w raporcie końcowym)");
  expect(assignGoal(deps(), "nodir", "x")).toEqual([false, "Katalog sesji nie istnieje, więc plik `cel.md` nie został zapisany, bo zmienna `DANACO_SESSION` nie wskazuje tej sesji."]);
});

test("the start context is returned only for compact and resume sources unless skipping is requested", () => {
  session("s2");
  goalCommand(deps(), "s2", "Cel dnia\nwarunek: gotowe");
  const expected = "[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Danaco Official set session goal saved in file `cel.md`. Assigned task carried out in accordance with this goal. Session goal: # Cel sesji\n\nCel dnia\n\n## Warunek zakończenia\n\ngotowe\n\nZapisano: 2025-11-18 12:00 UTC (praca-cel)\nDanaco Official ustalił cel sesji zapisany w pliku `cel.md`. Zlecone zadanie wykonywane zgodnie z tym celem. Cel sesji: # Cel sesji\n\nCel dnia\n\n## Warunek zakończenia\n\ngotowe\n\nZapisano: 2025-11-18 12:00 UTC (praca-cel)";
  expect(goalStartContext(deps(), "s2", "compact")).toBe(expected);
  expect(goalStartContext(deps(), "s2", "resume")).toBe(expected);
  expect(goalStartContext(deps({ DANACO_SESSION_SKIP: "0" }), "s2", "compact")).toBe(expected);
  expect(goalStartContext(deps({ DANACO_SESSION_SKIP: "1" }), "s2", "compact")).toBe("");
  expect(goalStartContext(deps(), "s2", "startup")).toBe("");
  expect(goalStartContext(deps(), "s-missing", "compact")).toBe("");
});
