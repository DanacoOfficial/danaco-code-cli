// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Przypadki bram zasobów: wspólny katalog programów, galeria wzorców i przypadki hooków programów,
// przeglądu wzorców i studia. Są porównywane z pierwowzorem i sprawdzane w testach.

import { REVIEW_STATE_NAME } from "../../../src/hooks/danaco/gate/required-review.ts";
import { STUDIO_STATE_DIRECTORY, STUDIO_STATE_FILE } from "../../../src/hooks/danaco/gate/required-studio.ts";
import { STATE_ROOT_NAME } from "../../../src/hooks/danaco/state.ts";
import type { GateCase, VmAnswer } from "./gate-fixture.ts";

// Ta sekcja dotyczy tematu „Wspólne pliki”.
/** Identyfikator sesji z przedrostkiem zadania `abcd1234`. */
const SESSION = "abcd1234-0000-4000-8000-000000000001";

/** Względna ścieżka pliku stanu obejrzanych arkuszy w katalogu sesji. */
const STUDIO_STATE_PATH = `${STUDIO_STATE_DIRECTORY}/${STUDIO_STATE_FILE}`;

/** Katalog programów: rejestr kategorii, maszyny i skille. */
const CATALOG: Record<string, string> = {
  "catalog/registry/graphics.json": JSON.stringify({ tools: [
    { command: "inkscape", skill: "grafika", skill_required: true },
    { command: "gimp", skill: "grafika", skill_optional: true },
  ] }),
  "catalog/registry/web.json": JSON.stringify({ tools: [{ command: "hugo", skill_required: true }] }),
  "catalog/registry/misc.json": JSON.stringify({ tools: [
    { command: "rg", skill_optional: true },
    { command: "ffmpeg9", skill: "wideo", skill_required: true },
    { command: "" },
  ] }),
  "catalog/vms.json": JSON.stringify({
    command: "danaco-vm",
    vms: {
      windows: { skill: "vm-windows", wrapper: "danaco-win", system: "Windows 11" },
      android: { skill: "vm-android", system: "Android 15" },
      "design-studio": { skill: "vm-design-studio" },
    },
    groups: { mobile: ["android"] },
  }),
  "catalog/skills/vm-windows/SKILL.md": "# vm-windows\n",
  "catalog/skills/grafika/SKILL.md": "# grafika\n",
};

/** Galeria wzorców: indeks z kategoriami. */
const GALLERY: Record<string, string> = {
  "patterns/indeks.jsonl": [
    ...Array.from({ length: 5 }, (_, index) => `{"id": "l${index}", "kategoria": "logotypy"}`),
    ...Array.from({ length: 3 }, (_, index) => `{"id": "s${index}", "kategoria" : "strony-cale"}`),
    `{"id": "i0", "kategoria": "ilustracje"}`,
    `{"id": "x"}`,
  ].join("\n") + "\n",
};

/** Plik stanu programów sesji. */
function programsState(read: string[], skills: string[], reminded: string[]): Record<string, string> {
  const path = `state/przeczytane-opisy/${SESSION}.json`;
  return { [path]: JSON.stringify({ sesja: SESSION, przeczytane: read, skille: skills, reminded }) };
}

/** Zdarzenie PreToolUse narzędzia Bash. */
function bash(command: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { session_id: SESSION, tool_name: "Bash", tool_input: { command }, ...extra };
}

/** Przypadek hooka programów w trybie before z poleceniem powłoki. */
function programsBefore(name: string, command: string, files: Record<string, string> = {}): GateCase {
  return { name, hook: "programs", mode: "before", event: bash(command), files: { ...CATALOG, ...files } };
}

/** Przypadek hooka programów w trybie after z odczytem opisu. */
function programsAfter(name: string, tool: string, input: unknown, response: unknown,
  files: Record<string, string> = {}): GateCase {
  return {
    name,
    hook: "programs",
    mode: "after",
    event: { session_id: SESSION, tool_name: tool, tool_input: input, tool_response: response },
    files: { ...CATALOG, ...files },
  };
}

/** Odpowiedź klienta ze stanem sesji studia. */
function studioStatus(sessions: unknown[]): VmAnswer {
  return { code: 0, stdout: "postęp\n" + JSON.stringify({ "design-studio": { sesje: sessions } }) + "\nkoniec", stderr: "" };
}

