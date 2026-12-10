// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/workspace/tasks.ts
// Responsibility:   Narzędzie TaskStop: zatrzymanie pracy w tle sesji (narzędzia silnika host-N, agenci sub-N, prace natywne work-N) po identyfikatorze.
// Dependencies:     moduły tool, ports, tools/conversation/common.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../tool.ts";
import type { ToolDefinition } from "../tool.ts";
import { conversationResult, listField, textField } from "../conversation/common.ts";
import type { WorkspacePorts } from "./ports.ts";

const TASK_STOP = "TaskStop";
const TASK_ID = /^(host|sub|work)-\d+$/;

function createTaskStopTool(ports: WorkspacePorts): ToolDefinition {
  return {
    name: TASK_STOP,
    title: "Zatrzymanie pracy w tle",
    description:
      "Zatrzymuje pracę w tle tej sesji po identyfikatorze z potwierdzenia przyjęcia: host-N (narzędzie silnika), sub-N (śledzenie agenta) albo work-N (narzędzie natywne).\n\n" +
      "# Instrukcje\n" +
      "- task_id wskazuje jedną pracę, task_ids kilka; bez identyfikatora wynik podaje wykaz prac w toku.\n" +
      "- Wynik podaje stan każdej pracy: stopping, stopped, stan końcowy pracy już zakończonej albo not_found.\n" +
      "- Zatrzymana praca doręcza wynik ze stanem stopped.\n\n" +
      "NIE należy zatrzymywać pracy, aby odczytać jej wynik; wynik nadchodzi sam. Agenta w tle zatrzymuje AgentStop.\n\n" +
      "Przykład: task_id „host-3”.",
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "Identyfikator pracy (host-N, sub-N, work-N). Domyślnie brak." },
        task_ids: { type: "array", items: { type: "string" }, description: "Identyfikatory prac (do 20). Domyślnie brak." },
      },
      additionalProperties: false,
    },
    sideEffects: "exec",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, context) {
      const port = ports.tasks;
      if (port === undefined) throw new ToolError("unavailable", "Background task control is not available in this session.");
      const ids = [...new Set([textField(input, "task_id"), ...listField(input, "task_ids", { max: 20 })].filter((id) => id !== ""))];
      if (ids.length === 0) {
        const running = port.list();
        const text = running.length === 0 ? "Brak prac w toku." : "Prace w toku:\n" + running.map((task) => task.id + " · " + task.tool + " · " + task.state).join("\n");
        return conversationResult(TASK_STOP, [{ key: "w toku", value: String(running.length) }], text, { running });
      }
      for (const id of ids) if (!TASK_ID.test(id)) throw new ToolError("invalid_argument", "task_id must look like host-N, sub-N or work-N: " + id + ".");
      const decision = await context.permission({ tool: TASK_STOP, sideEffects: "exec", input, target: ids.join(", ") });
      if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? "Stopping the task was denied.");
      const outcomes = ids.map((id) => ({ id, ...port.stop(id) }));
      const lines = outcomes.map((item) => item.id + ": " + (item.found ? (item.state ?? "stopping") : "not_found"));
      const missing = outcomes.filter((item) => !item.found).length;
      return { ...conversationResult(TASK_STOP, outcomes.map((item) => ({ key: item.id, value: item.found ? (item.state ?? "stopping") : "not_found" })), lines.join("\n"), { tasks: outcomes }), ...(missing === outcomes.length ? { isError: true } : {}) };
    },
  };
}

export { TASK_STOP, createTaskStopTool };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
