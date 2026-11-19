// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównanie obsługi zdarzeń zatrzymania, startu sesji, obserwacji, reguł i wejścia w tryb z nagraniami pierwowzoru.

process.env["TZ"] = "UTC";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { gunzipSync } from "node:zlib";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { PythonValueError } from "../../../src/hooks/danaco/guards/python-os.ts";
import { CommandCatalog } from "../../../src/hooks/danaco/work-mode/commands.ts";
import type { EventDeps } from "../../../src/hooks/danaco/work-mode/event-ports.ts";
import type { SessionContext } from "../../../src/hooks/danaco/work-mode/event-session.ts";
import { handleSessions, rulesAfterHook } from "../../../src/hooks/danaco/work-mode/event-session.ts";
import { emit } from "../../../src/hooks/danaco/work-mode/event-prompt.ts";
import { main } from "../../../src/hooks/danaco/work-mode/event-main.ts";
import type { MainContext } from "../../../src/hooks/danaco/work-mode/event-main.ts";
import { handleReport, handleWatch } from "../../../src/hooks/danaco/work-mode/event-watch.ts";
import type { WatchAgents } from "../../../src/hooks/danaco/work-mode/event-watch.ts";
import { flockFileLock } from "../../../src/shared/file-lock.ts";
import {
  applyEvaluationPlan, applyPendingVerdict, applyVerdictsAtEvent, closeEvidence, exportDecisions, handleStop, handleVerifier, planToEvaluations,
} from "../../../src/hooks/danaco/work-mode/event-stop.ts";
import type { StopPorts } from "../../../src/hooks/danaco/work-mode/event-stop-ports.ts";
import { deepCopy, isPyDict, parsePythonJson, pyFloat, pyStr, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict, PyValue } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import { pyStrOf } from "../../../src/hooks/danaco/work-mode/python-string-ops.ts";
import { safeSession } from "../../../src/hooks/danaco/work-mode/state.ts";
import type { Store } from "../../../src/hooks/danaco/work-mode/state.ts";
import { makePorts } from "./event-fakes.ts";

interface Scenario {
  id: string;
  fn: string;
  state?: PyDict;
  event?: PyDict;
  w?: PyDict;
  files?: Record<string, string>;
  env?: Record<string, string>;
  args?: PyDict;
  evidence?: PyDict;
  agent?: boolean;
  ctx?: string;
  msg?: string;
  key?: string;
  client?: number | null;
  relay?: boolean;
  argv?: string[];
  stdin?: string;
  output?: string;
  dirs?: string[];
  expected: PyDict;
}

const read = (name: string): unknown => parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", name))).toString("utf8"));
const scenarios = read("event-stop.json.gz") as unknown as Scenario[];
const catalog = new CommandCatalog(read("command-catalog.json.gz") as PyDict);
const messages = danacoMessages();
const clock = { now: () => 5_000_000, monotonicNow: () => 0, setTimeout: () => () => {} };
const params = (values: Record<string, unknown>): string => pythonDumps(Object.fromEntries(Object.entries(values).map(([name, value]) => [name, String(value)])), true);
const notice = {
  messages: { text: (key: string, values: Record<string, unknown> = {}) => `R:${key}|${params(values)}`, transformPairs: () => {} },
  modernize: (text: string) => text,
};

const osError = (message: string): Error => Object.assign(new Error(message), { code: "EIO" });
const runtimeError = (message: string): Error => Object.assign(new Error(message), { name: "RuntimeError" });

class FakeStore {
  state: PyDict;
  readonly katalog: string;
  readonly saves: PyValue[] = [];
  readonly entries: PyValue[] = [];
  constructor(state: PyDict, katalog: string) {
    this.state = state;
    this.katalog = katalog;
  }
  load(): PyDict {
    return deepCopy(this.state);
  }
  lock<T>(action: () => T): T {
    return action();
  }
  save(state: PyDict, entry: PyDict | null = null): void {
    this.saves.push([deepCopy(state), deepCopy(entry)]);
    this.state = deepCopy(state);
  }
  appendEntry(entry: PyDict): void {
    this.entries.push(deepCopy(entry));
  }
}