/** Sesja studia bieżącego konta z zadaniem sesji. */
const OPEN_SESSION = { konto: "<ACCOUNT>", zadanie: "abcd1234" };

/** Plik PNG arkusza (początek pliku PNG i bajty dodatkowe). */
const PNG_BASE64 = "base64:" + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]).toString("base64");

/** Narzędzie opisu programów. */
const DESCRIBE = "mcp__Danaco__ProgramsDescribe";

// Ta sekcja dotyczy tematu „Przypadki hooka programów”.
/** Przypadki hooka obowiązku odczytu skilla programów. */
const PROGRAMS_CASES: GateCase[] = [
  programsBefore("A required program without the skill read is refused.", "inkscape in.svg"),
  programsBefore("A required program behind wrappers with options is refused.", "sudo -u x timeout -s 9 5 inkscape a"),
  programsBefore("A program name inside quotes is not treated as a program.", "echo 'inkscape'"),
  programsBefore("A required program without a skill requires its description.", "hugo build"),
  programsBefore("Programs with and without a skill give two refusal parts.", "rg foo && inkscape x | hugo"),
  programsBefore("A basic program gets a quiet reminder that is stored in the state.", "gimp a.png"),
  programsBefore("A basic program already reminded passes silently.", "gimp a.png", programsState([], [], ["gimp"])),
  programsBefore("Entering a machine without its skill is refused with a banner.", "danaco-vm windows run x"),
  programsBefore("A machine given by a variable is refused as not literal.", "danaco-vm $POOL run"),
  programsBefore("A status operation on a machine passes.", "danaco-vm windows status"),
  programsBefore("A machine wrapper command is refused without the machine skill.", "danaco-win exec dir"),
  programsBefore("A machine group resolves to its machines.", "danaco-vm --job j1 mobile run"),
  programsBefore("A machine with a read skill passes.", "danaco-vm windows run x", programsState([], ["vm-windows"], [])),
  programsBefore("A shell script given with -c is parsed recursively.", "bash -lc 'inkscape x'"),
  programsBefore("Heredoc content is treated as data.", "cat <<EOF\ninkscape\nEOF\necho ok"),
  programsBefore("A command substitution is parsed as a command.", "x=$(inkscape --version)"),
  programsBefore("The command -v lookup does not run the program.", "command -v inkscape"),
  programsBefore("A program read in the session passes.", "inkscape a", programsState(["inkscape"], ["grafika"], [])),
  programsBefore("A program whose skill is read still requires its description.", "inkscape a",
    programsState([], ["grafika"], [])),
  programsBefore("Environment and nice wrappers are skipped.", "env A=1 nice -n 5 inkscape"),
  programsBefore("An unclosed quote falls back to whitespace splitting.", "inkscape 'abc"),
  programsBefore("A comment hides the rest of the line.", "ls # inkscape"),
  programsBefore("A reference to the state directory is refused.", `cat /x/${STATE_ROOT_NAME}/y`),
  programsBefore("The xargs wrapper with options is skipped.", "find . | xargs -I{} ffmpeg9 -i {}"),
  programsBefore("A backtick substitution is parsed as a command.", "echo `hugo`"),
  programsBefore("Assignments before a program are skipped.", "A=1 B=2 ffmpeg9 -i x", programsState([], ["wideo"], [])),
  {
    name: "A write into the state directory is refused.",
    hook: "programs",
    mode: "before",
    event: { session_id: SESSION, tool_name: "Write", tool_input: { file_path: "<ROOT>/state/przeczytane-opisy/x.json" } },
    files: CATALOG,
  },
  {
    name: "A Danaco MCP tool without a command gets a quiet reminder once.",
    hook: "programs",
    mode: "before",
    event: { session_id: SESSION, tool_name: "mcp__danaco-files-mcp__danaco_read", tool_input: { path: "/a" } },
    files: CATALOG,
  },
  {
    name: "A Danaco MCP tool that reads skills itself gets no reminder.",
    hook: "programs",
    mode: "before",
    event: { session_id: SESSION, tool_name: "mcp__Danaco__ProgramsRun", tool_input: {} },
    files: CATALOG,
  },
  {
    name: "A Danaco MCP shell tool with a command is checked like Bash.",
    hook: "programs",
    mode: "before",
    event: { session_id: SESSION, tool_name: "mcp__Danaco__Bash", tool_input: { command: "inkscape" } },
    files: CATALOG,
  },
  { name: "An event that is not an object passes.", hook: "programs", mode: "before", event: "[1]", files: CATALOG },
  {
    name: "A tool input that is not an object reports a hook error.",
    hook: "programs",
    mode: "before",
    event: { session_id: SESSION, tool_name: "Bash", tool_input: "abc" },
    files: CATALOG,
  },
  { name: "An unknown mode passes.", hook: "programs", mode: "x", event: bash("inkscape"), files: CATALOG },
  programsAfter("A full description read credits the program and its skill.", DESCRIBE, { name: "inkscape" },
    "karta\n--- SKILL: grafika ---\ntreść"),
  programsAfter("A description without the skill is not credited for a required program.", DESCRIBE,
    { name: "inkscape", include_skill: false }, "karta"),
  programsAfter("A description without the skill is credited when the skill was read before.", DESCRIBE,
    { name: "inkscape", include_skill: false }, "karta", programsState(["rg"], ["grafika"], ["gimp"])),
  programsAfter("A basic program without a skill is credited from its description.", DESCRIBE,
    { name: " rg ", full: false }, { text: "karta", "liczba": 1.0 }),
  programsAfter("A skill card outside the registry credits the skill.", DESCRIBE, { name: "vm-windows" },
    "--- SKILL: vm-windows ---"),
  programsAfter("A machine catalog read credits the machine skill.", "mcp__Danaco__VmCatalog", { pool: " Windows " },
    "--- SKILL: vm-windows ---"),
  programsAfter("A machine catalog read of a group credits the first machine skill.",
    "mcp__danaco-vm-mcp__danaco_vm_catalog", { pool: "mobile" }, ["--- SKILL: vm-android ---"]),
  programsAfter("An unknown program answer is ignored.", DESCRIBE, { name: "inkscape" }, "Nie znam programu --- SKILL:"),
  programsAfter("A description saved to a file is full when the file has the skill section.", DESCRIBE,
    { name: "ffmpeg9" }, "Output has been saved to <ROOT>/tmp/out.txt", { "tmp/out.txt": "karta\n--- SKILL: wideo ---\n" }),
  { name: "Invalid JSON in the event reports a hook error.", hook: "programs", mode: "after", event: "{zły", files: CATALOG },
];

