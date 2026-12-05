// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bindings/agents.ts
// Responsibility:   Moduł agents.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/bindings/agents — połączenie obszaru „agents”.
 *
 * Odpowiedzialność: moduł łączy narzędzia natywne z agentami Code CLI: udostępnia pulpitowi Status
 * listę agentów z magazynu Code CLI wraz z agentami natywnymi oraz księgę zużycia dla narzędzia
 * SessionCost.
 *
 * Zależności: moduł korzysta z kontraktu narzędzi natywnych, z modułów `agents/children` i
 * `agents/usage` oraz z kontraktu połączeń `index`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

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

/**
 * Połączenie obszaru „agents”: udostępnia interfejs agentów oraz interfejs zużycia narzędzi natywnych.
 */
const agentsBinding: NativeBinding = {
  name: AGENTS,
  services: (context) => ({ agents: agentsService(context), usage: usageService(context) }),
};

export { agentsBinding };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
