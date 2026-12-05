// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/turns.ts
// Responsibility:   moduł prowadzi tury rozmowy w sterowniku TurnDriver. Turę rozpoczyna wiadomość Operatora albo zdarzenia doręczenia, a po turze zakończonej raportem kolejną turę rozpoczynają zdarzenia zadań w tle. Model nie ma drogi oczekiwania na zakończenie zadania.
// Dependencies:     moduł korzysta z warstwy sdk oraz typów modułów compact-run, compactor, deliveries, loop i signals.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ContentBlockParam, MessageParam } from "@danaco-code-cli/sdk/types.ts";
import type { CompactionOutcome, KeptRange } from "./compact-run.ts";
import type { CompactRequest } from "./compactor.ts";
import type { DeliveryBatch, DeliveryInbox } from "./deliveries.ts";
import { replyText } from "./loop.ts";
import type { LoopEvents, LoopResult } from "./loop.ts";
import type { LoopSignals, TurnOrigin } from "./signals.ts";

/** To wynik hooka wiadomości: dozwolona treść tury albo blokada z powodem. */
type PromptContent = { blocked: false; content: string | ContentBlockParam[] } | { blocked: true; reason: string };

/** To zapis jednej tury rozmowy: numer, treść Operatora, znaczniki czasu oraz pozycja w historii. */
interface TurnRecord {
  number: number;
  message: string;
  startedAt: number;
  endedAt: number | null;
  /** Pozycja pierwszej wiadomości tury w historii; `null` po kompakcji, która ją usunęła. */
  index: number | null;
}

/** `final` oznacza turę zakończoną raportem końcowym modelu; zadania w tle i zdarzenia czekające nie mają na niego wpływu. */
interface FinishedTurn {
  id: string;
  number: number;
  origin: TurnOrigin;
  result: LoopResult;
  report: string;
  background: number;
  final: boolean;
}

/** To zależności sterownika tur: historia, skrzynka doręczeń, sygnały oraz operacje pętli i zapisu. */
interface TurnHost {
  history: MessageParam[];
  inbox: DeliveryInbox;
  signals: LoopSignals;
  now(): number;
  loop(events: LoopEvents, signal: AbortSignal): Promise<LoopResult>;
  prompt(text: string, signal: AbortSignal): Promise<PromptContent>;
  blocked(reason: string): void;
  finished(turn: FinishedTurn, signal: AbortSignal): Promise<void>;
  saved(): Promise<void>;
  /** To liczba niezakończonych zadań agenta w tle. */
  background(): number;
  compacted?(outcome?: CompactionOutcome): void;
  /** Kompakcja na żądanie; `index` to pozycja początku tury dla kompakcji częściowej. */
  compact?(request: CompactRequest, index: number | undefined, signal: AbortSignal): Promise<CompactionOutcome>;
  turns?: TurnRecord[];
  pollMs?: number;
  graceMs?: number;
}

/** To opcje wysłania tury Operatora sterujące kontynuacją tur ze zdarzeń. */
interface SendOptions {
  /** `false` kończy `send` po jednej turze; kolejne tury ze zdarzeń prowadzi wtedy host przez `wake` i `resume`. */
  follow?: boolean;
}

/** To port wybudzania hosta: stan oczekujących zdarzeń, liczba zadań w tle oraz oczekiwanie na turę. */
interface WakePort {
  pending(): boolean;
  background(): number;
  subscribe(listener: () => void): () => void;
  /** Czeka po stronie hosta: `true`, gdy zdarzenia czekają na turę; `false`, gdy nic nie działa w tle albo przerwano. */
  next(signal: AbortSignal): Promise<boolean>;
}

/** To odcięty koniec rozmowy: pozycja odcięcia, usunięte wiadomości oraz usunięte zapisy tur. */
interface ConversationCut {
  index: number;
  messages: MessageParam[];
  turns: TurnRecord[];
}

/** To opis rozpoczęcia tury: źródło, treść wyzwalająca, treść wiadomości oraz dane wsadu doręczeń. */
interface TurnStart {
  origin: TurnOrigin;
  text: string;
  content: string | ContentBlockParam[];
  operator: string[];
  batch?: DeliveryBatch;
  /** Kontynuacja tury przerwanej: liczba bloków kontynuacji na początku treści; treść dołącza do ostatniej wiadomości `user`, a numer tury zostaje. */
  continuation?: number;
}

/** To wynik pętli oznaczający brak przebiegu tury. */
const NOTHING: LoopResult = { end: "completed", turns: 0, last: undefined };

/** Zapewnia reprezentację treści w postaci listy bloków, pakując napis w pojedynczy blok tekstowy. */
function blocks(content: string | ContentBlockParam[]): ContentBlockParam[] {
  return typeof content === "string" ? [{ type: "text", text: content }] : content;
}

