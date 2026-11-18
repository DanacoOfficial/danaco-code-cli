// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import {
  getNotice,
  modelNotice,
  normalizeNotice,
  officialNotice,
  routeNotice,
  wrapOutput,
} from "../../../src/hooks/danaco/work-mode/notice.ts";
import type { NoticeDeps } from "../../../src/hooks/danaco/work-mode/notice.ts";
import { EQUIVALENTS, nativeToolName } from "../../../src/hooks/danaco/work-mode/tool-equivalents.ts";

function fresh(): NoticeDeps {
  return { messages: danacoMessages(), modernize: (text) => (text || "").replaceAll("session goal", "SESSION GOAL") };
}

const GET_VALUES = { command: "c", threshold: 3, length: 4, account: "a" };

test("legacy agent markers are replaced by notice group tags followed by the model name", () => {
  const sources = ["[DANACO_CODE_CLI_LOCK_AGENT]   hello", "a [DANACO_CODE_CLI_GATE_AGENT]　x [DANACO_CODE_CLI_CHAT_AGENT]y", "bez znaczników"];
  expect(sources.map((text) => normalizeNotice(text))).toEqual(["[DANACO_MODE_NOTICE] Danaco Agent 5.0: hello", "a [DANACO_RESOURCES_NOTICE] Danaco Agent 5.0: x [DANACO_GUARD_NOTICE] Danaco Agent 5.0: y", "bez znaczników"]);
});

test("an explicit group overrides the group implied by the legacy marker", () => {
  expect(normalizeNotice("[DANACO_CODE_CLI_SESSION_AGENT]z", "ACCESS")).toBe("[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: z");
});

test("normalising an empty or missing text yields an empty string and unknown markers stay untouched", () => {
  expect([normalizeNotice(null), normalizeNotice(""), normalizeNotice("[DANACO_CODE_CLI_UNKNOWN_AGENT] x")]).toEqual(["", "", "[DANACO_CODE_CLI_UNKNOWN_AGENT] x"]);
});

test("routing a catalog key composes the model text in English and Polish", () => {
  const deps = fresh();
  const params = { command: "sleep 9", threshold: 5, length: 12 };
  expect(routeNotice(deps, "work_mode.wait.sleep", params)).toBe("[DANACO_MODE_NOTICE] Danaco Agent 5.0: Command `sleep 9` rejected - would wait in foreground longer than 5 s. Waiting in foreground longer than 5 s rejected.\nPolecenie `sleep 9` odrzucone - czekałoby na pierwszym planie dłużej niż 5 s. Czekanie na pierwszym planie dłuższe niż 5 s odrzucane.");
  expect(deps.messages.officialNotes({ reason: routeNotice(deps, "work_mode.wait.sleep", params) })).toEqual(["[DANACO_MODE_NOTICE] Danaco Agent 5.0: Command `sleep 9` rejected - would wait in foreground longer than 5 s.\nPolecenie `sleep 9` odrzucone - czekałoby na pierwszym planie dłużej niż 5 s."]);
});

test("routing converts command names through the modernizer and keeps remembered banners in step", () => {
  const deps = fresh();
  const text = routeNotice(deps, "work_mode.goal.removed_model");
  expect(text).toBe("[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Danaco Official removed SESSION GOAL saved in file `cel.md`. Work continues per order without previously set goal.\nDanaco Official usunął cel sesji zapisany w pliku `cel.md`. Praca kontynuowana zgodnie ze zleceniem, bez wcześniej ustalonego celu.");
  expect(deps.messages.officialNotes({ reason: text })).toEqual([]);
});

test("routing a missing key returns the key in square brackets", () => {
  expect(routeNotice(fresh(), "brak.takiego.klucza")).toBe("[brak.takiego.klucza]");
});

test("a catalog entry is rendered for the official and the model channel", () => {
  const { messages } = fresh();
  expect(getNotice(messages, "work_mode.wait.sleep", "official", null, GET_VALUES)).toBe("[DANACO_MODE_NOTICE] Danaco Agent 5.0: Command `c` rejected - would wait in foreground longer than 3 s.\nPolecenie `c` odrzucone - czekałoby na pierwszym planie dłużej niż 3 s.");
  expect(getNotice(messages, "work_mode.wait.sleep", "model", null, GET_VALUES)).toBe("[DANACO_MODE_NOTICE] Danaco Agent 5.0: Command `c` rejected - would wait in foreground longer than 3 s. Waiting in foreground longer than 3 s rejected.\nPolecenie `c` odrzucone - czekałoby na pierwszym planie dłużej niż 3 s. Czekanie na pierwszym planie dłuższe niż 3 s odrzucane.");
  expect(getNotice(messages, "work_mode.goal.saved", "official", "ACCESS", GET_VALUES)).toBe("[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: Cel zapisano w pliku `cel.md` w liczbie 4 znaków i wraca on do kontekstu po kompakcji oraz wznowieniu.");
  expect(officialNotice(messages, "work_mode.wait.sleep", null, { command: "c", threshold: 3 })).toBe("[DANACO_MODE_NOTICE] Danaco Agent 5.0: Command `c` rejected - would wait in foreground longer than 3 s.\nPolecenie `c` odrzucone - czekałoby na pierwszym planie dłużej niż 3 s.");
  expect(modelNotice(messages, "work_mode.wait.sleep", "GUARD", { command: "c", threshold: 3 })).toBe("[DANACO_GUARD_NOTICE] Danaco Agent 5.0: Command `c` rejected - would wait in foreground longer than 3 s. Waiting in foreground longer than 3 s rejected.\nPolecenie `c` odrzucone - czekałoby na pierwszym planie dłużej niż 3 s. Czekanie na pierwszym planie dłuższe niż 3 s odrzucane.");
});

test("a missing catalog entry is rendered as the key in square brackets", () => {
  expect(getNotice(fresh().messages, "brak.takiego.klucza", "model")).toBe("[brak.takiego.klucza]");
});

test("wrapping output appends the trimmed program output after an empty line", () => {
  expect(wrapOutput("MODE", "English", "polski", "  wynik\n\n")).toBe("[DANACO_MODE_NOTICE] Danaco Agent 5.0: English\nPolski\n\nwynik");
  expect(wrapOutput("MODE", "English", "polski", "   \n")).toBe("[DANACO_MODE_NOTICE] Danaco Agent 5.0: English\nPolski");
  expect(wrapOutput("BRAK", "English", "polski", "x")).toBe("English\nPolski\n\nx");
});

test("tool names of the Danaco server map to the built-in tool names and others stay unchanged", () => {
  const names = ["mcp__Danaco__Bash", "mcp__Danaco__SearchFile", "mcp__Danaco__SearchContent", "mcp__Danaco__Fetch", "mcp__Danaco__SearchWeb", "Bash", "constructor", "", "mcp__Danaco__Unknown"];
  expect(Object.fromEntries(names.map((name) => [name, nativeToolName(name)]))).toEqual({"mcp__Danaco__Bash": "Bash", "mcp__Danaco__SearchFile": "Glob", "mcp__Danaco__SearchContent": "Grep", "mcp__Danaco__Fetch": "WebFetch", "mcp__Danaco__SearchWeb": "WebSearch", "Bash": "Bash", "constructor": "constructor", "": "", "mcp__Danaco__Unknown": "mcp__Danaco__Unknown"});
  expect(nativeToolName("__proto__")).toBe("__proto__");
  expect(EQUIVALENTS.size).toBe(11);
});
