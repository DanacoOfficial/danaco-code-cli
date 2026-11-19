// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Połączenie sesji Code CLI z narzędziami natywnymi.

import type { BindingContext } from "../tools/bindings/index.ts";
import type { NativeSession, NativeSessions } from "../tools/bridge/session.ts";
import type { DeliveryInbox } from "./deliveries.ts";
import type { FinishedTurn } from "./turns.ts";

interface NativeLinkOptions {
  sessions: NativeSessions;
  inbox: DeliveryInbox;
  /** Katalog sesji może zmienić hook pierwszej wiadomości. */
  context(): BindingContext;
}

interface NativeLink {
  /** Zadania utracone przy wznowieniu wchodzą do skrzynki. */
  attach(): NativeSession;
  background(): number;
  compacted(): void;
  turnEnded(turn: FinishedTurn): Promise<void>;
  close(reason?: string): Promise<void>;
}

const ACTIVE = new Set(["queued", "running"]);

function createNativeLink(options: NativeLinkOptions): NativeLink {
  let attached: { session: NativeSession; detach(): void } | undefined;
  const attach = (): NativeSession => {
    const session = options.sessions.for(options.context());
    if (attached?.session === session) return session;
    attached?.detach();
    const collect = (): void => {
      for (const delivered of session.drain()) options.inbox.accept(delivered);
    };
    collect();
    const detach = session.subscribe(collect);
    attached = { session, detach };
    return session;
  };
  return {
    attach,
    background() {
      const native = attached?.session.native;
      if (native === undefined) return 0;
      return native.executor.works().filter((work) => ACTIVE.has(work.state) && work.role !== "operator" && !native.assistants.owns(work.id)).length;
    },
    compacted() {
      attached?.session.native.executor.compacted();
    },
    /** Kolejka wiadomości Operatora wydaje pozycję dopiero po raporcie końcowym tury. */
    async turnEnded(turn) {
      await attach().native.promptRelease.turnEnded({ turn_id: turn.id, final_report: turn.final });
    },
    async close(reason) {
      const session = attached?.session;
      attached?.detach();
      attached = undefined;
      options.inbox.close();
      if (session !== undefined) await options.sessions.shutdown(session.dir, reason);
    },
  };
}

export { createNativeLink };
export type { NativeLink, NativeLinkOptions };
