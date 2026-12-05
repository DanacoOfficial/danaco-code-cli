// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/workflow/wiring.ts
// Responsibility:   Moduł wiring.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/workflow/wiring — wykonawca agentów workflow.
 *
 * Odpowiedzialność: moduł przekształca żądanie orkiestratora workflow na specyfikację podagenta
 * uruchamianego synchronicznie.
 *
 * Zależności: moduł korzysta z kontekstu narzędzia oraz z programu uruchamiającego agentów.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { ToolContext } from "../tool.ts";
import { createAgentLauncher } from "../agents/launcher.ts";
import type { WorkflowAgentRunner } from "../../workflow/execution.ts";
import type { AgentSpec, Effort } from "../../agents/types.ts";
import type { AgentToolInput } from "../../agents/shared-types.ts";

const ABSOLUTE_EFFORTS: readonly string[] = ["low", "medium", "high", "xhigh", "max"];

/**
 * Tworzy wykonawcę agentów workflow dla kontekstu narzędzia. Żądanie orkiestratora jest
 * przekształcane na specyfikację podagenta uruchamianego synchronicznie.
 *
 * @param context Kontekst narzędzia, z którego uruchamiani są agenci.
 * @returns Wykonawca agentów workflow.
 */
function workflowRunnerFor(context: ToolContext): WorkflowAgentRunner {
  const launcher = createAgentLauncher(context);
  return {
    run(request, signal) {
      const spec: AgentSpec = {
        role: request.role ?? "general-purpose",
        modelCode: request.modelCode ?? request.model ?? "inherit",
        launchMode: "nested",
        isolation: "process",
        prompt: request.prompt,
      };
      if (request.effort !== undefined && ABSOLUTE_EFFORTS.includes(request.effort)) spec.effort = request.effort as Effort;
      if (request.budget !== undefined) spec.budget = request.budget;
      const input: AgentToolInput = { prompt: request.prompt, runMode: "sync", fork: false, isolation: "stdio", cwd: context.cwd };
      if (request.role !== undefined) input.subagentType = request.role;
      if (request.outputSchema !== undefined) input.outputSchema = request.outputSchema;
      return launcher.runSynchronous(spec, input, signal);
    },
  };
}

export { workflowRunnerFor };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