// Ta sekcja dotyczy tematu „Przypadki hooka przeglądu”.
/** Pliki przeglądu: katalog programów i galeria. */
const REVIEW_FILES = { ...CATALOG, ...GALLERY };

/** Plik stanu przeglądu agenta głównego sesji. */
function reviewState(patterns: Record<string, string>, sheets: string[]): Record<string, string> {
  return { [`state/${REVIEW_STATE_NAME}/${SESSION}-glowny.json`]: JSON.stringify({ wzorce: patterns, arkusze: sheets }) };
}

/** Pięć obejrzanych logotypów. */
const FIVE_LOGOS = { l0: "logotypy", l1: "logotypy", l2: "logotypy", l3: "logotypy", l4: "logotypy" };

/** Przypadek hooka przeglądu w trybie before. */
function reviewBefore(name: string, event: unknown, files: Record<string, string> = REVIEW_FILES): GateCase {
  return { name, hook: "review", mode: "before", event, files };
}

/** Przypadki hooka obowiązku przeglądu wzorców. */
const REVIEW_CASES: GateCase[] = [
  reviewBefore("A graphics program before the review is refused.", bash("inkscape x")),
  reviewBefore("A graphics program after enough patterns passes.", bash("inkscape x"),
    { ...REVIEW_FILES, ...reviewState(FIVE_LOGOS, []) }),
  reviewBefore("Partial review progress is reported in the refusal.", bash("gimp x"),
    { ...REVIEW_FILES, ...reviewState({ i0: "ilustracje", l0: "logotypy" }, ["/a.png"]) }),
  reviewBefore("The studio start tool with a profile uses the profile groups.",
    { session_id: SESSION, tool_name: "mcp__danaco-vm-design-studio__start", tool_input: { profil: "strony" } }),
  reviewBefore("A studio start command uses the profile groups.", bash("danaco-vm design-studio start --profil grafika")),
  reviewBefore("A web program uses the web group.", bash("hugo serve")),
  reviewBefore("A command without a trigger passes.", bash("ls -la")),
  reviewBefore("Without a gallery the review is not required.", bash("inkscape x"), CATALOG),
  reviewBefore("A write into the review state is refused.",
    { session_id: SESSION, tool_name: "Write", tool_input: { file_path: `<ROOT>/state/${REVIEW_STATE_NAME}/a.json` } }),
  reviewBefore("The Monitor tool triggers the review.",
    { session_id: SESSION, tool_name: "Monitor", tool_input: { command: "ffmpeg9 -i a" } }),
  reviewBefore("A subagent has its own review state.", bash("inkscape x", { agent_id: "agent-7" }),
    { ...REVIEW_FILES, ...reviewState(FIVE_LOGOS, []) }),
  { name: "Reading a sheet of thumbnails credits its patterns.", hook: "review", mode: "after",
    event: { session_id: SESSION, tool_name: "Read", tool_input: { file_path: "<ROOT>/patterns/wzorce-arkusze/a1.png" } },
    files: { ...REVIEW_FILES, "patterns/wzorce-arkusze/a1.png": PNG_BASE64,
      "patterns/wzorce-arkusze/a1.json": JSON.stringify({ kat: { l0: "logotypy", i0: "ilustracje" } }) } },
  { name: "Reading a second sheet extends the review state.", hook: "review", mode: "after",
    event: { session_id: SESSION, tool_name: "Read", tool_input: { path: "<ROOT>/patterns/wzorce-arkusze/a2.png" } },
    files: { ...REVIEW_FILES, ...reviewState({ l0: "logotypy" }, ["/x/a1.png"]),
      "patterns/wzorce-arkusze/a2.json": JSON.stringify({ kat: { l1: "logotypy", l0: "inne" } }) } },
  { name: "An image outside the sheets directory is ignored.", hook: "review", mode: "after",
    event: { session_id: SESSION, tool_name: "Read", tool_input: { file_path: "<ROOT>/work/a1.png" } },
    files: { ...REVIEW_FILES, "work/a1.json": JSON.stringify({ kat: { l0: "logotypy" } }) } },
  reviewBefore("Invalid JSON in a review event reports a hook error.", "nie json"),
];

