// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/session-trace (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł buduje ślad sesji Code CLI w postaci drzewa spanów powiązanych
//   identyfikatorami. Korzeń stanowi span sesji, jego potomkami są spany tur, a potomkami tur spany
//   wywołań narzędzi, uruchomień agentów oraz żądań do modelu. Wszystkie spany jednej sesji dzielą
//   identyfikator śladu, a identyfikator korelacji zdarzeń sesji jest dołączany do spanów jako
//   atrybut. Dzięki temu rekordy dziennika, metryki i spany dają się powiązać z jedną sesją i turą.
//   Przy wyłączonym śledzeniu lub śladzie niewylosowanym do próbkowania wszystkie operacje są
//   pomijane bez żadnej pracy.
// Zależności: tracer telemetrii, typy spanów i atrybutów, typ koperty zdarzenia z warstwy core.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvelopedEvent } from "../core/event.ts";
import type { Attributes } from "./log.ts";
import type { Span, SpanContext, SpanEvent } from "./trace.ts";
import type { Tracer } from "./tracer.ts";

/**
 * Pomiar wykonania narzędzia przekazywany do śladu sesji. Pole `tool` zawiera nazwę narzędzia,
 * opcjonalne pola `queuedMs`, `runMs` i `totalMs` odpowiednio czas oczekiwania, wykonania i czas
 * łączny, a opcjonalne pole `error` sygnalizuje zakończenie błędem.
 */
interface TraceToolSample {
  readonly tool: string;
  readonly queuedMs?: number;
  readonly runMs?: number;
  readonly totalMs?: number;
  readonly error?: boolean;
}

/**
 * Pomiar żądania do modelu przekazywany do śladu sesji. Pola opisują metodę, ścieżkę adresu bez
 * parametrów zapytania, hosta, kod odpowiedzi (nieobecny przy błędzie połączenia), czas trwania w
 * milisekundach, numer próby oraz wynik próby.
 */
interface TraceHttpSample {
  readonly method: string;
  readonly host: string;
  readonly path: string;
  readonly status?: number;
  readonly durationMs: number;
  readonly attempt: number;
  readonly outcome: "ok" | "http_error" | "network_error" | "timeout";
}

/** Para identyfikatorów wiążąca rekord dziennika ze śladem i spanem. */
interface TraceRef {
  readonly traceId: string;
  readonly spanId: string;
}

/**
 * Opcje konstrukcji śladu sesji.
 *
 * Pole `tracer` dostarcza generator kontekstów i kolejkę eksportu. Pole `now` wstrzykuje źródło
 * czasu. Pole `agentTools` wskazuje nazwy narzędzi uruchamiających agentów, których wywołania są
 * opisywane jako spany agentów. Pole `maxTurnEvents` ogranicza liczbę zdarzeń dołączanych do spanu
 * jednej tury.
 */
interface SessionTraceOptions {
  readonly tracer: Tracer;
  readonly now?: () => number;
  readonly agentTools?: readonly string[];
  readonly maxTurnEvents?: number;
}

/** Domyślne nazwy narzędzi uruchamiających agentów. */
const DEFAULT_AGENT_TOOLS: readonly string[] = ["Agent"];

/** Domyślna największa liczba zdarzeń dołączanych do spanu jednej tury. */
const DEFAULT_MAX_TURN_EVENTS = 64;

/** Rozpoznaje typy zdarzeń opisujące pracę agentów podrzędnych. */
const AGENT_EVENT = /^(agent|sub|team)[._-]/i;

/** Otwarty span tury oczekujący na domknięcie. */
interface OpenTurn {
  readonly context: SpanContext;
  readonly events: SpanEvent[];
  readonly startUnixMs: number;
}

/**
 * Ślad sesji budujący drzewo spanów sesji, tur, wywołań narzędzi, agentów i żądań do modelu.
 */
class SessionTrace {
  readonly #tracer: Tracer;
  readonly #now: () => number;
  readonly #agentTools: ReadonlySet<string>;
  readonly #maxTurnEvents: number;
  #root: SpanContext | undefined;
  #rootStart = 0;
  #rootAttributes: Attributes = {};
  #turn: OpenTurn | undefined;
  #correlationId: string | undefined;
  #requestId: string | undefined;

  /**
   * Tworzy ślad sesji na podstawie opcji.
   *
   * @param options Opcje konfiguracji śladu.
   */
  constructor(options: SessionTraceOptions) {
    this.#tracer = options.tracer;
    this.#now = options.now ?? Date.now;
    this.#agentTools = new Set(options.agentTools ?? DEFAULT_AGENT_TOOLS);
    this.#maxTurnEvents = options.maxTurnEvents ?? DEFAULT_MAX_TURN_EVENTS;
  }

