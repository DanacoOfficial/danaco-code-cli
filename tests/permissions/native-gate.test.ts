// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy bramki uprawnień dla narzędzi natywnych: ocena przed przyjęciem przez wykonawcę, pytanie w zadaniu w tle,
// rola Operatora, ścieżki chronione, konsola programów Operatora, zakres zapisu, dziennik audytu i podgląd decyzji.

import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OperatorSession } from "../../src/operator/session.ts";
import { attestOperatorChannel } from "../../src/operator/signals.ts";
import type { OperatorAttestation } from "../../src/operator/signals.ts";
import type { CliPermissionInput } from "../../src/permissions/settings-loader.ts";
import { pendingConsents } from "../../src/tools/bindings/permissions.ts";
import type { Delivered } from "../../src/tools/bridge/contract.ts";
import { NativeSessions } from "../../src/tools/bridge/session.ts";
import { verifyAudit } from "../../src/tools/native/core/index.ts";
import { permissionFromRuntime } from "../../src/tools/permission-adapter.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "../../src/tools/registry.ts";
import type { PermissionDecision, PermissionRequest, ToolContext, ToolRegistry } from "../../src/tools/tool.ts";
import { createWorkspace, runtimeIn } from "./gate-fixture.ts";

type Host = (request: PermissionRequest) => Promise<PermissionDecision>;

const workspace = createWorkspace();
afterAll(() => workspace.cleanup());

let counter = 0;
let dir = "";
let sessions = new NativeSessions();
let registry: ToolRegistry;
let host: Host = async () => ({ behavior: "allow" });
let views: string[] = [];
let log: Delivered[] = [];
let waiters: Array<() => void> = [];
let asked: PermissionRequest[] = [];
let answers: Array<(approved: boolean) => void> = [];
let extraEnv: Record<string, string> = {};

function env(): Record<string, string> {
  return { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: workspace.home, ...extraEnv };
}

function context(): ToolContext {
  return createToolContext({
    env: env(),
    cwd: workspace.cwd,
    signal: new AbortController().signal,
    session: { dir, id: "permissions-under-test" },
    emit: (view) => void views.push(view.root.kind === "markdown" ? view.root.props.text : ""),
    permission: (request) => host(request),
  });
}

function wake(): void {
  for (const waiter of waiters.splice(0, waiters.length)) waiter();
}