// Ta sekcja dotyczy tematu „Przypadki hooka studia”.
/** Pliki studia: katalog programów i galeria. */
const STUDIO_FILES = { ...CATALOG, ...GALLERY };

/** Odpowiedź klienta bez otwartych sesji studia. */
const NO_SESSIONS = { "design-studio status": studioStatus([]) };

/** Zdarzenie zapisu pliku. */
function write(path: string, content: string): Record<string, unknown> {
  return { session_id: SESSION, tool_name: "Write", tool_input: { file_path: path, content } };
}

/** Odpowiedź klienta ze stanem arkusza. */
function sheetState(sheet: Record<string, unknown>): VmAnswer {
  return { code: 0, stdout: JSON.stringify(sheet), stderr: "" };
}

/** Przypadek hooka studia w trybie before. */
function studioBefore(name: string, event: unknown, vm: Record<string, VmAnswer> | null,
  files: Record<string, string> = {}): GateCase {
  return { name, hook: "studio", mode: "before", event, vm, files: { ...STUDIO_FILES, ...files } };
}

/** Przypadek hooka studia w trybie after z odczytem pliku. */
function studioAfter(name: string, path: string, files: Record<string, string>): GateCase {
  return {
    name,
    hook: "studio",
    mode: "after",
    event: { session_id: SESSION, tool_name: "Read", tool_input: { file_path: path } },
    files: { ...STUDIO_FILES, ...files },
  };
}

/** Stan arkusza zbudowanego z pliku SVG profilu grafiki. */
const GRAPHICS_SHEET = { "design-studio arkusz --stan --profil grafika":
  sheetState({ arkusz_id: "s1", profil: "grafika", zrodlo: "a.svg" }) };

