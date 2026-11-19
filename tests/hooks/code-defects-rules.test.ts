// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy reguł wykrywania wad kodu: komentarze, nazwy, komunikaty commitów i udział komentarzy.

import { expect, test } from "bun:test";
import { detectCommitMessage, detectDefects } from "../../src/hooks/danaco/quality/code-defects/detect.ts";
import type { DetectInput } from "../../src/hooks/danaco/quality/code-defects/detect.ts";
import { defectSettings } from "../../src/hooks/danaco/quality/code-defects/settings.ts";
import { addedLines } from "../../src/hooks/danaco/quality/code-defects/added.ts";

// Reguły treści zdań sprawdzają osobne testy niżej; w tym miejscu są wyłączone, aby przypadki
// starszych reguł nie otrzymywały dodatkowych trafień za styl komentarza.
const PROSE_RULES = "verbless-comment,enumeration-comment,module-template,image-word,comment-share";

const SETTINGS = defectSettings({ DANACO_CODE_DEFECTS_DISABLED_RULES: PROSE_RULES });

/** Zwraca trafienia w postaci `reguła@wiersz`, a ostrzeżenia ze znakiem zapytania po regule. */
function found(text: string, style: "slash" | "hash" = "hash", extra: Partial<DetectInput> = {}): string[] {
  const input: DetectInput = {
    text,
    path: "/project/file." + (style === "hash" ? "py" : "ts"),
    style,
    newFile: false,
    danacoStandard: false,
    cliOutput: false,
    added: null,
    ...extra,
  };
  return detectDefects(input, SETTINGS).map((defect) => defect.rule + (defect.severity === "warn" ? "?" : "") + "@" + defect.line);
}

/** Komentarze z kodu pisanego przez modele i oczekiwane trafienia (wiersz pierwszy). */
const DEFECTIVE_COMMENTS: [string, string[]][] = [
  ["Decyzja T-1 pkt 6: pola NotebookEdit to file_path, source, action (wyjątek od D-11).", ["label-with-hyphen@1", "noun-number@1"]],
  ["Czysty wynik (D-12): brak nalotu w trybach text i compact oraz verbosity normal i quiet.", ["label-with-hyphen@1"]],
  ["D-11: pola wejścia wbudowanych TaskCreate/TaskGet/TaskUpdate zachowane w schematach.", ["label-with-hyphen@1"]],
  ["Przebieg wyszukiwania z powiadomieniami postępu (PW-01): ticker opisuje liczniki.", ["label-with-hyphen@1"]],
  ["Testy odnośników `resource_link` i postępu narzędzia `Stat` (PW-33): bloki dla istniejących plików.", ["label-with-hyphen@1"]],
  ["Autopilot (P5) to pakiet istniejących poleceń: każde działa dokładnie tak, jak wpisane ręcznie.", ["label-in-position@1"]],
  ["P8: DANACO_NADZOR_DOMYSLNIE=<minuty>", ["label-in-position@1"]],
  ["po wyłączeniu wracają wyjątki i praca agentów sprzed niego (A0).", ["label-in-position@1"]],
  ["Zespół ról (`/team`, PA §A4.13 i §A4.17, faza A8): mechanizm zespołu agentów w tle.", ["label-in-position@1"]],
  ["Ustalenie 12: równoległe operacje tej samej puli nie nadpisują zrzutów ani wyników.", ["noun-number@1"]],
  ["etap 1: znaków opisu narzędzia kategorii (pierwsze zdanie opisu kategorii)", ["noun-number@1"]],
  ["Ustalenia 3 i 4: przeładowanie przydziału i zmiana kategorii wysyłają powiadomienia.", ["noun-number@1"]],
  ["Alias ssh komputera (decyzja 10 w sprawie kluczy SSH, 16.10.2026).", ["noun-number@1"]],
  ["przechodzi do modelu, a kontekst informuje o przerwaniu bieżącego działania (Z-2).", ["label-with-hyphen@1"]],
  ["Tworzy krok 3 planu z tytułem.", ["noun-number@1"]],
];

