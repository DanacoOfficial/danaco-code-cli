// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { BackendCall } from "../backend.ts";
import { AREA } from "../state.ts";
import { abortReason, authenticate, CloudError, connect, exchange } from "./connection.ts";
import type { BrokerConnection, Reply } from "./connection.ts";
import type { Target } from "./endpoint.ts";
import type { CloudSettings } from "./settings.ts";

interface SendOptions {
  readOnly: boolean;
  /** Plik wysyłany jako dane żądania (archiwum tar.gz). */
  upload?: string;
  dataMax?: number;
}

/** Katalog plików przesyłu formy chmury w obszarze programu sesji Code CLI. */
const TRANSFER_DIRECTORY = "cloud-transfer";

/** Wyjście polecenia: ogon w limicie znaków i pełne wiersze przekazywane na bieżąco. */
class OutputCollector {
  #text = "";
  #pending = "";
  #dropped = 0;
  readonly #limit: number;
  readonly #line: ((line: string) => void) | undefined;

  constructor(limit: number, line: ((line: string) => void) | undefined) {
    this.#limit = limit;
    this.#line = line;
  }

  add(text: string): void {
    this.#text += text;
    if (this.#text.length > this.#limit) {
      this.#dropped += this.#text.length - this.#limit;
      this.#text = this.#text.slice(this.#text.length - this.#limit);
    }
    const lines = (this.#pending + text).split("\n");
    this.#pending = lines.pop() ?? "";
    for (const line of lines) this.#line?.(line);
  }

  finish(): void {
    if (this.#pending !== "") this.#line?.(this.#pending);
    this.#pending = "";
  }

  get text(): string {
    return this.#text;
  }

  get dropped(): number {
    return this.#dropped;
  }
}

/**
 * Łącze jednego wywołania backendu z chmurą środowiska: każde żądanie dostaje świeże połączenie (z uwierzytelnieniem
 * dla tls i tcp), a operacje tylko do odczytu ponawiają wyłącznie nieudane nawiązanie połączenia.
 */
class CloudLink {
  readonly call: BackendCall;
  readonly settings: CloudSettings;
  readonly target: Target;
  readonly signal: AbortSignal;
  readonly output: OutputCollector;
  readonly operations: string[] = [];
  readonly pools: string[] = [];
  readonly accounting: unknown[] = [];
  readonly #files: string[] = [];
  sent = 0;
  received = 0;

  constructor(call: BackendCall, settings: CloudSettings, target: Target, signal: AbortSignal) {
    this.call = call;
    this.settings = settings;
    this.target = target;
    this.signal = signal;
    this.output = new OutputCollector(call.settings.numbers.CAPTURE_CHARS, call.output === undefined ? undefined : (text) => call.output?.(this.mask(text)));
  }

  /** Nowa ścieżka pliku przesyłu wywołania; plik usuwa `cleanup` po zakończeniu operacji. */
  transferFile(suffix: string): string {
    const directory = join(this.call.context.session.area(AREA), TRANSFER_DIRECTORY);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, this.call.context.call.id + "-" + randomUUID() + suffix);
    this.#files.push(path);
    return path;
  }

  cleanup(): void {
    for (const path of this.#files.splice(0)) rmSync(path, { force: true });
  }

  /** Token nie trafia do wyniku, notatki ani dziennika, także gdy chmura powtórzy go w komunikacie. */
  mask(text: string): string {
    return this.target.token === "" ? text : text.replaceAll(this.target.token, "[MASKED: token]");
  }

  #pause(ms: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        cancel();
        reject(abortReason(this.signal));
      };
      const cancel = this.call.context.clock.setTimeout(() => {
        this.signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      if (this.signal.aborted) onAbort();
      else this.signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async #establish(): Promise<BrokerConnection> {
    const common = this.settings.common;
    const clock = this.call.context.clock;
    const connection = await connect({ target: this.target, clock, signal: this.signal, connectTimeoutMs: common.CONNECT_TIMEOUT_S * 1000 });
    if (this.target.endpoint.kind === "unix") return connection;
    try {
      const line = { typ: "uwierzytelnienie", token: this.target.token, klient: common.CLIENT_NAME, wersja: common.CLIENT_VERSION, srodowisko: this.settings.environment };
      await authenticate(connection, { line, timeoutMs: common.AUTH_TIMEOUT_S * 1000, frameMax: common.FRAME_MAX_BYTES, clock });
      return connection;
    } catch (error) {
      this.#count(connection);
      connection.close();
      throw error;
    }
  }

  #count(connection: BrokerConnection): void {
    this.sent += connection.sent;
    this.received += connection.received;
  }

  async #open(readOnly: boolean): Promise<BrokerConnection> {
    const attempts = readOnly ? 1 + this.settings.common.CONNECT_RETRIES : 1;
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.#establish();
      } catch (error) {
        if (!(error instanceof CloudError) || error.stage !== "connect" || attempt >= attempts) throw error;
        this.call.progress("ponowienie połączenia z chmurą " + this.settings.environment + " (" + (attempt + 1) + "/" + attempts + ")");
        await this.#pause(this.settings.common.CONNECT_RETRY_DELAY_MS);
      }
    }
  }

  /** Jedno żądanie protokołu maszyn Danaco; ramki postępu trafiają do postępu backendu, wyjście do zbieracza. */
  async send(header: Record<string, unknown>, options: SendOptions): Promise<Reply> {
    this.operations.push(String(header["op"] ?? ""));
    if (typeof header["strefa"] === "string" && !this.pools.includes(header["strefa"])) this.pools.push(header["strefa"]);
    const connection = await this.#open(options.readOnly);
    try {
      const reply = await exchange(connection, header, {
        ...(options.upload === undefined ? {} : { upload: { path: options.upload, size: statSync(options.upload).size } }),
        spool: () => this.transferFile(".bin"),
        headerMax: this.settings.common.HEADER_MAX_BYTES,
        frameMax: this.settings.common.FRAME_MAX_BYTES,
        dataMax: options.dataMax ?? 0,
        progress: (text) => this.call.progress(this.mask(text)),
        output: (text) => this.output.add(text),
      });
      if (reply.ok && typeof reply.result === "object" && reply.result !== null && "rozliczenie" in reply.result) this.accounting.push((reply.result as { rozliczenie: unknown }).rozliczenie);
      return { ...reply, error: this.mask(reply.error) };
    } finally {
      this.#count(connection);
      connection.close();
    }
  }
}

export { OutputCollector, CloudLink };
export type { SendOptions };
