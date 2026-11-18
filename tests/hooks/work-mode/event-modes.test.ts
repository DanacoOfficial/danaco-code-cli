// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
process.env["TZ"] = "UTC";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { CommandCatalog } from "../../../src/hooks/danaco/work-mode/commands.ts";
import { applyCommands } from "../../../src/hooks/danaco/work-mode/event-modes.ts";
import type { EventContext, EventDeps, EventPorts } from "../../../src/hooks/danaco/work-mode/event-ports.ts";
import { isOsError } from "../../../src/hooks/danaco/work-mode/python-io.ts";
import { PythonValueError } from "../../../src/hooks/danaco/guards/python-os.ts";
import { deepCopy, isPyDict, parsePythonJson, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict, PyValue } from "../../../src/hooks/danaco/work-mode/python-value.ts";

interface Scenario {
  state: PyDict;
  session: string;
  pairs: [string, string][];
  rest: string;
  cwd: string;
  transcript: string;
  env: Record<string, string>;
  expected: string;
}

const read = (name: string): unknown => parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", name))).toString("utf8"));
const scenarios = read("event-modes.json.gz") as unknown as Scenario[];
const catalog = new CommandCatalog(read("command-catalog.json.gz") as PyDict);
const clock = { now: () => 1763467200500, monotonicNow: () => 0, setTimeout: () => () => {} };

const params = (values: Record<string, unknown>): string => pythonDumps(Object.fromEntries(Object.entries(values).map(([name, value]) => [name, String(value)])), true);
const notice = {
  messages: { text: (key: string, values: Record<string, unknown> = {}) => `R:${key}|${params(values)}`, transformPairs: () => {} },
  modernize: (text: string) => text,
};

class TeamError extends Error {
  override name = "TeamError";
}

/** Zastępniki modułów zewnętrznych o zachowaniu zgodnym z zastępnikami użytymi przy generowaniu oczekiwań. */
function ports(goalCalls: PyValue[]): EventPorts {
  const evidenceActive = (container: PyDict): PyDict | null => {
    const proof = container["dowod"];
    return isPyDict(proof) && Boolean(proof["aktywny"]) ? proof : null;
  };
  return {
    evidence: {
      active: evidenceActive,
      everythingFinished: (proof) => {
        const points = proof["punkty"] as PyDict[];
        return points.length > 0 && points.every((point) => point["stan"] === "zaliczony" || point["stan"] === "zaakceptowany");
      },
      directoriesSessionAboutId: () => [],
      parseScope: (scope) => {
        const trimmed = scope.trim();
        if (trimmed === "") return [[], false, [], ""];
        if (trimmed === "bad") return [[], false, [], "BAD-SCOPE"];
        if (trimmed.startsWith("plan")) return [[], true, [], ""];
        const tokens = trimmed.replaceAll(",", " ").split(/\s+/).filter(Boolean);
        return [tokens.filter((token) => /^[0-9]+$/.test(token)).map(Number), false, tokens.filter((token) => ["s1", "w1", "zz"].includes(token)), ""];
      },
      retryVerification: () => [1, 2],
      returnFailuresVerifier: () => [3, 4],
      accept: (container, argument) => {
        if (argument.includes("all")) for (const point of (container["dowod"] as PyDict)["punkty"] as PyDict[]) point["stan"] = "zaliczony";
        return [!argument.includes("x"), "ACC:" + argument, argument.endsWith("q") ? "" : "ACCM:" + argument];
      },
      reject: (_container, argument) => [!argument.includes("x"), "REJ:" + argument, argument.includes("x") ? "REJM" : ""],
      table: () => "TABLE",
      finish: (container) => {
        if (container["dowod"] && Object.keys(container["dowod"] as PyDict).length > 0) {
          (container["dowod"] as PyDict)["aktywny"] = false;
          return "FIN";
        }
        return "";
      },
      initialize: (container, argument, _session, _cwd, options) => {
        const ok = !argument.includes("fail");
        if (ok) container["dowod"] = { aktywny: true, a: "A(" + argument + ")", punkty: [{ stan: "otwarty" }], etap: "plan" };
        return [ok, `INIT:${argument}:${options?.auto ? "True" : "False"}${options?.agent ? "True" : "False"}`, "IMODEL"];
      },
      withEvidence: (argument) => Boolean(argument) && ((argument as string).trim().startsWith("[") || (argument as string).includes("plan")),
    },
    limits: {
      isLimitIssue: (_state, argument) => argument.trim().toLowerCase().startsWith("l1"),
      resolve: (_state, accept) => `LRES:${accept ? "True" : "False"}`,
      enableScope: (state, argument) => {
        if (argument === "bad") throw new PythonValueError("bad scope");
        (state["scope"] as PyDict)["enabled"] = true;
        return "SCOPE-ON:" + argument;
      },
      disableScope: (state) => ((state["scope"] as PyDict)["enabled"] = false, "SCOPE-OFF"),
      enableLimit: (state, argument, transcript) => {
        if (argument === "bad") throw new PythonValueError("bad limit");
        (state["limit"] as PyDict)["enabled"] = true;
        return `LIMIT-ON:${argument}|${transcript}`;
      },
      disableLimit: (state) => ((state["limit"] as PyDict)["enabled"] = false, "LIMIT-OFF"),
    },
    loopGuard: {
      ID_ISSUES: "k1",
      isIssue: (state, argument) => argument.trim().toLowerCase().startsWith("k1") && Boolean(state["loop_case"]),
      resolve: (_state, accept) => `LGRES:${accept ? "True" : "False"}`,
    },
    decisions: {
      noteAction: (state, ids, action) => {
        if (!Array.isArray(state["_notes"])) state["_notes"] = [];
        (state["_notes"] as PyValue[]).push([[...ids], action]);
      },
    },
    supervisor: {
      NAME: "Nadzorca",
      parseArgument: (argument) => {
        if (argument.includes("bad")) throw new PythonValueError("bad super " + argument);
        return argument.trim() === "" ? {} : { wytyczne: argument.trim() };
      },
      settingsDescription: (settings) => pythonDumps(settings, true),
      answersWithData: (data) => `ANS:${Object.keys(data).length}`,
      load: () => ({}),
      change: (_store, _session, mutate) => mutate({ a: 1 }),
    },
    debugger: {
      NAME: "Debuger",
      parseArgument: (argument) => {
        if (argument.includes("bad")) throw new PythonValueError("bad dbg " + argument);
        return { uwagi: argument.trim() };
      },
      rootRepo: (cwd) => (cwd.startsWith("/repo") ? cwd : ""),
      settingsDescription: (settings) => pythonDumps(settings, true),
    },
    team: {
      start: (state, _session, argument) => {
        if (argument === "err") throw new TeamError("team err");
        if (argument === "oserr") throw Object.assign(new Error("io"), { code: "EIO", errno: -5 });
        (state["team"] as PyDict)["active"] = true;
        return ["TSTART:" + argument, "TGUIDE"];
      },
      stop: (state) => ((state["team"] as PyDict)["active"] = false, "TSTOP"),
      isTeamError: (failure) => failure instanceof TeamError,
    },
    goal: {
      setWithWork: (session, body) => void goalCalls.push([session, body]),
      command: (_session, argument) => [Boolean(argument), "GOFF:" + argument, argument === "m" ? "GMODEL" : ""],
    },
    autopilot: {
      expand: (argument) => [[["danaco-work-on", "ap-zadanie"], ["danaco-subagent-startup-on", ""]], ["APNOTE:" + argument]],
      setState: (state) => void (state["autopilot"] = { x: 1 }),
    },
    adhoc: { prepare: (_state, _session, argument, cwd) => ({ arg: argument, cwd }) },
    resume: {
      ID_ISSUES: "r1",
      isIssue: (_session, argument) => argument.trim().toLowerCase().startsWith("r1"),
      resolve: (session, accept) => {
        if (session === "oserr") throw Object.assign(new Error("io"), { code: "EIO", errno: -5 });
        return `RRES:${accept ? "True" : "False"}`;
      },
      enable: () => "RON",
      disable: () => "ROFF",
    },
    supervisorDefault: {
      ID_ISSUES: "e1",
      shouldEnable: (state) => (state["nd_default"] ? "[5]" : null),
      isIssue: (state, argument) => argument.trim().toLowerCase().startsWith("e1") && Boolean(state["esc"]),
      resolve: (_state, accept) => [`ERES:${accept ? "True" : "False"}`, "EMODEL"],
    },
    backgroundAgents: () => null,
  };
}

