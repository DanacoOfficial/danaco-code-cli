// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy tabeli zmian nazw, faktów wywołania narzędzia natywnego, rejestru próśb o zgodę i listy ścieżek chronionych.

import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import { ConsentLedger } from "../../src/permissions/consent.ts";
import { ASKS_IN_WORK, isOperatorTarget, nativeCallFacts, operatorConsoleRefusal } from "../../src/permissions/native-calls.ts";
import { formerToolNames, isNativeToolName, nativeProgramName, nativeToolName, renameInput } from "../../src/permissions/native-names.ts";
import { createProtectedPaths } from "../../src/permissions/protected-paths.ts";
import { tools } from "../../src/tools/native/index.ts";
import { createWorkspace } from "./gate-fixture.ts";

const workspace = createWorkspace();
afterAll(() => workspace.cleanup());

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

test("native-calls: operator targets and the console of the operator programs are recognised", () => {
  expect(isOperatorTarget("operator:pause all")).toBe(true);
  expect(isOperatorTarget("pause all")).toBe(false);
  expect(isOperatorTarget(undefined)).toBe(false);
  expect(operatorConsoleRefusal({ command: "bun native/sub-assist/cli.ts status" })).toContain("Polecenie konsolowe Operatora");
  expect(operatorConsoleRefusal({ command: "ls" }, "cd prompt-query && bun cli.ts list")).toContain("Polecenie konsolowe Operatora");
  expect(operatorConsoleRefusal({ command: "ls -la" }, "ls -la")).toBeUndefined();
  expect(operatorConsoleRefusal({ command: 5 })).toBeUndefined();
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

test("protected-paths: one list joins the rules of the native guard with the secret rules of the Code CLI hooks", () => {
  const tracked: string[] = [];
  const system = { isFile: () => true, isDir: () => false, exists: () => true, mode: () => 0o600, gitTracked: (_directory: string, name: string) => (tracked.push(name), false), readText: () => "" };
  const list = createProtectedPaths({ env: { HOME: workspace.home }, cwd: workspace.cwd, system });
  const at = (name: string): string => join(workspace.cwd, name);
  for (const path of [at(".env"), at(".ssh/id_ed25519"), at(".aws/credentials"), "/etc/danaco/secrets/api-key", "/root/notes.txt"]) expect(`${path}: ${list.isProtected(path, "read")}`).toBe(`${path}: true`);
  for (const path of [at("server.pem"), at("certs/site.key"), at(".netrc"), at("db-haslo")]) expect(`${path}: ${list.secrets.secretPath(path, workspace.cwd)}`).toBe(`${path}: true`);
  for (const path of [at("src/main.ts"), at(".env.example"), at("README.md")]) expect(`${path}: ${list.isProtected(path, "write")}`).toBe(`${path}: false`);
  expect(list.isProtected(at(".git/config"), "read")).toBe(false);
  expect(list.isProtected(at(".git/config"), "write")).toBe(true);
  list.secrets.secretPath(at("db-haslo"), workspace.cwd);
  expect(tracked).toEqual(["db-haslo"]);
});