  /** Wartość prawdziwa, gdy ślad sesji został rozpoczęty i wylosowany do eksportu. */
  get active(): boolean {
    return this.#root !== undefined;
  }

  /**
   * Rozpoczyna ślad sesji: rozstrzyga próbkowanie dla całej sesji i otwiera span sesji. Ponowne
   * wywołanie przy rozpoczętym śladzie nie ma skutku.
   *
   * @param attributes Atrybuty spanu sesji.
   */
  begin(attributes: Attributes = {}): void {
    if (this.#root !== undefined || !this.#tracer.sampled()) return;
    this.#root = this.#tracer.newContext();
    this.#rootStart = this.#now();
    this.#rootAttributes = attributes;
  }

  /**
   * Zwraca identyfikatory najgłębszego aktywnego spanu: otwartej tury, a w jej braku sesji.
   *
   * @returns Identyfikatory śladu i spanu albo wartość nieokreśloną, gdy ślad nie jest aktywny.
   */
  current(): TraceRef | undefined {
    const context = this.#turn?.context ?? this.#root;
    return context === undefined ? undefined : { traceId: context.traceId, spanId: context.spanId };
  }

  /**
   * Przyjmuje zdarzenie sesji: zapamiętuje identyfikator sesji i identyfikatory korelacji oraz
   * dołącza zdarzenia agentów do spanu bieżącej tury.
   *
   * @param event Koperta zdarzenia sesji.
   */
  event(event: EnvelopedEvent): void {
    if (this.#root === undefined) return;
    if (this.#rootAttributes["session.id"] === undefined) this.#rootAttributes = { ...this.#rootAttributes, "session.id": event.sessionId };
    if (event.correlationId !== undefined) this.#correlationId = event.correlationId;
    if (event.requestId !== undefined) this.#requestId = event.requestId;
    if (event.actor === "agent" || AGENT_EVENT.test(event.type)) {
      const turn = this.#ensureTurn();
      if (turn.events.length < this.#maxTurnEvents) {
        turn.events.push({ name: event.type, timeUnixMs: event.wallTs, attributes: { "event.seq": event.seq, ...(event.actor !== undefined ? { "event.actor": event.actor } : {}) } });
      }
    }
  }

  /**
   * Rejestruje wywołanie narzędzia jako span potomny bieżącej tury. Wywołanie narzędzia
   * uruchamiającego agenta jest opisywane jako span agenta.
   *
   * @param sample Pomiar wykonania narzędzia.
   */
  tool(sample: TraceToolSample): void {
    if (this.#root === undefined) return;
    const turn = this.#ensureTurn();
    const end = this.#now();
    const duration = sample.totalMs ?? sample.runMs ?? 0;
    const isAgent = this.#agentTools.has(sample.tool);
    const attributes: Record<string, string | number | boolean> = {
      "tool.name": sample.tool,
      "tool.error": sample.error === true,
      ...this.#correlation(),
    };
    if (sample.queuedMs !== undefined) attributes["tool.queued_ms"] = sample.queuedMs;
    if (sample.runMs !== undefined) attributes["tool.run_ms"] = sample.runMs;
    if (sample.totalMs !== undefined) attributes["tool.total_ms"] = sample.totalMs;
    if (isAgent) attributes["agent.invocation"] = true;
    this.#tracer.record(
      this.#span({
        name: isAgent ? `agent ${sample.tool}` : `tool ${sample.tool}`,
        kind: "internal",
        parent: turn.context,
        startUnixMs: end - duration,
        endUnixMs: end,
        attributes,
        ...(sample.error === true ? { error: `Wykonanie narzędzia ${sample.tool} zakończyło się błędem.` } : {}),
      }),
    );
  }

  /**
   * Rejestruje żądanie do modelu jako span kliencki potomny bieżącej tury, którą w razie potrzeby
   * rozpoczyna. Opis zawiera wyłącznie metodę, hosta, ścieżkę bez parametrów zapytania, kod
   * odpowiedzi i numer próby.
   *
   * @param sample Pomiar żądania do modelu.
   */
  http(sample: TraceHttpSample): void {
    if (this.#root === undefined) return;
    const parent = this.#ensureTurn().context;
    const end = this.#now();
    const attributes: Record<string, string | number | boolean> = {
      "http.request.method": sample.method.toUpperCase(),
      "server.address": sample.host,
      "url.path": sample.path,
      "http.attempt": sample.attempt,
      "http.outcome": sample.outcome,
      ...this.#correlation(),
    };
    if (sample.status !== undefined) attributes["http.response.status_code"] = sample.status;
    this.#tracer.record(
      this.#span({
        name: `http ${sample.method.toUpperCase()}`,
        kind: "client",
        parent,
        startUnixMs: end - sample.durationMs,
        endUnixMs: end,
        attributes,
        ...(sample.outcome !== "ok" ? { error: `Żądanie zakończyło się wynikiem ${sample.outcome}.` } : {}),
      }),
    );
  }

  /**
   * Domyka bieżącą turę: rejestruje jej span z czasem trwania zmierzonym przez wywołującego i
   * rozpoczyna kolejną turę dopiero przy następnej aktywności.
   *
   * @param durationMs Czas trwania tury w milisekundach.
   * @param failed Wartość prawdziwa, gdy tura zakończyła się błędem.
   */
  endTurn(durationMs: number, failed = false): void {
    if (this.#root === undefined) return;
    const turn = this.#ensureTurn();
    const end = this.#now();
    this.#turn = undefined;
    this.#tracer.record(
      this.#span({
        name: "turn",
        kind: "internal",
        parent: this.#root,
        context: turn.context,
        startUnixMs: end - durationMs,
        endUnixMs: end,
        attributes: { "turn.duration_ms": durationMs, ...this.#correlation() },
        events: turn.events,
        ...(failed ? { error: "Tura zakończyła się błędem." } : {}),
      }),
    );
  }

  /**
   * Zamyka ślad sesji: domyka otwartą turę, o ile zawiera jakąkolwiek aktywność, i rejestruje span
   * sesji. Ponowne wywołanie nie ma skutku.
   */
  end(): void {
    const root = this.#root;
    if (root === undefined) return;
    if (this.#turn !== undefined) this.endTurn(Math.max(this.#now() - this.#turn.startUnixMs, 0));
    this.#root = undefined;
    this.#tracer.record(
      this.#span({
        name: "session",
        kind: "internal",
        context: root,
        startUnixMs: this.#rootStart,
        endUnixMs: this.#now(),
        attributes: this.#rootAttributes,
      }),
    );
  }

  /**
   * Zwraca otwartą turę, tworząc ją przy pierwszej aktywności po domknięciu poprzedniej.
   *
   * @returns Otwarta tura bieżącej sesji.
   */
  #ensureTurn(): OpenTurn {
    if (this.#turn === undefined) {
      const root = this.#root as SpanContext;
      this.#turn = { context: this.#tracer.newContext(root.traceId), events: [], startUnixMs: this.#now() };
    }
    return this.#turn;
  }

  /**
   * Zwraca atrybuty korelacji ostatnio zaobserwowanych zdarzeń sesji.
   *
   * @returns Atrybuty z identyfikatorem korelacji i identyfikatorem żądania, o ile były obserwowane.
   */
  #correlation(): Record<string, string> {
    return {
      ...(this.#correlationId !== undefined ? { "correlation.id": this.#correlationId } : {}),
      ...(this.#requestId !== undefined ? { "request.id": this.#requestId } : {}),
    };
  }

  /**
   * Składa zakończony span potomny wskazanego rodzica. Kontekst spanu jest nowy, o ile nie podano
   * go jawnie.
   *
   * @param input Dane spanu: nazwa, rodzaj, rodzic, znaczniki czasu, atrybuty i opcjonalny opis błędu.
   * @returns Gotowy span do zarejestrowania.
   */
  #span(input: {
    readonly name: string;
    readonly kind: Span["kind"];
    readonly parent?: SpanContext;
    readonly context?: SpanContext;
    readonly startUnixMs: number;
    readonly endUnixMs: number;
    readonly attributes: Attributes;
    readonly events?: readonly SpanEvent[];
    readonly error?: string;
  }): Span {
    const traceId = (input.parent ?? input.context ?? (this.#root as SpanContext)).traceId;
    return {
      name: input.name,
      kind: input.kind,
      context: input.context ?? this.#tracer.newContext(traceId),
      ...(input.parent !== undefined ? { parentSpanId: input.parent.spanId } : {}),
      startUnixMs: input.startUnixMs,
      endUnixMs: input.endUnixMs,
      attributes: input.attributes,
      events: input.events ?? [],
      status: input.error !== undefined ? { code: "error", message: input.error } : { code: "ok" },
    };
  }
}

export { SessionTrace, DEFAULT_AGENT_TOOLS };
export type { SessionTraceOptions, TraceToolSample, TraceHttpSample, TraceRef };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
