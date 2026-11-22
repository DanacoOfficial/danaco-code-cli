// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: transport pośredniczący konektorów dostępnych przez bramę.
// Odpowiedzialność: moduł udostępnia transport pośredniczący konektorów dostępnych przez bramę wraz z
// maszyną stanu połączenia emitującą zdarzenia uwierzytelnienia, ponownego połączenia oraz przełączenia
// adresu. Transport pośredniczący opakowuje dostarczony transport sieciowy wskazujący adres serwera
// pośredniczącego i prowadzi stan połączenia niezależnie od adresu docelowego.
// Zależności: moduł korzysta z funkcji err i ok oraz typu Result modułu shared oraz z typów transportu,
// konfiguracji transportu i jego zdarzeń.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type {
  McpTransport,
  NetworkTransportSpec,
  ProxyTransportSpec,
  TransportClosed,
  TransportDeps,
  TransportError,
  TransportHandlers,
  TransportKind,
} from "./transport-types.ts";

/** Domyślna liczba kolejnych prób ponownego połączenia proxy; nadpisywana opcją `maxReconnects`. */
const DEFAULT_PROXY_MAX_RECONNECTS = 1;

/** Domyślny rodzaj transportu wewnętrznego używanego do adresu proxy. */
const DEFAULT_PROXY_INNER_KIND: NetworkTransportSpec["kind"] = "streamable-http";

/** Stan połączenia pośredniczącego: bezczynny, uwierzytelnianie, łączenie, gotowy, ponowne łączenie, niepowodzenie albo zamknięty. */
type ProxyConnectionState =
  | "idle"
  | "authenticating"
  | "connecting"
  | "ready"
  | "reconnecting"
  | "failed"
  | "closed";

/** Zdarzenie połączenia pośredniczącego opisujące przejście stanu: uwierzytelnienie, łączenie, gotowość, ponowne łączenie, przełączenie adresu, niepowodzenie albo zamknięcie. */
type ProxyEvent =
  | { kind: "auth-start" }
  | { kind: "auth-end"; ok: boolean }
  | { kind: "connecting" }
  | { kind: "ready" }
  | { kind: "reconnect"; attempt: number; detail?: string }
  | { kind: "switch"; from: string; to: string }
  | { kind: "failed"; message: string }
  | { kind: "closed"; reason: string };

/** Odbiorca zdarzeń połączenia pośredniczącego. */
type ProxyEventSink = (event: ProxyEvent) => void;

/** Buduje transport wewnętrzny wskazujący adres proxy; wpina go integrator (transport sieciowy). */
type InnerTransportFactory = (spec: NetworkTransportSpec, deps: TransportDeps) => Result<McpTransport, TransportError>;

/**
 * Opcje transportu pośredniczącego: funkcja budowy transportu wewnętrznego, opcjonalny odbiorca zdarzeń,
 * opcjonalny rodzaj transportu wewnętrznego oraz opcjonalny limit prób ponownego połączenia.
 */
interface ProxyTransportOptions {
  inner: InnerTransportFactory;
  sink?: ProxyEventSink;
  innerKind?: NetworkTransportSpec["kind"];
  maxReconnects?: number;
}

/** Kanał pośredniczący: transport pośredniczący oraz skojarzone z nim połączenie sterujące. */
interface ProxyChannel {
  transport: McpTransport;
  connection: ProxyConnection;
}

const PROXY_TRANSITIONS: Record<ProxyConnectionState, ProxyConnectionState[]> = {
  idle: ["authenticating", "connecting", "closed"],
  authenticating: ["connecting", "failed", "closed"],
  connecting: ["ready", "reconnecting", "failed", "closed"],
  ready: ["reconnecting", "failed", "closed"],
  reconnecting: ["authenticating", "connecting", "ready", "failed", "closed"],
  failed: ["authenticating", "connecting", "reconnecting", "closed"],
  closed: [],
};

function configError(message: string): TransportError {
  return { code: "config", message };
}

/** Maszyna stanu połączenia proxy: zmiany stanu sprawdzane tablicą przejść, każde przejście emituje zdarzenie. */
class ProxyConnection {
  #state: ProxyConnectionState = "idle";
  #url: string;
  #attempts = 0;
  readonly #sink: ProxyEventSink;

  constructor(url: string, sink: ProxyEventSink) {
    this.#url = url;
    this.#sink = sink;
  }

  /** Zwraca bieżący stan połączenia. */
  get state(): ProxyConnectionState {
    return this.#state;
  }

  /** Zwraca bieżący adres połączenia. */
  get url(): string {
    return this.#url;
  }

  /** Zwraca liczbę dotychczasowych prób ponownego połączenia. */
  get reconnectAttempts(): number {
    return this.#attempts;
  }

