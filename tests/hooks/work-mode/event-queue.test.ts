// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównanie obsługi kolejki wiadomości oraz pytań nadzorcy i debuggera z nagraniami pierwowzoru.

process.env["TZ"] = "UTC";
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { publishGate, statusLine } from "../../../src/hooks/danaco/work-mode/chat-silence.ts";
import { CommandCatalog } from "../../../src/hooks/danaco/work-mode/commands.ts";
import { commandsWithQueue, handleDebuggerQuestion, handleSupervisorQuestion, initializeQueue, receiveQueue, supervisionAfterCommand } from "../../../src/hooks/danaco/work-mode/event-queue.ts";
import type { PromptStore } from "../../../src/hooks/danaco/work-mode/event-prompt.ts";
import type { EventContext, EventDeps, PromptPort } from "../../../src/hooks/danaco/work-mode/event-ports.ts";
import { deepCopy, parsePythonJson, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict, PyValue } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import { makePorts } from "./event-fakes.ts";

interface Scenario {
  state: PyDict;
  fn: string;
  transcript: string;
  event: PyDict;
  env: Record<string, string>;
  questions: string[];
  before: string | null;
  dbefore: string | null;
  expected: string;
}

const read = (name: string): unknown => parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", name))).toString("utf8"));
const scenarios = read("event-queue.json.gz") as unknown as Scenario[];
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
  readonly appended: PyValue[] = [];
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
  appendEntry(entry: PyDict): void {
    this.appended.push(entry);
  }
}

function execute(scenario: Scenario): string {
  const root = mkdtempSync(join(tmpdir(), "wm-queue-"));
  try {
    const transcript = join(root, "t.jsonl");
    writeFileSync(transcript, scenario.transcript);
    const calls: PyValue[] = [];
    const goalCalls: PyValue[] = [];
    const store = new FakeStore(deepCopy(scenario.state));
    const official = (key: string, group: string, values: Record<string, string | number>): string => `OFF:${key}|${group}|${params(values)}`;
    const prompt = {
      armSupervisor: (_event: PyDict, session: string) => void calls.push(["armN", session]),
      armDebugger: (_event: PyDict, session: string) => void calls.push(["armD", session]),
    } as unknown as PromptPort;
    const ports = makePorts(goalCalls, prompt, calls);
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
    const context: EventContext = { deps, addition: { kontekst: "", komunikat: "" }, output: [] };
    const event = deepCopy(scenario.event);
    event["transcript_path"] = transcript;
    const result: PyDict = {};
    try {
      const run: Record<string, () => PyValue> = {
        init: () => (initializeQueue(context, event, "sess", store), null),
        receive: () => receiveQueue(context, event, "sess", store),
        queue: () => commandsWithQueue(context, event, "sess", store),
        after: () => (supervisionAfterCommand(context, event, "sess", store, scenario.before, scenario.dbefore), null),
        sq: () => handleSupervisorQuestion(context, event, "sess", store, store.load(), scenario.questions),
        dq: () => handleDebuggerQuestion(context, event, "sess", store, store.load(), scenario.questions),
      };
      result["ret"] = (run[scenario.fn] as () => PyValue)();
    } catch (failure) {
      result["error"] = (failure as Error).name;
    }
    Object.assign(result, { out: context.output.join(""), state: store.state, saves: store.saves, appended: store.appended, calls, goal: goalCalls });
    return pythonDumps(result, true).replaceAll(root, "{ROOT}");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("message queue handling and supervisor questions match the original with scripted modules", () => {
  const bad: string[] = [];
  for (const [index, scenario] of scenarios.entries()) {
    const actual = execute(scenario);
    if (actual !== scenario.expected) {
      let at = 0;
      while (actual[at] === scenario.expected[at]) at++;
      bad.push(`#${index} ${scenario.fn} at ${at}\n  ${actual.slice(Math.max(0, at - 200), at + 250)}\n  ${scenario.expected.slice(Math.max(0, at - 200), at + 250)}`);
    }
  }
  expect(bad.slice(0, 3)).toEqual([]);
});
