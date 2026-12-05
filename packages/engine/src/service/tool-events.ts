// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/service/tool-events.ts
// Responsibility:   moduł przekształca zdarzenie doręczenia narzędzia natywnego na wiersz protokołu `tool_delivery`, uzupełniając go o identyfikatory sesji oraz pola właściwe dla zdarzeń wyniku i stanu, tak aby interfejs Operatora mógł zbudować wykaz zadań i model widoku.
// Dependencies:     typ `Delivered` z kontraktu proxy narzędzi oraz typ `ToolDeliveryRow` z modułu protokołu sektora service.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { Delivered } from "../tools/bridge/contract.ts";
import type { ToolDeliveryRow } from "./protocol.ts";

/**
 * Opcje budowy wiersza doręczenia narzędzia. Pole `uuid` zawiera identyfikator wiersza protokołu,
 * pole `sessionId` identyfikator sesji, do której wiersz należy, a pole `inContext` określa, czy
 * zdarzenie należy do bieżącego kontekstu rozmowy.
 */
interface DeliveryRowOptions {
  uuid: string;
  sessionId: string;
  /** Wartość `false` dla zdarzeń zadań Operatora oraz okien asystentów spoza bieżącego kontekstu. */
  inContext?: boolean;
}

/**
 * Buduje wiersz protokołu `tool_delivery` opisujący zdarzenie doręczenia narzędzia natywnego.
 *
 * Wiersz zawiera pola zdarzenia niezbędne do zbudowania wykazu zadań Operatora oraz pełny model
 * widoku. Dla zdarzenia typu `result` wiersz jest uzupełniany o stan, znacznik błędu i ścieżkę
 * wyniku, a dla zdarzenia typu `status` o stan.
 *
 * @param delivered Zdarzenie doręczenia narzędzia wraz z modelem widoku i jego rodzajem.
 * @param options Opcje budowy wiersza: identyfikator wiersza, identyfikator sesji oraz przynależność
 *   do bieżącego kontekstu.
 * @returns Wiersz protokołu `tool_delivery` gotowy do przekazania klientowi.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