  #transition(to: ProxyConnectionState): boolean {
    if (!PROXY_TRANSITIONS[this.#state].includes(to)) return false;
    this.#state = to;
    return true;
  }

  /**
   * Rozpoczyna uwierzytelnianie, przechodząc w stan uwierzytelniania i emitując zdarzenie rozpoczęcia.
   *
   * @returns Wartość prawdziwa, gdy przejście stanu było dozwolone; w przeciwnym razie wartość fałszywa.
   */
  beginAuth(): boolean {
    if (!this.#transition("authenticating")) return false;
    this.#sink({ kind: "auth-start" });
    return true;
  }

  /**
   * Kończy uwierzytelnianie, przechodząc w stan łączenia przy powodzeniu albo w stan niepowodzenia przy
   * niepowodzeniu, oraz emitując zdarzenie zakończenia.
   *
   * @param authOk Znacznik powodzenia uwierzytelnienia.
   * @returns Wartość prawdziwa, gdy przejście stanu było dozwolone; w przeciwnym razie wartość fałszywa.
   */
  completeAuth(authOk: boolean): boolean {
    if (!this.#transition(authOk ? "connecting" : "failed")) return false;
    this.#sink({ kind: "auth-end", ok: authOk });
    return true;
  }

  /**
   * Oznacza rozpoczęcie łączenia, przechodząc w stan łączenia i emitując odpowiednie zdarzenie.
   *
   * @returns Wartość prawdziwa, gdy przejście stanu było dozwolone; w przeciwnym razie wartość fałszywa.
   */
  markConnecting(): boolean {
    if (!this.#transition("connecting")) return false;
    this.#sink({ kind: "connecting" });
    return true;
  }

  /**
   * Oznacza gotowość połączenia, przechodząc w stan gotowości, zerując licznik prób ponownego połączenia
   * i emitując odpowiednie zdarzenie.
   *
   * @returns Wartość prawdziwa, gdy przejście stanu było dozwolone; w przeciwnym razie wartość fałszywa.
   */
  markReady(): boolean {
    if (!this.#transition("ready")) return false;
    this.#attempts = 0;
    this.#sink({ kind: "ready" });
    return true;
  }

  /**
   * Rozpoczyna ponowne łączenie, przechodząc w stan ponownego łączenia, zwiększając licznik prób i
   * emitując zdarzenie z numerem próby oraz opcjonalnym szczegółem.
   *
   * @param detail Opcjonalny szczegół przyczyny ponownego łączenia.
   * @returns Wartość prawdziwa, gdy przejście stanu było dozwolone; w przeciwnym razie wartość fałszywa.
   */
  reconnect(detail?: string): boolean {
    if (!this.#transition("reconnecting")) return false;
    this.#attempts += 1;
    this.#sink(detail === undefined ? { kind: "reconnect", attempt: this.#attempts } : { kind: "reconnect", attempt: this.#attempts, detail });
    return true;
  }

  /**
   * Przełącza adres połączenia na podany adres i emituje zdarzenie przełączenia; połączenie zamknięte nie
   * jest przełączane.
   *
   * @param url Nowy adres połączenia.
   * @returns Wartość prawdziwa, gdy przełączenie było dozwolone; w przeciwnym razie wartość fałszywa.
   */
  switchTo(url: string): boolean {
    if (this.#state === "closed") return false;
    const from = this.#url;
    this.#url = url;
    this.#sink({ kind: "switch", from, to: url });
    return true;
  }

  /**
   * Przechodzi w stan niepowodzenia i emituje zdarzenie niepowodzenia z podanym komunikatem.
   *
   * @param message Komunikat opisujący przyczynę niepowodzenia.
   * @returns Wartość prawdziwa, gdy przejście stanu było dozwolone; w przeciwnym razie wartość fałszywa.
   */
  fail(message: string): boolean {
    if (!this.#transition("failed")) return false;
    this.#sink({ kind: "failed", message });
    return true;
  }

  /**
   * Zamyka połączenie, przechodząc w stan zamknięty i emitując zdarzenie zamknięcia; połączenie już
   * zamknięte pozostaje bez zmiany.
   *
   * @param reason Przyczyna zamknięcia połączenia.
   */
  close(reason: string): void {
    if (this.#state === "closed") return;
    this.#state = "closed";
    this.#sink({ kind: "closed", reason });
  }
}

class ProxyTransport implements McpTransport {
  readonly kind: TransportKind = "proxy";
  readonly connection: ProxyConnection;
  readonly #spec: ProxyTransportSpec;
  readonly #deps: TransportDeps;
  readonly #factory: InnerTransportFactory;
  readonly #innerKind: NetworkTransportSpec["kind"];
  readonly #maxReconnects: number;
  #inner: McpTransport | undefined;
  #handlers: TransportHandlers | undefined;
  #reconnectsUsed = 0;
  #opened = false;
  #closed = false;

  constructor(spec: ProxyTransportSpec, deps: TransportDeps, options: ProxyTransportOptions) {
    this.#spec = spec;
    this.#deps = deps;
    this.#factory = options.inner;
    this.#innerKind = options.innerKind ?? DEFAULT_PROXY_INNER_KIND;
    this.#maxReconnects = options.maxReconnects ?? DEFAULT_PROXY_MAX_RECONNECTS;
    this.connection = new ProxyConnection(spec.url, options.sink ?? (() => {}));
  }

  #networkSpec(): NetworkTransportSpec {
    const base = { kind: this.#innerKind, url: this.connection.url };
    return this.#spec.displayName === undefined ? base : { ...base, displayName: this.#spec.displayName };
  }

  async #startInner(): Promise<Result<void, TransportError>> {
    const built = this.#factory(this.#networkSpec(), this.#deps);
    if (!built.ok) return built;
    this.#inner = built.value;
    return this.#inner.open({
      message: (message) => this.#handlers?.message(message),
      closed: (event) => this.#onInnerClosed(event),
    });
  }

  async open(handlers: TransportHandlers): Promise<Result<void, TransportError>> {
    if (this.#closed) return err({ code: "closed", message: "proxy transport is closed" });
    if (this.#opened) return err(configError("proxy transport is already open"));
    this.#handlers = handlers;
    this.connection.markConnecting();
    const started = await this.#startInner();
    if (!started.ok) {
      this.connection.fail(started.error.message);
      return started;
    }
    this.#opened = true;
    this.#reconnectsUsed = 0;
    this.connection.markReady();
    return ok(undefined);
  }

  #onInnerClosed(event: TransportClosed): void {
    if (this.#closed) return;
    if (this.#reconnectsUsed < this.#maxReconnects) {
      this.#reconnectsUsed += 1;
      this.connection.reconnect(event.reason);
      void this.#reopen(event);
      return;
    }
    this.connection.fail(`proxy connection dropped: ${event.reason}`);
    this.#handlers?.closed(event);
  }

  async #reopen(event: TransportClosed): Promise<void> {
    const started = await this.#startInner();
    if (started.ok) {
      this.#reconnectsUsed = 0;
      this.connection.markReady();
      return;
    }
    this.connection.fail(started.error.message);
    this.#handlers?.closed(event);
  }

  async send(message: Parameters<McpTransport["send"]>[0]): Promise<Result<void, TransportError>> {
    if (this.#closed) return err({ code: "closed", message: "proxy transport is closed" });
    if (!this.#opened || this.#inner === undefined) return err(configError("proxy transport sends before open"));
    return this.#inner.send(message);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#inner?.close();
    this.connection.close("client closed the proxy transport");
    this.#handlers?.closed({ reason: "client closed the proxy transport" });
  }

  get closed(): boolean {
    return this.#closed;
  }

  diagnostics(): string {
    return `proxy transport url=${this.connection.url} state=${this.connection.state} reconnects=${this.#reconnectsUsed} closed=${this.#closed}`;
  }
}

/** Sprawdza skonfigurowany adres proxy; pusty albo brakujący adres to błąd konfiguracji. */
function resolveProxyUrl(configured: string | undefined): Result<string, TransportError> {
  if (configured === undefined || configured.trim() === "") return err(configError("proxy url is not configured"));
  return ok(configured.trim());
}

/** Buduje transport proxy wraz z połączeniem sterującym zdarzeniami uwierzytelnienia i przełączenia. */
function createProxyChannel(spec: ProxyTransportSpec, deps: TransportDeps, options: ProxyTransportOptions): Result<ProxyChannel, TransportError> {
  if (spec.kind !== "proxy") return err(configError("transport spec is not a proxy spec"));
  const url = resolveProxyUrl(spec.url);
  if (!url.ok) return url;
  const transport = new ProxyTransport(spec, deps, options);
  return ok({ transport, connection: transport.connection });
}

/** Buduje sam transport proxy; stan połączenia jest wtedy wewnętrzny. */
function createProxyTransport(spec: ProxyTransportSpec, deps: TransportDeps, options: ProxyTransportOptions): Result<McpTransport, TransportError> {
  const channel = createProxyChannel(spec, deps, options);
  return channel.ok ? ok(channel.value.transport) : channel;
}

export { createProxyTransport, createProxyChannel, resolveProxyUrl, ProxyConnection, DEFAULT_PROXY_MAX_RECONNECTS, DEFAULT_PROXY_INNER_KIND };
export type { ProxyConnectionState, ProxyEvent, ProxyEventSink, InnerTransportFactory, ProxyTransportOptions, ProxyChannel };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
