// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Połączenie obszaru „agents”: agenci Code CLI na pulpicie Status i księga zużycia dla SessionCost.

import { contextual } from "../native/core/index.ts";
import type { ContextualService, ToolContext as NativeContext } from "../native/core/index.ts";
import { contextualServices } from "../native/services.ts";
import type { AgentCard } from "../native/services.ts";
import { childCosts, childEntries, childRevision } from "./agents/children.ts";
import type { ChildEntry } from "./agents/children.ts";
import { usageRecords } from "./agents/usage.ts";
import type { AgentCost, UsageRow } from "./agents/usage.ts";
import type { BindingContext, NativeBinding } from "./index.ts";

interface AgentsFacade {
  list(): AgentCard[];
  revision(): string;
}

const DASHBOARD_TOOLS: ReadonlySet<string> = new Set(["Status"]);
const AGENTS = "agents";
const NATIVE_LABEL = "agent-";

/** Pulpit dostaje dodatkowo agentów z magazynu Code CLI; pozostałe narzędzia widzą agentów, którymi sterują. */
function agentsService(binding: BindingContext): ContextualService<AgentsFacade> {
  const base = contextualServices()[AGENTS] as ContextualService<AgentsFacade>;
  return contextual((context: NativeContext) => {
    const native = base.bind(context);
    if (!DASHBOARD_TOOLS.has(context.call.tool)) return native;
    const children = (): ChildEntry[] => childEntries(binding.env, binding.session.id, context.clock.now());
    return {
      ...native,
      list: () => [...native.list(), ...children()] as AgentCard[],
      revision: () => native.revision() + "|" + childRevision(children()),
    };
  });
}

function nativeCosts(context: NativeContext): AgentCost[] {
  const now = context.clock.now();
  return context
    .service<AgentsFacade>(AGENTS)
    .list()
    .map((card) => ({ label: NATIVE_LABEL + String(card.number), model: card.model, costUsd: card.cost_usd, at: now }));
}

function usageService(binding: BindingContext): ContextualService<{ records(): Promise<UsageRow[]> }> {
  return contextual((context: NativeContext) => ({
    records: () => usageRecords(binding.env, binding.session.dir, [...nativeCosts(context), ...childCosts(binding.env, binding.session.id, context.clock.now())]),
  }));
}

const agentsBinding: NativeBinding = {
  name: AGENTS,
  services: (context) => ({ agents: agentsService(context), usage: usageService(context) }),
};

export { agentsBinding };
