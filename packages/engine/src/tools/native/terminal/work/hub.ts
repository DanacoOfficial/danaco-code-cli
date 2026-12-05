// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/work/hub.ts
// Responsibility:   moduł prowadzi rejestr subskrypcji wyjścia zadań w tle oraz doręcza pasujące wiersze wyjścia jako zdarzenia, bez oczekiwania wywołującego.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułów output, records i settings programu zadań w tle oraz z modułu node:fs.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { appendFileSync } from "node:fs";
import { ToolError, cleanOutput, isFinished } from "../../core/index.ts";
import type { Clock, DeliveryEvent, NoticeRequest, WorkRecord } from "../../core/index.ts";
import { readRange, withoutSessionMeta } from "./output.ts";
import { ageMs, fileSize, isControl, scanWorkFiles, shortDuration, stateCode } from "./records.ts";
import type { OutputFile, StreamName, WorkFiles } from "./records.ts";
import type { WorkSettings } from "./settings.ts";

/** To zależności centrali subskrypcji: rejestr zadań, zegar, kanał doręczeń i zapis w katalogu sesji. */
interface HubHost {
  works(): WorkRecord[];
  work(id: string): WorkRecord | undefined;
  directory: string;
  clock: Clock;
  settings: WorkSettings;
  deliver(event: DeliveryEvent): void;
  resultLimit(): number;
  logPath(subscription: string): string;
}

/** To żądanie subskrypcji wyjścia: identyfikator subskrypcji, obserwowane zadanie oraz wzorzec wierszy. */
interface SubscriptionRequest {
  id: string;
  workId: string | null;
  pattern: RegExp | null;
  patternStop: RegExp | null;
  stream: "all" | StreamName;
  maxLines: number;
  minIntervalMs: number;
  silenceMs: number;
  /** Zdarzenie `notice` wywołania, które zarejestrowało subskrypcję; bez niego centrala używa kanału gospodarza. */
  notify?: (notice: NoticeRequest) => void;
}

/** To widok subskrypcji udostępniany wywołującemu: identyfikator, cel i wzorzec w postaci tekstowej. */
interface SubscriptionView {
  id: string;
  target: string;
  pattern: string;
  events: number;
  lines: number;
  ageMs: number;
  logPath: string;
}

interface Subscription {
  request: SubscriptionRequest;
  createdAt: number;
  lastEventAt: number | null;
  lastOutputAt: number;
  silenceReported: boolean;
  offsets: Map<string, number>;
  targets: Set<string>;
  ended: Set<string>;
  pending: string[];
  folded: number;
  events: number;
  lines: number;
  urgent: boolean;
  closing: string;
  logPath: string;
}

const WHOLE_LINES_END = 0x0a;

/**
 * To centrala subskrypcji wyjścia zadań. Rejestracja wraca natychmiast; nowe wiersze i koniec zadania
 * centrala doręcza zdarzeniami `status` z ograniczeniem częstości, liczby wierszy i znaków.
 */
class MonitorHub {
  readonly #host: HubHost;
  readonly #subscriptions = new Map<string, Subscription>();
  #cancelTick: (() => void) | null = null;

  constructor(host: HubHost) {
    this.#host = host;
  }

  get size(): number {
    return this.#subscriptions.size;
  }

