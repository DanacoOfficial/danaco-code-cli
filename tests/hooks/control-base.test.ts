// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy podstawy kontroli agentów Danaco: normalizacja tekstu, odczyt transkryptu i warianty komunikatów.

import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import * as base from "../../src/hooks/danaco/control-base.ts";
import type { JsonObject } from "../../src/hooks/danaco/control-base.ts";
import { danacoMessages } from "../../src/hooks/danaco/messages-source.ts";
import { safeName } from "../../src/hooks/danaco/state.ts";
import { defineGroup } from "../../src/config/index.ts";

const BREVITY_AGENT = defineGroup("BREVITY_AGENT", {});
const OTHER_AGENT = defineGroup("OTHER_AGENT", {});
const ACCESS_CONTROL_AGENT = defineGroup("ACCESS_CONTROL_AGENT", {});

const TEXT_CASES: [string, string, string, string][] = [
  ["tekst z `kodem` i ```blokiem\nwielu wierszy``` oraz „cytatem” i \"cudzysłowem\" i «innym» i “jeszcze”","tekst z   i   oraz „cytatem” i \"cudzysłowem\" i «innym» i “jeszcze”","tekst z   i   oraz   i   i   i  ","88179b5e978ae397"],
  ["ścieżka /a/b/c.py oraz ./x i http://x/y","ścieżka /a/b/c.py oraz ./x i http://x/y","ścieżka   oraz   i  ","bf7cf04b6b121128"],
  ["z​ero‏width⁠ i ﻿BOM ‪kierunek‮","zerowidth i BOM kierunek","z​ero‏width⁠ i ﻿BOM ‪kierunek‮","4fd51ff4bff381da"],
  ["homoglify: аеосрхуіјѕ οαερι","homoglify: aeocpxyijs oaepi","homoglify: аеосрхуіјѕ οαερι","d381d69991368ed7"],
  ["ﬁ ligatura ① ㎏ Ａ pełna szerokość","fi ligatura 1 kg A pełna szerokość","ﬁ ligatura ① ㎏ Ａ pełna szerokość","515a0f7602804163"],
  ["niedomknięty `kod i ```blok","niedomknięty   blok","niedomknięty   blok","019f8e3b5ef7850c"],
  ["cudzysłów \"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\" za długi","cudzysłów \"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\" za długi","cudzysłów \"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\" za długi","529aa034b9950834"],
  ["a\u001cb/cd e f/g","a\u001cb/cd e f/g","a\u001c d e  ","0509c133efdd14f7"],
  ["","","","e3b0c44298fc1c14"],
  ["\n\n","\n\n","\n\n","75a11da44c802486"],
  ["```a``` `b` ```c\n```","     ","     ","33203d8ea01e2ab6"],
  ["„a\nb” \"c\nd\" “e”","„a\nb” \"c\nd\" “e”","„a\nb” \"c\nd\"  ","5ac53827148cf2d5"],
];

const LONG_TEXT_FINGERPRINT = "01d634f8a0c184c7";

const LINES = [{"type":"user","message":{"content":"pierwsze polecenie"}},{"type":"assistant","message":{"content":[{"type":"text","text":"stara tura"}]}},{"type":"user","message":{"content":[{"type":"tool_result","content":"wynik"}]}},{"type":"user","message":{"content":[{"type":"text","text":"  "}]}},{"type":"user","message":{"content":[{"type":"text","text":"drugie polecenie"},{"type":"image"}]}},{"type":"assistant","message":{"content":[{"type":"text","text":"część a"},{"type":"tool_use","name":"Bash","input":{"command":"ls /tmp"}},{"type":"text","text":5},{"type":"text"},"napis",{"type":"text","text":"część b"}]}},{"type":"user","message":{"content":[{"type":"tool_result","content":"ok"}]}},{"type":"system","message":{"content":"systemowa"}},{"type":"assistant","message":{"content":[{"type":"tool_use","name":null,"input":"nie obiekt"},{"type":"tool_use","name":"Write","input":{"file_path":"/a.ts","path":"/b","notebook_path":""}},{"type":"tool_use","name":"mcp__Danaco__Bash","input":{"command":"pwd"}},{"type":"tool_use","name":"mcp__x__y","input":{"command":5}},{"type":"tool_use","name":"Monitor","input":{}},{"type":"tool_use","name":7,"input":{"command":"x"}}]}},{"type":"assistant","message":{"content":"   "}},{"type":"assistant","message":"nie obiekt"},{"type":"assistant"},{"type":"assistant","message":{"content":"ostatnia odpowiedź"}}] as unknown as JsonObject[];