/** Komentarze z kodu wzorcowego, które nie są wadami (fałszywe trafienia prototypu). */
const CLEAN_COMMENTS: string[] = [
  "Wykonanie `AgentResult`; `waitCap` pozwala trybowi FOLLOW czekać dłużej niż reguła 3 s.",
  "Wspólny interfejs retrieverów: leksykalnego (BM25) i przyszłego wektorowego.",
  "Zapisuje tekst UTF-8 do pliku przez plik tymczasowy i zmianę nazwy.",
  "Hash SHA-256 (hex) treści; identyczna treść daje identyczny hash.",
  "Plan to ponumerowane punkty (nagłówek `## 1. Tytuł`, `### Punkt 2: Tytuł` albo wiersz `3. Tytuł`).",
  "noqa: BLE001 - błąd agenta nie blokuje tury, ale podnosi jawny alarm",
  "type: ignore[assignment]",
  "Pola:",
  "Odpowiada za parsowanie nagłówka. Zwraca wartość.",
];

test("comments with invented designations and numbered references from model-written code are found", () => {
  for (const [comment, expected] of DEFECTIVE_COMMENTS) expect(found("# " + comment + "\n")).toEqual(expected);
});

test("comments from the reference code, tool directives and quoted examples are not defects", () => {
  for (const comment of CLEAN_COMMENTS) expect(found("# " + comment + "\n")).toEqual([]);
});

test("allowed designations from the configuration are not defects and the list can be changed", () => {
  expect(found("# Zapisuje wynik w UTF-8 (UTF-8).\n")).toEqual([]);
  const settings = defectSettings({ DANACO_CODE_DEFECTS_ALLOW_LABELS: "XY-1", DANACO_CODE_DEFECTS_DISABLED_RULES: PROSE_RULES });
  const input: DetectInput = { text: "# Etykieta XY-1 i UTF-8.\n", path: "/p/a.py", style: "hash", newFile: false, danacoStandard: false, cliOutput: false, added: null };
  expect(detectDefects(input, settings).map((defect) => defect.excerpt)).toEqual(["Etykieta XY-1 i UTF-8."]);
});

test("a numbered list in a comment is a defect from two items on, a single numbered line is not", () => {
  expect(found("# 1. pierwsze\n# 2. drugie\n")).toEqual(["numbered-list-in-comment@1"]);
  expect(found("# (1) a\n# (2) b\n")).toEqual(["numbered-list-in-comment@1"]);
  expect(found("# 1. tylko jedna\n")).toEqual([]);
});

test("a comment that ends in the middle of a sentence is a defect, a finished one is not", () => {
  expect(found("# Moduł X. Odpowiada za A, B i\n")).toEqual(["truncated-comment@1"]);
  expect(found("# Odpowiada za parsowanie nagłówka, który\n")).toEqual(["truncated-comment@1"]);
  expect(found("# Zwraca wartość z\n")).toEqual(["truncated-comment@1"]);
  expect(found("# Moduł X. Odpowiada za A, B i\n# C.\n")).toEqual([]);
});

const TELEGRAPHIC: [string, string[]][] = [
  ["/** Węzeł panelu. */\ninterface PanelNode {}", ["telegraphic-comment@1"]],
  ["/** Błąd 400. */\nclass BadRequestError extends ApiError {}", ["telegraphic-comment@1"]],
  ["/** Liczba rekordów. */\nconst count = 1;", ["telegraphic-comment@1"]],
  ["/** Pole. */\n  id: string;", ["telegraphic-comment@1"]],
  ["/** Zdarzenia wskazanego typu. */\nfunction f() {}", ["telegraphic-comment?@1"]],
  ["/** Zwraca sumę liczb z listy wejściowej. */\nfunction f() {}", []],
  ["/** @deprecated */\nfunction f() {}", []],
];

test("a documenting comment with at most two words is refused and three or four words only warn", () => {
  for (const [source, expected] of TELEGRAPHIC) expect(found(source, "slash")).toEqual(expected);
});

test("a Python docstring with too few words is refused and a plain string is not a docstring", () => {
  expect(found('def f():\n    """Zwraca."""\n    return 1\n')).toEqual(["telegraphic-comment@2"]);
  expect(found('def f():\n    """Zwraca sumę dwóch liczb całkowitych."""\n    return 1\n')).toEqual([]);
  expect(found('x = """\ntekst\n"""\n')).toEqual([]);
});

test("a comment inside a function body is a defect only in a repository with the Danaco Code standard", () => {
  const source = "function f() {\n  // sumuje\n  return 1;\n}\n// poza funkcją\n// --- sekcja ---\n";
  expect(found(source, "slash", { danacoStandard: true })).toEqual(["comment-in-logic@2"]);
  expect(found(source, "slash")).toEqual([]);
});

