// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
process.env["TZ"] = "UTC";
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import * as chat from "../../../src/hooks/danaco/work-mode/chat-silence.ts";
import type { ChatDeps, ChatEvidence, ChatStore } from "../../../src/hooks/danaco/work-mode/chat-silence.ts";
import { deepCopy, isPyDict, parsePythonJson, pyTruthy, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict, PyValue } from "../../../src/hooks/danaco/work-mode/python-value.ts";

interface Scenario {
  fn: string;
  env: Record<string, string>;
  cfg: string | null;
  state: PyDict;
  ids: Record<string, string[] | string>;
  dirs: string[];
  files: Record<string, string>;
  args: PyValue[];
  expected: string;
}

const scenarios = parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "chat-silence.json.gz"))).toString("utf8")) as unknown as Scenario[];

/** Zastępczy katalog komunikatów zgodny z użytym przy generowaniu oczekiwań. */
const notice = {
  messages: {
    text: (key: string, params?: Record<string, unknown>) =>
      params === undefined ? `TXT:${key}` : `${key}|${pythonDumps(Object.fromEntries(Object.entries(params).map(([name, value]) => [name, String(value)])), true)}`,
    transformPairs: () => {},
  },
  modernize: (text: string) => text,
};

/** Znak podmienny na katalog scenariusza. */
function substitute<T>(value: T, root: string): T {
  if (typeof value === "string") return value.replaceAll("{ROOT}", root) as T;
  if (Array.isArray(value)) return value.map((item) => substitute(item, root)) as T;
  if (isPyDict(value)) {
    const copy: PyDict = {};
    for (const [key, item] of Object.entries(value)) copy[key] = substitute(item, root);
    return copy as T;
  }
  return value;
}