const MESSAGE_TEXTS: string[] = ["pierwsze polecenie","stara tura","","  ","drugie polecenie","część a część b","","systemowa","","   ","","","ostatnia odpowiedź"];
const TOOL_USES = [[],[],[],[],[],[{"name":"Bash","input":{"command":"ls /tmp"}}],[],[],[{"name":"","input":{}},{"name":"Write","input":{"file_path":"/a.ts","path":"/b","notebook_path":""}},{"name":"mcp__Danaco__Bash","input":{"command":"pwd"}},{"name":"mcp__x__y","input":{"command":5}},{"name":"Monitor","input":{}},{"name":"7","input":{"command":"x"}}],[],[],[],[]];
const OPERATOR_FLAGS: boolean[] = [true,false,false,false,true,false,false,false,false,false,false,false,false];
const TURN_OBJECTS = [{"type":"assistant","message":{"content":[{"type":"text","text":"część a"},{"type":"tool_use","name":"Bash","input":{"command":"ls /tmp"}},{"type":"text","text":5},{"type":"text"},"napis",{"type":"text","text":"część b"}]}},{"type":"assistant","message":{"content":[{"type":"tool_use","name":null,"input":"nie obiekt"},{"type":"tool_use","name":"Write","input":{"file_path":"/a.ts","path":"/b","notebook_path":""}},{"type":"tool_use","name":"mcp__Danaco__Bash","input":{"command":"pwd"}},{"type":"tool_use","name":"mcp__x__y","input":{"command":5}},{"type":"tool_use","name":"Monitor","input":{}},{"type":"tool_use","name":7,"input":{"command":"x"}}]}},{"type":"assistant","message":{"content":"   "}},{"type":"assistant","message":"nie obiekt"},{"type":"assistant"},{"type":"assistant","message":{"content":"ostatnia odpowiedź"}}];
const TURN_TOOL_USES = [{"name":"Bash","input":{"command":"ls /tmp"}},{"name":"","input":{}},{"name":"Write","input":{"file_path":"/a.ts","path":"/b","notebook_path":""}},{"name":"mcp__Danaco__Bash","input":{"command":"pwd"}},{"name":"mcp__x__y","input":{"command":5}},{"name":"Monitor","input":{}},{"name":"7","input":{"command":"x"}}];
const TURN_TEXTS: string[] = ["część a część b","ostatnia odpowiedź"];
const LAST_TEXTS: string[] = ["ostatnia odpowiedź","stara tura",""];
const USES = [{"name":"Bash","input":{"command":"ls /tmp"}},{"name":"","input":{}},{"name":"Write","input":{"file_path":"/a.ts","path":"/b","notebook_path":""}},{"name":"mcp__Danaco__Bash","input":{"command":"pwd"}},{"name":"mcp__x__y","input":{"command":5}},{"name":"Monitor","input":{}},{"name":"7","input":{"command":"x"}},{"name":"Bash","input":{"command":""}},{"name":"PowerShell","input":{"command":"dir"}},{"name":"Read","input":{"command":"x","file_path":"/r"}},{},{"name":"Bash"}];
const TOOL_PATHS: string[][] = [[],[],["/a.ts","/b"],[],[],[],[],[],[],["/r"],[],[]];
const SHELL_COMMANDS: string[] = ["ls /tmp","","","pwd","","","","","dir","","",""];
const TRANSCRIPT_RAW = "{\"type\": \"user\", \"message\": {\"content\": \"pierwsze polecenie\"}}\n{\"type\": \"assistant\", \"message\": {\"content\": [{\"type\": \"text\", \"text\": \"stara tura\"}]}}\n{\"type\": \"user\", \"message\": {\"content\": [{\"type\": \"tool_result\", \"content\": \"wynik\"}]}}\n{\"type\": \"user\", \"message\": {\"content\": [{\"type\": \"text\", \"text\": \"  \"}]}}\n{\"type\": \"user\", \"message\": {\"content\": [{\"type\": \"text\", \"text\": \"drugie polecenie\"}, {\"type\": \"image\"}]}}\n{\"type\": \"assistant\", \"message\": {\"content\": [{\"type\": \"text\", \"text\": \"część a\"}, {\"type\": \"tool_use\", \"name\": \"Bash\", \"input\": {\"command\": \"ls /tmp\"}}, {\"type\": \"text\", \"text\": 5}, {\"type\": \"text\"}, \"napis\", {\"type\": \"text\", \"text\": \"część b\"}]}}\n\n  \nnie json\n[1, 2]\n\"napis\"\n{\"type\": \"assistant\", \"message\": {\"content\": \"ostatnia odpowiedź\"}}\r\n{\"type\": \"assistant\", \"message\": {\"content\": [{\"type\": \"text\", \"text\": \"cz\\u0119\\u015b\\u0107 a\"}, {\"type\": \"tool_use\", \"name\": \"Bash\", \"input\": {\"command\": \"ls /tmp\"}}, {\"type\": \"text\", \"text\": 5}, {\"type\": \"text\"}, \"napis\", {\"type\": \"text\", \"text\": \"cz\\u0119\\u015b\\u0107 b\"}]}}\r{\"type\": \"x\"} \u001f\n";
const TRANSCRIPT_LINES = [{"type":"user","message":{"content":"pierwsze polecenie"}},{"type":"assistant","message":{"content":[{"type":"text","text":"stara tura"}]}},{"type":"user","message":{"content":[{"type":"tool_result","content":"wynik"}]}},{"type":"user","message":{"content":[{"type":"text","text":"  "}]}},{"type":"user","message":{"content":[{"type":"text","text":"drugie polecenie"},{"type":"image"}]}},{"type":"assistant","message":{"content":[{"type":"text","text":"część a"},{"type":"tool_use","name":"Bash","input":{"command":"ls /tmp"}},{"type":"text","text":5},{"type":"text"},"napis",{"type":"text","text":"część b"}]}},{"type":"assistant","message":{"content":"ostatnia odpowiedź"}},{"type":"assistant","message":{"content":[{"type":"text","text":"część a"},{"type":"tool_use","name":"Bash","input":{"command":"ls /tmp"}},{"type":"text","text":5},{"type":"text"},"napis",{"type":"text","text":"część b"}]}},{"type":"x"}];
const ENABLED_CASES: [Record<string, string>, boolean, boolean][] = [[{},true,true],[{"DANACO_CODE_CLI_BREVITY_AGENT":"off"},false,true],[{"DANACO_CODE_CLI_BREVITY_AGENT":" OFF \n"},false,true],[{"DANACO_CODE_CLI_BREVITY_AGENT":"on"},true,true],[{"DCC_BREVITY_AGENT":"off"},false,true],[{"DANACO_CODE_CLI_BREVITY_AGENT":"","DCC_BREVITY_AGENT":"off"},false,true],[{"DANACO_CODE_CLI_BREVITY_AGENT":"1","DCC_BREVITY_AGENT":"off"},true,true]];
const VARIANT_RUNS = [["s1","k2",["a","b"],["b","a","b","a","b"],"{\"variants\": {\"k2\": 1}}","stop-loop/s1.count.json"],["s1","k5",["a","b","c","d","e"],["c","d","c","d","c"],"{\"variants\": {\"k2\": 1, \"k5\": 2}}","stop-loop/s1.count.json"],["","k3",[1,2,3],[2,3,2,3,2],"{\"variants\": {\"k3\": 1}}","stop-loop/global.count.json"],["s1","k1",["tylko"],["tylko","tylko","tylko","tylko","tylko"],"{\"variants\": {\"k2\": 1, \"k5\": 2}}","stop-loop/s1.count.json"],["s1","k0",[],["","","","",""],"{\"variants\": {\"k2\": 1, \"k5\": 2}}","stop-loop/s1.count.json"]] as [string, string, unknown[], unknown[], string | null, string][];
const FIRST_PREFIX_PICKS = ["brevity_agent.extra.filler",[["The first sentence of a response states the result.","Pierwsze zdanie odpowiedzi podaje wynik."],["Introductions, repetitions and ornaments are omitted.","Wstępy, powtórzenia i ozdobniki są pomijane."],["The first sentence of a response states the result.","Pierwsze zdanie odpowiedzi podaje wynik."]]] as [string, [string, string][]];
const FIRST_WITHHOLD = ["brevity_agent.withheld","brevity_agent.extra.filler",{"program":"x"},{"decision":"block","reason":"[DANACO_SUPERVISION_NOTICE] Danaco Agent 5.0: Response withheld by brevity control (enabled by Danaco Official). Reason: {findings_en}. The first sentence of a response states the result.\nOdpowiedź wstrzymana przez kontrolę zwięzłości (włączona przez Danaco Official). Przyczyna: {findings_pl}. Pierwsze zdanie odpowiedzi podaje wynik.","systemMessage":"[DANACO_SUPERVISION_NOTICE] Danaco Agent 5.0: Model response withheld by brevity control (vectors: {vectors}; fingerprint `{fingerprint}`).\nOdpowiedź modelu wstrzymana przez kontrolę zwięzłości (wektory: {vectors}; odcisk `{fingerprint}`)."}] as [string, string, Record<string, string>, JsonObject];
const MISSING_WITHHOLD = {"decision":"block","reason":"[brak.klucza]","systemMessage":"[brak.klucza]"};
const EXTRA_TEXT = ["work_mode.stop.work_continue_extra",["[DANACO_GUARD_NOTICE] Danaco Agent 5.0: The turn continues until the task is done.\nTura trwa do wykonania zadania.","[DANACO_GUARD_NOTICE] Danaco Agent 5.0: The assigned task is not completed yet.\nZlecone zadanie nie jest jeszcze ukończone.","[DANACO_GUARD_NOTICE] Danaco Agent 5.0: The turn continues until the task is done.\nTura trwa do wykonania zadania.","[DANACO_GUARD_NOTICE] Danaco Agent 5.0: The assigned task is not completed yet.\nZlecone zadanie nie jest jeszcze ukończone."]] as [string, string[]];
const FAIL_OPEN_ALARM = {"systemMessage":"[DANACO_X] OSTRZEŻENIE: kontrola przestrzegania poleceń (obszar) nie zadziałała z powodu błędu agenta, a odpowiedź przepuszczono bez weryfikacji (fail-open). Wymagana uwaga Danaco Official."};

