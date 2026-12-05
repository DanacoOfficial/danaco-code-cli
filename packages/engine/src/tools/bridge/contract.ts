// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bridge/contract.ts
// Responsibility:   Adapter kontraktu: definicja narzędzia natywnego, potwierdzenie przyjęcia i zdarzenie doręczenia w kształcie Code CLI.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ViewModel } from "../../view/index.ts";
import { NATIVE_VIEW_SOURCE, deliveryView, receiptView } from "../../view/native-view.ts";
import type { NativeViewKind } from "../../view/native-view.ts";
import { eventHeading } from "../native/core/index.ts";
import type { DeliveryEvent, Receipt, ToolDefinition as NativeDefinition } from "../native/core/index.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";

const VIEW_SOURCE = NATIVE_VIEW_SOURCE;

/** Zdarzenie doręczenia z treścią dla kontekstu agenta i widokiem dla Operatora. */
interface Delivered {
  event: DeliveryEvent;
  text: string;
  view: ViewModel;
  /** Rodzaj widoku: wyróżnia alarm przed zapisem, plan dwukrokowy, różnice, tablicę zadań i stan maszyn. */
  kind: NativeViewKind | "own";
}

type Submit = (tool: string, input: Record<string, unknown>, context: ToolContext) => Receipt;

/** Schemat wykazu startowego: pełny schemat doręcza zdarzenie `definition` przy pierwszym wywołaniu. */
function openSchema(): JsonSchemaObject {
  return { type: "object", properties: {}, additionalProperties: true };
}

function isViewModel(value: unknown): value is ViewModel {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { version?: unknown; root?: unknown };
  return candidate.version === 1 && typeof candidate.root === "object" && candidate.root !== null;
}

function receiptResult(receipt: Receipt): ToolResult {
  const result: ToolResult = { view: receiptView(receipt).view, text: receipt.text, data: receipt };
  if (!receipt.accepted) result.isError = true;
  return result;
}

function deliveredText(event: DeliveryEvent): string {
  const heading = eventHeading(event);
  return heading === "" || event.text.startsWith(heading) ? event.text : heading + "\n" + event.text;
}

function toDelivered(event: DeliveryEvent): Delivered {
  const text = deliveredText(event);
  if (event.type === "result" && isViewModel(event.view)) return { event, text, view: event.view, kind: "own" };
  const built = deliveryView(event);
  return { event, text, view: built.view, kind: built.kind };
}

/** Wywołanie wraca od razu z potwierdzeniem `work-N`; wynik nadchodzi zdarzeniem doręczenia. */
function adaptNativeTool(tool: NativeDefinition, short: string, submit: Submit): ToolDefinition {
  const adapted: ToolDefinition = {
    name: tool.name,
    description: short,
    inputSchema: openSchema(),
    sideEffects: tool.sideEffects,
    run: async (input, context) => receiptResult(submit(tool.name, input, context)),
  };
  if (tool.title !== undefined) adapted.title = tool.title;
  if (tool.annotations !== undefined) adapted.annotations = tool.annotations;
  return adapted;
}

export { VIEW_SOURCE, adaptNativeTool, deliveredText, openSchema, receiptResult, toDelivered };
export type { Delivered, Submit };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
