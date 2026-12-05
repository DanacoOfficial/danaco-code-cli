// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/operator/host.ts
// Responsibility:   Moduł host.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: operator/host — wejście Operatora w hoście Code CLI.
 *
 * Odpowiedzialność: moduł tworzy host odbierający wejście Operatora, który wiąże sesję Operatora z
 * narzędziami natywnymi sesji hosta i wykonuje wywołania narzędzi oraz polecenia asystentów z
 * atestacją kanału.
 *
 * Zależności: moduł korzysta z typów poleceń i powiązań narzędzi Code CLI, z modułu sesji narzędzi
 * natywnych oraz z modułów `session` i `signals` sektora Operatora.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { CommandEffect } from "../commands/types.ts";
import type { BindingContext } from "../tools/bindings/index.ts";
import { nativeSessions } from "../tools/bridge/session.ts";
import type { Receipt } from "../tools/native/core/index.ts";
import type { AssistantId } from "../tools/native/sub-assist/index.ts";
import { operatorSessions } from "./session.ts";
import type { OperatorSession } from "./session.ts";
import { attestOperatorChannel } from "./signals.ts";
import type { OperatorChannel } from "./signals.ts";

/**
 * Skutek polecenia wywołującego narzędzie Operatora.
 */
type OperatorToolEffect = Extract<CommandEffect, { kind: "operatorTool" }>;

/**
 * Host wejścia Operatora: sesja Operatora, wywołanie narzędzia po nazwie oraz wykonanie skutku polecenia.
 */
interface OperatorHost {
  session: OperatorSession;
  run(tool: string, input: Record<string, unknown>, window?: string): Receipt;
  command(effect: OperatorToolEffect): Receipt;
}

/** Tworzy wyłącznie kod odbierający wejście Operatora; atestacja nie opuszcza hosta. */
function operatorHost(context: BindingContext, channel: OperatorChannel): OperatorHost {
  const session = operatorSessions.for(context.session.dir);
  session.connect({ native: () => nativeSessions.for(context).native });
  const attestation = attestOperatorChannel(channel);
  const run = (tool: string, input: Record<string, unknown>, window?: string): Receipt =>
    window === undefined ? session.call(attestation, tool, input) : session.assistant(attestation, window as AssistantId, input);
  return { session, run, command: (effect) => run(effect.tool, effect.input, effect.window) };
}

export { operatorHost };
export type { OperatorHost, OperatorToolEffect };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
