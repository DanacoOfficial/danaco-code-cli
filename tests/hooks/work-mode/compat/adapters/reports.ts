// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Adapter testów zgodności: przekłada przypadki z nagrań wzorca na wywołania modułu raportów.

import { basename, join } from "node:path";
import { readFileSync, existsSync } from "node:fs";
import * as R from "../../../../../src/hooks/danaco/work-mode/reports.ts";
import * as E from "../../../../../src/hooks/danaco/work-mode/evidence.ts";
import { accountsSnapshot } from "../../../../../src/hooks/danaco/work-mode/gateway-accounts.ts";
import { sessionDir } from "../../../../../src/hooks/danaco/work-mode/chat-silence.ts";
import { danacoMessages } from "../../../../../src/hooks/danaco/messages-source.ts";
import { systemClock } from "../../../../../src/shared/clock.ts";
import { isOsError, osErrorName } from "../../../../../src/hooks/danaco/work-mode/python-io.ts";
import { PythonFloat } from "../../../../../src/hooks/danaco/work-mode/python-value.ts";
import { pythonErrorText } from "../../../../../src/hooks/danaco/guards/python-os.ts";

export const errorName = (error: Error) => (isOsError(error) ? osErrorName(error) : error.name);
export const errorText = (error: Error) => pythonErrorText(error);

const NODE_NAME = "danaco-nexus";
const ACCOUNT = "danaco-official";
const CODE = join(import.meta.dir, "..", "fixtures", "code");
const SCRIPTS = join(CODE, "scripts");

function build(sandbox: string, env: Record<string, string>, item: any): R.ReportsDeps {
  const messages = danacoMessages();
  const gateway = item.gateway;
  const gatewayEnv: Record<string, string> = {};
  if (gateway) {
    const index = basename(sandbox);
    gatewayEnv["DANACO_GATEWAY_BASE_URL"] = `http://127.0.0.1:${process.env["FAKEGW_PORT"]}/${index}${gateway.base_suffix ?? ""}`;
    if (gateway.wrong_host) gatewayEnv["DANACO_GATEWAY_BASE_URL"] = `http://example.invalid:${process.env["FAKEGW_PORT"]}/${index}`;
    if (!gateway.no_credential) gatewayEnv["DANACO_GATEWAY_CREDENTIAL"] = "tok-test";
  }
  const evidenceDeps: E.EvidenceDeps = {
    messages, route: () => "", env, codeDirectory: CODE, scriptsDirectory: SCRIPTS, nodeName: NODE_NAME, account: () => ACCOUNT, clock: systemClock, gatewayRun: undefined as never,
  };
  const goal = {
    notice: { messages, modernize: (t: string) => t }, env, clock: systemClock, pid: process.pid,
    sessionDir: (id: string) => sessionDir(id, { env, evidence: { directoriesSessionAboutId: (id8: string) => E.directoriesSessionAboutId(evidenceDeps, id8) } } as never),
  };
  return {
    messages, env, cost: { env, codeDirectory: CODE }, goal: goal as never, clock: systemClock, pid: process.pid,
    accountsSnapshot: () => accountsSnapshot(gatewayEnv, messages),
  };
}

const plainNumber = (x: any) => (x instanceof PythonFloat ? x.value : x);
type A = any[];
const store = (path: string) => ({ log: path }) as never;
export const ADAPTERS: Record<string, (a: A, item: any, sb: string, env: Record<string, string>) => unknown> = {
  shorten: (a) => R.shorten(a[0], a[1]),
  usd: (a) => R.usdText(plainNumber(a[0])),
  hours: (a) => R.hoursWithArgument(a[0]),
  number_text: (a) => R.numberText(a[0]),
  percent: (a) => R.percent(a[0]),
  renewal: (a, c, sb, env) => R.renewal(build(sb, env, c), a[0], plainNumber(a[1])),
  usage_cost: (a, c, sb, env) => R.usageCost(build(sb, env, c), a[0], a[1]),
  period_totals: (a, c, sb, env) => R.periodTotals(build(sb, env, c), a[0], a[1]),
  period_note: (a, c, sb, env) => R.periodNote(build(sb, env, c), a[0], a[1]),
  monthly_line: (a, c, sb, env) => R.monthlyLine(build(sb, env, c), a[0]),
  accounts_row: (a, c, sb, env) => R.accountsRow(build(sb, env, c), plainNumber(a[0])),
  accounts_view: (a, c, sb, env) => R.accountsView(build(sb, env, c), plainNumber(a[0])),
  cost_rows: (a, c, sb, env) => R.costRows(build(sb, env, c), a[0], a[1]),
  total: (a) => R.total(a[0]),
  cost_text: (a, c, sb, env) => R.costText(build(sb, env, c), a[0], a[1], plainNumber(a[2])),
  write_cost_report: async (a, c, sb, env) => {
    const path = await R.writeCostReport(build(sb, env, c), a[0], a[1], a[2], a[3]);
    const written = c.written && existsSync(join(sb, "sess", c.written)) ? readFileSync(join(sb, "sess", c.written), "utf-8") : null;
    return [path, written];
  },
  refusals: (a) => R.refusals(store(a[0]), a[1], plainNumber(a[2])),
  last_action: (a) => R.lastAction(a[0]),
  report_view: (a, c, sb, env) => R.reportView(build(sb, env, c), a[0], a[1], a[2], a[3], a[4], store(a[5]), a[6], a[7], plainNumber(a[8])),
  sessions_hash: (a, c, sb, env) => R.sessionsHash(build(sb, env, c), a[0], a[1]),
  subagents: (a) => R.subagentsFiles(a[0]),
  background_agents: (a) => R.agentsFilesInBackground(a[0]),
};
