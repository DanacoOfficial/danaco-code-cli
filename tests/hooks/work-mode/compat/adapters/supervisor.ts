// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Adapter testów zgodności: przekłada przypadki z nagrań wzorca na wywołania modułu nadzorcy.

import { join } from "node:path";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import * as S from "../../../../../src/hooks/danaco/work-mode/supervisor.ts";
import * as C from "../../../../../src/hooks/danaco/work-mode/supervisor-config.ts";
import * as M from "../../../../../src/hooks/danaco/work-mode/supervisor-mailbox.ts";
import * as G from "../../../../../src/hooks/danaco/work-mode/supervisor-signals.ts";
import type { SupervisorDeps } from "../../../../../src/hooks/danaco/work-mode/supervisor-config.ts";
import type { EvidenceDeps } from "../../../../../src/hooks/danaco/work-mode/evidence.ts";
import { danacoMessages } from "../../../../../src/hooks/danaco/messages-source.ts";
import { routeNotice } from "../../../../../src/hooks/danaco/work-mode/notice.ts";
import { PythonRuntimeError } from "../../../../../src/hooks/danaco/work-mode/python-errors.ts";
import { isOsError, osErrorName } from "../../../../../src/hooks/danaco/work-mode/python-io.ts";
import { pythonErrorText } from "../../../../../src/hooks/danaco/guards/python-os.ts";
import { flockFileLock } from "../../../../../src/shared/file-lock.ts";
import { testsInCommand } from "../../../../../src/hooks/danaco/quality/single-test.ts";

export const errorName = (error: Error) => (isOsError(error) ? osErrorName(error) : error.name);
export const errorText = (error: Error) => pythonErrorText(error);

const CODE = join(import.meta.dir, "..", "fixtures", "code");
const SCRIPTS = join(CODE, "scripts");
const T0 = 1763460000.25;
const NODE_NAME = "danaco-nexus";
const ACCOUNT = "danaco-official";
const logs: string[] = [];

function build(env: Record<string, string>): SupervisorDeps {
  const messages = danacoMessages();
  let ticks = 0;
  const clock = { now: () => T0 * 1000, monotonicNow: () => { ticks += 1; return ticks * 300; }, setTimeout: () => () => undefined };
  const evidence: EvidenceDeps = {
    messages, route: (key, params, group) => routeNotice({ messages, modernize: (t) => t }, key, params ?? {}, group), env, codeDirectory: CODE, scriptsDirectory: SCRIPTS,
    nodeName: NODE_NAME, account: () => ACCOUNT, clock: clock as never, gatewayRun: undefined as never,
  };
  const gatewayRun = ((profile: string, model: string | null, prompt: string, timeout: number, config: unknown, options: any) => {
    const path = env["STUB_GATEWAY"];
    if (!path) throw new PythonRuntimeError("stub: no STUB_GATEWAY");
    const data = JSON.parse(readFileSync(path, "utf-8"));
    if (data.raise) throw new PythonRuntimeError(data.raise);
    appendFileSync(path + ".calls", JSON.stringify({ profile, model, prompt, timeout, kwargs: options ? { supervisor_scope: options.supervisorScope, background_environment: options.backgroundEnvironment } : {} }) + "\n");
    return { args: [], returncode: data.returncode, stdout: data.stdout, stderr: data.stderr, origin: data.origin ?? null, scope: null, profile };
  }) as never;
  const marker = {
    directory: "/stub",
    supervisorResult: (scope: string) => {
      const path = env["STUB_MARKER"];
      if (!path || !existsSync(path)) return null;
      return JSON.parse(readFileSync(path, "utf-8"))[scope] ?? null;
    },
  };
  const deps: SupervisorDeps = {
    messages, route: evidence.route, env, clock: clock as never, lock: flockFileLock, codeDirectory: CODE, nodeName: NODE_NAME, account: () => ACCOUNT, evidence,
    gatewayRun, marker, randomBytes: (length) => new Uint8Array(length).fill(0xa1), testsInCommand: (command, cwd) => testsInCommand(command, cwd, env, env["HOME"]), sleep: () => undefined, pid: process.pid,
  };
  return deps;
}

