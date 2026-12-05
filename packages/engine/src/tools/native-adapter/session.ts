// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native-adapter/session.ts
// Responsibility:   Narzędzia natywne jednej sesji Code CLI: `createNative` z katalogiem sesji, kanał doręczeń i kolejka zdarzeń dla pętli agenta.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { operatorSessions } from "../../operator/session.ts";
import { withChildAgents } from "../bindings/agents/listing.ts";
import { composeBindings } from "../bindings/index.ts";
import type { BindingContext } from "../bindings/index.ts";
import type { DeliveryEvent } from "../native/core/index.ts";
import { createNative } from "../native/index.ts";
import type { Native } from "../native/index.ts";
import { toDelivered } from "./contract.ts";
import type { Delivered } from "./contract.ts";
import type { ResultAdaptation } from "./prototype-fields.ts";

type Listener = (delivered: Delivered) => void;

interface NativeSession {
  native: Native;
  dir: string;
  /** Zdarzenia dla kontekstu agenta od ostatniego odbioru; odbiór opróżnia kolejkę. */
  drain(): Delivered[];
  subscribe(listener: Listener): () => void;
  /** To zdarzenia wyłącznie dla Operatora: eskalacje oraz zadania Operatora i okien asystentów. */
  subscribeOperator(listener: Listener): () => void;
  /** To dostosowanie wyniku zadania `id` wywołanego polami udostępnianymi modelowi; rejestrowane zaraz po przyjęciu wywołania. */
  expect(id: string, adaptation: ResultAdaptation): void;
  /** Odbiera dostosowanie wyniku zadania `id`; drugi odbiór daje `undefined`. */
  adaptation(id: string): ResultAdaptation | undefined;
  shutdown(reason?: string): Promise<void>;
}

const AGENT_COMMAND = "DANACO_CODE_CLI_TOOLS_AGENTS_CLI_COMMAND";
const AGENT_ARGS = "DANACO_CODE_CLI_TOOLS_AGENTS_CLI_ARGS";
const AGENT_PRINT_ARGS: readonly string[] = ["-p", "--output-format", "stream-json", "--verbose"];

/** Proces agenta w tle to ten sam Code CLI, o ile Operator nie wskazał polecenia ani argumentów. */
function agentProcessDefaults(env: EnvSource): EnvSource {
  if (env[AGENT_COMMAND] !== undefined || env[AGENT_ARGS] !== undefined) return {};
  const entry = fileURLToPath(new URL("../../../../../apps/cli/src/cli.ts", import.meta.url));
  if (!existsSync(entry)) return {};
  return { [AGENT_COMMAND]: process.execPath, [AGENT_ARGS]: JSON.stringify([entry, ...AGENT_PRINT_ARGS]) };
}

function openSession(context: BindingContext): NativeSession {
  const pending: Delivered[] = [];
  const adaptations = new Map<string, ResultAdaptation>();
  const listeners = new Set<Listener>();
  const operatorListeners = new Set<Listener>();
  const composed = composeBindings(context);
  let native: Native | undefined;
  /** Eskalacje oraz zdarzenia zadań Operatora i okien asystentów trafiają do widoku, nie do kontekstu agenta. */
  const forOperator = (event: DeliveryEvent): boolean => {
    if (event.type === "escalation") return true;
    if (event.type === "operator" || event.type === "assistant" || native === undefined) return false;
    return native.isOperatorWork(event.id) || native.assistants.owns(event.id);
  };
  const deliver = (event: DeliveryEvent): void => {
    const delivered = toDelivered(withChildAgents(event, context.env, context.session.id, Date.now()));
    context.emit(delivered.view);
    if (forOperator(event)) {
      for (const listener of operatorListeners) listener(delivered);
      return void operatorSessions.get(context.session.dir)?.operatorEvent(event);
    }
    pending.push(delivered);
    for (const listener of listeners) listener(delivered);
  };
  native = createNative({
    ...composed.options,
    env: { ...context.env, ...agentProcessDefaults(context.env), DANACO_SESSION: context.session.dir },
    cwd: context.cwd,
    origin: context.session.id,
    permission: composed.options.permission ?? context.permission,
    channel: { deliver },
    services: composed.services,
  });
  const created = native;
  return {
    native: created,
    dir: context.session.dir,
    drain: () => pending.splice(0, pending.length),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    subscribeOperator(listener) {
      operatorListeners.add(listener);
      return () => void operatorListeners.delete(listener);
    },
    expect: (id, adaptation) => void adaptations.set(id, adaptation),
    adaptation(id) {
      const found = adaptations.get(id);
      adaptations.delete(id);
      return found;
    },
    shutdown: (reason) => created.shutdown(reason),
  };
}

/** Sesje narzędzi według katalogu sesji; sesja powstaje przy pierwszym wywołaniu narzędzia natywnego. */
class NativeSessions {
  readonly #sessions = new Map<string, NativeSession>();

  for(context: BindingContext): NativeSession {
    const existing = this.#sessions.get(context.session.dir);
    if (existing !== undefined) return existing;
    const opened = openSession(context);
    this.#sessions.set(context.session.dir, opened);
    return opened;
  }

  get(dir: string): NativeSession | undefined {
    return this.#sessions.get(dir);
  }

  async shutdown(dir: string, reason?: string): Promise<void> {
    const session = this.#sessions.get(dir);
    if (session === undefined) return;
    this.#sessions.delete(dir);
    await session.shutdown(reason);
  }

  async shutdownAll(reason?: string): Promise<void> {
    await Promise.all([...this.#sessions.keys()].map((dir) => this.shutdown(dir, reason)));
  }
}

const nativeSessions = new NativeSessions();

export { NativeSessions, nativeSessions, openSession };
export type { NativeSession };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