function execute(scenario: Scenario): string {
  const root = mkdtempSync(join(tmpdir(), "wm-modes-"));
  try {
    const stateDirectory = join(root, "state");
    mkdirSync(stateDirectory);
    const goalCalls: PyValue[] = [];
    const official = (key: string, group: string, values: Record<string, string | number>): string => `OFF:${key}|${group}|${params(values)}`;
    const portSet = ports(goalCalls);
    const chat = { notice: notice as never, env: scenario.env, clock, configFile: join(root, "chat.json"), evidence: portSet.evidence, pid: 4242 };
    const deps: EventDeps = {
      env: scenario.env,
      clock,
      pid: 4242,
      messages: undefined as never,
      notice: notice as never,
      official,
      stateDeps: { messages: undefined as never, clock, randomBytes: () => new Uint8Array(0), env: scenario.env },
      catalog,
      chat,
      exec: { official, env: scenario.env, clock } as never,
      ports: portSet,
      openStore: () => ({}) as never,
      stateDirectory: () => stateDirectory,
      diagnostics: () => {},
    };
    const context: EventContext = { deps, addition: { kontekst: "", komunikat: "" }, output: [] };
    const state = deepCopy(scenario.state);
    const result: PyDict = {};
    try {
      const [changes, started, additions] = applyCommands(context, state, scenario.session, scenario.pairs, scenario.rest, scenario.cwd, scenario.transcript);
      result["ret"] = [changes, started, additions as unknown as PyDict];
    } catch (failure) {
      result["error"] = isOsError(failure) ? "OSError" : (failure as Error).name;
    }
    result["state"] = state;
    result["goal"] = goalCalls;
    const files: Record<string, string> = {};
    const walk = (directory: string): void => {
      for (const item of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, item.name);
        if (item.isDirectory()) walk(path);
        else files[path.slice(root.length + 1)] = readFileSync(path, "utf8");
      }
    };
    walk(root);
    result["files"] = files;
    return pythonDumps(result, true).replaceAll(root, "{ROOT}");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("applying commands to the session state matches the original with scripted evidence, limit, supervisor and team modules", () => {
  const bad: string[] = [];
  for (const [index, scenario] of scenarios.entries()) {
    const actual = execute(scenario);
    if (actual !== scenario.expected) {
      let at = 0;
      while (actual[at] === scenario.expected[at]) at++;
      bad.push(`#${index} ${JSON.stringify(scenario.pairs)} at ${at}\n  ${actual.slice(Math.max(0, at - 200), at + 200)}\n  ${scenario.expected.slice(Math.max(0, at - 200), at + 200)}`);
    }
  }
  expect(bad.slice(0, 4)).toEqual([]);
});