/** Magazyn w pamięci zapisujący wywołania. */
class FakeStore implements ChatStore {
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

/** Dla jednego scenariusza zwraca wynik w postaci tekstu JSON jak w oryginale. */
function execute(scenario: Scenario): string {
  const root = mkdtempSync(join(tmpdir(), "wm-chat-"));
  try {
    for (const directory of scenario.dirs) mkdirSync(join(root, directory), { recursive: true });
    for (const [relative, content] of Object.entries(scenario.files)) {
      mkdirSync(dirname(join(root, relative)), { recursive: true });
      writeFileSync(join(root, relative), Buffer.from(content.slice(4), "base64"));
    }
    const configFile = join(root, "chat-silence.json");
    if (scenario.cfg !== null) writeFileSync(configFile, scenario.cfg.startsWith("b64:") ? Buffer.from(scenario.cfg.slice(4), "base64") : Buffer.from(scenario.cfg, "utf8"));
    const evidence: ChatEvidence = {
      active: (container) => {
        const proof = container["dowod"];
        return isPyDict(proof) && pyTruthy(proof["aktywny"]) ? proof : null;
      },
      everythingFinished: (proof) => {
        const points = proof["punkty"] as PyDict[];
        return points.length > 0 && points.every((point) => point["stan"] === "zaliczony" || point["stan"] === "zaakceptowany");
      },
      directoriesSessionAboutId: (id8) => {
        const entry = scenario.ids[id8];
        if (entry === "oserror") throw Object.assign(new Error("x"), { code: "EIO" });
        return ((entry as string[] | undefined) ?? []).map((path) => path.replaceAll("{ROOT}", root));
      },
    };
    const env = substitute(scenario.env, root);
    const deps: ChatDeps = { notice: notice as never, env, clock: { now: () => 1763467200500, monotonicNow: () => 0, setTimeout: () => () => {} }, configFile, evidence, pid: 4242 };
    const state = substitute(deepCopy(scenario.state), root);
    const store = new FakeStore(deepCopy(state));
    const a = substitute(scenario.args, root) as unknown as [never, never, never];
    const result: PyDict = {};
    try {
      const run: Record<string, () => unknown> = {
        config: () => chat.config(deps),
        rule_text: () => chat.ruleText(deps),
        not_delivered: () => chat.notDelivered(deps),
        chat: () => chat.chat(state),
        silent: () => chat.silent(state),
        enforced: () => chat.enforced(state),
        subagent: () => chat.subagent(env, a[0]),
        session_start: () => chat.sessionStart(store, a[0], a[1], deps),
        status_line: () => chat.statusLine(state, deps),
        session_dir: () => chat.sessionDir(a[0], deps),
        gate_data: () => chat.gateData(state, deps),
        gate_dir: () => chat.gateDir(state, deps),
        publish_gate: () => chat.publishGate(state, deps),
        report_path: () => chat.reportPath(state, a[0], deps),
        report_view: () => chat.reportView(state, a[0], a[1], deps),
        set_mode: () => chat.setMode(state, a[0], a[1], a[2], deps),
        command: () => chat.command(state, a[0], deps),
        work_started: () => chat.workStarted(state),
        work_stopped: () => chat.workStopped(state, deps),
        sync_with_work: () => chat.syncWithWork(state, a[0], deps),
        work_finished: () => chat.workFinished(state, deps),
        pop_context: () => chat.popContext(state, a[0], a[1], deps),
        session_context: () => chat.sessionContext(state, deps),
        last_uuid: () => chat.lastUuid(a[0]),
        operator_message_entry: () => chat.operatorMessage(a[0]),
        segment: () => chat.segment(a[0], a[1], a[2]),
        reply_window_open: () => chat.replyWindowOpen(chat.chat(state), deps),
        after_commands: () => chat.afterCommands(store, a[0], a[1], deps),
        operator_message: () => chat.operatorMessageEvent(store, a[0], a[1], deps),
        question_allowed: () => chat.questionAllowed(state, a[0]),
        on_tool: () => chat.onTool(a[0], store, a[1], deps),
        on_stop: () => chat.onStop(a[0], store, a[1], deps),
        entries: () => chat.entries(a[0], a[1]),
      };
      const value = (run[scenario.fn] as () => unknown)();
      result["ret"] = (value === undefined ? null : value) as PyValue;
    } catch (failure) {
      result["error"] = (failure as Error).name;
    }
    const readIf = (relative: string): string | null => (existsSync(join(root, relative)) ? readFileSync(join(root, relative), "utf8") : null);
    result["state"] = state;
    result["store"] = store.state;
    result["saves"] = store.saves;
    result["appended"] = store.appended;
    result["gate"] = readIf("m/chat-gate.json");
    result["gate2"] = readIf("sess/abcd1234-full/chat-gate.json");
    const leftovers: string[] = [];
    const walk = (directory: string): void => {
      for (const item of readdirSync(directory, { withFileTypes: true })) {
        if (item.isDirectory()) walk(join(directory, item.name));
        else if (item.name.endsWith(".nowy")) leftovers.push(item.name);
      }
    };
    walk(root);
    result["tmp"] = leftovers.sort();
    return pythonDumps(result, true).replaceAll(root, "{ROOT}");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("chat silence behaves like the original for generated sessions, transcripts and environments", () => {
  const bad: string[] = [];
  scenarios.forEach((scenario, index) => {
    const actual = execute(scenario);
    if (actual !== scenario.expected) bad.push(`#${index} ${scenario.fn}\n  actual:   ${actual.slice(0, 600)}\n  expected: ${scenario.expected.slice(0, 600)}`);
  });
  expect(bad.slice(0, 5)).toEqual([]);
  expect(bad.length).toBe(0);
});

test("a fresh chat subtree starts in conversation mode with all fields present", () => {
  const state: PyDict = {};
  expect(chat.chat(state)["mode"]).toBe("on");
  expect(Object.keys(chat.chat(state)).length).toBe(Object.keys(chat.empty()).length);
});
