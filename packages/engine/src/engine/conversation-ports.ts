// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/conversation-ports.ts
// Responsibility:   Porty narzędzi rozmowy oparte na porcie pytań AskUserQuestion: decyzja Operatora o proponowanym celu i wybór roli użytkownika.
// Dependencies:     moduły tools/conversation, tools/interaction.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ConversationPorts } from "../tools/conversation/index.ts";
import type { AskHandler } from "../tools/interaction/index.ts";

const ACCEPT = "Przyjmij";
const REJECT = "Odrzuć";
const SKIP = "Pomiń";

/**
 * Porty `decideGoal` i `pickRole` zbudowane na porcie pytań; bez portu pytań zwraca pusty zestaw.
 *
 * @param ask Port pytań sesji.
 * @returns Porty narzędzi rozmowy.
 */
function askConversationPorts(ask: AskHandler | undefined): ConversationPorts {
  if (ask === undefined) return {};
  return {
    async decideGoal(proposal, context) {
      const details = [proposal.reason, ...proposal.criteria.map((item) => "- " + item)].filter((line) => line !== "").join("\n");
      const reply = await ask(
        [
          {
            question: "Model proponuje cel sesji: " + proposal.goal + (details === "" ? "" : "\n" + details),
            header: "Cel",
            options: [{ label: ACCEPT, description: "Ustawia cel sesji." }, { label: REJECT, description: "Model kontynuuje bez tego celu." }],
            multiSelect: false,
          },
        ],
        context,
      );
      return reply.answers[0]?.selected[0] === ACCEPT;
    },
    async pickRole(roles, context) {
      const reply = await ask(
        [
          {
            question: "Jaka jest Twoja rola? Na tej podstawie dobiorę przewodnik i sposób pracy.",
            header: "Rola",
            options: [...roles.map((role) => ({ label: role.label, ...(role.description === "" ? {} : { description: role.description }) })), { label: SKIP }],
            multiSelect: false,
          },
        ],
        context,
      );
      const label = reply.answers[0]?.selected[0];
      return roles.find((role) => role.label === label)?.id ?? null;
    },
  };
}

export { askConversationPorts };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
