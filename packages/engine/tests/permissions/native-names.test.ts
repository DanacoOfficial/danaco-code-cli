// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/native-names.test.ts
// Responsibility:   Testy tabeli zmian nazw, faktów wywołania narzędzia natywnego, rejestru próśb o zgodę.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ConsentLedger } from "@danaco-code-cli/engine/permissions/consent.ts";
import { ASKS_IN_WORK, nativeCallFacts } from "@danaco-code-cli/engine/permissions/native-calls.ts";
import { formerToolNames, isNativeToolName, nativeProgramName, nativeToolName, renameInput } from "@danaco-code-cli/engine/permissions/native-names.ts";
import { tools } from "@danaco-code-cli/engine/tools/native/index.ts";

function definition(name: string) {
  const found = tools.find((tool) => tool.name === name);
  if (found === undefined) throw new Error("no native tool " + name);
  return found;
}

test("native-names: tools, programs, commands and parameters of the MCP server map to their native names", () => {
  expect(nativeToolName("mcp__Danaco__Jobs")).toBe("Work");
  expect(nativeToolName("Jobs")).toBe("Work");
  expect(nativeToolName("mcp__Danaco__Bash")).toBe("Bash");
  expect(nativeToolName("mcp__other__Jobs")).toBe("mcp__other__Jobs");
  expect(nativeProgramName("shell")).toBe("terminal");
  expect(nativeProgramName("files")).toBe("files");
  expect(formerToolNames("Work")).toEqual(["mcp__Danaco__Work", "Jobs", "mcp__Danaco__Jobs"]);
  expect(formerToolNames("Bash")).toEqual(["mcp__Danaco__Bash"]);
  expect(isNativeToolName("Work")).toBe(true);
  expect(isNativeToolName("Jobs")).toBe(false);
});

test("native-names: an input written with MCP names is rewritten and parameters without a native form are dropped", () => {
  expect(renameInput("Work", { action: "output", job_id: "work-3", since: "10.0", wait_s: 3 })).toEqual({ input: { action: "output", work_id: "work-3", cursor: "10.0" }, dropped: ["wait_s"] });
  expect(renameInput("Work", { action: "shells" }).input).toEqual({ action: "sessions" });
  expect(renameInput("Work", { action: "wait_any", wait_s: 3 })).toEqual({ input: {}, dropped: ["action=wait_any", "wait_s"] });
  expect(renameInput("Bash", { command: "ls", shell: "main", run_in_background: true })).toEqual({ input: { command: "ls", session_name: "main" }, dropped: ["run_in_background"] });
  expect(renameInput("VmLinuxExec", { job: "vm-1", command: "ls" }).input).toEqual({ vm_session: "vm-1", command: "ls" });
  expect(renameInput("ProgramsRun", { keep_job: true, keep_work: false }).input).toEqual({ keep_work: false });
  expect(renameInput("Stat", { paths: ["a"] })).toEqual({ input: { paths: ["a"] }, dropped: [] });
});

test("native-calls: the side effect and the operator mark come from the selected command of the native definition", () => {
  expect(nativeCallFacts(definition("Work"), { action: "list" })).toEqual({ tool: "Work", command: "list", sideEffects: "read", operator: false, asksInWork: false });
  expect(nativeCallFacts(definition("Work"), {}).sideEffects).toBe("read");
  expect(nativeCallFacts(definition("Work"), { action: "stop" }).sideEffects).toBe("exec");
  expect(nativeCallFacts(definition("GitBranch"), { action: "create" }).sideEffects).toBe("write");
  expect(nativeCallFacts(definition("Edit"), { action: "plan" })).toMatchObject({ sideEffects: "read", asksInWork: false });
  expect(nativeCallFacts(definition("Edit"), { action: "apply" })).toMatchObject({ sideEffects: "write", asksInWork: true });
  expect(nativeCallFacts(definition("Bash"), { command: "ls" })).toMatchObject({ command: null, sideEffects: "exec", asksInWork: true });
  expect(nativeCallFacts(definition("SessionRewind"), { action: "list" }).operator).toBe(true);
  expect(nativeCallFacts(definition("MediaVoice"), { action: "listen" }).operator).toBe(true);
  expect(nativeCallFacts(definition("MediaVoice"), { action: "voices" })).toMatchObject({ sideEffects: "read", operator: false });
  expect(nativeCallFacts(definition("Stat"), "not an object").sideEffects).toBe("read");
});

test("native-calls: every listed self-asking call names a native tool and one of its commands", () => {
  for (const [name, commands] of Object.entries(ASKS_IN_WORK)) {
    const tool = definition(name);
    for (const command of commands) expect(command === "*" || Object.hasOwn(tool.commands?.entries ?? {}, command)).toBe(true);
  }
});

test("consent: a request is visible while it waits for the operator and leaves the ledger when settled", () => {
  const ledger = new ConsentLedger();
  const told: string[] = [];
  ledger.subscribe((entry) => void told.push(`${entry.id}:${entry.state}`));
  const quick = ledger.open({ tool: "Read", sideEffects: "read" });
  ledger.settle(quick, "allow");
  const asked = ledger.open({ tool: "Bash", sideEffects: "exec", target: "make" });
  expect(ledger.pending()).toEqual([]);
  ledger.awaiting(asked, "needs confirmation");
  ledger.awaiting(asked, "repeated");
  expect(ledger.pending()).toEqual([{ id: "consent-2", tool: "Bash", sideEffects: "exec", target: "make", state: "awaiting", reason: "needs confirmation" }]);
  ledger.settle(asked, "deny", "declined");
  expect(ledger.pending()).toEqual([]);
  expect(told).toEqual(["consent-2:awaiting", "consent-2:denied"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
