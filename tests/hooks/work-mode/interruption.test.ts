// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ancestors,
  fieldStat,
  inputStreaming,
  interruptTurn,
  pidClient,
  processName,
  resumeTurn,
  rowCommands,
  typeToClient,
} from "../../../src/hooks/danaco/work-mode/interruption.ts";
import type { ProcessDeps } from "../../../src/hooks/danaco/work-mode/interruption.ts";

const root = mkdtempSync(join(tmpdir(), "wm-interrupt-"));
const clock = { now: () => 1763467200000, monotonicNow: () => 0, setTimeout: () => () => {} };
const deps = (env: Record<string, string | undefined> = {}): ProcessDeps => ({ env, pid: 4242, clock });
const children: { kill: () => void }[] = [];

const READER = 'read -r first; read -r second; printf "%s\\n%s\\n" "$first" "$second" > "$OUT"';

function spawnChild(args: string, stdin: string, out: string): ReturnType<typeof Bun.spawn> {
  const script = `OUT="${out}" exec bash -c '${READER}' _ ${args} < ${stdin}`;
  const child = Bun.spawn(["bash", "-c", script], { env: { PATH: "/usr/bin:/bin" }, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  children.push(child);
  return child;
}

const settle = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

afterAll(() => {
  for (const child of children) child.kill();
  rmSync(root, { recursive: true, force: true });
});

test("a client started with a stream input format over a pipe is detected and receives the interrupt and the new turn", async () => {
  const out = join(root, "spaced.out");
  const child = spawnChild("--input-format stream-json", "<(sleep 6)", out);
  await settle(400);
  expect(inputStreaming(child.pid)).toBe(true);
  expect(interruptTurn(deps(), child.pid)).toBe(true);
  expect(resumeTurn(child.pid, "Wznów pracę ą", "sess-1")).toBe(true);
  await child.exited;
  expect(readFileSync(out, "utf8")).toBe(
    '{"type": "control_request", "request_id": "danaco-praca-4242-1763467200000000000", "request": {"subtype": "interrupt"}}\n' +
      '{"type": "user", "message": {"role": "user", "content": "Wznów pracę ą"}, "parent_tool_use_id": null, "session_id": "sess-1"}\n',
  );
});

test("the equals form of the stream input format argument is detected as well", async () => {
  const child = spawnChild("--input-format=stream-json", "<(sleep 6)", join(root, "equals.out"));
  await settle(400);
  expect(inputStreaming(child.pid)).toBe(true);
  child.kill();
});

test("a client without the stream argument or without a pipe on its input is not detected", async () => {
  const plain = spawnChild("", "<(sleep 6)", join(root, "plain.out"));
  const devnull = spawnChild("--input-format stream-json", "/dev/null", join(root, "devnull.out"));
  await settle(400);
  expect([inputStreaming(plain.pid), interruptTurn(deps(), plain.pid), resumeTurn(plain.pid, "x")]).toEqual([false, false, false]);
  expect([inputStreaming(devnull.pid), interruptTurn(deps(), devnull.pid)]).toEqual([false, false]);
  plain.kill();
});

test("typing to a missing, zero or unknown client returns false without writing", () => {
  expect([interruptTurn(deps(), null), resumeTurn(null, "x"), interruptTurn(deps(), 0), interruptTurn(deps(), 999999), inputStreaming(999999)]).toEqual([false, false, false, false, false]);
  expect(typeToClient(null, { a: 1 })).toBe(false);
});

test("process information is read from the process table: status fields, name, command line and ancestors", async () => {
  const sleeper = Bun.spawn(["sleep", "30"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  children.push(sleeper);
  await settle(200);
  const fields = fieldStat(sleeper.pid);
  expect(fields?.[0]).toBe(process.pid);
  expect(fields?.[2]).toBe("S");
  expect(processName(sleeper.pid)).toBe("sleep");
  expect(rowCommands(sleeper.pid)).toBe("sleep 30 ");
  expect(ancestors(deps(), sleeper.pid).has(process.pid)).toBe(true);
  expect(fieldStat(999999)).toBeNull();
  expect(processName(999999)).toBe("");
  expect(rowCommands(999999)).toBe("");
  expect([...ancestors(deps(), 999999)]).toEqual([]);
});

test("the client process is the nearest ancestor that is neither a shell nor a Python interpreter", async () => {
  const sleeper = Bun.spawn(["sleep", "30"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  children.push(sleeper);
  await settle(200);
  expect(pidClient(deps(), sleeper.pid)).toBe(process.pid);
  expect(pidClient(deps(), 999999)).toBeNull();
});

test("an explicit client pid from the environment wins and a malformed one is ignored", async () => {
  const sleeper = Bun.spawn(["sleep", "30"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  children.push(sleeper);
  await settle(200);
  expect(pidClient(deps({ DANACO_WORK_CLIENT_PID: "777" }), sleeper.pid)).toBe(777);
  expect(pidClient(deps({ DANACO_WORK_CLIENT_PID: " 888 " }), sleeper.pid)).toBe(888);
  expect(pidClient(deps({ DANACO_WORK_CLIENT_PID: "abc" }), sleeper.pid)).toBe(process.pid);
  expect(pidClient(deps({ DANACO_WORK_CLIENT_PID: "" }), sleeper.pid)).toBe(process.pid);
});