const dict = (value: unknown): PyDict => value as PyDict;

function buildPorts(w: PyDict, tmp: string, log: PyValue[], diag: string[], store: FakeStore, other: FakeStore): StopPorts {
  const normalize = (path: string): string => path.replaceAll(tmp, "@T@");
  const config = (): PyDict => deepCopy((w["config"] as PyDict | undefined) ?? { limit_odbic: 2, limit_planu: 3, proby_weryfikatora: 3 });
  const active = (container: PyDict): PyDict | null => {
    const proof = container["dowod"];
    return isPyDict(proof) && proof["aktywny"] ? proof : null;
  };
  const toCheck = (evidence: PyDict): PyDict[] => (evidence["punkty"] as PyDict[]).filter((p) => (p["stan"] === "oczekuje" || p["stan"] === "niezaliczony") && p["dowod"] !== "akceptacja");
  const planFiles = (w["plan_files"] ?? {}) as PyDict;
  const apply = (w["apply_verdicts"] ?? {}) as PyDict;
  const checkSpec = (w["check_points"] ?? {}) as PyDict;
  const evalSpec = (w["eval_plan"] ?? {}) as PyDict;
  const nrs = (points: PyDict[]): PyValue[] => points.map((p) => p["nr"] as PyValue);
  return {
    evidence: {
      EXECUTION_GUIDANCE: "EXEC",
      PLAN_GUIDANCE: "PG {file}",
      PLAN_GUIDANCE_AUTO: "PGA {file}",
      configuration: config,
      active,
      pointsToCheck: toCheck,
      loadPlanFile: (path) => {
        log.push(["load_plan_file", normalize(path)]);
        const spec = Object.hasOwn(planFiles, path) ? planFiles[path] : "OSError";
        if (spec === "OSError") throw osError("plan-os");
        if (spec === "ValueError") throw new PythonValueError("plan-val");
        return deepCopy(spec as PyDict[]);
      },
      refreshExplanations: (evidence) => void log.push(["refresh", nrs(evidence["punkty"] as PyDict[])]),
      checkPoints: (_store, session, _snapshot, points, cwd, guard) => {
        log.push(["check_points", session, nrs(points), cwd, guard((w["guard_probe"] as string | undefined) ?? "ls")]);
        if (checkSpec["raise"]) throw runtimeError("cp-boom");
        const results = new Map<number, PyDict>(Object.entries((checkSpec["results"] ?? {}) as PyDict).map(([key, value]) => [Number(key), deepCopy(value as PyDict)]));
        return [results, deepCopy((checkSpec["answer"] ?? {}) as PyDict)];
      },
      applyVerdicts: (_evidence, points, answer) => {
        log.push(["apply_verdicts", nrs(points), answer]);
        for (const point of points) {
          const state = (apply["states"] as PyDict | undefined)?.[String(point["nr"])];
          if (state) point["stan"] = state;
        }
        return [...(((apply["messages"] ?? []) as string[]))];
      },
      everythingFinished: (evidence) => (evidence["punkty"] as PyDict[]).length > 0 && (evidence["punkty"] as PyDict[]).every((p) => p["stan"] === "zaliczony" || p["stan"] === "zaakceptowany"),
      table: (evidence) => "TABLE:" + (evidence["punkty"] as PyDict[]).map((p) => `${pyStr(p["nr"])}=${pyStr(p["stan"])}`).join(","),
      reasonRejections: (evidence) => "REJ:" + (evidence["punkty"] as PyDict[]).filter((p) => p["stan"] === "niezaliczony").map((p) => pyStr(p["nr"])).join(","),
      waitsOnDanacoOfficial: (evidence) => (evidence["punkty"] as PyDict[]).filter((p) => p["stan"] === "przekazany"),
      processEvaluationPlan: (answer) => {
        if (answer["werdykt"] === "blad") throw new PythonValueError(typeof answer["msg"] === "string" ? answer["msg"] : "bad-answer");
        const remarks = [...((answer["uwagi"] ?? []) as string[])];
        if (answer["werdykt"] === "zatwierdzony") return ["zatwierdzony", remarks, [...((answer["wymagane"] ?? []) as number[])]];
        return ["zwrocony", remarks, []];
      },
      checkPreliminaryPlan: (points) => (points.some((p) => p["tytul"] === "") ? ["pusty tytul"] : []),
      evaluatePlan: (_snapshot, points) => {
        log.push(["evaluate_plan", nrs(points)]);
        if (evalSpec["raise"]) throw runtimeError("ep-boom");
        return deepCopy((evalSpec["answer"] ?? { werdykt: "zwrocony", uwagi: ["u1"] }) as PyDict);
      },
      find: (container, number) => (container["punkty"] as PyDict[]).find((p) => p["nr"] === number) ?? null,
      planDescription: () => "PLANDESC",
      accountCurrent: () => "acc",
    },
    verifier: {
      PROCESS_VARIABLE: "DANACO_FAKE_VERIFIER",
      processVerifier: () => Boolean(w["proc_verifier"]),
      modeDetached: () => Boolean(w["detached"]),
      verdictPath: (directory, session, id) => join(directory, `werdykt-${session}-${id}.json`),
      loadVerdict: (path) => {
        try {
          const parsed = parsePythonJson(readFileSync(path, "utf8"));
          return isPyDict(parsed) ? parsed : null;
        } catch {
          return null;
        }
      },
      removeVerdict: (path) => rmSync(path, { force: true }),
      writeVerdict: (path, payload) => writeFileSync(path, pythonDumps(payload, true), "utf8"),
      resultsWithVerdict: (verdict) => new Map(Object.entries(isPyDict(verdict["results"]) ? verdict["results"] : {}).map(([key, value]) => [Number(key), value as PyDict])),
      attemptsNumber: (cfg) => Number(cfg["proby_weryfikatora"] ?? 3),
      newVerification: (points, attempt, scope, kind = "points") => ({ id: `v${attempt}-${scope}-${kind}`, points: [...points], scope, kind, start: pyFloat(4990), attempt }),
      deadThresholdSeconds: () => 10,
      expired: (verification) => Boolean(verification["expired"]),
      setProcessFlag: () => {},
    },
    process: {
      verifierAlive: () => Boolean(w["verifier_alive"]),
      arm: (_event, session, _store, name, blocked) => {
        log.push(["arm", session, name, blocked]);
        if (w["arm_error"]) throw osError("arm-os");
      },
      handle: (event, client, name, loop) => {
        const session = safeSession(event["session_id"]);
        log.push(["handle_process", client, name]);
        return loop(event, client, store as unknown as Store, session, (text) => void diag.push(text));
      },
      resumeTurn: (client, text, session) => {
        log.push(["resume_turn", client, text, session]);
        return true;
      },
      pidClient: () => null,
    },
    decisions: {
      collect: (_state, unread) => {
        log.push(["dec_collect", unread]);
        return deepCopy(((w["issues"] ?? []) as PyDict[]));
      },
      sync: (state, issues) => {
        log.push(["dec_sync", issues]);
        state["decisions"] = { seen: issues.map((issue) => issue["id"] as PyValue) };
        return issues;
      },
      exportIssues: (_state, session, issues, account, profile, project, directory) => void log.push(["dec_export", [session, issues, account, profile, project, directory]]),
    },
    hardRules: (tool, input, cwd, shell) => {
      log.push(["hard_rules", tool, input, cwd, shell]);
      return Array.isArray(w["hard"]) ? [String((w["hard"] as string[])[0]), String((w["hard"] as string[])[1])] : null;
    },
    isSubagent: () => Boolean(w["subagent"]),
    processSupervisor: () => Boolean(w["supervisor_proc"]),
    sessionStateRequesting: () => (w["requesting"] ? [other as unknown as Store, "s2"] : null),
    commandsWithQueue: (_event, session) => {
      log.push(["commands_with_queue", session]);
      if (w["queue"] === "OSError") throw osError("q-os");
      const queue = (w["queue"] ?? ["", ""]) as string[];
      return [queue[0] as string, queue[1] as string];
    },
    limitMeasurement: (_event, session) => {
      log.push(["limit", session]);
      return [{}, { komunikat: (w["limit"] as string | undefined) ?? "" }];
    },
    loopAtEvent: (_event, session, _store, _state, stop) => {
      log.push(["loop", session, stop]);
      return [{}, { komunikat: (w["loop"] as string | undefined) ?? "" }];
    },
    chatOnStop: (_event, _store, session) => {
      log.push(["chat_on_stop", session]);
      if (w["chat"] === "OSError") throw osError("c-os");
      return w["chat"] ? deepCopy(w["chat"] as PyDict) : null;
    },
    chatSessionStart: (_store, session, source) => {
      log.push(["chat_session_start", session, source]);
      return (w["chat_rule"] as string | undefined) ?? "";
    },
    armObserverSafely: (_event, session) => void log.push(["arm_observer", session]),
    receiveQueue: (_event, session) => {
      log.push(["receive_queue", session]);
      if (w["notes"] === "OSError") throw osError("n-os");
      return [...((w["notes"] ?? []) as string[])];
    },
    extraText: (key, session) => `X:${key}|${session}`,
    headerQueue: () => "HQ",
    withNotices: (_store, session, pair) => {
      log.push(["with_notices", session, [...pair]]);
      return [pair[0] + ((w["notice_c"] as string | undefined) ?? ""), pair[1] + ((w["notice_m"] as string | undefined) ?? "")];
    },
    notificationAboutPassword: () => (w["password"] as string | undefined) ?? "",
    forSubagents: (text) => `SUB(${text})`,
    hierarchySafely: () => (w["hierarchy"] as string | undefined) ?? "",
    markerRoleSafely: () => (w["marker"] as string | undefined) ?? "",
  };
}

