// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zdarzenia narzędzi natywnych w protokole usługi: wiersz `tool_delivery` budowany ze zdarzenia doręczenia.

import type { Delivered } from "../tools/bridge/contract.ts";
import type { ToolDeliveryRow } from "./protocol.ts";

interface DeliveryRowOptions {
  uuid: string;
  sessionId: string;
  /** `false` dla zdarzeń zadań Operatora i okien asystentów. */
  inContext?: boolean;
}

/** Wiersz dla Operatora: pola zdarzenia potrzebne do wykazu zadań oraz pełny model widoku. */
function toolDeliveryRow(delivered: Delivered, options: DeliveryRowOptions): ToolDeliveryRow {
  const { event } = delivered;
  const row: ToolDeliveryRow = {
    type: "system",
    subtype: "tool_delivery",
    work_id: event.id,
    tool: event.tool,
    command: event.command,
    event: event.type,
    view_kind: delivered.kind,
    in_context: options.inContext !== false,
    at: event.at,
    view: delivered.view,
    uuid: options.uuid,
    session_id: options.sessionId,
  };
  if (event.type === "result") {
    row.state = event.state;
    row.is_error = event.isError;
    row.result_path = event.resultPath;
  }
  if (event.type === "status") row.state = event.state;
  return row;
}

export { toolDeliveryRow };
export type { DeliveryRowOptions };
