// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Adapter testów zgodności: przekłada przypadki z nagrań wzorca na wywołania modułu debuggera.

import { appendFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import * as D from "../../../../../src/hooks/danaco/work-mode/debugger.ts";
import type { DebuggerDeps } from "../../../../../src/hooks/danaco/work-mode/debugger.ts";
import type { EvidenceDeps } from "../../../../../src/hooks/danaco/work-mode/evidence.ts";
import { danacoMessages } from "../../../../../src/hooks/danaco/messages-source.ts";
import { routeNotice } from "../../../../../src/hooks/danaco/work-mode/notice.ts";
import { PythonRuntimeError } from "../../../../../src/hooks/danaco/work-mode/python-errors.ts";
import { isOsError, osErrorName } from "../../../../../src/hooks/danaco/work-mode/python-io.ts";
import { pythonErrorText } from "../../../../../src/hooks/danaco/guards/python-os.ts";
import { pythonDumps } from "../../../../../src/hooks/danaco/work-mode/python-value.ts";
import { flockFileLock } from "../../../../../src/shared/file-lock.ts";

export const errorName = (error: Error) => (isOsError(error) ? osErrorName(error) : error.name);
export const errorText = (error: Error) => pythonErrorText(error);

const CODE = join(import.meta.dir, "..", "fixtures", "code");
const SCRIPTS = join(CODE, "scripts");
const T0 = 1763460000.25;
const NODE_NAME = "danaco-nexus";
const ACCOUNT = "danaco-official";

function build(env: Record<string, string>): DebuggerDeps {
  const messages = danacoMessages();
  let ticks = 0;
  const clock = { now: () => T0 * 1000, monotonicNow: () => { ticks += 1; return ticks * 300; }, setTimeout: () => () => undefined };
  const evidence: EvidenceDeps = {
    messages, route: (key, params, group) => routeNotice({ messages, modernize: (t) => t }, key, params ?? {}, group), env, codeDirectory: CODE, scriptsDirectory: SCRIPTS,
    nodeName: NODE_NAME, account: () => ACCOUNT, clock: clock as never, gatewayRun: undefined as never,
  };
  const gatewayRun = ((profile: string) => {
    throw new PythonRuntimeError("stub: gateway " + profile);
  }) as never;
  return {
    messages, route: evidence.route, env, clock: clock as never, lock: flockFileLock, codeDirectory: CODE, nodeName: NODE_NAME, account: () => ACCOUNT, evidence, gatewayRun, marker: null,
    randomBytes: (length) => new Uint8Array(length).fill(0xa1), testsInCommand: () => [], sleep: () => undefined, pid: process.pid,
    startThread: () => ({ stop: () => undefined, join: () => undefined }),
  };
}

function stateStore(spec: any, sandbox: string) {
  return {
    katalog: spec.katalog, load: () => spec.state ?? {}, lock: <T>(action: () => T): T => action(),
    save: (state: unknown, entry: unknown) => appendFileSync(join(sandbox, "state-saves.jsonl"), pythonDumps({ state, entry: entry ?? null } as never, true, false) + "\n"),
  };
}

const project = (deps: DebuggerDeps, root: string, config?: any) => new D.Project(deps, root, config ?? D.configuration(deps));
type A = any[];
export const ADAPTERS: Record<string, (a: A, item: any, sb: string, env: Record<string, string>) => unknown> = {
  configuration: (a, c, sb, env) => D.configuration(build(env)),
  parse_argument: (a, c, sb, env) => D.parseArgument(build(env), a[0], a[1]),
  settings_description: (a) => D.settingsDescription(a[0]),
  root_repo: (a, c, sb, env) => D.rootRepo(env, a[0]),
  directory: (a) => D.directoryDebugging(a[0]),
  exclusion: (a) => D.addExclusion(a[0], a[1]),
  code_file: (a) => D.isCodeFile(a[0], a[1]),
  reasonable: (a) => D.textAndReasonable(a[0], a[1]),
  in_scope: (a) => D.inScope(a[0], a[1]),
  files_list: (a, c, sb, env) => D.filesList(env, a[0], a[1], a[2]),
  file_hash: (a) => D.fileHash(a[0]),
  prepare_directory: (a, c, sb, env) => {
    const p = project(build(env), a[0]);
    p.prepareDirectory();
    return { directory: p.directory, exists: existsSync(p.directory) && statSync(p.directory).isDirectory() };
  },
  save_load: (a, c, sb, env) => {
    const p = project(build(env), a[0]);
    mkdirSync(p.directory, { recursive: true });
    const before = p.load();
    p.save(a[1]);
    return { before, after: p.load() };
  },
  append_histories: (a, c, sb, env) => project(build(env), a[0]).appendHistories(a[1]),
  prepare_tree: (a, c, sb, env) => project(build(env), a[0]).prepareTree(),
  queue: (a, c, sb, env) => project(build(env), a[0]).queue(a[1]),
  prompt_file: (a, c, sb, env) => D.promptFile(build(env), a[0], a[1], a[2], a[3]),
  arguments: (a) => D.debuggerArguments(a[0]),
  run_events: (a) => D.runEvents(a[0]),
  coverage: (a) => [...D.coverage(a[0], a[1], a[2], a[3])].sort((x, y) => x - y),
  missing: (a) => D.missingRanges(new Set(a[0]), a[1]),
  agent_answer: (a, c, sb, env) => D.agentAnswer(build(env), a[0]),
  approve: (a, c, sb, env) => { const d = build(env); return D.approveChanges(d, project(d, a[0]), a[1], a[2], a[3]); },
  mailbox_append: (a, c, sb, env) => D.mailboxAppend(build(env), { katalog: a[0] }, a[1], a[2], a[3] ?? null),
  text_reports: (a, c, sb, env) => { const d = build(env); return D.textReports(d, project(d, a[0]), a[1]); },
  at_tool: (a, c, sb, env) => D.atTool(build(env), a[1], { katalog: a[2] }),
  enable: (a, c, sb, env) => D.enable(build(env), { katalog: a[0] }, a[1]),
  summary: (a, c, sb, env) => D.summary(build(env), { katalog: a[0] }, a[1], a[2]),
  state_summary: (a, c, sb, env) => { const d = build(env); return D.stateSummary(d, a[0] ? project(d, a[0]) : null, a[1], a[2]); },
  prompt_questions: (a, c, sb, env) => { const d = build(env); return D.promptQuestions(d, a[0] ? project(d, a[0]) : null, a[1], a[2], a[3]); },
  answer_question: (a, c, sb, env) => { const d = build(env); return D.answerOnQuestion(d, { katalog: a[0] }, a[1], a[2] ? project(d, a[2]) : null, a[3], a[4], a[5]); },
  process_file: (a, c, sb, env) => { const d = build(env); return D.processFile(d, a[0], a[1], project(d, a[2]), a[3]); },
  finish: (a, c, sb, env) => D.finish(build(env), stateStore(a[0], sb) as never, a[1], a[2]),
  loop: (a, c, sb, env) => [D.loop(build(env), a[0], a[1], stateStore(a[2], sb) as never, a[3])],
};