/** Tury zaczynające się w zachowanej części historii dostają nową pozycję, pozostałe `null`. */
function reindex(records: TurnRecord[], range: KeptRange | undefined): void {
  for (const record of records) {
    const index = record.index;
    const kept = index !== null && range !== undefined && index >= range.from && index < range.to;
    record.index = kept ? index - range.from + range.at : null;
  }
}

/**
 * To sterownik tur rozmowy jednej sesji. Rozpoczyna tury z wiadomości Operatora, kontynuacji oraz zdarzeń
 * doręczenia, prowadzi je sekwencyjnie, obsługuje przerwanie i kompakcję na żądanie oraz odcinanie i
 * przywracanie końca rozmowy.
 */
class TurnDriver {
  readonly #host: TurnHost;
  readonly #turns: TurnRecord[];
  #chain: Promise<unknown> = Promise.resolve();
  readonly #interrupts = new Set<AbortController>();
  #runs = 0;
  #carried: ContentBlockParam[] | undefined;

  constructor(host: TurnHost) {
    this.#host = host;
    this.#turns = host.turns ?? [];
  }

  /** To port wybudzania hosta oparty na skrzynce doręczeń oraz liczbie zadań w tle. */
  get wake(): WakePort {
    const inbox = this.#host.inbox;
    return {
      pending: () => inbox.wakeful,
      background: () => this.#host.background(),
      subscribe: (listener) => inbox.subscribe(listener),
      next: (signal) => this.#awaitWake(signal),
    };
  }

  /** Zwraca zapisy tur bieżącej rozmowy. */
  turns(): readonly TurnRecord[] {
    return this.#turns;
  }

  /** To liczba wiadomości historii rozmowy. */
  get length(): number {
    return this.#host.history.length;
  }

  /**
   * Treść kontynuacji tury przerwanej końcem procesu czeka na pierwszą turę: wiadomość Operatora, turę ze
   * zdarzeń albo `continueTurn`; dołącza do ostatniej wiadomości `user`, a tura zachowuje numer.
   */
  carry(content: ContentBlockParam[] | undefined): void {
    this.#carried = content;
  }