  subscribe(request: SubscriptionRequest): SubscriptionView {
    const limit = this.#host.settings.monitorMax;
    if (this.#subscriptions.size >= limit) throw new ToolError("limit_exceeded", "Osiągnięto limit " + limit + " aktywnych subskrypcji.", "Anuluj zbędną: action=cancel.");
    const now = this.#host.clock.now();
    const files = scanWorkFiles(this.#host.directory);
    const targets = this.#records(request, new Set()).filter((record) => !isFinished(record));
    if (targets.length === 0) throw new ToolError("not_running", request.workId === null ? "Brak działających zadań do obserwacji." : "Zadanie " + request.workId + " nie działa; wynik: Work action=output.");
    const offsets = new Map<string, number>();
    for (const record of targets) for (const file of files.outputs.get(record.id) ?? []) offsets.set(file.path, fileSize(file.path));
    const subscription: Subscription = {
      request,
      createdAt: now,
      lastEventAt: null,
      lastOutputAt: now,
      silenceReported: false,
      offsets,
      targets: new Set(targets.map((record) => record.id)),
      ended: new Set(),
      pending: [],
      folded: 0,
      events: 0,
      lines: 0,
      urgent: false,
      closing: "",
      logPath: this.#host.logPath(request.id),
    };
    this.#subscriptions.set(request.id, subscription);
    this.#schedule();
    return this.#view(subscription);
  }

  cancel(id: string): boolean {
    return this.#subscriptions.delete(id);
  }

  cancelAll(): number {
    const count = this.#subscriptions.size;
    this.#subscriptions.clear();
    return count;
  }

  list(): SubscriptionView[] {
    return [...this.#subscriptions.values()].map((subscription) => this.#view(subscription));
  }

  /** Zamyka centralę bez doręczania zdarzeń; używane przy zamknięciu sesji. */
  close(): void {
    this.#subscriptions.clear();
    this.#cancelTick?.();
    this.#cancelTick = null;
  }

  #view(subscription: Subscription): SubscriptionView {
    const { request } = subscription;
    return {
      id: request.id,
      target: request.workId ?? "wszystkie",
      pattern: request.pattern?.source ?? "",
      events: subscription.events,
      lines: subscription.lines,
      ageMs: this.#host.clock.now() - subscription.createdAt,
      logPath: subscription.logPath,
    };
  }

  #schedule(): void {
    if (this.#cancelTick !== null || this.#subscriptions.size === 0) return;
    this.#cancelTick = this.#host.clock.setTimeout(() => this.#tick(), this.#host.settings.monitorPollMs, { unref: true });
  }

  #tick(): void {
    this.#cancelTick = null;
    const files = scanWorkFiles(this.#host.directory);
    for (const subscription of [...this.#subscriptions.values()]) this.#advance(subscription, files);
    this.#schedule();
  }

  /** To zadania objęte subskrypcją: wskazane albo wszystkie działające oraz obserwowane wcześniej. */
  #records(request: SubscriptionRequest, known: ReadonlySet<string>): WorkRecord[] {
    if (request.workId !== null) return [this.#host.work(request.workId)].flatMap((record) => record ?? []);
    return this.#host.works().filter((record) => known.has(record.id) || (record.state === "running" && !isControl(record) && record.id !== request.id));
  }

  #advance(subscription: Subscription, files: WorkFiles): void {
    const { request } = subscription;
    const now = this.#host.clock.now();
    const records = this.#records(request, subscription.targets);
    if (request.workId !== null && records.length === 0) {
      subscription.targets.clear();
      subscription.closing = "zadanie usunięte";
    }
    for (const record of records) {
      if (subscription.ended.has(record.id)) continue;
      subscription.targets.add(record.id);
      const outputs = files.outputs.get(record.id) ?? [];
      for (const file of outputs) this.#collect(subscription, record, file);
      if (!isFinished(record)) continue;
      subscription.targets.delete(record.id);
      subscription.ended.add(record.id);
      this.#push(subscription, "[" + record.id + " " + stateCode(record, outputs, now, this.#host.settings.stallS) + " " + shortDuration(ageMs(record, now)) + "]");
      subscription.urgent = true;
    }
    this.#checkSilence(subscription, now);
    if (subscription.closing === "" && subscription.targets.size === 0) subscription.closing = "zadanie zakończone";
    this.#flush(subscription, now);
  }

  #checkSilence(subscription: Subscription, now: number): void {
    const { silenceMs } = subscription.request;
    if (silenceMs <= 0 || subscription.silenceReported || subscription.targets.size === 0 || now - subscription.lastOutputAt < silenceMs) return;
    subscription.silenceReported = true;
    subscription.urgent = true;
    this.#push(subscription, "[cisza " + shortDuration(now - subscription.lastOutputAt) + ": " + [...subscription.targets].join(", ") + "]");
  }

  /** Czyta nowe pełne wiersze pliku wyjścia i dokłada pasujące do zdarzenia oczekującego. */
  #collect(subscription: Subscription, record: WorkRecord, file: OutputFile): void {
    const { request } = subscription;
    if (request.stream !== "all" && request.stream !== file.stream) return;
    const text = this.#readNew(subscription, file, isFinished(record));
    if (text === "") return;
    subscription.lastOutputAt = this.#host.clock.now();
    subscription.silenceReported = false;
    const prefix = (request.workId === null ? record.id : "") + (file.stream === "stderr" ? "!" : "");
    for (const line of cleanOutput(withoutSessionMeta(text), { repeats: false }).split("\n")) {
      if (line === "" || subscription.closing !== "") continue;
      const stops = request.patternStop?.test(line) === true;
      if (!stops && request.pattern !== null && !request.pattern.test(line)) continue;
      this.#push(subscription, prefix === "" ? line : prefix + " " + line);
      if (!stops) continue;
      subscription.closing = "trafienie pattern_stop";
      subscription.urgent = true;
    }
  }

  #readNew(subscription: Subscription, file: OutputFile, complete: boolean): string {
    const size = fileSize(file.path);
    const cap = this.#host.settings.monitorReadBytes;
    const known = subscription.offsets.get(file.path) ?? 0;
    let offset = known > size ? 0 : known;
    let note = "";
    if (size - offset > cap) {
      note = "…[pominięto " + (size - cap - offset) + " B]\n";
      offset = size - cap;
    }
    const raw = readRange([file], [size], offset, size - offset);
    const kept = complete ? raw : raw.subarray(0, raw.lastIndexOf(WHOLE_LINES_END) + 1);
    subscription.offsets.set(file.path, offset + kept.length);
    return kept.length === 0 ? "" : note + kept.toString("utf8");
  }