test("a long comment is refused everywhere and a long comment line only warns under the standard", () => {
  const line = "// " + "a".repeat(120) + "\nconst x = 1;\n";
  expect(found(line, "slash", { danacoStandard: true })).toEqual(["comment-line-too-long?@1"]);
  expect(found(line, "slash")).toEqual([]);
  expect(found("/** " + "słowo ".repeat(70) + "*/\nconst y = 1;\n", "slash")).toEqual(["comment-too-long@1"]);
  expect(found('def f():\n    """' + "słowo ".repeat(70) + '"""\n')).toEqual([]);
});

const COMMENTED_CODE: [string, boolean][] = [
  ["const total = items.reduce((a, b) => a + b, 0);", true],
  ["import { join } from \"node:path\";", true],
  ["foo(bar, baz);", true],
  ["return await fetchAll(urls);", true],
  ["console.log(x)", true],
  [";", false],
  ["Dozwolony kształt nazwy: litery, cyfry, kropka.", false],
  ["eslint-disable-next-line no-console", false],
  ["x", false],
];

test("commented-out code is recognized by the parser and prose, directives and lone symbols are not", () => {
  for (const [line, defect] of COMMENTED_CODE) expect(found("// " + line + "\n", "slash").includes("commented-out-code@1")).toBe(defect);
});

const CODE_LINES: [string, string[]][] = [
  ["console.log(x);", ["debug-log@1"]],
  ["console.debug('a');", ["debug-log@1"]],
  ["debugger;", ["debug-log@1"]],
  ["const text = 'console.log(x)';", []],
  ["throw new Error(\"not implemented\");", ["placeholder-marker@1"]],
  ["// TODO: dokończ", ["placeholder-marker@1"]],
  ["// todo małymi literami", []],
  ["const placeholder = 1;", []],
  ["let stuff = 1;", ["generic-name@1"]],
  ["function doStuff() {}", ["generic-name@1"]],
  ["const BAR = 1;", []],
  ["const temp = 1;", []],
  ["const step3 = 1;", ["identifier-with-label-noun@1"]],
  ["const phase2Result = 1;", ["identifier-with-label-noun@1"]],
  ["const PHASE_2 = 1;", ["identifier-with-label-noun@1"]],
  ["const item = 1;", []],
  ["const in4 = 1;", []],
  ["const low32 = 1;", []],
  ["function decodeUtf32() {}", []],
  ["test(\"D-12 something works\", () => {});", ["label-with-hyphen@1"]],
  ["it('handles krok 3', () => {});", ["noun-number@1"]],
  ["describe(\"Cache T0\", () => {});", []],
  ["test(\"does the thing\", () => {});", []],
];

test("diagnostic logs, placeholders, generic names and numbered names are found in code and not in strings", () => {
  for (const [line, expected] of CODE_LINES) expect(found(line + "\n", "slash")).toEqual(expected);
});

test("a diagnostic log in a file that writes to the terminal is allowed", () => {
  expect(found("console.log(x);\n", "slash", { cliOutput: true })).toEqual([]);
});

test("a pattern in a regular expression literal does not start a comment", () => {
  expect(found('const b = text.replace(/\\//g, "_"); // Pobiera dane z adresu i zamienia ukośniki.\n', "slash")).toEqual([]);
});

const FILE_NAMES: [string, boolean][] = [
  ["step3.ts", true],
  ["d-12-notes.ts", true],
  ["krok-2.ts", true],
  ["etap_1.ts", true],
  ["part2.ts", true],
  ["utf-8.ts", false],
  ["base64.ts", false],
  ["sha-256.ts", false],
  ["phase-two.ts", false],
  ["write-io.ts", false],
  ["x.test.ts", false],
];

test("a new file name with an invented designation or a numbered noun is a defect", () => {
  for (const [name, defect] of FILE_NAMES) {
    const input: DetectInput = { text: "const a = 1;\n", path: "/p/" + name, style: "slash", newFile: true, danacoStandard: false, cliOutput: false, added: null };
    expect(detectDefects(input, SETTINGS).some((item) => item.rule === "label-in-file-name")).toBe(defect);
  }
  const existing: DetectInput = { text: "const a = 1;\n", path: "/p/step3.ts", style: "slash", newFile: false, danacoStandard: false, cliOutput: false, added: null };
  expect(detectDefects(existing, SETTINGS)).toEqual([]);
});

const COMMITS: [string, string[]][] = [
  ["feat(G01): dodaj plan", ["label-in-position@1"]],
  ["feat(cache): podział T0/T1/T2", []],
  ["fix: krok 3 gotowy", ["noun-number@1"]],
  ["fix(W-42): x", ["label-in-position@1", "label-with-hyphen@1"]],
  ["docs: opis\n\n1. a\n2. b", ["numbered-list-in-comment@3"]],
  ["feat(tools)!: usuń pole", []],
  ["chore(deps): podnieś wersję", []],
];