function withDirectory(action: (directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "danaco-control-base-"));
  try {
    action(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function control(directory: string): base.ControlBase {
  return new base.ControlBase({ messages: danacoMessages(), switchStateDirectory: directory, random: () => 0.5 });
}

test("normalizeText, stripQuotes and fingerprint give the same results as the server for crafted texts", () => {
  for (const [text, normalized, stripped, print] of TEXT_CASES) {
    expect(base.normalizeText(text)).toBe(normalized);
    expect(base.stripQuotes(text)).toBe(stripped);
    expect(base.fingerprint(text)).toBe(print);
  }
});

test("fingerprint counts the first two thousand characters in code points, not in UTF-16 units", () => {
  expect(base.fingerprint("😀".repeat(2100))).toBe(LONG_TEXT_FINGERPRINT);
  expect(base.fingerprint("😀".repeat(2000))).toBe(LONG_TEXT_FINGERPRINT);
});

test("firstPerson ignores a match that occurs only inside a quotation, code or a path", () => {
  expect(base.firstPerson("ja to zrobię", /\bja\b/)).toBe(true);
  expect(base.firstPerson("on powiedział \"ja\"", /\bja\b/)).toBe(false);
  expect(base.firstPerson("`ja` w kodzie", /\bja\b/)).toBe(false);
});

test("the transcript readers extract texts, tool calls and operator messages exactly as the server does", () => {
  LINES.forEach((line, index) => {
    expect(base.messageText(line)).toBe(MESSAGE_TEXTS[index]!);
    expect(base.toolUses(line)).toEqual(TOOL_USES[index]!);
    expect(base.isOperatorMessage(line)).toBe(OPERATOR_FLAGS[index]!);
  });
});

test("the current turn consists of the assistant messages after the last operator message", () => {
  expect(base.turnObjects(LINES)).toEqual(TURN_OBJECTS);
  expect(base.turnToolUses(LINES)).toEqual(TURN_TOOL_USES);
  expect(base.turnTexts(LINES)).toEqual(TURN_TEXTS);
  expect([base.lastAssistantText(LINES), base.lastAssistantText(LINES.slice(0, 3)), base.lastAssistantText([])]).toEqual(LAST_TEXTS);
});

test("toolPaths and shellCommand read paths and shell commands from a tool call", () => {
  USES.forEach((use, index) => {
    expect(base.toolPaths(use)).toEqual(TOOL_PATHS[index]!);
    expect(base.shellCommand(use)).toBe(SHELL_COMMANDS[index]!);
  });
});

test("readLines skips blank, invalid and non-object lines and returns nothing for a missing file", () => {
  withDirectory((directory) => {
    const file = join(directory, "transcript.jsonl");
    writeFileSync(file, TRANSCRIPT_RAW, "utf8");
    expect(base.readLines(file)).toEqual(TRANSCRIPT_LINES);
    expect(base.readLines(join(directory, "missing.jsonl"))).toEqual([]);
    expect(base.eventLines({ transcript_path: file })).toEqual(TRANSCRIPT_LINES);
    expect(base.eventLines({ transcript_path: "" })).toEqual([]);
  });
});

test("eventText prefers the message carried by the event over the transcript", () => {
  expect(base.eventText({ last_assistant_message: "direct" }, LINES)).toBe("direct");
  expect(base.eventText({ last_assistant_message: 5 }, LINES)).toBe(LAST_TEXTS[0]!);
});

test("an agent is switched off only by the value off in its variable or in the legacy variable", () => {
  for (const [env, wanted, other] of ENABLED_CASES) {
    expect(base.enabled(BREVITY_AGENT, env)).toBe(wanted);
    expect(base.enabled(OTHER_AGENT, env)).toBe(other);
  }
});

test("variant never repeats the previous choice for a key and stores it in the same file format as the server", () => {
  withDirectory((directory) => {
    const state = control(directory);
    for (const [session, key, options, picks, bytes, path] of VARIANT_RUNS) {
      const actual: unknown[] = [];
      for (let index = 0; index < 5; index++) actual.push(state.variant(key, options, session));
      expect(actual).toEqual(picks);
      const file = state.countPath(session || "global");
      expect(relative(directory, file)).toBe(path);
      expect(existsSync(file) ? readFileSync(file, "utf8") : null).toBe(bytes);
    }
  });
});

test("pickVariant returns numbered message variants and an empty pair when the prefix has none", () => {
  withDirectory((directory) => {
    const state = control(directory);
    const [prefix, picks] = FIRST_PREFIX_PICKS;
    expect(picks.map(() => state.pickVariant("s2", prefix))).toEqual(picks);
    expect(state.pickVariant("s2", "no.such.prefix")).toEqual(["", ""]);
  });
});

test("withhold always returns a block decision with the main message and a varying extra part", () => {
  withDirectory((directory) => {
    const state = control(directory);
    const [mainKey, prefix, values, wanted] = FIRST_WITHHOLD;
    expect(state.withhold({ session_id: "s3" }, mainKey, prefix, values)).toEqual(wanted);
    expect(state.withhold({}, "brak.klucza", "brak.prefiksu")).toEqual(MISSING_WITHHOLD);
  });
});

test("extraText composes the same variant in both languages and is empty for a key without variant lists", () => {
  withDirectory((directory) => {
    const state = control(directory);
    const [key, results] = EXTRA_TEXT;
    expect(results.map(() => state.extraText(key, "s4"))).toEqual(results);
    expect(state.extraText("brak.klucza", "s4")).toBe("");
  });
});

test("sessionFlag reports whether the flag file of a session exists", () => {
  withDirectory((directory) => {
    mkdirSync(join(directory, "flags"), { recursive: true });
    writeFileSync(join(directory, "flags", safeName("session/9") + ".off"), "");
    const state = control(directory);
    expect(state.sessionFlag("flags", "session/9")).toBe(true);
    expect(state.sessionFlag("flags", "other")).toBe(false);
    expect(state.sessionFlag("flags", "session/9", ".on")).toBe(false);
  });
});

test("runStop skips a switched-off agent, passes the result through and raises a banner when the agent fails", () => {
  withDirectory((directory) => {
    const state = control(directory);
    const variable = BREVITY_AGENT.head;
    const blocked = base.payload("reason", "banner");
    expect(state.runStop(() => blocked, {}, BREVITY_AGENT, "brevity_agent", { [variable]: "off" })).toBeUndefined();
    expect(state.runStop(() => blocked, {}, BREVITY_AGENT, "brevity_agent", {})).toEqual(blocked);
    expect(state.runStop(() => undefined, {}, BREVITY_AGENT, "brevity_agent", {})).toBeUndefined();
    expect(state.runStop(() => blocked, "not an object", BREVITY_AGENT, "brevity_agent", {})).toBeUndefined();
    const failed = state.runStop(() => { throw new Error("boom"); }, {}, BREVITY_AGENT, "brevity_agent", {});
    expect(failed).toEqual(danacoMessages().bannerResult("brevity_agent.fail_open"));
  });
});

test("run raises the fail-open alarm when a retired control agent fails", () => {
  const variable = ACCESS_CONTROL_AGENT.head;
  expect(base.run(() => { throw new Error("boom"); }, {}, ACCESS_CONTROL_AGENT, "DANACO_X", "obszar", {})).toEqual(FAIL_OPEN_ALARM);
  expect(base.run(() => base.payload("r", "b"), {}, ACCESS_CONTROL_AGENT, "DANACO_X", "obszar", { [variable]: "off" })).toBeUndefined();
  expect(base.run(() => base.payload("r", "b"), {}, ACCESS_CONTROL_AGENT, "DANACO_X", "obszar", {})).toEqual(base.payload("r", "b"));
  expect(base.run(() => base.payload("r", "b"), 5, ACCESS_CONTROL_AGENT, "DANACO_X", "obszar", {})).toBeUndefined();
});

test("the values 0, false and no do not switch an agent off, because only off does on the server", () => {
  for (const value of ["0", "false", "no", "FALSE", "disabled"]) expect(base.enabled(BREVITY_AGENT, { [BREVITY_AGENT.head]: value })).toBe(true);
  expect(BREVITY_AGENT.head).toBe("DANACO_CODE_CLI_BREVITY_AGENT");
});