const store = (spec: any) => ({ katalog: spec.katalog, load: () => spec.state ?? {} });
type A = any[];
export const ADAPTERS: Record<string, (a: A, item: any, sb: string, env: Record<string, string>) => unknown> = {
  configuration: (a, c, sb, env) => C.configuration(build(env)),
  hook_limit: (a, c, sb, env) => C.hookLimitPromptSeconds(build(env), a[0] ?? []),
  waiting: (a, c, sb, env) => C.waitingTimeOnAnswer(build(env), a[0]),
  process: (a, c, sb, env) => C.processSupervisor(build(env)),
  parse_argument: (a, c, sb, env) => C.parseArgument(build(env), a[0], a[1]),
  settings_description: (a, c, sb, env) => C.settingsDescription(build(env), a[0]),
  guidelines: (a) => C.guidelinesSupervision(a[0]),
  empty_mailbox: () => M.emptyMailbox(),
  load: (a) => M.load(a[0], a[1]),
  report_file: (a, c, sb, env) => M.reportFile(build(env), a[0], a[1]),
  append_report: (a, c, sb, env) => M.appendReport(build(env), a[0], a[1], a[2]),
  entry: (a, c, sb, env) => M.entryDanacoOfficial(build(env), a[0], a[1], a[2], a[3]),
  write_event: (a) => G.writeEvent(a[0], a[1]),
  tests: (a, c, sb, env) => G.testsWithCommands(build(env), a[0], a[1]),
  words: (a) => G.wordsOrders(a[0]),
  similarity: (a) => G.similarity(a[0], a[1]),
  error_text: (a) => G.errorWithText(a[0]),
  classify: (a, c, sb, env) => G.classify(build(env), a[0], a[1], a[2]),
  transcripts: (a) => G.transcriptsFiles(a[0]),
  review_file: (a, c, sb, env) => G.reviewFile(build(env), a[0], a[1], a[2], a[3]),
  collect: (a, c, sb, env) => S.collectIncrement(build(env), a[0], a[1]),
  indicators: (a, c, sb, env) => S.indicators(build(env), a[0], a[1], a[2]),
  repeat_after: (a) => S.repeatAfter(a[0], a[1]),
  template: (a, c, sb, env) => S.templateRemarks(build(env), a[0]),
  open_issue: (a) => S.openIssue(a[0], a[1]),
  clean_signature: (a) => S.cleanSignature(a[0]),
  text_for_agent: (a) => S.textForAgent(a[0], a[1]),
  texts_with_result: (a, c, sb, env) => [...S.textsWithResult(build(env), a[0])].map((key) => key.split("\u0000")).sort(),
  signed: (a, c, sb, env) => S.isSigned(build(env), a[0], a[1], a[2]),
  remember_review: (a, c, sb, env) => S.rememberReview(build(env), a[0], a[1], a[2]),
  new_remark: (a, c, sb, env) => S.newRemark(build(env), a[0], a[1], a[2], a[3], a[4], a[5] ?? null, a[6] ?? null),
  settle: (a, c, sb, env) => S.settleDelivered(build(env), a[0], a[1], a[2], a[3], a[4], new Map(Object.entries(a[5])) as never, a[6]),
  apply_evaluation: (a, c, sb, env) => S.applyEvaluation(build(env), a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7] ?? null),
  block: (a, c, sb, env) => S.block(build(env), a[0], a[1], a[2], a[3]),
  is_locked: (a) => S.isLocked(a[0], a[1]),
  header: (a, c, sb, env) => S.supervisionHeader(build(env), a[0], a[1], a[2]),
  text_remarks: (a, c, sb, env) => S.textRemarksForAgent(build(env), a[0], a[1], a[2]),
  at_tool: (a, c, sb, env) => S.atTool(build(env), a[0], a[1], a[2], a[3]),
  at_prompt: (a, c, sb, env) => S.atPrompt(build(env), a[0], a[1], a[2]),
  deliver: (a, c, sb, env) => S.deliver(build(env), a[0], a[1], a[2], a[3]),
  answers: (a, c, sb, env) => S.answersWithData(build(env), a[0]),
  rows: (a) => S.rowsForDanacoOfficial(a[0]),
  enable: (a, c, sb, env) => S.enable(build(env), a[0], a[1], a[2]),
  ask: (a, c, sb, env) => S.askQuestion(build(env), a[0], a[1], a[2]),
  wait: (a, c, sb, env) => S.waitOnAnswer(build(env), a[0], a[1], a[2], a[3]),
  summary: (a, c, sb, env) => S.summary(build(env), a[0], a[1], a[2]),
  call_model: (a, c, sb, env) => S.callModel(build(env), a[0], a[1], a[2], a[3]),
  transcript_path: (a, c, sb, env) => S.transcriptPathForModel(build(env), a[0], a[1]),
  prompt_review: (a, c, sb, env) => S.promptReview(build(env), a[0], a[2], a[3], a[4], a[6], a[1]),
  prompt_questions: (a, c, sb, env) => S.promptQuestions(build(env), a[0], a[1], a[2], a[3]),
  one_rotation: (a, c, sb, env) => S.oneRotation(build(env), a[0], a[1], store(a[2]) as never, a[3], a[4]),
  loop: (a, c, sb, env) => {
    logs.length = 0;
    const code = S.loop(build(env), a[0], a[1], store(a[2]) as never, a[3], (text) => logs.push(text));
    return [code, [...logs]];
  },
};