/** Opisy wyjątków ze śladem stosu różnią się między środowiskami uruchomieniowymi, więc porównywany jest tylko pierwszy wiersz wpisu diagnostycznego. */
function normalize(dumped: string): string {
  const parsed = parsePythonJson(dumped) as PyDict;
  parsed["diag"] = (parsed["diag"] as string[]).map((text) => text.split("\n")[0] as string);
  return pythonDumps(parsed, true);
}

async function execute(scenario: Scenario): Promise<string> {
  const tmp = mkdtempSync(join(tmpdir(), "ehstop-"));
  try {
    const stateDir = join(tmp, "state");
    mkdirSync(stateDir, { recursive: true });
    for (const [relativePath, content] of Object.entries(scenario.files ?? {})) {
      const path = join(tmp, relativePath.replace("@T@/", ""));
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content, "utf8");
    }
    const sub = <T>(value: T): T => parsePythonJson(pythonDumps(value as PyValue).replaceAll("@T@", tmp)) as T;
    const w = sub((scenario.w ?? {}) as PyDict);
    const state = deepCopy(sub(parsePythonJson(pythonDumps(scenario.state ?? {})) as PyDict));
    const event = deepCopy(sub(parsePythonJson(pythonDumps(scenario.event ?? { session_id: "s1", cwd: "/w" })) as PyDict));
    const log: PyValue[] = [];
    const diag: string[] = [];
    const store = new FakeStore(state, stateDir);
    const reqState = (w["req_state"] ?? scenario.state ?? {}) as PyDict;
    const other = new FakeStore(deepCopy(sub(parsePythonJson(pythonDumps(reqState)) as PyDict)), stateDir);
    const env = scenario.env ?? {};
    const official = (key: string, group: string, values: Record<string, string | number>): string => `O:${key}|${group}|${params(values)}`;
    const base = makePorts([], undefined, []);
    base.supervisor.load = () => ({ pytania: [] });
    const deps: EventDeps = {
      env,
      clock,
      pid: 4242,
      messages,
      notice: notice as never,
      official,
      stateDeps: { messages, clock, randomBytes: () => new Uint8Array(0), env } as never,
      catalog,
      chat: { notice: notice as never, env, clock } as never,
      exec: { official, env, clock } as never,
      ports: base,
      openStore: () => store as unknown as Store,
      stateDirectory: () => stateDir,
      diagnostics: (text) => void diag.push(text),
    };
    const stop = buildPorts(w, tmp, log, diag, store, other);
    for (const directory of scenario.dirs ?? []) mkdirSync(join(tmp, directory), { recursive: true });
    const stdout: string[] = [];
    const stderr: string[] = [];
    class AgentErr extends Error {
      override name = "AgentErr";
    }
    const agents: WatchAgents = {
      sessionDir: (session) => {
        log.push(["session_dir", session]);
        return join(tmp, "agents", session);
      },
      watch: (session, alive) => {
        log.push(["watch", session, alive()]);
        return (w["watch_msg"] as string | undefined) ?? "";
      },
      report: (text) => {
        log.push(["zglos", text]);
        if (w["report_error"]) throw new AgentErr("report-denied");
        return "reported:" + text;
      },
      isAgentError: (failure) => failure instanceof AgentErr,
    };
    const rules = {
      rulesFile: () => join(tmp, "rules.json"),
      maxSizeBytes: () => 40,
      afterHook: (_event: PyDict, output: string, options: { unlocked: () => boolean; modes: Record<string, boolean> | null }): string => {
        if (w["rules_error"]) throw runtimeError("rules-boom");
        return `AH:${output}|${pythonDumps(options.modes as PyValue, true)}|${options.unlocked() ? "True" : "False"}`;
      },
      unlockedPassword: () => Boolean(w["unlocked"]),
    };
    const handlerFor = (name: string) => (target: SessionContext, _event: PyDict): number => {
      log.push(["handler", name]);
      const spec = ((w["handlers"] as PyDict | undefined)?.[name] ?? {}) as PyDict;
      if (spec["emit"] !== undefined && spec["emit"] !== null) emit(target, deepCopy(spec["emit"] as PyDict));
      if (spec["raise"]) throw runtimeError("handler-boom");
      return (spec["code"] as number | undefined) ?? 0;
    };
    const mainPorts = {
      handlers: { prompt: handlerFor("prompt"), narzedzie: handlerFor("narzedzie"), obserwuj: (target: MainContext, event2: PyDict) => handlerFor("obserwuj")(target, event2) },
      instantCli: (args: readonly string[]) => {
        log.push(["instant_cli", [...args]]);
        return 3;
      },
      armWhenSupervisionEnabled: () => {
        log.push(["arm_supervision"]);
        if (w["arm_supervision_error"]) throw runtimeError("arm-boom");
      },
      beforeEvent: (_event: PyDict, mode: string) => {
        log.push(["before_event", mode]);
        return { komunikat: (w["before_msg"] as string | undefined) ?? "", praca_przed: (w["praca_przed"] ?? null) as PyValue };
      },
      costReportWritten: () => Boolean(w["cost_written"]),
      writeCostReport: (_event: PyDict, session: string, reason: string) => void log.push(["write_cost_report", session, reason]),
      resumeEnabled: () => Boolean(w["resume_enabled"]),
      resumeRefresh: (_state: PyDict, session: string, cwd: string) => void log.push(["resume_refresh", session, cwd]),
    };
    const watchDeps = {
      agents: () => (w["no_agents"] ? null : agents),
      isSubagent: () => Boolean(w["subagent"]),
      pidClient: () => (w["pid"] as number | undefined) ?? null,
      lock: flockFileLock,
      diagnostics: (text: string) => void diag.push(text),
      io: { stdout: (text: string) => void stdout.push(text), stderr: (text: string) => void stderr.push(text), readStdin: () => scenario.stdin ?? "", stdinIsTerminal: () => false },
      route: (key: string) => `R:${key}|{}`,
    };
    const ctx = { deps, addition: { kontekst: "", komunikat: "" }, output: [], stop, rules, main: mainPorts, watch: watchDeps } as unknown as MainContext;
    const result: PyDict = {};
    const asStore = store as unknown as Store;
    try {
      switch (scenario.fn) {
        case "apply_evaluation_plan": {
          const args = scenario.args as PyDict;
          const evidence = sub(deepCopy(scenario.evidence as PyDict));
          result["ret"] = applyEvaluationPlan(ctx, evidence, sub(deepCopy(dict(args["verdict"]))), dict(args["config"]), (args["verification"] ?? null) as PyDict | null);
          log.push(["after_evidence", evidence]);
          break;
        }
        case "apply_pending_verdict": {
          const args = scenario.args as PyDict;
          const loaded = store.load();
          const [applied, notices] = applyPendingVerdict(ctx, asStore, "s1", loaded, args["key"] as string, dict(args["config"]));
          log.push(["after_state", loaded]);
          result["ret"] = [applied, notices];
          break;
        }
        case "close_evidence":
          result["ret"] = closeEvidence(ctx, event, asStore, "s1", Boolean(scenario.agent), scenario.ctx ?? "", scenario.msg ?? "");
          break;
        case "handle_stop":
          result["ret"] = handleStop(ctx, event);
          break;
        case "handle_sessions":
          result["ret"] = handleSessions(ctx, event);
          break;
        case "handle_verifier":
          result["ret"] = handleVerifier(ctx, event, scenario.client ?? null);
          break;
        case "export_decisions":
          exportDecisions(ctx, event);
          result["ret"] = null;
          break;
        case "apply_verdicts_at_event":
          applyVerdictsAtEvent(ctx, event);
          result["ret"] = null;
          break;
        case "plan_to_evaluations":
          result["ret"] = planToEvaluations(ctx, asStore, "s1", scenario.key as string);
          break;
        case "handle_watch":
          result["ret"] = w["lock_held"]
            ? flockFileLock.exclusive(join(tmp, "agents", "s1", ".watch-relay.lock"), () => handleWatch(watchDeps, event, scenario.client ?? null, Boolean(scenario.relay)))
            : handleWatch(watchDeps, event, scenario.client ?? null, Boolean(scenario.relay));
          break;
        case "handle_report":
          result["ret"] = handleReport(watchDeps, scenario.argv ?? []);
          break;
        case "rules_after_hook":
          stdout.push(rulesAfterHook(ctx, event, scenario.output ?? "OUT"));
          result["ret"] = stdout[0] as string;
          stdout.length = 0;
          break;
        case "main":
          result["ret"] = await main(ctx, scenario.argv as string[]);
          break;
        default:
          throw new Error("unknown fn " + scenario.fn);
      }
    } catch (failure) {
      result["error"] = (failure as Error).name;
    }
    const files: PyDict = {};
    const walk = (directory: string): void => {
      for (const name of readdirSync(directory).sort()) {
        const path = join(directory, name);
        if (statSync(path).isDirectory()) walk(path);
        else files[relative(tmp, path)] = readFileSync(path, "utf8");
      }
    };
    walk(tmp);
    Object.assign(result, { err: stderr.join(""), out: stdout.join("") + ctx.output.join(""), state: store.state, saves: store.saves, entries: store.entries, calls: log, diag, files, other: other.saves });
    return normalize(pythonDumps(result, true)).replaceAll(tmp, "@T@");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

test("stop, session start, watch, rules and mode entry match the original with scripted evidence and process modules", async () => {
  const bad: string[] = [];
  for (const scenario of scenarios) {
    const actual = await execute(scenario);
    const expected = normalize(pythonDumps(scenario.expected, true));
    if (actual !== expected) {
      let at = 0;
      while (at < actual.length && actual[at] === expected[at]) at += 1;
      bad.push(`${scenario.id} @${at}\n  actual:   ${actual.slice(Math.max(0, at - 80), at + 160)}\n  expected: ${expected.slice(Math.max(0, at - 80), at + 160)}`);
    }
  }
  expect(bad.slice(0, 5).join("\n")).toBe("");
  expect(scenarios.length).toBeGreaterThan(250);
  expect(pyStrOf("ok")).toBe("ok");
});
