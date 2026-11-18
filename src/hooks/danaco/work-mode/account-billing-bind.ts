// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Składa zależności widoków kont i rozliczeń z modułów cost, reports i gateway-accounts, żeby
// account-billing.ts pozostał niezależny od ich sposobu przekazywania zależności.

import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import type { HookMessages } from "../messages.ts";
import type { BillingDeps } from "./account-billing.ts";
import { costUsage, loadRates, modelLabel, tokensUsage } from "./cost.ts";
import type { CostDeps } from "./cost.ts";
import { accountStateNames, rowsOfAccounts } from "./gateway-accounts.ts";
import type { GoalDeps } from "./goal.ts";
import { pyNumber } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import * as reports from "./reports.ts";
import type { ReportsDeps } from "./reports.ts";

interface BillingOptions {
  readonly messages: HookMessages;
  readonly env: EnvSource;
  readonly clock: Clock;
  readonly pid: number;
  readonly cost: CostDeps;
  readonly goal: GoalDeps;
  readonly accountsSnapshot: () => Promise<[PyDict | null, string]>;
  readonly currentAccount: () => string;
}

function bindBilling(options: BillingOptions): BillingDeps {
  const deps: ReportsDeps = {
    messages: options.messages, env: options.env, cost: options.cost, goal: options.goal, clock: options.clock, pid: options.pid,
    accountsSnapshot: options.accountsSnapshot,
  };
  return {
    messages: options.messages,
    clock: options.clock,
    gateway: {
      accountsSnapshot: options.accountsSnapshot,
      currentAccount: options.currentAccount,
      rowsOfAccounts,
      stateNames: accountStateNames(options.messages),
    },
    reports: {
      numberText: (value) => reports.numberText(value),
      accountsView: (now) => reports.accountsView(deps, now),
      periodTotals: (view, period) => reports.periodTotals(deps, view, period),
      periodNote: (view, period) => reports.periodNote(deps, view, period),
      percent: (value) => reports.percent(value as PyValue),
      renewal: (value, now) => reports.renewal(deps, value as PyValue, now),
      monthlyLine: (view) => reports.monthlyLine(deps, view),
      costText: (transcript, agentsDirectory, now) => reports.costText(deps, transcript, agentsDirectory, now),
      costRows: (transcript, agentsDirectory) => reports.costRows(deps, transcript, agentsDirectory),
      total: (rows) => {
        const sums = reports.total(rows as reports.CostRow[]);
        return { usd: pyNumber(sums.usd), okno: pyNumber(sums.okno), turns: sums.turns, tokens: sums.tokens };
      },
      writeCostReport: (sessionId, transcript, agentsDirectory, reason) => reports.writeCostReport(deps, sessionId, transcript, agentsDirectory, reason),
    },
    cost: {
      rates: () => loadRates(options.cost),
      tokensUsage: (usage) => tokensUsage(usage as PyDict),
      costUsage: (label, usage, rates) => costUsage(options.cost, label, usage as PyDict, rates),
      label: (model) => modelLabel(model),
    },
  };
}

export { bindBilling };
export type { BillingOptions };
