// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy modułu czyszczenia transkryptu: zasłonięcie argumentów poleceń hasła w pliku, odczyt
// źródła wiadomości po `promptId`, program przebiegów opóźnionych i uruchomienie w tle.
// Oczekiwane wartości pochodzą z uruchomienia skryptu `transcript.py`.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { argumentRanges, cleanFile, cleanInBackground, originByPromptId, transcriptMain } from "../../../src/hooks/danaco/guards/transcript.ts";
import { pythonJson } from "../../../src/shared/python-json.ts";

// Ta sekcja dotyczy tematu „Katalog prób”.
/** Katalog tymczasowy prób usuwany po testach. */
const ROOT = mkdtempSync(join(tmpdir(), "guards-transcript-"));

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

/** Argumenty próbne (bez prawdziwych poświadczeń). */
const ARGUMENTS = ["Tajne-Haslo-12", "<Tajne-Haslo-34>", "Zażółć gęślą 56", "wiersz1\nwiersz2"];

/** Nazwy poleceń hasła i aliasów, których argument jest zasłaniany. */
const COMMANDS = ["/auth-set", "/auth-new", "/auth", "/Auth-Set", "/Auth-New", "/danaco:auth", "/AUTH", "/password", "/password-set",
  "/Password-Remove", "/danaco:password", "/haslo", "/haslo-nowe"];

/** Wiersze, które mają zostać bez zmian. */
const UNTOUCHED = [
  pythonJson({ type: "assistant", content: "Wpisz /auth <hasło> albo /auth-set nowe-haslo." }, false, true),
  pythonJson({ type: "queue-operation", operation: "enqueue", content: "opisz /auth w dokumentacji" }, false, true),
  pythonJson({ type: "queue-operation", operation: "enqueue", content: "/auth-delete" }, false, true),
  pythonJson({ type: "queue-operation", operation: "enqueue", content: "zwykła wiadomość" }, false, true),
];

/** Buduje wiersze kolejki i wpisy o zatrzymaniu dla wszystkich argumentów i poleceń. */
function covertLines(): string[] {
  const lines: string[] = [];
  for (const argument of ARGUMENTS) {
    for (const command of COMMANDS) {
      const content = command + " " + argument;
      lines.push(pythonJson({ type: "queue-operation", operation: "enqueue", content }));
      const blocked = "UserPromptSubmit operation blocked by hook:\n/auth: Wykonano.\n\nOriginal prompt: " + content;
      lines.push(pythonJson({ type: "system", subtype: "informational", content: blocked }, false, lines.length % 2 === 1));
    }
  }
  lines.push(pythonJson({ type: "queue-operation", operation: "enqueue", content: "<command-name>/auth</command-name>\n<command-args>Rozwiniete-9</command-args>" }, false, true));
  return lines;
}

// Ta sekcja dotyczy tematu „Zasłonięcie argumentów”.
test("Cleaning a transcript covers every password argument and keeps the file size and other lines.", () => {
  const path = join(ROOT, "t.jsonl");
  const lines = covertLines();
  writeFileSync(path, [...UNTOUCHED.slice(0, 1), ...lines, ...UNTOUCHED.slice(1)].join("\n") + "\n", "utf8");
  const size = statSync(path).size;
  expect(cleanFile(path)).toBe(lines.length);
  const content = readFileSync(path);
  expect(content.length).toBe(size);
  const text = content.toString("utf8");
  for (const secret of ["Tajne-Haslo-12", "Tajne-Haslo-34", "gęślą", "wiersz1", "wiersz2", "Rozwiniete-9"]) expect(text.includes(secret)).toBe(false);
  for (const line of text.split("\n").filter((row) => row !== "")) expect(() => JSON.parse(line)).not.toThrow();
  for (const line of UNTOUCHED) expect(text.includes(line)).toBe(true);
  expect(cleanFile(path)).toBe(0);
});

test("Cleaning a symbolic link, a missing file or a directory reports minus one.", () => {
  const path = join(ROOT, "target.jsonl");
  writeFileSync(path, "{}\n");
  symlinkSync(path, join(ROOT, "link.jsonl"));
  expect(cleanFile(join(ROOT, "link.jsonl"))).toBe(-1);
  expect(cleanFile(join(ROOT, "missing.jsonl"))).toBe(-1);
  expect(cleanFile(ROOT)).toBe(-1);
});

test("Argument ranges are byte ranges and a run of asterisks alone is not counted again.", () => {
  const line = Buffer.from('{"type":"queue-operation","content":"/auth zażółć"}', "utf8").toString("latin1");
  expect(argumentRanges(line)).toEqual([[43, 53]]);
  expect(argumentRanges('{"type":"queue-operation","content":  "/AUTH ***"}')).toEqual([]);
  expect(argumentRanges('{"type":"x","content":"Original prompt: /haslo-usun   cos"} queue-operation "content": "/auth a"')).toEqual([[94, 95], [54, 57]]);
});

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

// Ta sekcja dotyczy tematu „Program i uruchomienie w tle”.
test("The delayed program prints usage and exits with code two for unknown arguments.", () => {
  expect(transcriptMain(["transcript.py", "--bad"], () => {})).toEqual({ exitCode: 2, stderr: "Użycie: transcript.py --delayed <plik> albo --test\n" });
});

test("The delayed program cleans the file after every interval.", () => {
  const path = join(ROOT, "delayed.jsonl");
  writeFileSync(path, pythonJson({ type: "queue-operation", content: "/auth tajne-1" }) + "\n");
  const intervals: number[] = [];
  expect(transcriptMain(["transcript.py", "--delayed", path], (seconds) => intervals.push(seconds)).exitCode).toBe(0);
  expect(intervals).toEqual([1, 2, 5, 10, 20]);
  expect(readFileSync(path, "utf8")).toContain("/auth *******");
});

test("A failed background launch is reported with the Python representation of the error.", () => {
  const failing = { command: ["x"], spawnDetached: () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT", errno: -2 }); } };
  expect(cleanInBackground("/tmp/t.jsonl", failing)).toBe("[danaco-guard] nie uruchomiono czyszczenia transkryptu: FileNotFoundError(2, 'No such file or directory')");
  const calls: string[][] = [];
  expect(cleanInBackground("/tmp/t.jsonl", { command: ["runner", "clean"], spawnDetached: (argv) => calls.push(argv) })).toBeUndefined();
  expect(calls).toEqual([["runner", "clean", "--delayed", "/tmp/t.jsonl"]]);
  expect(cleanInBackground("", failing)).toBeUndefined();
});
