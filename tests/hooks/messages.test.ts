// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { HookMessages, capitalized, cleanSeparator, compose, hasMarker, localize, tag, tagged } from "../../src/hooks/danaco/messages.ts";
import { danacoMessages } from "../../src/hooks/danaco/messages-source.ts";
import { pythonStrip, render } from "../../src/hooks/danaco/python-format.ts";
import type { MessageValues } from "../../src/hooks/danaco/python-format.ts";

const RENDER_CASES: [string, MessageValues, string][] = [
  ["{name:<16}|", {"name":"bash"}, "bash            |"],
  ["{name:<16}|", {}, "{name}          |"],
  ["{name:>6}|{n:^7}|", {"name":"ab","n":5}, "    ab|   5   |"],
  ["a {{x}} b {y}", {"y":1}, "a {x} b 1"],
  ["broken { here {y}", {"y":1}, "broken { here {y}"],
  ["lone } here", {}, "lone } here"],
  ["{}", {}, "{}"],
  ["{0}", {}, "{0}"],
  ["{a.b}", {}, "{a.b}"],
  ["{a[0]}", {}, "{"],
  ["{a[0]}", {"a":"żółw"}, "ż"],
  ["{a[9]}", {"a":"ab"}, "{a[9]}"],
  ["{a[x]}", {"a":"ab"}, "{a[x]}"],
  ["{name:.3}|", {"name":"abcdef"}, "abc|"],
  ["{name:*^9}|", {"name":"ab"}, "***ab****|"],
  ["{$x} {a-b}", {}, "{$x} {a-b}"],
  ["{n:5}|{n:<5}|{n:05}|", {"n":42}, "   42|42   |00042|"],
  ["{n:05}|", {"n":-42}, "-0042|"],
  ["{s:05}|", {"s":"ab"}, "ab000|"],
  ["{s:=5}", {"s":"ab"}, "{s:=5}"],
  ["{s:d}", {"s":"ab"}, "{s:d}"],
  ["{n:s}", {"n":5}, "{n:s}"],
  ["{s!s:>4}|", {"s":"ab"}, "  ab|"],
  ["{s!x}", {"s":"ab"}, "{s!x}"],
  ["{s!", {"s":"ab"}, "{s!"],
  ["{s!s", {"s":"ab"}, "{s!s"],
  ["{s:{w}}|", {"s":"ab","w":6}, "ab    |"],
  ["{s:{w}", {"s":"ab","w":6}, "{s:{w}"],
  ["}}{{", {}, "}{"],
  ["{a{b}}", {}, "{a{b}}"],
  ["x{", {}, "x{"],
  ["{s:+5}", {"s":"ab"}, "{s:+5}"],
  ["{s:,}", {"s":"ab"}, "{s:,}"],
  ["{s:#}", {"s":"ab"}, "{s:#}"],
  ["{s:5.1}|", {"s":"żółw"}, "ż    |"],
  ["{s:ż^7}|", {"s":"ab"}, "żżabżżż|"],
  ["{s:.}", {"s":"ab"}, "{s:.}"],
  ["{a.}", {}, "{a.}"],
  ["{a[]}", {}, "{a[]}"],
  ["{a[0]b}", {"a":"xy"}, "{a[0]b}"],
  ["{a[0][0]}", {"a":"xy"}, "x"],
  ["{n:d}|{n:>4d}|", {"n":12}, "12|  12|"],
  ["", {}, ""],
  ["zwykły tekst", {}, "zwykły tekst"],
  ["{s:10s}|", {"s":"ab"}, "ab        |"],
  ["{s:<}|", {"s":"ab"}, "ab|"],
];

const COMPOSE_CASES: [string, string, string, string][] = [
  ["GATE"," english. \n","polska wersja. ","[DANACO_GATE_NOTICE] Danaco Agent 5.0: english.\nPolska wersja."],
  ["GATE","","tylko polska","[DANACO_GATE_NOTICE] Danaco Agent 5.0: Tylko polska"],
  ["GATE","only english","","[DANACO_GATE_NOTICE] Danaco Agent 5.0: only english"],
  ["NIEZNANA","en","pl","en\nPl"],
  ["MODE","en\u001e","\u001fżółw","[DANACO_MODE_NOTICE] Danaco Agent 5.0: en\nŻółw"],
  ["ACCESS","","",""],
  ["SESSION","en","ßtraße","[DANACO_SESSION_NOTICE] Danaco Agent 5.0: en\nSStraße"],
  ["TRACKER","en","1 liczba","[DANACO_TRACKER_NOTICE] Danaco Agent 5.0: en\n1 liczba"],
  ["GUARD","en","Łódź","[DANACO_GUARD_NOTICE] Danaco Agent 5.0: en\nŁódź"],
];

