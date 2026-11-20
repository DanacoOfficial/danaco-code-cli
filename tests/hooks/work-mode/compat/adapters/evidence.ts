// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Adapter testów zgodności: przekłada przypadki z nagrań wzorca na wywołania modułu dowodów.

import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as E from "../../../../../src/hooks/danaco/work-mode/evidence.ts";
import type { EvidenceDeps } from "../../../../../src/hooks/danaco/work-mode/evidence.ts";
import { danacoMessages } from "../../../../../src/hooks/danaco/messages-source.ts";
import { routeNotice } from "../../../../../src/hooks/danaco/work-mode/notice.ts";
import { isOsError, osErrorName } from "../../../../../src/hooks/danaco/work-mode/python-io.ts";
import { PythonRuntimeError } from "../../../../../src/hooks/danaco/work-mode/python-errors.ts";
import { pythonErrorText } from "../../../../../src/hooks/danaco/guards/python-os.ts";
import { systemClock } from "../../../../../src/shared/clock.ts";

const NODE_NAME = "danaco-nexus";
const ACCOUNT = "danaco-official";
const CODE = join(import.meta.dir, "..", "fixtures", "code");
const SCRIPTS = join(CODE, "scripts");

export function errorName(error: Error): string {
  return isOsError(error) ? osErrorName(error) : error.name;
}
export function errorText(error: Error): string {
  return pythonErrorText(error);
}

function build(env: Record<string, string>): EvidenceDeps {
  const messages = danacoMessages();
  const gatewayRun = (profile: string, model: string | null, prompt: string, timeout: number, config: unknown, options: unknown) => {
    const path = env["STUB_GATEWAY"];
    if (!path) throw new PythonRuntimeError("stub: no STUB_GATEWAY");
    const data = JSON.parse(readFileSync(path, "utf-8"));
    if (data.raise) throw new PythonRuntimeError(data.raise);
    appendFileSync(path + ".calls", JSON.stringify({ profile, model, prompt, timeout, kwargs: {} }) + "\n");
    return { args: [], returncode: data.returncode, stdout: data.stdout, stderr: data.stderr, origin: null, scope: null, profile };
  };
  return {
    messages,
    route: (key, params, group) => routeNotice({ messages, modernize: (text) => text }, key, params ?? {}, group),
    env: { DANACO_PROFILE: "server", ...env }, codeDirectory: CODE, scriptsDirectory: SCRIPTS, nodeName: NODE_NAME, account: () => ACCOUNT, clock: systemClock,
    gatewayRun: gatewayRun as never,
  };
}

const guardFor = (item: Record<string, unknown>) => (item["guard"] ? (command: string) => (command.includes("rm") ? "zakazane" : null) : undefined);
type A = any[];
export const ADAPTERS: Record<string, (a: A, item: any, sb: string, env: Record<string, string>) => unknown> = {
  configuration: (a, c, sb, env) => E.configuration(build(env)),
  with_evidence: (a) => E.withEvidence(a[0]),
  parse_argument: (a, c, sb, env) => E.parseArgument(build(env), a[0]),
  model_verifier: (a, c, sb, env) => E.modelVerifier(build(env), a[0], a[1]),
  parse_plan: (a, c, sb, env) => E.parsePlan(build(env), a[0]),
  check_plan: (a, c, sb, env) => E.checkPlan(build(env), a[0]),
  directories: (a, c, sb, env) => E.directoriesSessionAboutId(build(env), a[0]),
  plan_path: (a, c, sb, env) => E.planPath(build(env), a[0], a[1]),
  load_plan_file: (a, c, sb, env) => E.loadPlanFile(build(env), a[0]),
  initialize: (a, c, sb, env) => E.initialize(build(env), a[0], a[1], a[2], a[3], a[4], a[5]),
  accept: (a, c, sb, env) => E.accept(build(env), a[0], a[1]),
  reject: (a, c, sb, env) => E.reject(build(env), a[0], a[1]),
  parse_scope: (a, c, sb, env) => E.parseScope(build(env), a[0]),
  retry: (a) => E.retryVerifications(a[0]),
  return_failures: (a, c, sb, env) => E.returnFailuresVerifier(build(env), a[0], a[1]),
  prompt_plan: (a, c, sb, env) => E.promptPlanEvaluations(build(env), a[0], a[1]),
  process_eval: (a, c, sb, env) => E.processEvaluationPlan(build(env), a[0]),
  prelim: (a, c, sb, env) => E.checkPreliminaryPlan(build(env), a[0]),
  evaluate_plan: (a, c, sb, env) => E.evaluatePlan(build(env), a[0], a[1], a[2]),
  finish: (a, c, sb, env) => E.finish(build(env), a[0]),
  table: (a, c, sb, env) => E.table(build(env), a[0]),
  everything_finished: (a) => E.everythingFinished(a[0]),
  active: (a) => E.activeEvidence(a[0]),
  find: (a) => E.find(a[0], a[1]),
  steps_browser: (a, c, sb, env) => E.stepsBrowser(build(env), a[0]),
  run_evidence: (a, c, sb, env) => E.runEvidence(build(env), a[0], a[1], a[2], guardFor(c)),
  prompt_verifier: (a, c, sb, env) => E.promptVerifier(build(env), a[0], a[1], new Map(Object.entries(a[2]).map(([k, v]) => [Number(k), v as never])), a[3]),
  extract_json: (a, c, sb, env) => E.extractJson(build(env), a[0]),
  call_verifier: (a, c, sb, env) => E.callVerifier(build(env), a[0], a[1], a[2]),
  apply_verdicts: (a, c, sb, env) => E.applyVerdicts(build(env), a[0], a[1], a[2], a[3]),
  reason_rejections: (a, c, sb, env) => E.reasonRejections(build(env), a[0]),
  refresh: (a, c, sb, env) => E.refreshExplanations(build(env), a[0]),
  points_to_check: (a) => E.pointsToCheck(a[0]),
  waits: (a) => E.waitsOnDanacoOfficial(a[0]),
  check_points: (a, c, sb, env) => {
    const [results, answer] = E.checkPoints(build(env), a[0], a[1], a[2], a[3], a[4], guardFor(c));
    return { wyniki: results, answer };
  },
  results_directory: (a, c, sb, env) => E.resultsDirectory(build(env), a[0], a[1]),
};
