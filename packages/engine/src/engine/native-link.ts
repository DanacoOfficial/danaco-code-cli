// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/native-link.ts
// Responsibility:   moduł łączy sesję Code CLI z narzędziami natywnymi, podpinając sesję narzędzi, przekazując zdarzenia doręczeń do skrzynki, dostosowując i oceniając wyniki prac w tle oraz wydając pozycje kolejki Operatora po turach zakończonych raportem.
// Dependencies:     moduł korzysta z modułu shared, warstwy wiązań i kontraktu narzędzi, rdzenia narzędzi natywnych, narzędzia prompt-query oraz typów modułów deliveries i turns.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { DanacoError } from "@danaco-code-cli/shared/index.ts";
import type { BindingContext } from "../tools/bindings/index.ts";
import { toDelivered } from "../tools/native-adapter/contract.ts";
import type { Delivered } from "../tools/native-adapter/contract.ts";
import { adaptDefinition, adaptResult } from "../tools/native-adapter/prototype-fields.ts";
import type { FetchExtractor, ResultAdaptation } from "../tools/native-adapter/prototype-fields.ts";
import type { DeliveryEvent } from "../tools/native/core/index.ts";
import { RELEASE_COMMAND, promptQuery } from "../tools/native/prompt-query/index.ts";
import type { NativeSession, NativeSessions } from "../tools/native-adapter/session.ts";
import type { DeliveryInbox } from "./deliveries.ts";
import type { FinishedTurn } from "./turns.ts";

/** To zależności połączenia z narzędziami natywnymi: sesje narzędzi, skrzynka doręczeń oraz hooki wyniku. */
interface NativeLinkOptions {
  sessions: NativeSessions;
  inbox: DeliveryInbox;
  /** Katalog sesji może zmienić hook pierwszej wiadomości. */
  context(): BindingContext;
  /** Hooki wyniku zadania w tle; zwrócone teksty wchodzą do rozmowy razem z wynikiem. */
  review?(delivered: Delivered): Promise<string[]>;
  /** Liczba prac Code CLI w tle spoza rdzenia natywnego. */
  hostWorks?(): number;
  /** To wyciąg treści strony dla Fetch z polem `prompt`. */
  extract?: FetchExtractor;
}

/** To interfejs połączenia z narzędziami natywnymi: podpięcie sesji, nasłuch doręczeń i wydawanie kolejki. */
interface NativeLink {
  /** Po `close` kończy się błędem bez otwarcia nowej sesji narzędzi. */
  attach(): NativeSession;
  /** `inContext` ma wartość `false` dla zdarzeń wyłącznie dla Operatora. */
  watch(listener: DeliveryWatcher): () => void;
  /** Zdarzenie pracy Code CLI spoza rdzenia natywnego. */
  deliver(event: DeliveryEvent): void;
  background(): number;
  definitions(): string[];
  /** Zwraca narzędzia z definicją sprzed kompakcji. */
  compacted(redeliver: readonly string[]): string[];
  /** Wydaje pozycję kolejki Operatora po turze z raportem końcowym, także przy pracy w tle. */
  turnEnded(turn: FinishedTurn): Promise<void>;
  /** Przy bezczynnym modelu wydaje pozycję w ramach ostatniej tury z raportem, o ile ta niczego nie wydała. */
  queueChanged(): Promise<void>;
  /** Kończy sesje narzędzi każdego katalogu połączenia, także sesję katalogu bieżącego otwartą poza nim. */
  close(reason?: string): Promise<void>;
}

/** Odbiorca doręczonego zdarzenia; parametr `inContext` wskazuje, czy zdarzenie wchodzi do rozmowy. */
type DeliveryWatcher = (delivered: Delivered, inContext: boolean) => void;

const ACTIVE = new Set(["queued", "running"]);

/** Rozpoznaje zdarzenie wydania pozycji kolejki Operatora pochodzące z narzędzia prompt-query. */
function queueRelease(event: DeliveryEvent): boolean {
  return event.tool === promptQuery.name && event.command === RELEASE_COMMAND;
}