const LOCALIZE_CASES: [MessageValues, number, MessageValues][] = [
  [{"a":"E\u001eP","b":"x","b_pl":"bp","c_en":"ce","n":3},0,{"a":"E","b":"x","b_pl":"bp","c_en":"ce","n":3,"c":"ce"}],
  [{"a":"E\u001eP","b":"x","b_pl":"bp","c_en":"ce","n":3},1,{"a":"P","b":"bp","b_pl":"bp","c_en":"ce","n":3}],
  [{"a":"E\u001eM\u001eP"},1,{"a":"M"}],
  [{"a":"tylko\u001e"},1,{"a":""}],
  [{"x_pl":"1","x":"0"},1,{"x_pl":"1","x":"1"}],
];

const CAPITALIZED_CASES: [string, string][] = [["",""],["a","A"],["żółw","Żółw"],["Ż","Ż"],["1a","1a"],["ß","SS"],["ǆ","Ǆ"],[" spacja"," spacja"],["łódź","Łódź"]];

const CATALOG_CASES: Record<string, { key: string; values: MessageValues; pair: [string, string] }> = {
  banner: { key: "brevity_agent.withheld", values: {"findings_en":"EN-findings_en\u001ePL-findings_en","extra_en":7,"findings_pl":"<findings_pl>","extra_pl":"<extra_pl>","fingerprint":"EN-fingerprint\u001ePL-fingerprint"}, pair: ["[DANACO_SUPERVISION_NOTICE] Danaco Agent 5.0: Response withheld by brevity control (enabled by Danaco Official). Reason: EN-findings_en. 7\nOdpowiedź wstrzymana przez kontrolę zwięzłości (włączona przez Danaco Official). Przyczyna: <findings_pl>. <extra_pl>","[DANACO_SUPERVISION_NOTICE] Danaco Agent 5.0: Model response withheld by brevity control (vectors: {vectors}; fingerprint `EN-fingerprint`).\nOdpowiedź modelu wstrzymana przez kontrolę zwięzłości (wektory: {vectors}; odcisk `PL-fingerprint`)."] },
  grouped: { key: "directory_change.banner", values: {"path":"<path>","path_pl":"tylko-pl"}, pair: ["[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Session working directory changed to `<path>`.\nKatalog roboczy sesji zmieniony na `tylko-pl`.","[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Session working directory changed to `<path>`.\nKatalog roboczy sesji zmieniony na `tylko-pl`."] },
  fragment: { key: "guard.computer.account_denied", values: {"account":7,"accounts":"EN-accounts\u001ePL-accounts","account_pl":"tylko-pl"}, pair: ["Access to the Danaco Official computer not permitted for the account `7` and is granted only to the accounts EN-accounts in a session authenticated by Danaco Official.\u001eDostęp do komputera Danaco Official jest niedozwolony dla konta `tylko-pl` i przysługuje wyłącznie kontom PL-accounts w sesji uwierzytelnionej przez Danaco Official.","Access to the Danaco Official computer not permitted for the account `7` and is granted only to the accounts EN-accounts in a session authenticated by Danaco Official.\u001eDostęp do komputera Danaco Official jest niedozwolony dla konta `tylko-pl` i przysługuje wyłącznie kontom PL-accounts w sesji uwierzytelnionej przez Danaco Official."] },
  plain: { key: "session_hook.state_active", values: {}, pair: ["aktywna","aktywna"] },
  ungrouped: { key: "brevity_agent.extra.filler.1", values: {}, pair: ["A response contains concrete facts only, without narration of the reasoning.\n\nOdpowiedź zawiera wyłącznie konkretne fakty, bez opisu rozumowania.","A response contains concrete facts only, without narration of the reasoning.\n\nOdpowiedź zawiera wyłącznie konkretne fakty, bez opisu rozumowania."] },
  broken: { key: "guard.secrets.echo", values: {"program":"EN-program\u001ePL-program","variable":"<variable>"}, pair: ["[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: Call of `{program}` with variable `{variable}` rejected by secrets guard. Command would print secret value. Length or presence check: `echo ${#{variable}}`.\nWywołanie `{program}` ze zmienną `{variable}` odrzucone przez guard sekretów. Polecenie wypisałoby wartość sekretu. Sprawdzenie długości lub obecności: `echo ${#{variable}}`.","[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: Call of `{program}` with variable `{variable}` rejected by secrets guard. Command would print secret value. Length or presence check: `echo ${#{variable}}`.\nWywołanie `{program}` ze zmienną `{variable}` odrzucone przez guard sekretów. Polecenie wypisałoby wartość sekretu. Sprawdzenie długości lub obecności: `echo ${#{variable}}`."] },
  aligned: { key: "work_mode.state.lock_on", values: {"name":"<name>"}, pair: ["  <name>           zablokowane","  <name>           zablokowane"] },
};