test("a commit message with an invented designation, a numbered reference or a numbered list is a defect", () => {
  for (const [message, expected] of COMMITS) expect(detectCommitMessage(message, SETTINGS).map((defect) => defect.rule + "@" + defect.line)).toEqual(expected);
});

test("only lines added by the write are reported", () => {
  const text = "// krok 3\nconst a = 1;\n// etap 2\n";
  expect(found(text, "slash", { added: new Set([3]) })).toEqual(["noun-number@3"]);
  expect(found(text, "slash", { added: new Set() })).toEqual([]);
});

test("rules named in the disabled list are skipped", () => {
  const settings = defectSettings({ DANACO_CODE_DEFECTS_DISABLED_RULES: "noun-number,debug-log," + PROSE_RULES });
  const input: DetectInput = { text: "// krok 3\nconsole.log(1);\n", path: "/p/a.ts", style: "slash", newFile: false, danacoStandard: false, cliOutput: false, added: null };
  expect(detectDefects(input, settings)).toEqual([]);
});

test("addedLines marks the lines that were not in the previous content and treats a missing file as all added", () => {
  expect(addedLines(undefined, "a\nb")).toBeNull();
  expect([...(addedLines("a\nb\na", "a\nx\na\na\nb") ?? [])]).toEqual([2, 4]);
  expect([...(addedLines("a", "a") ?? [])]).toEqual([]);
});

const PROSE = defectSettings({});

// Zwraca nazwy reguł treści, które trafiły w komentarz Pythona o podanej treści.
function proseRules(comment: string): string[] {
  const input: DetectInput = { text: "# " + comment + "\nx = 1\n", path: "/p/a.py", style: "hash", newFile: false, danacoStandard: false, cliOutput: false, added: null };
  const names = new Set(["verbless-comment", "enumeration-comment", "module-template", "image-word"]);
  return detectDefects(input, PROSE).map((defect) => defect.rule).filter((rule) => names.has(rule));
}

const PROSE_CASES: [string, string[]][] = [
  ["Kontekst bramki: tryb, reguły, always-allow, narzędzia edycji i klasyfikator bezpieczeństwa.", ["enumeration-comment"]],
  ["Wynik tworzenia albo przełączenia gałęzi.", ["verbless-comment"]],
  ["Moduł sygnałów. Odpowiada za powiadamianie słuchaczy o zdarzeniach.", ["module-template"]],
  ["Odbicie komend terminala przez kopertę zdarzeń.", ["image-word", "verbless-comment"]],
  ["Polecenia przekazujemy do procesu powłoki, bo wyjście przychodzi jako zdarzenia.", []],
  ["Skrót zadania to pierwsze osiem znaków identyfikatora sesji.", []],
  ["Returns the sum of all items in the list.", []],
];

test("comments written as lists of keywords, the module template and figurative words are found, full sentences are not", () => {
  for (const [comment, expected] of PROSE_CASES) expect(proseRules(comment)).toEqual(expected);
});

test("an edit of an existing file that does not raise its comment share passes in the no-increase setting", () => {
  const before = "// " + "a".repeat(300) + "\n" + "x = 1;\n".repeat(60);
  const text = before + "y = 2;\n";
  const lenient = defectSettings({ DANACO_CODE_DEFECTS_COMMENT_SHARE_EXISTING: "no-increase" });
  const input: DetectInput = { text, path: "/p/a.ts", style: "slash", newFile: false, danacoStandard: false, cliOutput: false, added: new Set([62]), before };
  expect(detectDefects(input, lenient).map((defect) => defect.rule)).toEqual([]);
  expect(detectDefects(input, PROSE).map((defect) => defect.rule)).toEqual(["comment-share"]);
  const worse: DetectInput = { ...input, text: before + "// " + "b".repeat(200) + "\n", added: new Set([62]) };
  expect(detectDefects(worse, lenient).map((defect) => defect.rule)).toContain("comment-share");
});

test("the comment share of a file above the limit is a defect of the whole file", () => {
  const text = "// " + "a".repeat(300) + "\n" + "x = 1;\n".repeat(60);
  const input: DetectInput = { text, path: "/p/a.ts", style: "slash", newFile: false, danacoStandard: false, cliOutput: false, added: new Set() };
  expect(detectDefects(input, PROSE).map((defect) => defect.rule)).toEqual(["comment-share"]);
});
