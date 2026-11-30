// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: loop (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi pętlę wykonawczą agenta debugowania: wykonuje kolejne kroki
//   modelu do pełnego pokrycia, limitu albo zatrzymania, utrzymuje rozmowę w granicach kontekstu,
//   zlicza kroki i tokeny oraz sprowadza odpowiedzi usługi modelu do postaci sprawdzonej.
// Zależności: typ zegara rdzenia narzędzi natywnych oraz typy modułów `session` i `types`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Clock } from "../../core/index.ts";
import type { DebugSession } from "./session.ts";
import type { DebugMessage, DebugModel, ModelCall, ModelReply, RunLimit, RunState } from "./types.ts";

const CHARS_PER_TOKEN = 4;
const CALLS_PER_STEP = 64;

/** Postęp pętli wykonawczej: liczba kroków, liczba tokenów, znacznik szacowania tokenów i czas pracy. */
interface LoopProgress {
  steps: number;
  tokens: number;
  tokensEstimated: boolean;
  elapsedMs: number;
}

/** Wynik pętli wykonawczej: postęp uzupełniony o stan końcowy przebiegu i jego przyczynę. */
interface LoopOutcome extends LoopProgress {
  state: RunState;
  reason: string;
}

/** Opcje pętli wykonawczej: identyfikator przebiegu, model, cel, limit, zegar, sygnał zatrzymania oraz wywołania zwrotne postępu. */
interface LoopOptions {
  run: string;
  model: string | null;
  goal: string;
  limit: RunLimit;
  clock: Clock;
  signal: AbortSignal;
  contextChars: number;
  stallNotice: number;
  onMessage(message: DebugMessage): void;
  onStep(progress: LoopProgress): void;
  onStall(rejections: number): void;
}

function messageChars(message: DebugMessage): number {
  return message.text.length + (message.role === "assistant" ? JSON.stringify(message.calls).length : 0);
}

function totalChars(messages: readonly DebugMessage[]): number {
  return messages.reduce((sum, message) => sum + messageChars(message), 0);
}

/**
 * Usuwa najstarsze kroki rozmowy przekraczające limit, pozostawiając wprowadzenie, streszczenie
 * stanu oraz najnowsze kroki.
 *
 * @param messages Lista komunikatów rozmowy modyfikowana w miejscu.
 * @param budget Najwyższa dopuszczalna liczba znaków rozmowy.
 * @param summary Funkcja składająca streszczenie stanu wstawiane w miejsce usuniętych kroków.
 * @returns Wartość prawda, gdy kroki zostały usunięte; w przeciwnym razie wartość fałsz.
 */
function trimMessages(messages: DebugMessage[], budget: number, summary: () => string): boolean {
  const excess = totalChars(messages) - budget;
  if (excess <= 0) return false;
  let cut = 1;
  let removed = 0;
  for (let index = 1; index < messages.length; index += 1) {
    const message = messages[index];
    if (message === undefined) break;
    if (index > 1 && message.role === "assistant") {
      cut = index;
      if (removed >= excess) break;
    }
    removed += messageChars(message);
  }
  if (cut <= 1) return false;
  messages.splice(1, cut - 1, { role: "user", text: summary() });
  return true;
}

function normalizeCall(raw: unknown, index: number): ModelCall {
  const item = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return { id: typeof item["id"] === "string" ? item["id"] : "call-" + index, name: typeof item["name"] === "string" ? item["name"] : "", input: item["input"] };
}

/**
 * Sprowadza odpowiedź usługi modelu do postaci sprawdzonej, pomijając pola błędnego typu.
 *
 * @param raw Surowa odpowiedź usługi modelu.
 * @returns Sprawdzona odpowiedź modelu z tekstem, wywołaniami i opcjonalnymi liczbami tokenów.
 */
function normalizeReply(raw: unknown): ModelReply {
  const item = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const calls = Array.isArray(item["calls"]) ? item["calls"].slice(0, CALLS_PER_STEP).map(normalizeCall) : [];
  const reply: ModelReply = { text: typeof item["text"] === "string" ? item["text"] : "", calls };
  if (typeof item["inputTokens"] === "number" && item["inputTokens"] >= 0) reply.inputTokens = item["inputTokens"];
  if (typeof item["outputTokens"] === "number" && item["outputTokens"] >= 0) reply.outputTokens = item["outputTokens"];
  return reply;
}

/** Oddaje sterowanie pętli zdarzeń, aby zatrzymanie dotarło także przy odpowiedziach modelu bez operacji wejścia. */
function yieldControl(): Promise<void> {
  return new Promise((done) => setImmediate(done));
}

type Cause = "stop" | "time" | null;

/**
 * Prowadzi pętlę wykonawczą agenta debugowania, wykonując kolejne kroki modelu do pełnego pokrycia,
 * limitu albo zatrzymania.
 */
class DebugLoop {
  private readonly messages: DebugMessage[] = [];
  private readonly control = new AbortController();
  private cause: Cause = null;
  private steps = 0;
  private tokens = 0;
  private tokensEstimated = false;
  private stalled = 0;
  private lastRead = -1;
  private readonly startedAt: number;