test("render formats every template exactly as the server formatter does", () => {
  for (const [template, values, wanted] of RENDER_CASES) expect(render(template, values)).toBe(wanted);
});

test("render leaves the template unchanged for an attribute access and for the repr conversion", () => {
  expect(render("{a.b}", { a: "x" })).toBe("{a.b}");
  expect(render("{a!r}", { a: "x" })).toBe("{a!r}");
});

test("pythonStrip removes the separator control characters that the server treats as whitespace", () => {
  expect(pythonStrip("\x1e text\x1f\x85")).toBe("text");
});

test("compose puts the group tag and model name first and the capitalized Polish version on the next line", () => {
  for (const [group, english, polish, wanted] of COMPOSE_CASES) expect(compose(group, english, polish)).toBe(wanted);
});

test("localize narrows separated fragments to one language and lets a language suffix override the base name", () => {
  for (const [values, index, wanted] of LOCALIZE_CASES) expect(localize(values, index)).toEqual(wanted);
});

test("capitalized upper-cases only a leading lower-case letter", () => {
  for (const [text, wanted] of CAPITALIZED_CASES) expect(capitalized(text)).toBe(wanted);
});

test("hasMarker recognizes only the eight groups of the notice standard", () => {
  expect(hasMarker(tag("GATE") + " x")).toBe(true);
  expect(hasMarker(tagged("RESOURCES", "x"))).toBe(true);
  expect(hasMarker("[DANACO_LANG_NOTICE] x")).toBe(false);
  expect(hasMarker("[DANACO_SECRETS_NOTICE] x")).toBe(false);
});

test("the embedded catalog returns the same model text and banner as the server for each kind of entry", () => {
  const catalog = danacoMessages();
  for (const entry of Object.values(CATALOG_CASES)) expect(catalog.pair(entry.key, entry.values)).toEqual(entry.pair);
});

test("an entry with a brace inside a field name is returned without any substitution", () => {
  const entry = CATALOG_CASES.broken!;
  expect(entry.pair[0]).toContain("{program}");
  expect(danacoMessages().pair(entry.key, entry.values)).toEqual(entry.pair);
});

test("a missing key yields the key in square brackets for both the model text and the banner", () => {
  expect(danacoMessages().pair("no.such.key")).toEqual(["[no.such.key]", "[no.such.key]"]);
});

test("notice remembers the banner so attachOfficial adds it to the system message exactly once", () => {
  const catalog = danacoMessages();
  const entry = CATALOG_CASES.banner!;
  const model = catalog.notice(entry.key, entry.values);
  expect(model).toBe(entry.pair[0]);
  const first = catalog.attachOfficial({ reason: model });
  expect(first.systemMessage).toBe(entry.pair[1]);
  const second = catalog.attachOfficial(first);
  expect(second.systemMessage).toBe(entry.pair[1]);
});

test("attachOfficial leaves a result untouched when no remembered model text occurs in it", () => {
  const catalog = danacoMessages();
  const entry = CATALOG_CASES.banner!;
  catalog.notice(entry.key, entry.values);
  expect(catalog.attachOfficial({ reason: "unrelated" })).toEqual({ reason: "unrelated" });
});