async function until<T>(read: () => T | undefined): Promise<T> {
  for (;;) {
    const found = read();
    if (found !== undefined) return found;
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
}

/** Funkcja zgody hosta na bramce sektora: pytanie czeka na odpowiedź Operatora podaną w teście. */
function gatedHost(cli: CliPermissionInput = {}): Host {
  const gate = permissionFromRuntime(runtimeIn(workspace, {}, { cli }));
  return async (request) => {
    const decision = await gate(request);
    if (decision.behavior !== "ask") return decision;
    asked.push(request);
    const approved = await new Promise<boolean>((resolve) => {
      answers.push(resolve);
      wake();
    });
    return approved ? { behavior: "allow", reason: "approved by the operator" } : { behavior: "deny", reason: "declined by the operator" };
  };
}

function open(): void {
  sessions.for(context()).subscribe((delivered) => {
    log.push(delivered);
    wake();
  });
}

async function call(name: string, input: Record<string, unknown>): Promise<{ ok: boolean; text: string; id: string }> {
  const result = await runBuiltinTool(registry, name, input, context());
  if (!result.ok) return { ok: false, text: result.error.code + ": " + result.error.message, id: "" };
  const receipt = result.value.data as { id: string | null; accepted: boolean };
  return { ok: receipt.accepted, text: result.value.text ?? "", id: receipt.id ?? "" };
}

function resultOf(id: string): Promise<Delivered> {
  return until(() => log.find((delivered) => delivered.event.type === "result" && delivered.event.id === id));
}

async function finished(name: string, input: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const receipt = await call(name, input);
  if (!receipt.ok) return { text: receipt.text, isError: true };
  const delivered = await resultOf(receipt.id);
  return { text: delivered.text, isError: delivered.event.type === "result" && delivered.event.isError };
}

function works(): number {
  return sessions.get(dir)?.native.executor.works().length ?? 0;
}

beforeEach(() => {
  counter += 1;
  dir = join(workspace.root, "session-" + counter);
  mkdirSync(dir, { recursive: true });
  sessions = new NativeSessions();
  host = async () => ({ behavior: "allow" });
  views = [];
  log = [];
  waiters = [];
  asked = [];
  answers = [];
  extraEnv = {};
  const built = createBuiltinRegistry(env(), sessions);
  if (!built.ok) throw built.error;
  registry = built.value;
});

afterEach(async () => {
  for (const answer of answers.splice(0, answers.length)) answer(false);
  await sessions.shutdownAll("test finished");
});

test("native-gate: a read call is settled before the executor accepts it and a denied one creates no work", async () => {
  host = gatedHost({ deny: ["Stat"] });
  open();
  const target = workspace.write(join(workspace.cwd, "read.txt"), "hello\n");
  const denied = await call("Stat", { paths: [target] });
  expect(denied).toEqual({ ok: false, text: "permission: permission denied for Stat: denied by a permission rule", id: "" });
  expect(works()).toBe(0);
  const read = await finished("Read", { file_path: target });
  expect(read.isError).toBe(false);
  expect(asked).toEqual([]);
});

test("native-gate: a write call returns its receipt at once, waits for the operator in the background and reports the consent state", async () => {
  host = gatedHost();
  open();
  const target = join(workspace.cwd, "written.txt");
  const receipt = await call("Write", { file_path: target, content: "one\n" });
  expect(receipt.ok).toBe(true);
  expect(receipt.id).toMatch(/^work-\d+$/);
  const approve = await until(() => answers[0]);
  expect(asked.map((request) => `${request.tool}:${request.sideEffects}`)).toEqual(["Write:write"]);
  expect(pendingConsents(dir).map((entry) => `${entry.tool}:${entry.state}:${entry.target}`)).toEqual([`Write:awaiting:${target}`]);
  expect(views.some((text) => text.includes("czeka na zgodę Operatora") && text.includes("Write"))).toBe(true);
  expect(existsSync(target)).toBe(false);
  approve(true);
  const written = await resultOf(receipt.id);
  expect(written.event.type === "result" && written.event.isError).toBe(false);
  expect(readFileSync(target, "utf8")).toBe("one\n");
  expect(pendingConsents(dir)).toEqual([]);
  const second = join(workspace.cwd, "declined.txt");
  const refusedReceipt = await call("Write", { file_path: second, content: "two\n" });
  (await until(() => answers[1]))(false);
  const refused = await resultOf(refusedReceipt.id);
  expect(refused.event.type === "result" && refused.event.isError).toBe(true);
  expect(existsSync(second)).toBe(false);
  expect(views.some((text) => text.includes("odmowa") && text.includes("Write"))).toBe(true);
});

test("native-gate: an exec call is refused by a rule before acceptance and asks in the background otherwise", async () => {
  host = gatedHost({ deny: ["Bash(git push *)"] });
  open();
  const denied = await call("Bash", { command: "git push origin main" });
  expect(denied.ok).toBe(false);
  expect(denied.text).toContain("permission denied for Bash");
  expect(works()).toBe(0);
  const marker = join(workspace.cwd, "exec-marker");
  const receipt = await call("Bash", { command: `touch ${marker}` });
  expect(receipt.ok).toBe(true);
  (await until(() => answers[0]))(true);
  expect(asked.map((request) => `${request.tool}:${request.sideEffects}:${request.target}`)).toEqual([`Bash:exec:touch ${marker}`]);
  const done = await resultOf(receipt.id);
  expect(done.event.type === "result" && done.event.isError).toBe(false);
  expect(existsSync(marker)).toBe(true);
});

test("native-gate: a network call is refused by a rule before acceptance and a declined one sends nothing", async () => {
  host = gatedHost({ deny: ["SearchWeb"] });
  open();
  const denied = await call("SearchWeb", { query: "danaco" });
  expect(denied.ok).toBe(false);
  expect(works()).toBe(0);
  const receipt = await call("Fetch", { url: "https://example.invalid/page" });
  expect(receipt.ok).toBe(true);
  (await until(() => answers[0]))(false);
  expect(asked.map((request) => `${request.tool}:${request.sideEffects}`)).toEqual(["Fetch:network"]);
  const refused = await resultOf(receipt.id);
  expect(refused.event.type === "result" && refused.event.isError).toBe(true);
  expect(refused.text).toContain("Brak zgody");
});

test("native-gate: the operator role cannot be obtained from the tool input and requires an attested channel", async () => {
  open();
  const native = sessions.for(context()).native;
  for (const input of [{ action: "list" }, { action: "list", role: "operator" }, { action: "list", operator: true }]) {
    const refused = await call("SessionRewind", input);
    expect(refused.ok).toBe(false);
    expect(native.executor.works().some((work) => work.role === "operator")).toBe(false);
  }
  expect(native.submit("SessionRewind", { action: "list" }).error?.code).toBe("operator_required");
  expect(native.submit("SessionRewind", { action: "list", role: "operator" }).accepted).toBe(false);
  const paused = await finished("Work", { action: "pause", all: true });
  expect(paused.isError).toBe(true);
  expect(paused.text).toContain("operator control requires the operator role");
  const operator = new OperatorSession({ dir: context().session.dir });
  operator.connect({ native: () => native });
  const attestation = attestOperatorChannel("terminal");
  const forged = JSON.parse(JSON.stringify(attestation)) as OperatorAttestation;
  expect(() => operator.call(forged, "SessionRewind", { action: "list" })).toThrow("attested Operator channel");
  expect(() => operator.call({ channel: "terminal" }, "SessionRewind", { action: "list" })).toThrow("attested Operator channel");
  const accepted = operator.call(attestation, "SessionRewind", { action: "list" });
  expect(accepted.accepted).toBe(true);
  expect(native.isOperatorWork(accepted.id ?? "")).toBe(true);
});

test("native-gate: a write to a protected path is refused by every write tool and by the terminal", async () => {
  open();
  const secret = workspace.write(join(workspace.cwd, ".env"), "TOKEN=1\n");
  const key = workspace.write(join(workspace.cwd, "server.pem"), "pem\n");
  const calls: Array<[string, Record<string, unknown>]> = [
    ["Write", { file_path: secret, content: "TOKEN=2\n" }],
    ["Edit", { file_path: secret, old_string: "TOKEN=1", new_string: "TOKEN=2" }],
    ["NotebookEdit", { action: "insert", file_path: join(workspace.cwd, ".ssh", "notes.ipynb"), source: "x" }],
    ["Delete", { action: "plan", paths: [secret] }],
    ["Write", { file_path: join(workspace.cwd, ".git", "config"), content: "x\n" }],
    ["Write", { file_path: key, content: "changed\n" }],
    ["Bash", { command: `echo TOKEN=3 > ${secret}` }],
    ["PowerShell", { command: `Set-Content -Path ${secret} -Value x` }],
  ];
  for (const [name, input] of calls) {
    const outcome = await finished(name, input);
    expect(`${name}: ${outcome.isError}`).toBe(`${name}: true`);
    expect(`${name}: ${outcome.text}`).toContain("protected_path");
  }
  expect(readFileSync(secret, "utf8")).toBe("TOKEN=1\n");
  expect(readFileSync(key, "utf8")).toBe("pem\n");
});

test("native-gate: the console of the operator programs is refused before the executor accepts the call", async () => {
  host = gatedHost({ mode: "bypassPermissions" });
  open();
  const refused = await call("Bash", { command: "bun src/tools/native/prompt-query/cli.ts list" });
  expect(refused.ok).toBe(false);
  expect(refused.text).toContain("Polecenie konsolowe Operatora");
  expect(works()).toBe(0);
});

test("native-gate: a write outside the write roots of the operator is refused whatever the host answers", async () => {
  const allowed = join(workspace.cwd, "scope");
  mkdirSync(allowed, { recursive: true });
  extraEnv = { DANACO_TOOLS_FILES_WRITE_SCOPE: allowed };
  open();
  const inside = await finished("Write", { file_path: join(allowed, "in.txt"), content: "in\n" });
  expect(inside.isError).toBe(false);
  const target = join(workspace.cwd, "out.txt");
  const outside = await finished("Write", { file_path: target, content: "out\n" });
  expect(outside.isError).toBe(true);
  expect(outside.text).toContain("outside the write roots");
  expect(existsSync(target)).toBe(false);
});

test("native-gate: a file write outside the write scope of a background agent is refused", async () => {
  const allowed = join(workspace.cwd, "agent-scope");
  mkdirSync(allowed, { recursive: true });
  extraEnv = { DANACO_WRITE_SCOPE: JSON.stringify([allowed]) };
  open();
  expect((await finished("Write", { file_path: join(allowed, "in.txt"), content: "in\n" })).isError).toBe(false);
  const target = join(workspace.cwd, "agent-out.txt");
  const outside = await finished("Write", { file_path: target, content: "out\n" });
  expect(outside.isError).toBe(true);
  expect(outside.text).toContain("outside the write scope of the agent");
  expect(existsSync(target)).toBe(false);
});

test("native-gate: decisions of the background requests are written once to the audit log of the native tools", async () => {
  host = gatedHost();
  open();
  const receipt = await call("Write", { file_path: join(workspace.cwd, "audited.txt"), content: "a\n" });
  (await until(() => answers[0]))(true);
  await resultOf(receipt.id);
  const text = readFileSync(sessions.for(context()).native.executor.auditPath, "utf8");
  const decisions = text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((record) => record["event"] === "permission");
  expect(decisions.map((record) => `${record["tool"]}:${record["effects"]}:${record["decision"]}`)).toEqual(["Write:write:allow"]);
  expect(verifyAudit(text).ok).toBe(true);
});

test("native-gate: SessionPolicy gets the permission layer from the gate without asking the operator", async () => {
  host = gatedHost();
  open();
  writeFileSync(join(workspace.cwd, "policy.txt"), "p\n");
  const preview = await finished("SessionPolicy", { action: "check", tool: "Write", input: { file_path: join(workspace.cwd, "policy.txt"), content: "q\n" }, verbose: true, format: "json" });
  expect(preview.isError).toBe(false);
  expect(asked).toEqual([]);
  const data = (log.at(-1)?.event as { data?: { layers?: { layer: string; verdict: string }[] } }).data;
  expect(data?.layers?.find((layer) => layer.layer === "permission")?.verdict).toBe("ask");
});