/**
 * Tworzy połączenie sesji Code CLI z narzędziami natywnymi. Połączenie podpina sesję narzędzi dla
 * bieżącego katalogu, zachowuje kolejność doręczeń mimo dostosowywania i oceny wyników oraz wydaje
 * pozycje kolejki Operatora po turach zakończonych raportem.
 *
 * @param options Zależności połączenia: sesje narzędzi, skrzynka doręczeń, kontekst oraz hooki.
 * @returns Interfejs połączenia z narzędziami natywnymi.
 */
function createNativeLink(options: NativeLinkOptions): NativeLink {
  let attached: { session: NativeSession; detach(): void } | undefined;
  /** Katalog porzucony po zmianie katalogu sesji hookiem zostaje tu do zamknięcia, bo jego asystenci dalej oceniają. */
  const dirs = new Set<string>();
  let closed = false;
  let reviewing = 0;
  let heldReleases = 0;
  const watchers = new Set<DeliveryWatcher>();
  let order: Promise<void> = Promise.resolve();
  const adapted = async (delivered: Delivered, adaptation: ResultAdaptation | undefined): Promise<Delivered> => {
    const event = delivered.event;
    if (adaptation === undefined || event.type !== "result") return delivered;
    return toDelivered(await adaptResult(event, adaptation, options.extract).catch(() => event));
  };
  /** Wynik czekający na dostosowanie albo hooki zatrzymuje za sobą późniejsze zdarzenia, więc kolejność doręczenia zostaje. */
  const enter = (arrived: Delivered, session?: NativeSession): void => {
    const definition = arrived.event.type === "definition" ? adaptDefinition(arrived.event) : arrived.event;
    const delivered = definition === arrived.event ? arrived : toDelivered(definition);
    const adaptation = delivered.event.type === "result" ? session?.adaptation(delivered.event.id) : undefined;
    const review = delivered.event.type === "result" ? options.review : undefined;
    if (adaptation === undefined && review === undefined && reviewing === 0) return options.inbox.accept(delivered);
    const held = queueRelease(delivered.event) ? 1 : 0;
    reviewing += 1;
    heldReleases += held;
    order = order
      .then(async () => {
        const final = await adapted(delivered, adaptation);
        const notes = review === undefined ? [] : await review(final).catch(() => []);
        options.inbox.accept(notes.length === 0 ? final : { event: final.event, text: [final.text, ...notes].join("\n\n") });
      })
      .finally(() => {
        reviewing -= 1;
        heldReleases -= held;
      });
  };
  const attach = (): NativeSession => {
    if (closed) throw new DanacoError("ERR_ENGINE_SESSION", "The session is closed.");
    const session = options.sessions.for(options.context());
    dirs.add(session.dir);
    if (attached?.session === session) return session;
    attached?.detach();
    const collect = (): void => {
      for (const delivered of session.drain()) {
        for (const watcher of [...watchers]) watcher(delivered, true);
        enter(delivered, session);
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
  /** Ponowny sygnał tej samej tury rdzeń kończy powodem `turn_used`, więc tura wyda najwyżej jedną pozycję. */
  let reported: string | undefined;
  let releasing: Promise<unknown> = Promise.resolve();
  // Wydania idą po kolei; wcześniejsza pozycja czeka w skrzynce albo w łańcuchu `order` za oceną hooków.
  const serial = (run: () => Promise<unknown>): Promise<void> => {
    const next = releasing.then(run);
    releasing = next.catch(() => undefined);
    return next.then(() => undefined);
  };
  const waiting = (): boolean => heldReleases > 0 || options.inbox.contains(queueRelease);
  const release = (turnId: string, final: boolean): Promise<unknown> => attach().native.promptRelease.turnEnded({ turn_id: turnId, final_report: final });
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
    // Pozycja wydana wcześniej i wciąż czekająca zaczyna następną turę; druga trafiłaby do modelu razem z nią.
    turnEnded: (turn) =>
      serial(async () => {
        reported = turn.final && !waiting() ? turn.id : undefined;
        await release(turn.id, reported !== undefined);
      }),
    queueChanged: () => serial(async () => (reported === undefined || waiting() ? undefined : release(reported, true))),
    async close(reason) {
      closed = true;
      dirs.add(options.context().session.dir);
      attached?.detach();
      attached = undefined;
      options.inbox.close();
      watchers.clear();
      await Promise.all([...dirs].map((dir) => options.sessions.shutdown(dir, reason)));
    },
  };
}

export { createNativeLink };
export type { DeliveryWatcher, NativeLink, NativeLinkOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