test("denyResult, contextResult and bannerResult build the hook output with the banner in the system message", () => {
  const catalog = danacoMessages();
  const entry = CATALOG_CASES.banner!;
  const [model, banner] = entry.pair;
  expect(catalog.denyResult(entry.key, entry.values)).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: model }, systemMessage: banner });
  expect(catalog.contextResult(entry.key, "SessionStart", entry.values)).toEqual({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: model }, systemMessage: banner });
  expect(catalog.contextResult(entry.key, "Stop", entry.values, false)).toEqual({ hookSpecificOutput: { hookEventName: "Stop", additionalContext: model } });
  expect(catalog.bannerResult(entry.key, entry.values)).toEqual({ systemMessage: banner });
});

test("variants returns numbered entries in numeric order and variantLists returns the lists stored in an entry", () => {
  const catalog = new HookMessages({ messages: {
    "v.10": { model_en: "ten", model_pl: "dziesięć" }, "v.2": { model_en: "two", model_pl: "dwa" }, "v.x": { model_en: "skip" },
    lists: { variants_en: ["a", "b"], variants_pl: ["c"] },
  } });
  expect(catalog.variants("v")).toEqual([["two", "dwa"], ["ten", "dziesięć"]]);
  expect(catalog.variantLists("lists")).toEqual([["a", "b"], ["c"]]);
  expect(catalog.variantLists("missing")).toEqual([[], []]);
});

test("a catalog built from data that is not a messages object is empty and a missing file gives an empty catalog", () => {
  expect(new HookMessages("not an object").keys()).toEqual([]);
  expect(new HookMessages({ messages: { good: {}, bad: "text", list: [] } }).keys()).toEqual(["good"]);
  expect(danacoMessages("/nonexistent/messages.json").keys()).toEqual([]);
});

test("cleanSeparator replaces leftover fragment separators throughout a nested result", () => {
  expect(cleanSeparator({ a: "x\x1ey", b: ["m\x1en", 5, { c: "\x1e" }], d: null })).toEqual({ a: "x / y", b: ["m / n", 5, { c: " / " }], d: null });
});

const FIXTURE = {
  messages: {
    "a.banner": {
      group: "GATE",
      model_en: "Run of `{program}` rejected.",
      model_pl: "uruchomienie `{program}` odrzucone.",
      official_en: "Operator note.",
      official_pl: "notatka operatora.",
    },
    "a.plain": { group: "GATE", model_en: "Plain model.", model_pl: "zwykły model." },
  },
};

test("appended returns each non-empty version on its own line without a tag", () => {
  const catalog = new HookMessages(FIXTURE);
  expect(catalog.appended("a.plain")).toBe("\nPlain model.\nzwykły model.");
  expect(catalog.has("a.plain")).toBe(true);
  expect(catalog.has("a.missing")).toBe(false);
  expect(catalog.entry("a.missing")).toEqual({});
});

test("text remembers a banner only for an entry that has its own banner fields", () => {
  const catalog = new HookMessages(FIXTURE);
  const plain = catalog.text("a.plain");
  expect(plain).toBe("[DANACO_GATE_NOTICE] Danaco Agent 5.0: Plain model.\nZwykły model.");
  expect(catalog.officialNotes({ reason: plain })).toEqual([]);
  const model = catalog.text("a.banner", { program: "x" });
  expect(model).toBe("[DANACO_GATE_NOTICE] Danaco Agent 5.0: Run of `x` rejected.\nUruchomienie `x` odrzucone.");
  expect(catalog.officialNotes({ reason: model })).toEqual(["[DANACO_GATE_NOTICE] Danaco Agent 5.0: Operator note.\nNotatka operatora."]);
});

test("transformPairs adds transformed pairs and clearPairs empties the register", () => {
  const catalog = new HookMessages(FIXTURE);
  const model = catalog.notice("a.banner", { program: "x" });
  catalog.transformPairs((text) => text.replace("Danaco Agent", "Subagent"));
  const transformed = model.replace("Danaco Agent", "Subagent");
  expect(catalog.officialNotes({ reason: transformed })).toEqual(["[DANACO_GATE_NOTICE] Subagent 5.0: Operator note.\nNotatka operatora."]);
  catalog.clearPairs();
  expect(catalog.officialNotes({ reason: model })).toEqual([]);
});
