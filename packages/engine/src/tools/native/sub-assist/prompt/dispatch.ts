// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/prompt/dispatch.ts
// Responsibility:   Moduł dispatch.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../../core/index.ts";
import type { DeliveryChannel, ResultEvent } from "../../core/index.ts";
import { SERVICES } from "../shared/settings.ts";
import { findProposal, latestVersion } from "./store.ts";
import type { AssistState, Dispatch, Target, Version } from "./store.ts";
import { optionalService, stateEvent } from "./turn.ts";
import type { Runtime } from "./turn.ts";

/** Wynik dodania pozycji do kolejki promptów: stały identyfikator i bieżący numer kolejny. */
interface QueuedPrompt {
  id: string;
  number: number;
}

/** Wąski interfejs kolejki promptów Operatora; podłącza go integrator. */
interface PromptQueuePort {
  add(content: string, position?: number): QueuedPrompt | Promise<QueuedPrompt>;
}

const DISPATCH_COMMAND = "dispatch";
/** Wartość pola `data.kind` zdarzenia niosącego wiadomość Operatora. */
const OPERATOR_MESSAGE = "operator_message";

async function toQueue(runtime: Runtime, content: string, position: number | undefined): Promise<QueuedPrompt> {
  const queue = optionalService<PromptQueuePort>(runtime.context, SERVICES.queue);
  if (queue === null) throw new ToolError("queue_missing", "Kolejka promptów nie jest podłączona.", "Propozycja pozostaje gotowa; wysyłka od razu: target main.");
  try {
    const placed = await queue.add(content, position);
    return { id: String(placed.id), number: Number(placed.number) };
  } catch (error) {
    throw new ToolError("queue_failed", "Kolejka promptów odrzuciła pozycję: " + (error instanceof Error ? error.message : String(error)), "Propozycja pozostaje gotowa.");
  }
}

/** Zdarzenie kanału doręczeń z zatwierdzonym promptem jako wiadomością Operatora. */
function messageEvent(runtime: Runtime, proposalId: string, version: Version, path: string): ResultEvent {
  return {
    type: "result",
    id: proposalId,
    tool: runtime.profile.tool,
    command: DISPATCH_COMMAND,
    at: runtime.store.now(),
    text: version.content,
    state: "done",
    isError: false,
    chars: version.content.length,
    omitted: 0,
    resultPath: path,
    durationMs: 0,
    data: { kind: OPERATOR_MESSAGE, origin: "operator", proposal_id: proposalId, version: version.number, content: version.content },
  };
}

function toMain(runtime: Runtime, proposalId: string, version: Version, path: string): void {
  const channel = optionalService<DeliveryChannel>(runtime.context, SERVICES.mainAgent);
  if (channel === null) throw new ToolError("main_agent_missing", "Kanał doręczeń agenta głównego nie jest podłączony.", "Propozycja pozostaje gotowa.");
  channel.deliver(messageEvent(runtime, proposalId, version, path));
}

function approvable(runtime: Runtime, proposalId: string): Version {
  const proposal = findProposal(runtime.store.read(), proposalId);
  const version = latestVersion(proposal);
  if (proposal.state !== "ready" || version === null || runtime.store.isActive(proposalId))
    throw new ToolError("not_ready", "Propozycja " + proposalId + " nie jest gotowa do zatwierdzenia.", "Zatwierdzić można wyłącznie propozycję gotową do decyzji.");
  return version;
}

/** Zatwierdzenie i wysyłka jako jedna czynność Operatora; bez niej nic nie opuszcza narzędzia. */
async function approveAndSend(runtime: Runtime, proposalId: string, target: Target, position: number | undefined): Promise<AssistState> {
  const { store, context } = runtime;
  const version = approvable(runtime, proposalId);
  if (target === "main" && position !== undefined) throw new ToolError("invalid_argument", "Parametr position dotyczy wyłącznie wysyłki do kolejki.");
  store.beginTurn(proposalId);
  try {
    const path = store.file("sent/" + proposalId + ".txt", version.content + "\n");
    const placed = target === "queue" ? await toQueue(runtime, version.content, position) : null;
    if (placed === null) toMain(runtime, proposalId, version, path);
    const sent: Dispatch = { target, version: version.number, at: store.now(), queue_id: placed?.id ?? null, queue_number: placed?.number ?? null, path };
    const state = await store.updateAsync((current) => {
      const proposal = findProposal(current, proposalId);
      proposal.state = "sent";
      proposal.dispatch = sent;
      proposal.updated_at = store.now();
      current.messages.push({ role: "operator", kind: "decision", proposal_id: proposalId, text: "Zatwierdzono wersję " + version.number + " i wysłano: " + (target === "queue" ? "do kolejki" : "od razu do agenta głównego") + ".", at: store.now() });
      return current;
    });
    context.audit({ event: "sub_assist_dispatch", assistant: "subprom", proposal: proposalId, target, version: version.number, chars: version.content.length });
    await store.eventAsync("dispatch", context.call.id, proposalId, { target, version: version.number, queue_id: sent.queue_id, queue_number: sent.queue_number, path });
    stateEvent(runtime, state, findProposal(state, proposalId));
    return state;
  } finally {
    store.endTurn(proposalId);
  }
}

export { DISPATCH_COMMAND, OPERATOR_MESSAGE, approveAndSend };
export type { QueuedPrompt, PromptQueuePort };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
