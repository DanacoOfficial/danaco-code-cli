// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/shared/checks.ts
// Responsibility:   Moduł checks.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { DeliveryEvent, Receipt, ToolDefinition } from "../../core/index.ts";
import type { ToolSpec } from "./model.ts";
import { denialReason, grantOf, isForbiddenTool } from "./profile.ts";
import type { AssistantProfile } from "./profile.ts";

interface ToolOutcome {
  text: string;
  is_error: boolean;
}

/** Wąski interfejs narzędzi sprawdzających asystenta; podłącza go integrator. */
interface AssistantTools {
  definitions(): ToolSpec[];
  call(name: string, input: Record<string, unknown>, signal: AbortSignal): Promise<ToolOutcome>;
}

interface ChecksOptions {
  profile: AssistantProfile;
  /** Wywołanie wykonawcy rdzenia; wynik wraca zdarzeniem przekazanym do `deliver`. */
  submit(tool: string, input: unknown): Receipt;
  /** Definicje z rejestru integratora; użyte zostaną wyłącznie nazwy z zestawu profilu. */
  definitions: readonly ToolDefinition[];
  /** Zawężenie zestawu profilu; nazwa spoza profilu albo wykluczona twardo jest pomijana. */
  names?: readonly string[];
  resultChars?: number;
}

interface AssistantChecks {
  service: AssistantTools;
  /** Nazwy pominięte: wykluczone, spoza profilu, rejestru albo uprawnień. */
  excluded: string[];
  /** Odbiera zdarzenie kanału; `true` oznacza zdarzenie wywołania asystenta, którego nie przekazuje się agentowi. */
  deliver(event: DeliveryEvent): boolean;
}

const STOPPED: ToolOutcome = { text: "ERR stopped: sprawdzenie zatrzymano.", is_error: true };

function selectTools(options: ChecksOptions): { specs: ToolSpec[]; excluded: string[] } {
  const specs: ToolSpec[] = [];
  const excluded: string[] = [];
  const { profile } = options;
  for (const name of options.names ?? profile.toolset.map((grant) => grant.name)) {
    const tool = options.definitions.find((item) => item.name === name);
    const allowed = !isForbiddenTool(name) && grantOf(profile, name) !== null && tool !== undefined && profile.permissions.includes(tool.sideEffects);
    if (!allowed || tool === undefined) excluded.push(name);
    else specs.push({ name: tool.name, description: tool.description, input_schema: tool.inputSchema, side_effects: tool.sideEffects });
  }
  return { specs, excluded };
}

/** Łączy asystenta z wykonawcą rdzenia: wywołanie przez `submit`, wynik ze zdarzenia `result`. */
function createAssistantChecks(options: ChecksOptions): AssistantChecks {
  const { specs, excluded } = selectTools(options);
  const pending = new Map<string, (outcome: ToolOutcome) => void>();
  const owned = new Set<string>();
  const service: AssistantTools = {
    definitions: () => specs.map((spec) => ({ ...spec })),
    call(name, input, signal) {
      const denial = specs.some((spec) => spec.name === name) ? denialReason(options.profile, name, input) : "narzędzie " + name + " jest spoza zestawu asystenta";
      if (denial !== null) return Promise.resolve({ text: "ERR tool_denied: " + denial + ".", is_error: true });
      if (signal.aborted) return Promise.resolve(STOPPED);
      const receipt = options.submit(name, options.resultChars === undefined ? input : { max_chars: options.resultChars, ...input });
      if (!receipt.accepted || receipt.id === null) return Promise.resolve({ text: receipt.text, is_error: true });
      const id = receipt.id;
      owned.add(id);
      return new Promise((resolve) => {
        pending.set(id, resolve);
        signal.addEventListener("abort", () => {
          if (pending.delete(id)) resolve(STOPPED);
        });
      });
    },
  };
  const deliver = (event: DeliveryEvent): boolean => {
    if (!owned.has(event.id)) return false;
    if (event.type !== "result") return true;
    owned.delete(event.id);
    const resolve = pending.get(event.id);
    pending.delete(event.id);
    resolve?.({ text: event.text, is_error: event.isError });
    return true;
  };
  return { service, excluded, deliver };
}

export { createAssistantChecks, selectTools };
export type { ToolOutcome, AssistantTools, ChecksOptions, AssistantChecks };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
