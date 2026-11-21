// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { isPyDict, pyFloat, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict, PyValue } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { EventPorts, PromptPort } from "../../../src/hooks/danaco/work-mode/event-ports.ts";
import { PythonValueError } from "../../../src/hooks/danaco/python-os.ts";

class TeamError extends Error {
  override name = "TeamError";
}

/** Funkcja dotyczy: zastępniki modułów zewnętrznych o zachowaniu zgodnym z zastępnikami użytymi przy generowaniu oczekiwań. */
function makePorts(goalCalls: PyValue[], prompt?: PromptPort, calls: PyValue[] = []): EventPorts {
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
      active: () => false,
      atStage: () => ({}),
      atTool: () => ({}),
      messageDanacoOfficial: (state) => {
        const had = Object.hasOwn(state, "loop_reset");
        delete state["loop_reset"];
        return had;
      },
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
      enable: (_store, session) => void calls.push(["N.enable", session]),
      askQuestion: (_store, key, text) => (calls.push(["ask", key, text]), ["id:" + key + ":" + Array.from(text).slice(0, 5).join(""), Array.from(text).length % 2 === 0]),
      summary: (_store, session) => "SUM:" + session,
      shorten: (text, limit) => Array.from(text).slice(0, limit).join(""),
      waitOnAnswer: (_store, session, id, seconds) => (calls.push(["wait", session, id, pyFloat(seconds)]), Array.from(id).length % 3 ? "ans:" + id : null),
      waitingTime: () => 1.5,
      configuration: () => ({}),
      atPrompt: () => ({}),
      processSupervisor: () => false,
      load: () => ({ pytania: [{ odpowiedz: "a", pokazana: false }, { odpowiedz: "b", pokazana: true }] }),
      change: (_store, _session, mutate) => mutate({ a: 1 }),
    },
    debugger: {
      NAME: "Debuger",
      parseArgument: (argument) => {
        if (argument.includes("bad")) throw new PythonValueError("bad dbg " + argument);
        return { uwagi: argument.trim() };
      },
      atTool: () => ({}),
      key: (session) => "dbg-" + session,
      enable: (_store, session) => void calls.push(["D.enable", session]),
      summary: (_store, session) => "DSUM:" + session,
      configuration: () => ({}),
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
      view: () => "",
      refresh: () => [],
      stop: (state) => ((state["team"] as PyDict)["active"] = false, "TSTOP"),
      isTeamError: (failure) => failure instanceof TeamError,
    },
    goal: {
      setWithWork: (session, body) => void goalCalls.push([session, body]),
      command: (_session, argument) => [Boolean(argument), "GOFF:" + argument, argument === "m" ? "GMODEL" : ""],
      sessionDir: () => "",
    },
    autopilot: {
      expand: (argument) => [[["danaco-work-on", "ap-zadanie"], ["danaco-subagent-startup-on", ""]], ["APNOTE:" + argument]],
      setState: (state) => void (state["autopilot"] = { x: 1 }),
      periodicReportDue: () => false,
      writeReportPeriodic: () => {},
    },
    adhoc: { prepare: (_state, _session, argument, cwd) => ({ arg: argument, cwd }), receive: () => "" },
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
      takeOver: () => "",
    },
    backgroundAgents: () => null,
    prompt: prompt ?? ({} as PromptPort),
  };
}

export { makePorts };
