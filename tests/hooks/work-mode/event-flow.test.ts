// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównanie obsługi zdarzenia promptu z nagraniami pierwowzoru: skryptowani agenci, nadzorca i widoki.

process.env["TZ"] = "UTC";
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { publishGate, statusLine } from "../../../src/hooks/danaco/work-mode/chat-silence.ts";
import { CommandCatalog } from "../../../src/hooks/danaco/work-mode/commands.ts";
import { backgroundAgentsView, handleCommands } from "../../../src/hooks/danaco/work-mode/event-flow.ts";
import type { PromptStore } from "../../../src/hooks/danaco/work-mode/event-prompt.ts";
import type { EventContext, EventDeps, PromptPort } from "../../../src/hooks/danaco/work-mode/event-ports.ts";
import { addNotice } from "../../../src/hooks/danaco/work-mode/instant-commands.ts";
import type { BackgroundAgentsFull } from "../../../src/hooks/danaco/work-mode/event-ports.ts";
import { deepCopy, parsePythonJson, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict, PyValue } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import { makePorts } from "./event-fakes.ts";

interface Scenario {
  state: PyDict;
  event: PyDict;
  env: Record<string, string>;
  costpath: boolean;
  agent_id: boolean;
  agents_ok: boolean;
  expected: string;
}

const read = (name: string): unknown => parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", name))).toString("utf8"));
const scenarios = read("event-flow.json.gz") as unknown as Scenario[];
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
  readonly appended: PyValue[] = [];
  appendEntry(entry: PyDict): void {
    this.appended.push(entry);
  }
}

class AgentError extends Error {
  override name = "AgentError";
}

const agents: BackgroundAgentsFull = {
  finalStates: ["gotowy", "blad"],
  listText: (session: string) => "LIST:" + session,
  previewText: (session: string, number: number) => `PREV:${session}:${number}`,
  message: (_session: string, number: number, content: string) => {
    if (content.includes("boom")) throw new AgentError("agent error " + content);
    return { x: 1, _wznowiony: number % 2 === 0 };
  },
  result: (_session: string, number: number) => ({ stan: number % 3 ? "gotowy" : "praca", wynik: number % 2 ? "wynik" : "", blad: number % 5 ? "" : "blad" }),
  hasPendingMessage: (_session: string, number: number) => number % 7 === 0,
  withoutSignature: (content: string) => "WS(" + content + ")",
  notifications: (session: string) => (session !== "quiet" ? "AN:" + session : ""),
  sessionDir: () => "",
  sessionAgents: () => [],
  load: () => ({}),
  agentCost: () => 0,
  launch: () => ({}),
  agentDescription: () => "",
  stop: () => ({}),
  isAgentError: (failure: unknown) => failure instanceof AgentError,
} as unknown as BackgroundAgentsFull;

async function execute(scenario: Scenario): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "wm-flow-"));
  try {
    let context: EventContext;
    const calls: PyValue[] = [];
    const fcalls: PyValue[] = [];
    const goalCalls: PyValue[] = [];
    const state = deepCopy(scenario.state);
    const store = new FakeStore(state);
    const official = (key: string, group: string, values: Record<string, string | number>): string => `OFF:${key}|${group}|${params(values)}`;
    const password = /^\s*(?:\/|<command-name>\s*\/)(?:[\p{L}\p{N}_.-]+:)?(?:has[łl]o|auth(?![\p{L}\p{N}_]))/iu;
    const prompt: PromptPort = {
      report: (_state, sessionId, argument, transcript, cwd, _store, unread, agentsDirectory) => `RAP:${sessionId}:${argument}:${transcript}:${cwd}:${1 + (unread > 0 ? 1 : 0) + unread}:${agentsDirectory}`,
      costText: (transcript, agentsDirectory) => `COST:${transcript}:${agentsDirectory}`,
      accountsView: () => "ACCOUNTS",
      billing: (command, sessionId, transcript, agentsDirectory) => `AB:${command}:${sessionId}:${transcript}:${agentsDirectory}`,
      sessionsHash: (argument) => `HASH:WP:["--all"]:${argument}`,
      adhocView: (_event, _session, _store, task) => "ADHOC:" + (task === undefined ? "null" : pythonDumps(task, true)),
      sessionInfo: (sessionId, cwd) => `WP:["--info", ${JSON.stringify(sessionId)}, "--cwd", ${JSON.stringify(cwd)}]`,
      sessionsAll: () => 'WP:["--all"]',
      decisions: (_state, unread) => {
        const issues = [{ id: "a" }, { id: "b" }].slice(0, 1 + (unread > 0 ? 1 : 0)).concat(Array.from({ length: unread }, (_item, index) => ({ id: `c${index}` })));
        return "DEC:" + pythonDumps(issues.map((issue) => ({ ...issue, created_at: issue.id === "a" ? "T0" : "teraz" })), true);
      },
      agentsView: (session, action, argument) => backgroundAgentsView(context, session, action, argument),
      execute: (id, argument, _event, _session, _store, _state, command) => `EXEC:${id}:${argument}:${catalog.label(command)}`,
      journal: () => ["J1", "J2"],
      stateRows: (_state, session) => "ROWS:" + session,
      writeCostReport: () => (scenario.costpath ? "/rep.md" : ""),
      handleSubagentPrompt: () => (fcalls.push(["subagent"]), 7),
      markerRole: (sessionId) => "ROLE:" + sessionId,
      isPasswordMessage: (text) => password.test(text.replace(/[\u200b-\u200f\u2060\ufeff]/gu, "")),
      passwordNotification: (_event, _store, session) => void fcalls.push(["pw", session]),
      armSupervisor: (_event, session) => void calls.push(["armN", session]),
      armDebugger: (_event, session) => void calls.push(["armD", session]),
      initQueue: (_event, session) => void calls.push(["queue", session]),
      armObserver: (_event, session) => void calls.push(["observer", session]),
      agentsDirectory: (session: string) => "/agents/" + session,
      addNotice: (target, session, content) => addNotice(target as never, session, content),
    };
    const base = makePorts(goalCalls, prompt, fcalls);
    const ports = {
      ...base,
      supervisor: { ...base.supervisor, atPrompt: () => ({ kontekst: "NP", komunikat: "NK" }), processSupervisor: () => false },
      debugger: { ...base.debugger, atTool: () => ({ kontekst: "DT", komunikat: "" }) },
      team: { ...base.team, view: (session: string, action: string, argument: string) => `TV:${session}:${action}:${argument}` },
      backgroundAgents: () => (scenario.agents_ok ? agents : null),
    };
    const chat = { notice: notice as never, env: scenario.env, clock, configFile: join(root, "c.json"), evidence: ports.evidence, pid: 4242 };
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
    context = { deps, addition: { kontekst: "", komunikat: "" }, output: [] };
    const event = deepCopy(scenario.event);
    if (scenario.agent_id) event["agent_id"] = "a1";
    const result: PyDict = {};
    try {
      result["ret"] = await handleCommands(context, event);
    } catch (failure) {
      result["error"] = (failure as Error).name;
    }
    Object.assign(result, { out: context.output.join(""), state: store.state, saves: store.saves, appended: store.appended, calls, fcalls });
    return pythonDumps(result, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("handling the prompt hook matches the original with scripted agents, supervisor and views", async () => {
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