  #push(subscription: Subscription, line: string): void {
    subscription.lines += 1;
    subscription.pending.push(line);
    try {
      appendFileSync(subscription.logPath, line + "\n", { mode: 0o600 });
    } catch {
      subscription.logPath = "";
    }
    const overflow = subscription.pending.length - this.#host.settings.monitorLinesMax;
    if (overflow <= 0) return;
    subscription.pending.splice(0, overflow);
    subscription.folded += overflow;
  }

  #flush(subscription: Subscription, now: number): void {
    const closing = subscription.closing !== "";
    const due = subscription.lastEventAt === null || now - subscription.lastEventAt >= subscription.request.minIntervalMs;
    if (!closing && (subscription.pending.length === 0 || !(due || subscription.urgent))) return;
    const text = this.#eventText(subscription);
    subscription.pending = [];
    subscription.folded = 0;
    subscription.urgent = false;
    subscription.lastEventAt = now;
    subscription.events += 1;
    if (closing) this.#subscriptions.delete(subscription.request.id);
    const state = closing ? ("done" as const) : ("running" as const);
    const { notify, id } = subscription.request;
    if (notify === undefined) {
      this.#host.deliver({ type: "status", id, tool: "Monitor", command: "subscribe", at: now, text, state, elapsedMs: now - subscription.createdAt, note: subscription.closing });
      return;
    }
    try {
      notify({ text, topic: "subscription", data: { subscription: id, state, elapsed_ms: now - subscription.createdAt, lines: subscription.lines, note: subscription.closing } });
    } catch {
      this.#subscriptions.delete(id);
    }
  }

  /** To tekst zdarzenia: ostatnie wiersze w granicy liczby i znaków, nadmiar zwinięty do licznika. */
  #eventText(subscription: Subscription): string {
    const { maxLines } = subscription.request;
    const shown = subscription.pending.slice(-maxLines);
    let hidden = subscription.folded + subscription.pending.length - shown.length;
    const closing = subscription.closing === "" ? [] : ["[koniec subskrypcji " + subscription.request.id + ": " + subscription.closing + "; wierszy " + subscription.lines + "]"];
    const reserve = HEAD_CHARS + subscription.logPath.length + closing.join("").length;
    const budget = Math.max(BODY_CHARS_MIN, Math.max(200, this.#host.resultLimit()) - reserve);
    let body = cleanOutput(shown.join("\n")).split("\n");
    let size = body.reduce((sum, line) => sum + line.length + 1, 0);
    while (body.length > 1 && size > budget) {
      size -= (body[0]?.length ?? 0) + 1;
      body = body.slice(1);
      hidden += 1;
    }
    const first = body[0] ?? "";
    if (body.length === 1 && first.length > budget) body = [first.slice(0, budget) + "…"];
    const head = hidden > 0 ? ["(+" + hidden + " wierszy" + (subscription.logPath === "" ? "" : "; pełny zapis: " + subscription.logPath) + ")"] : [];
    return [...head, ...body.filter((line) => line !== ""), ...closing].join("\n");
  }
}

/** To znaki wiersza licznika bez ścieżki pełnego zapisu oraz najmniejsza część limitu wyniku przeznaczona na wiersze. */
const HEAD_CHARS = 50;
const BODY_CHARS_MIN = 60;

export { MonitorHub };
export type { HubHost, SubscriptionRequest, SubscriptionView };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