/** Plik stanu obejrzanych arkuszy w katalogu tymczasowym. */
const VIEWED_FALLBACK = `tmp/danaco-${STUDIO_STATE_DIRECTORY}/${SESSION}-${STUDIO_STATE_FILE}`;

/** Przypadki hooka studia projektowego. */
const STUDIO_CASES: GateCase[] = [
  studioBefore("A design file written without an open studio session is reported.",
    write("<ROOT>/work/logo.svg", "<svg></svg>"), NO_SESSIONS),
  studioBefore("A design file written with an open studio session passes.", write("<ROOT>/work/logo.svg", "<svg></svg>"),
    { "design-studio status": studioStatus([OPEN_SESSION, { konto: "inne", zadanie: "abcd1234" }]) }),
  studioBefore("A missing client leaves the session state unknown and passes.",
    write("<ROOT>/work/logo.svg", "<svg></svg>"), null),
  studioBefore("A graphics program without a studio session is reported.", bash("inkscape logo.svg"), NO_SESSIONS),
  studioBefore("A help option is not visual work.", bash("inkscape --help"), NO_SESSIONS),
  studioBefore("A processing option is not visual work.", bash("inkscape --export-type=png a.svg"), NO_SESSIONS),
  studioBefore("A subcommand that creates a project is visual work.", bash("hyperframes --x init demo"), NO_SESSIONS),
  studioBefore("A redirect into a design file is reported.", bash("echo '<svg/>' > \"<ROOT>/work/a.svg\""), NO_SESSIONS),
  studioBefore("Moving a file to a design path is reported.", bash("mv a.png <ROOT>/work/b.svg"), NO_SESSIONS),
  studioBefore("A page written inside an application project passes.",
    write("<ROOT>/work/app/src/page.html", "<html></html>"), NO_SESSIONS, { "work/app/package.json": "{}" }),
  studioBefore("A test path is an exception.", write("<ROOT>/work/tests/x.svg", "<svg/>"), NO_SESSIONS),
  studioBefore("A small edit of an existing design file is a minor fix.",
    { session_id: SESSION, tool_name: "Edit", tool_input: { file_path: "<ROOT>/work/e.svg",
      old_string: "a\nb\nc", new_string: "a\nB\nc" } }, NO_SESSIONS, { "work/e.svg": "<svg>\na\nb\nc\n</svg>\n" }),
  studioBefore("A large edit of an existing design file is reported.",
    { session_id: SESSION, tool_name: "mcp__Danaco__Edit", tool_input: { file_path: "<ROOT>/work/e.svg",
      edits: [{ old_string: "a\nb\nc", new_string: "x\ny\nz\nw" }] } }, NO_SESSIONS,
    { "work/e.svg": "<svg>\na\nb\nc\n</svg>\n" }),
  studioBefore("A rewrite with similar lines counts changed rows like ndiff.",
    write("<ROOT>/work/w.svg", "<svg>\n  <rect x='1'/>\n  <rect x='2'/>\n</svg>\n"), NO_SESSIONS,
    { "work/w.svg": "<svg>\n  <rect x='1' />\n  <rect x='3'/>\n</svg>\n" }),
  studioBefore("A download without viewing the current sheet is refused.",
    bash("danaco-vm design-studio download --profil grafika out/"), GRAPHICS_SHEET),
  studioBefore("A download after viewing the current sheet passes.",
    bash("danaco-vm design-studio download --profil grafika out/"), GRAPHICS_SHEET,
    { [VIEWED_FALLBACK]: JSON.stringify({ arkusze: ["s0", "s1"] }) }),
  studioBefore("A sheet built from a non visual source does not block the download.",
    bash("danaco-vm design-studio download --profil grafika"),
    { "design-studio arkusz --stan --profil grafika": sheetState({ arkusz_id: "s1", profil: "grafika", zrodlo: "a.txt" }) }),
  studioBefore("A missing sheet error lets the download pass.", bash("danaco-vm design-studio pobierz"),
    { "design-studio arkusz --stan": { code: 1, stdout: "", stderr: "błąd: brak arkusza\n" } }),
  studioBefore("Another client error refuses the download with its last line.", bash("danaco-vm design-studio download"),
    { "design-studio arkusz --stan": { code: 2, stdout: "", stderr: "  linia 1\nzły sandbox: brak --profil  \n" } }),
  studioBefore("A client error without text reports the exit code.", bash("danaco-vm design-studio download"),
    { "design-studio arkusz --stan": { code: 4, stdout: "", stderr: "" } }),
  studioBefore("A task given by a shell variable is refused.", bash("danaco-vm --zadanie $TASK design-studio download"), {}),
  studioBefore("The studio get tool checks the sheet of its job.",
    { session_id: SESSION, tool_name: "mcp__Danaco__VmDesignStudioGet", tool_input: { job: "abcd1234-x", profile: "strony" } },
    { "--zadanie abcd1234-x design-studio arkusz --stan --profil strony":
      sheetState({ arkusz_id: 7, profil: "strony", zrodlo: "index.html" }) }),
  studioBefore("A sheet under construction from a visual source blocks the download.",
    bash("danaco-vm design-studio download --profil grafika"),
    { "design-studio arkusz --stan --profil grafika": sheetState({ arkusz_id: "s2", profil: "grafika", zrodlo: "a.svg",
      w_budowie: true, w_budowie_zrodlo: "b.png" }) }),
  studioBefore("A studio start with a task outside the session is reported.",
    bash("danaco-vm --zadanie zzzz design-studio start"), {}),
  studioBefore("A write into the studio state directory is refused.",
    write(`<ROOT>/x/${STUDIO_STATE_DIRECTORY}/a.json`, "{}"), {}),
  studioBefore("A neutral file with page content outside working directories is reported.",
    write("<ROOT>/work/page.txt", "<div>a</div><p>b</p><span>c</span>"), NO_SESSIONS),
  studioBefore("A page in the temporary directory is a working file.", write("<ROOT>/tmp/page.html", "<html></html>"),
    NO_SESSIONS),
  studioAfter("Viewing a sheet stores it in the temporary state file.", "<ROOT>/work/studio-arkusz-s1.png",
    { "work/studio-arkusz-s1.png": PNG_BASE64 }),
  studioAfter("Viewing a sheet stores it in the session directory.", "<ROOT>/work/studio-arkusz-s3.png", {
    "work/studio-arkusz-s3.png": PNG_BASE64,
    "sessions/2026-11-18-abcd1234/session.json": JSON.stringify({ session_id: SESSION }),
    [`sessions/2026-11-18-abcd1234/${STUDIO_STATE_PATH}`]: JSON.stringify({ arkusze: ["s3", "s1"] }),
  }),
  studioAfter("A file that is not a PNG image is not credited.", "<ROOT>/work/studio-arkusz-s1.png",
    { "work/studio-arkusz-s1.png": "tekst" }),
  studioBefore("Invalid JSON in a studio event reports a hook error.", "", {}),
];

