// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Połączenie sesji Code CLI z narzędziami natywnymi.

import { DanacoError } from "../shared/index.ts";
import type { BindingContext } from "../tools/bindings/index.ts";
import { toDelivered } from "../tools/bridge/contract.ts";
import type { Delivered } from "../tools/bridge/contract.ts";
import type { DeliveryEvent } from "../tools/native/core/index.ts";
import type { NativeSession, NativeSessions } from "../tools/bridge/session.ts";
import type { DeliveryInbox } from "./deliveries.ts";
import type { FinishedTurn } from "./turns.ts";

interface NativeLinkOptions {
  sessions: NativeSessions;
  inbox: DeliveryInbox;
  /** Katalog sesji może zmienić hook pierwszej wiadomości. */
  context(): BindingContext;
  /** Hooki wyniku zadania w tle; zwrócone teksty wchodzą do rozmowy razem z wynikiem. */
  review?(delivered: Delivered): Promise<string[]>;
  /** Liczba prac Code CLI w tle spoza rdzenia natywnego. */
  hostWorks?(): number;
}

interface NativeLink {
  /** Zadania utracone przy wznowieniu wchodzą do skrzynki; po `close` kończy się błędem bez otwarcia nowej sesji narzędzi. */
  attach(): NativeSession;
  /** Odbiorca dostaje każde zdarzenie w chwili doręczenia, także między turami; `inContext` ma wartość `false` dla zdarzeń wyłącznie dla Operatora. */
  watch(listener: DeliveryWatcher): () => void;
  /** Zdarzenie pracy Code CLI spoza rdzenia natywnego; droga jak dla zdarzeń sesji natywnej. */
  deliver(event: DeliveryEvent): void;
  background(): number;
  /** Narzędzia natywne z definicją doręczoną w sesji. */
  definitions(): string[];
  /** Doręcza definicje `redeliver` po kompakcji; zwraca narzędzia z definicją sprzed niej. */
  compacted(redeliver: readonly string[]): string[];
  turnEnded(turn: FinishedTurn): Promise<void>;
  /** Kolejka wiadomości Operatora wydaje pozycję wyłącznie przy `final` równym `true`. */
  release(turnId: string, final: boolean): Promise<void>;
  close(reason?: string): Promise<void>;
}

type DeliveryWatcher = (delivered: Delivered, inContext: boolean) => void;

const ACTIVE = new Set(["queued", "running"]);

function createNativeLink(options: NativeLinkOptions): NativeLink {
  let attached: { session: NativeSession; detach(): void } | undefined;
  let closed = false;
  let reviewing = 0;
  const watchers = new Set<DeliveryWatcher>();
  let order: Promise<void> = Promise.resolve();
  /** Wynik czekający na hooki zatrzymuje za sobą późniejsze zdarzenia, więc kolejność doręczenia zostaje. */
  const enter = (delivered: Delivered): void => {
    const review = delivered.event.type === "result" ? options.review : undefined;
    if (review === undefined && reviewing === 0) return options.inbox.accept(delivered);
    reviewing += 1;
    order = order
      .then(async () => {
        const notes = review === undefined ? [] : await review(delivered).catch(() => []);
        options.inbox.accept(notes.length === 0 ? delivered : { event: delivered.event, text: [delivered.text, ...notes].join("\n\n") });
      })
      .finally(() => void (reviewing -= 1));
  };
  const attach = (): NativeSession => {
    if (closed) throw new DanacoError("ERR_ENGINE_SESSION", "The session is closed.");
    const session = options.sessions.for(options.context());
    if (attached?.session === session) return session;
    attached?.detach();
    const collect = (): void => {
      for (const delivered of session.drain()) {
        for (const watcher of [...watchers]) watcher(delivered, true);
        enter(delivered);
      }
    };
    collect();
    const stopContext = session.subscribe(collect);
    const stopOperator = session.subscribeOperator((delivered) => {
      for (const watcher of [...watchers]) watcher(delivered, false);
    });
    const detach = (): void => {
      stopContext();
      stopOperator();
    };
    attached = { session, detach };
    return session;
  };
  const release = async (turnId: string, final: boolean): Promise<void> => {
    await attach().native.promptRelease.turnEnded({ turn_id: turnId, final_report: final });
  };
  return {
    attach,
    watch(listener) {
      watchers.add(listener);
      return () => void watchers.delete(listener);
    },
    deliver(event) {
      const delivered = toDelivered(event);
      options.context().emit(delivered.view);
      for (const watcher of [...watchers]) watcher(delivered, true);
      enter(delivered);
    },
    background() {
      const native = attached?.session.native;
      const host = reviewing + (options.hostWorks?.() ?? 0);
      if (native === undefined) return host;
      return host + native.executor.works().filter((work) => ACTIVE.has(work.state) && work.role !== "operator" && !native.assistants.owns(work.id)).length;
    },
    definitions() {
      return attached?.session.native.executor.definitions() ?? [];
    },
    compacted(redeliver) {
      return attached?.session.native.executor.compacted(redeliver) ?? [];
    },
    turnEnded: (turn) => release(turn.id, turn.final),
    release,
    async close(reason) {
      closed = true;
      const session = attached?.session;
      attached?.detach();
      attached = undefined;
      options.inbox.close();
      watchers.clear();
      if (session !== undefined) await options.sessions.shutdown(session.dir, reason);
    },
  };
}

export { createNativeLink };
export type { DeliveryWatcher, NativeLink, NativeLinkOptions };