  /** Tura z wiadomości Operatora; domyślnie po niej biegną tury ze zdarzeń zadań w tle aż do ich wyczerpania. */
  send(text: string, events: LoopEvents, signal: AbortSignal, options: SendOptions = {}): Promise<LoopResult> {
    return this.#exclusive(signal, async (linked) => {
      const first = this.#carried === undefined ? await this.#operatorTurn(text, events, linked) : await this.#continued(text, events, linked);
      if (options.follow === false || first.end !== "completed" || first.turns === 0) return first;
      return this.#follow(first, events, linked);
    });
  }

  /** Jedna tura ze zdarzeń czekających w skrzynce; brak zdarzeń daje `undefined`. */
  resume(events: LoopEvents, signal: AbortSignal): Promise<LoopResult | undefined> {
    return this.#exclusive(signal, (linked) => this.#deliveryTurn(events, linked));
  }

  /** To tura kontynuacji bez wiadomości Operatora; bez czekającej kontynuacji `undefined`. */
  continueTurn(events: LoopEvents, signal: AbortSignal): Promise<LoopResult | undefined> {
    return this.#exclusive(signal, async (linked) => (this.#carried === undefined ? undefined : this.#continued(undefined, events, linked)));
  }

  /** Tury ze zdarzeń aż do chwili, w której nic nie działa w tle i skrzynka jest pusta. */
  settle(events: LoopEvents, signal: AbortSignal): Promise<LoopResult | undefined> {
    return this.#exclusive(signal, async (linked) => {
      const last = await this.#follow(undefined, events, linked);
      return last.turns === 0 && last.last === undefined ? undefined : last;
    });
  }

  /** Zdarzenia zebrane od poprzedniego kroku jako jedna treść dla pętli. */
  step(): string[] {
    const batch = this.#host.inbox.take();
    if (batch === undefined) return [];
    this.#announce(batch);
    return [batch.text];
  }

  /**
   * To kompakcja na żądanie Operatora w kolejce tur, po turze w toku. Kompakcja częściowa wymaga tury
   * obecnej w historii. Zapis sesji następuje także po błędzie, aby dziennik miał zdarzenie niepowodzenia.
   */
  compact(request: CompactRequest, events: LoopEvents, signal: AbortSignal): Promise<CompactionOutcome> {
    return this.#exclusive(signal, async (linked) => {
      const run = this.#host.compact;
      if (run === undefined) throw new Error("Compaction is not available in this session.");
      const index = request.turn === undefined ? undefined : this.#turns.find((record) => record.number === request.turn)?.index;
      if (request.turn !== undefined && (index === null || index === undefined)) throw new Error(`Turn ${request.turn} is not in the conversation history.`);
      try {
        const outcome = await run(request, index ?? undefined, linked);
        this.#observed(events).compacted?.(outcome);
        return outcome;
      } finally {
        await this.#host.saved();
      }
    });
  }

  /** Przerywa turę w toku oraz tury czekające na swoją kolej i czeka na ich zakończenie. */
  async interrupt(reason: string): Promise<void> {
    for (const controller of this.#interrupts) controller.abort(new DOMException(reason, "AbortError"));
    await this.#chain.catch(() => undefined);
  }

  /** Usuwa z historii turę `turn` i późniejsze; `undefined`, gdy tury nie ma albo usunęła ją kompakcja. */
  truncate(turn: number): ConversationCut | undefined {
    const index = this.#turns.find((record) => record.number === turn)?.index;
    return index === null || index === undefined ? undefined : this.cut(index);
  }

  /** Odcina koniec rozmowy od pozycji `index` razem z turami, które się w nim zaczynają. */
  cut(index: number): ConversationCut {
    const kept = this.#turns.filter((record) => record.index === null || record.index < index);
    const turns = this.#turns.filter((record) => !kept.includes(record));
    this.#turns.splice(0, this.#turns.length, ...kept);
    return { index, messages: this.#host.history.splice(index), turns };
  }

  /** Dokłada odcięty koniec rozmowy na końcu historii. */
  graft(cut: ConversationCut): void {
    const shift = this.#host.history.length - cut.index;
    this.#host.history.push(...cut.messages);
    this.#turns.push(...cut.turns.map((record) => ({ ...record, index: record.index === null ? null : record.index + shift })));
  }

  #exclusive<T>(signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    this.#interrupts.add(controller);
    const next = this.#chain
      .catch(() => undefined)
      .then(() => run(AbortSignal.any([signal, controller.signal])))
      .finally(() => void this.#interrupts.delete(controller));
    this.#chain = next;
    return next;
  }

  async #operatorTurn(text: string, events: LoopEvents, signal: AbortSignal): Promise<LoopResult> {
    this.#host.inbox.release();
    const prompt = await this.#host.prompt(text, signal);
    if (prompt.blocked) {
      this.#host.blocked(prompt.reason);
      return NOTHING;
    }
    return this.#run({ origin: "operator", text, content: prompt.content, operator: [text] }, events, signal);
  }

  /** Kontynuacja bez hooka wiadomości; tekst Operatora przechodzi przez hook jak wpisana wiadomość. */
  async #continued(text: string | undefined, events: LoopEvents, signal: AbortSignal): Promise<LoopResult> {
    const content = this.#carried ?? [];
    this.#carried = undefined;
    if (text !== undefined) this.#host.inbox.release();
    const prompt = text === undefined ? undefined : await this.#host.prompt(text, signal);
    if (prompt?.blocked === true) {
      this.#carried = content;
      this.#host.blocked(prompt.reason);
      return NOTHING;
    }
    const added = prompt === undefined ? content : [...content, ...blocks(prompt.content)];
    return this.#run({ origin: "delivery", text: text ?? "", content: added, operator: text === undefined ? [] : [text], continuation: content.length }, events, signal);
  }

  /** Wiadomość Operatora ze skrzynki przechodzi przez hook jak wpisana; same zdarzenia narzędzi jako powiadomienie. */
  async #deliveryTurn(events: LoopEvents, signal: AbortSignal): Promise<LoopResult | undefined> {
    if (this.#carried !== undefined && this.#host.inbox.wakeful) return this.#continued(undefined, events, signal);
    const batch = this.#host.inbox.take();
    if (batch === undefined) return undefined;
    const operator = batch.operator.join("\n\n");
    const prompt = await this.#host.prompt(operator === "" ? batch.notification : operator, signal);
    if (prompt.blocked) {
      this.#host.inbox.restore(batch);
      this.#host.inbox.hold();
      this.#host.blocked(prompt.reason);
      return NOTHING;
    }
    const lead: ContentBlockParam[] = operator === "" || batch.notification === "" ? [] : [{ type: "text", text: batch.notification }];
    const content = lead.length === 0 ? prompt.content : [...lead, ...blocks(prompt.content)];
    return this.#run({ origin: operator === "" ? "delivery" : "operator", text: batch.text, content, operator: batch.operator, batch }, events, signal);
  }

  async #run(start: TurnStart, events: LoopEvents, signal: AbortSignal): Promise<LoopResult> {
    const host = this.#host;
    const record = this.#open(start);
    if (start.continuation !== undefined) this.#extend(blocks(start.content));
    else host.history.push({ role: "user", content: start.content });
    const continuation = start.continuation === undefined ? {} : { continuation: start.continuation };
    host.signals.emit({ type: "turn_start", turn: record.number, at: host.now(), origin: start.origin, text: start.text, ...continuation });
    if (start.batch !== undefined) this.#announce(start.batch);
    else if (start.operator.length > 0) host.signals.emit({ type: "operator_message", turn: record.number, at: host.now(), text: start.text });
    let result: LoopResult = { end: "aborted", turns: 0, last: undefined };
    try {
      result = await host.loop(this.#observed(events), signal);
      const turn = this.#close(start.origin, record, result);
      await host.finished(turn, signal);
      return result;
    } catch (failure) {
      if (record.endedAt === null) this.#close(start.origin, record, result);
      throw failure;
    } finally {
      await host.saved();
    }
  }

  #open(start: TurnStart): TurnRecord {
    this.#runs += 1;
    const last = this.#turns.at(-1);
    if (start.origin === "delivery" && last !== undefined) return last;
    const record: TurnRecord = {
      number: (last?.number ?? 0) + 1,
      message: start.operator.join("\n\n"),
      startedAt: this.#host.now(),
      endedAt: null,
      index: this.#host.history.length,
    };
    this.#turns.push(record);
    return record;
  }

  #extend(content: ContentBlockParam[]): void {
    const last = this.#host.history.at(-1);
    if (last === undefined || last.role !== "user") {
      this.#host.history.push({ role: "user", content });
      return;
    }
    if (content.length > 0) last.content = [...blocks(last.content), ...content];
  }

  #close(origin: TurnOrigin, record: TurnRecord, result: LoopResult): FinishedTurn {
    const host = this.#host;
    record.endedAt = host.now();
    const report = result.end === "completed" && result.last !== undefined ? replyText(result.last) : "";
    const background = host.background();
    const turn: FinishedTurn = { id: "turn-" + String(record.startedAt) + "-" + String(this.#runs), number: record.number, origin, result, report, background, final: result.end === "completed" };
    host.signals.emit({ type: "turn_end", turn: record.number, at: host.now(), origin, end: result.end, report, steps: result.turns, background });
    return turn;
  }

  #announce(batch: DeliveryBatch): void {
    const host = this.#host;
    const turn = this.#turns.at(-1)?.number ?? 0;
    if (batch.notification !== "") host.signals.emit({ type: "delivery", turn, at: host.now(), text: batch.notification, events: batch.items.length - batch.operator.length });
    for (const text of batch.operator) host.signals.emit({ type: "operator_message", turn, at: host.now(), text });
  }

  #observed(events: LoopEvents): LoopEvents {
    const host = this.#host;
    const turn = (): number => this.#turns.at(-1)?.number ?? 0;
    return {
      ...events,
      toolStart: (call) => {
        events.toolStart?.(call);
        host.signals.emit({ type: "tool_call", turn: turn(), at: host.now(), call });
      },
      toolEnd: (call, outcome) => {
        events.toolEnd?.(call, outcome);
        host.signals.emit({ type: "tool_result", turn: turn(), at: host.now(), call, outcome });
      },
      message: (message, requestId) => {
        events.message?.(message, requestId);
        const text = replyText(message);
        if (text !== "") host.signals.emit({ type: "agent_text", turn: turn(), at: host.now(), text, final: message.stop_reason !== "tool_use" });
      },
      compacted: (outcome) => {
        events.compacted?.(outcome);
        reindex(this.#turns, outcome.keptRange);
        host.compacted?.(outcome);
      },
    };
  }

  async #follow(first: LoopResult | undefined, events: LoopEvents, signal: AbortSignal): Promise<LoopResult> {
    let last = first ?? NOTHING;
    let steps = last.turns;
    while (await this.#awaitWake(signal)) {
      const next = await this.#deliveryTurn(events, signal);
      if (next === undefined) continue;
      if (next.turns === 0) break;
      steps += next.turns;
      last = next;
      if (next.end !== "completed") break;
    }
    return { ...last, turns: steps };
  }

  /** Po zakończeniu ostatniego zadania jedno krótkie oczekiwanie odbiera zdarzenie będące jeszcze w drodze. */
  async #awaitWake(signal: AbortSignal): Promise<boolean> {
    const { inbox } = this.#host;
    let grace = false;
    for (;;) {
      if (signal.aborted) return false;
      if (inbox.wakeful) return true;
      if (inbox.held) return false;
      const idle = this.#host.background() === 0;
      if (idle && grace) return false;
      grace = idle;
      await inbox.arrival(signal, idle ? (this.#host.graceMs ?? 50) : (this.#host.pollMs ?? 1000));
    }
  }
}

export { TurnDriver };
export type { ConversationCut, FinishedTurn, PromptContent, SendOptions, TurnHost, TurnRecord, WakePort };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