// Ta sekcja dotyczy tematu „Przypadki brzegowe”.
/** Długi wiersz z powtórzeniami (autojunk przy co najmniej 200 elementach). */
const LONG_LINE = "ab ".repeat(90) + "koniec";

/** Plik z wieloma wierszami podobnymi (okno dopasowania _fancy_replace). */
const MANY_LINES = Array.from({ length: 30 }, (_, index) => `<path d="M${index} ${index * 2}"/>`).join("\n");

/** Przypadki brzegowe zachowań Pythona. */
const EDGE_CASES: GateCase[] = [
  programsBefore("Unicode digits are accepted as a timeout duration.", "timeout \u0665 inkscape a"),
  programsBefore("Escaped spaces and double quotes are parsed like shlex.", "\"in\\\"k\" a\\ b; ink\\scape x"),
  programsBefore("A wrapper with joined short options consumes the value.", "sudo -uroot inkscape a"),
  programsBefore("Arithmetic expansion is not a command substitution.", "echo $((1+2)) && hugo"),
  programsBefore("A program path is reduced to its base name.", "/usr/bin/inkscape a"),
  programsBefore("Mixed state values cannot be sorted and report a hook error.", "gimp a",
    { [`state/przeczytane-opisy/${SESSION}.json`]: JSON.stringify({ przeczytane: [1], reminded: ["x", 2] }) }),
  programsBefore("A null list in the state reports a hook error.", "gimp a",
    { [`state/przeczytane-opisy/${SESSION}.json`]: JSON.stringify({ przeczytane: null }) }),
  programsBefore("A state file that is not an object is treated as empty.", "gimp a",
    { [`state/przeczytane-opisy/${SESSION}.json`]: "[1, 2]" }),
  programsBefore("A broken machine list is ignored.", "danaco-vm windows run", { "catalog/vms.json": "{zły" }),
  programsBefore("A registry entry that is not an object reports a hook error.", "ls",
    { "catalog/registry/zly.json": JSON.stringify({ tools: ["x"] }) }),
  {
    name: "A tool name that is a list is converted with str().",
    hook: "programs",
    mode: "before",
    event: { session_id: 12, tool_name: ["mcp__danaco-x"], tool_input: { command: "" } },
    files: CATALOG,
  },
  {
    name: "A numeric session identifier names the state file.",
    hook: "programs",
    mode: "after",
    event: { session_id: 1.5, tool_name: DESCRIBE, tool_input: { name: "inkscape" }, tool_response: "--- SKILL:" },
    files: CATALOG,
  },
  reviewBefore("A tool name with a trailing newline still matches the command tools.",
    { session_id: SESSION, tool_name: "Bash\n", tool_input: { command: "inkscape" } }),
  reviewBefore("A review state with pairs is converted like dict().", bash("inkscape x"),
    { ...REVIEW_FILES, [`state/${REVIEW_STATE_NAME}/${SESSION}-glowny.json`]: JSON.stringify({ wzorce: [["l0", "logotypy"],
      "l1"], arkusze: "ab" }) }),
  reviewBefore("A review state with bad pairs is treated as empty.", bash("inkscape x"),
    { ...REVIEW_FILES, [`state/${REVIEW_STATE_NAME}/${SESSION}-glowny.json`]: JSON.stringify({ wzorce: ["abc"] }) }),
  studioBefore("CSS rules in neutral content are page content.",
    write("<ROOT>/work/style.txt", "a { color: red; }\n.b{margin:0;}\n#c > d { -webkit-x : 1 }; e{x:y;}"), NO_SESSIONS),
  studioBefore("A long rewritten line uses autojunk in the line comparison.",
    write("<ROOT>/work/long.svg", "<svg>\n" + LONG_LINE + "x\n</svg>\n"), NO_SESSIONS,
    { "work/long.svg": "<svg>\n" + LONG_LINE + "\n</svg>\n" }),
  studioBefore("Many similar rewritten lines use the comparison window.",
    write("<ROOT>/work/many.svg", MANY_LINES.replaceAll("M", "L")), NO_SESSIONS, { "work/many.svg": MANY_LINES }),
  studioBefore("Popular repeated lines are paired inside the replaced block.",
    write("<ROOT>/work/pop.svg", "<svg>\n" + "<g/>\n".repeat(210) + "b\n</svg>\n"), NO_SESSIONS,
    { "work/pop.svg": "<svg>\n" + "<g/>\n".repeat(210) + "a\n</svg>\n" }),
  studioBefore("Popular repeated lines with a shifted block are counted like ndiff.",
    write("<ROOT>/work/pop2.svg", "<svg>\n" + "<g/>\n".repeat(205) + "<rect/>\n" + "<g/>\n".repeat(5) + "</svg>\n"),
    NO_SESSIONS, { "work/pop2.svg": "<svg>\n" + "<g/>\n".repeat(208) + "</svg>\n" }),
  studioBefore("A tee target in quotes is revealed before matching.", bash("cat a | tee -a '<ROOT>/work/t.svg'"),
    NO_SESSIONS),
  studioBefore("A client segment is skipped when searching redirects.",
    bash("danaco-vm design-studio exec 'cat > /x/a.svg'"), NO_SESSIONS),
  studioBefore("A session identifier without a task prefix gives no studio check.",
    { session_id: "a-b", tool_name: "Write", tool_input: { file_path: "<ROOT>/work/logo.svg", content: "<svg>" } },
    NO_SESSIONS),
];

/** Wszystkie przypadki bram zasobów. */
const GATE_CASES: GateCase[] = [...PROGRAMS_CASES, ...REVIEW_CASES, ...STUDIO_CASES, ...EDGE_CASES];

export { SESSION, GATE_CASES };
