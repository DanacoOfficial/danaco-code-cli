// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównanie obsługi wiadomości z poleceniami z nagraniami pierwowzoru: skryptowane widoki i moduły.

process.env["TZ"] = "UTC";
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { publishGate, statusLine } from "../../../src/hooks/danaco/work-mode/chat-silence.ts";
import { CommandCatalog } from "../../../src/hooks/danaco/work-mode/commands.ts";
import { claimMessage, handleCommandsModes, messageIds } from "../../../src/hooks/danaco/work-mode/event-prompt.ts";
import type { PromptStore } from "../../../src/hooks/danaco/work-mode/event-prompt.ts";
import type { EventContext, EventDeps, PromptPort } from "../../../src/hooks/danaco/work-mode/event-ports.ts";
import { addNotice } from "../../../src/hooks/danaco/work-mode/instant-commands.ts";
import { deepCopy, parsePythonJson, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict, PyValue } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import { safeSession } from "../../../src/hooks/danaco/work-mode/state.ts";
import { makePorts } from "./event-fakes.ts";

interface Scenario {
  state: PyDict;
  event: PyDict;
  env: Record<string, string>;
  costpath: boolean;
  agent_id: boolean;
  prior_seen: boolean;
  expected: string;
}

const read = (name: string): unknown => parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", name))).toString("utf8"));
const scenarios = read("event-prompt.json.gz") as unknown as Scenario[];
const catalog = new CommandCatalog(read("command-catalog.json.gz") as PyDict);
const messages = danacoMessages();
const clock = { now: () => 1763467200500, monotonicNow: () => 0, setTimeout: () => () => {} };
const params = (values: Record<string, unknown>): string => pythonDumps(Object.fromEntries(Object.entries(values).map(([name, value]) => [name, String(value)])), true);
const notice = {
  messages: { text: (key: string, values: Record<string, unknown> = {}) => `R:${key}|${params(values)}`, transformPairs: () => {} },
  modernize: (text: string) => text,
};

class FakeStore implements PromptStore {
  state: PyDict;
  readonly saves: PyValue[] = [];
  constructor(state: PyDict) {
    this.state = state;
  }
  load(): PyDict {
    return deepCopy(this.state);
  }
  lock<T>(action: () => T): T {
    return action();
  }
  save(state: PyDict, entry?: PyDict | null): void {
    this.state = deepCopy(state);
    this.saves.push(entry ?? null);
  }
  appendEntry(): void {}
}

async function execute(scenario: Scenario): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "wm-prompt-"));
  try {
    const calls: PyValue[] = [];
    const goalCalls: PyValue[] = [];
    const state = deepCopy(scenario.state);
    const store = new FakeStore(state);
    const official = (key: string, group: string, values: Record<string, string | number>): string => `OFF:${key}|${group}|${params(values)}`;
    const prompt: PromptPort = {
      report: (_state, sessionId, argument, transcript, cwd, _store, unread, agents) =>
        `RAP:${sessionId}:${argument}:${transcript}:${cwd}:${1 + (unread > 0 ? 1 : 0) + unread}:${agents}`,
      costText: (transcript, agents) => `COST:${transcript}:${agents}`,
      accountsView: () => "ACCOUNTS",
      billing: (command, sessionId, transcript, agents) => `AB:${command}:${sessionId}:${transcript}:${agents}`,
      sessionsHash: (argument) => `HASH:WP:["--all"]:${argument}`,
      adhocView: (_event, _session, _store, task) => "ADHOC:" + (task === undefined ? "null" : pythonDumps(task, true)),
      sessionInfo: (sessionId, cwd) => `WP:["--info", ${JSON.stringify(sessionId)}, "--cwd", ${JSON.stringify(cwd)}]`,
      sessionsAll: () => 'WP:["--all"]',
      decisions: (_state, unread) => {
        const issues = [{ id: "a" }, { id: "b" }].slice(0, 1 + (unread > 0 ? 1 : 0)).concat(Array.from({ length: unread }, (_item, index) => ({ id: `c${index}` })));
        return "DEC:" + pythonDumps(issues.map((issue) => ({ ...issue, created_at: issue.id === "a" ? "T0" : "teraz" })), true);
      },
      agentsView: (session, action, argument) => `AG:${session}:${action}:${argument}`,
      execute: (id, argument, _event, _session, _store, _state, command) => `EXEC:${id}:${argument}:${catalog.label(command)}`,
      journal: () => ["J1", "J2"],
      stateRows: (_state, session) => "ROWS:" + session,
      writeCostReport: () => (scenario.costpath ? "/rep.md" : ""),
      handleSubagentPrompt: () => 0,
      markerRole: () => "",
      isPasswordMessage: () => false,
      passwordNotification: () => {},
      armSupervisor: () => {},
      armDebugger: () => {},
      initQueue: (_event, session) => void calls.push(["queue", session]),
      armObserver: (_event, session) => void calls.push(["observer", session]),
      agentsDirectory: (session) => "/agents/" + session,
      addNotice: (target, session, text) => addNotice(target as never, session, text),
    };
    const ports = makePorts(goalCalls, prompt);
    const chat = { notice: notice as never, env: scenario.env, clock, configFile: join(root, "chat.json"), evidence: ports.evidence, pid: 4242 };
    const deps: EventDeps = {
      env: scenario.env,
      clock,
      pid: 4242,
      messages,
      notice: notice as never,
      official,
      stateDeps: { messages, clock, randomBytes: () => new Uint8Array(0), env: scenario.env, chatSilence: { publishGate: (target) => publishGate(target, chat), statusLine: (target) => statusLine(target, chat) } },
      catalog,
      chat,
      exec: { official, env: scenario.env, clock } as never,
      ports,
      openStore: () => store as never,
      stateDirectory: () => join(root, "state"),
      diagnostics: () => {},
    };
    const context: EventContext = { deps, addition: { kontekst: "", komunikat: "" }, output: [] };
    const event = deepCopy(scenario.event);
    if (scenario.agent_id) event["agent_id"] = "a1";
    if (scenario.prior_seen) claimMessage(context, store.state, messageIds(typeof event["danaco_uuid"] === "string" ? event["danaco_uuid"] : "", event["prompt"] as string), "relay");
    const result: PyDict = {};
    const subagent = scenario.env["DANACO_SUBAGENT"] === "1";
    try {
      result["ret"] = event["agent_id"] || subagent ? 0 : await handleCommandsModes(context, event, safeSession(event["session_id"]), store);
    } catch (failure) {
      result["error"] = (failure as Error).name;
    }
    Object.assign(result, { out: context.output.join(""), state: store.state, saves: store.saves, calls, goal: goalCalls });
    return pythonDumps(result, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("handling messages with commands matches the original with scripted views and modules", async () => {
  const bad: string[] = [];
  for (const [index, scenario] of scenarios.entries()) {
    const actual = await execute(scenario);
    if (actual !== scenario.expected) {
      let at = 0;
      while (actual[at] === scenario.expected[at]) at++;
      bad.push(`#${index} ${JSON.stringify(scenario.event["prompt"])} at ${at}\n  ${actual.slice(Math.max(0, at - 200), at + 250)}\n  ${scenario.expected.slice(Math.max(0, at - 200), at + 250)}`);
    }
  }
  expect(bad.slice(0, 3)).toEqual([]);
});
