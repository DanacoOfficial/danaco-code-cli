// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Adapter testów zgodności: przekłada przypadki z nagrań wzorca na wywołania modułu zespołu.

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as T from "../../../../../src/hooks/danaco/work-mode/team.ts";
import type { AgentsPort, TeamDeps } from "../../../../../src/hooks/danaco/work-mode/team.ts";
import { sessionDirectory } from "../../../../../src/hooks/danaco/work-mode/limits.ts";
import { stateDir } from "../../../../../src/hooks/danaco/work-mode/state.ts";
import { danacoMessages } from "../../../../../src/hooks/danaco/messages-source.ts";
import { routeNotice } from "../../../../../src/hooks/danaco/work-mode/notice.ts";
import { pythonDumps } from "../../../../../src/hooks/danaco/work-mode/python-value.ts";
import { isOsError, osErrorName } from "../../../../../src/hooks/danaco/work-mode/python-io.ts";
import { pythonErrorText } from "../../../../../src/hooks/danaco/guards/python-os.ts";

export const errorName = (error: Error) => (isOsError(error) ? osErrorName(error) : error.name);
export const errorText = (error: Error) => pythonErrorText(error);
const T0 = 1763460000.25;
const NODE_NAME = "danaco-nexus";
const ACCOUNT = "danaco-official";

function ports(spec: any, sandbox: string): AgentsPort {
  const calls = join(sandbox, "agents.calls");
  const record = (...args: unknown[]) => appendFileSync(calls, pythonDumps(args as never, false, false) + "\n");
  return {
    sessionAgents: () => {
      if (spec.session_agents_error) throw new Error(spec.session_agents_error);
      return spec.agents ?? [];
    },
    agentCost: (agent) => (agent["_koszt"] as number) ?? 0,
    shortModel: (model) => (spec.short ?? {})[String(model)] ?? String(model),
    git: (args, path) => {
      const key = args.join(" ") + "@" + path;
      if (!(spec.git ?? {})[key]) throw new Error("git: " + key);
      return spec.git[key];
    },
    seconds: (value) => (typeof value === "number" ? value : value && typeof value === "object" && "value" in (value as object) ? (value as { value: number }).value : null),
    launch: (session, task, title, options) => {
      record("launch", session, "", task, title, { katalog_roboczy: options["working_directory"], role: options["role"], worktree: options["worktree"], czekaj_s: options["wait_seconds"], worktree_base: options["worktree_base"] });
      if (spec.launch_error) throw new Error(spec.launch_error);
      return spec.launch;
    },
    message: (session, number, text, from) => {
      record("message", session, number, text, from);
      if ((spec.message_fail ?? []).includes(String(number))) throw new Error("wiadomość odrzucona " + number);
      return { ...(spec.message_result ?? {}) };
    },
    stopAgent: (session, number) => {
      record("zatrzymaj", session, number);
      if ((spec.stop_fail ?? []).includes(number)) throw new Error("stop");
    },
    roleId: (name) => {
      if (!(name in (spec.roles ?? {}))) throw new Error(name);
      return spec.roles[name];
    },
    previewText: (session, number, lines) => `podgląd ${number} ${lines}`,
  };
}

function build(sandbox: string, env: Record<string, string>): TeamDeps {
  const messages = danacoMessages();
  const clock = { now: () => T0 * 1000, monotonicNow: () => 0, setTimeout: () => () => undefined };
  const specPath = join(sandbox, "agents.json");
  const port = existsSync(specPath) ? ports(JSON.parse(readFileSync(specPath, "utf-8")), sandbox) : null;
  const limitsDeps = { env, hostname: NODE_NAME } as never;
  const deps: TeamDeps = {
    messages, route: (key, params, group) => routeNotice({ messages, modernize: (t) => t }, key, params ?? {}, group), env, clock: clock as never, workModeDirectory: join(sandbox, "wm"),
    account: () => ACCOUNT, randomBytes: (length) => new Uint8Array(length).fill(0xa1), agents: () => port, limitsSessionDirectory: (session) => sessionDirectory(limitsDeps, session),
    stateDirectory: () => stateDir(env, join(env["HOME"] ?? "", ".claude", "plugins", "data", "danaco-praca", "stan")), decisions: { messages, env, pid: process.pid } as never, pid: process.pid,
  };
  return deps;
}

type A = any[];
export const ADAPTERS: Record<string, (a: A, item: any, sb: string, env: Record<string, string>) => unknown> = {
  default_budget: (a, c, sb, env) => T.defaultBudget(build(sb, env)),
  roles_config: (a, c, sb, env) => T.rolesConfig(build(sb, env)),
  parse: (a, c, sb, env) => T.parse(build(sb, env), a[0], a[1]),
  session_dir: (a, c, sb, env) => T.sessionDirectory(build(sb, env), a[0]),
  team_file: (a, c, sb, env) => T.teamFile(build(sb, env), a[0]),
  load: (a, c, sb, env) => T.load(build(sb, env), a[0]),
  save: (a, c, sb, env) => T.save(build(sb, env), a[0], a[1]),
  work_dir: (a, c, sb, env) => T.workDir(build(sb, env), a[0], a[1]),
  instruction: (a, c, sb, env) => T.instruction(build(sb, env), a[0], a[1]),
  start: (a, c, sb, env) => T.start(build(sb, env), a[0], a[1], a[2], a[3]),
  refresh: (a, c, sb, env) => T.refresh(build(sb, env), a[0], a[1], a[2]),
  export_doc: (a, c, sb, env) => T.exportDocument(build(sb, env), a[0], a[1]),
  export: (a, c, sb, env) => T.exportOrders(build(sb, env), a[0], a[1], a[2]),
  validate: (a, c, sb, env) => T.validate(build(sb, env), a[0]),
  costs: (a, c, sb, env) => T.costsByRole(build(sb, env), a[0]),
  stop: (a, c, sb, env) => T.stop(build(sb, env), a[0], a[1]),
  view: (a, c, sb, env) => T.view(build(sb, env), a[0], a[1], a[2]),
  scope: (a, c, sb, env) => T.writeScopeFromEnv(build(sb, env)),
  order_of: (a, c, sb, env) => T.orderOf(a[0], build(sb, env).agents() as never),
  debugger_after_stage: (a, c, sb, env) => T.debuggerAfterStage(build(sb, env), a[0], a[1], a[2], build(sb, env).agents() as never),
};
