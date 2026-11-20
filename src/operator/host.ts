// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wejście Operatora w hoście Code CLI.

import type { CommandEffect } from "../commands/types.ts";
import type { BindingContext } from "../tools/bindings/index.ts";
import { nativeSessions } from "../tools/bridge/session.ts";
import type { Receipt } from "../tools/native/core/index.ts";
import type { AssistantId } from "../tools/native/sub-assist/index.ts";
import { operatorSessions } from "./session.ts";
import type { OperatorSession } from "./session.ts";
import { attestOperatorChannel } from "./signals.ts";
import type { OperatorChannel } from "./signals.ts";

type OperatorToolEffect = Extract<CommandEffect, { kind: "operatorTool" }>;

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