  constructor(
    private readonly session: DebugSession,
    private readonly model: DebugModel,
    private readonly options: LoopOptions,
  ) {
    this.startedAt = options.clock.monotonicNow();
  }

  private progress(): LoopProgress {
    return { steps: this.steps, tokens: this.tokens, tokensEstimated: this.tokensEstimated, elapsedMs: Math.round(this.options.clock.monotonicNow() - this.startedAt) };
  }

  private push(message: DebugMessage): void {
    this.messages.push(message);
    this.options.onMessage(message);
  }

  private abort(cause: Cause): void {
    this.cause ??= cause;
    this.control.abort();
  }

  private count(reply: ModelReply): void {
    if (reply.inputTokens !== undefined || reply.outputTokens !== undefined) {
      this.tokens += (reply.inputTokens ?? 0) + (reply.outputTokens ?? 0);
      return;
    }
    this.tokensEstimated = true;
    this.tokens += Math.ceil((totalChars(this.messages) + reply.text.length + JSON.stringify(reply.calls).length) / CHARS_PER_TOKEN);
  }

  /** Próba zakończenia tury: zgoda wyłącznie od blokady; odmowa wraca do agenta jako nakaz kontynuacji. */
  private attemptEnd(reply: ModelReply): boolean {
    const verdict = this.session.endTurn(reply.text);
    this.push({ role: "assistant", text: reply.text, calls: [] });
    if (verdict.allowed) return true;
    this.push({ role: "user", text: verdict.text });
    const read = this.session.totals().linesRead;
    this.stalled = read === this.lastRead ? this.stalled + 1 : 1;
    this.lastRead = read;
    if (this.stalled % this.options.stallNotice === 0) this.options.onStall(this.stalled);
    return false;
  }

  private async runCalls(reply: ModelReply): Promise<void> {
    this.session.note(reply.text);
    this.push({ role: "assistant", text: reply.text, calls: reply.calls });
    for (const call of reply.calls) {
      const result = this.control.signal.aborted ? { text: "ERR stopped: Praca została zatrzymana.", isError: true } : await this.session.call(call.name, call.input);
      this.push({ role: "tool", callId: call.id, name: call.name, text: result.text, isError: result.isError });
    }
  }

  private limitReached(): string | null {
    if (this.cause === "time") return "limit czasu " + this.options.limit.seconds + " s";
    if (this.options.limit.tokens > 0 && this.tokens >= this.options.limit.tokens) return "limit tokenów " + this.options.limit.tokens;
    return null;
  }

  private finish(state: RunState, reason: string): LoopOutcome {
    return { ...this.progress(), state, reason };
  }

  private interrupted(): LoopOutcome | null {
    if (this.cause === "stop") return this.finish("stopped", "zatrzymano");
    const limit = this.limitReached();
    return limit === null ? null : this.finish("unfinished", limit);
  }

  private async step(aborted: Promise<null>): Promise<LoopOutcome | null> {
    const request = { run: this.options.run, model: this.options.model, messages: this.messages, tools: this.session.tools(), signal: this.control.signal };
    const reply = await Promise.race([this.model.step(request).then(normalizeReply), aborted]);
    if (reply === null) return this.interrupted() ?? this.finish("stopped", "zatrzymano");
    this.steps += 1;
    this.count(reply);
    if (reply.calls.length === 0 && this.attemptEnd(reply)) return this.finish("complete", "pełne pokrycie");
    if (reply.calls.length > 0) await this.runCalls(reply);
    trimMessages(this.messages, this.options.contextChars, () => this.session.summary());
    this.options.onStep(this.progress());
    await yieldControl();
    return null;
  }

  /**
   * Wykonuje pętlę wykonawczą do stanu końcowego przebiegu.
   *
   * @returns Wynik pętli ze stanem końcowym przebiegu i jego przyczyną.
   */
  async run(): Promise<LoopOutcome> {
    const { signal, limit, clock } = this.options;
    const aborted = new Promise<null>((resolve) => this.control.signal.addEventListener("abort", () => resolve(null), { once: true }));
    const onStop = (): void => this.abort("stop");
    signal.addEventListener("abort", onStop, { once: true });
    if (signal.aborted) onStop();
    const cancelTimer = limit.seconds > 0 ? clock.setTimeout(() => this.abort("time"), limit.seconds * 1000) : (): void => undefined;
    this.push({ role: "user", text: this.session.briefing(this.options.goal) });
    try {
      for (;;) {
        const outcome = this.interrupted() ?? (await this.step(aborted));
        if (outcome !== null) return outcome;
      }
    } catch (error) {
      return this.interrupted() ?? this.finish("failed", "błąd usługi modelu: " + (error instanceof Error ? error.message : String(error)).slice(0, 300));
    } finally {
      cancelTimer();
      signal.removeEventListener("abort", onStop);
    }
  }
}

export { DebugLoop, trimMessages, normalizeReply };
export type { LoopOptions, LoopOutcome, LoopProgress };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
