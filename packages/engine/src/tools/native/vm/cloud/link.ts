// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/cloud/link.ts
// Responsibility:   Moduł link.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/cloud/link — łącze pojedynczego wywołania backendu z pulą chmurową.
 *
 * Odpowiedzialność: moduł zbiera wyjście polecenia z limitem oraz przekazywaniem wierszy na bieżąco, a także
 * udostępnia łącze wywołania, które nawiązuje i uwierzytelnia świeże połączenie dla każdego żądania, ponawia
 * nieudane nawiązanie dla operacji tylko do odczytu, maskuje token, zarządza plikami przesyłu i wymienia żądania
 * protokołu.
 *
 * Zależności: moduł korzysta z funkcji losowych oraz operacji systemu plików i ścieżek, z typu wywołania backendu,
 * z obszaru stanu, z obsługi połączenia i wymiany oraz z typów celu i konfiguracji chmurowej.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { BackendCall } from "../backend.ts";
import { AREA } from "../state.ts";
import { abortReason, authenticate, CloudError, connect, exchange } from "./connection.ts";
import type { BrokerConnection, Reply } from "./connection.ts";
import type { Target } from "./endpoint.ts";
import type { CloudSettings } from "./settings.ts";

/**
 * Opcje żądania łącza chmurowego. Pola wskazują tryb tylko do odczytu, opcjonalny plik przekazywany jako dane
 * żądania oraz opcjonalny limit rozmiaru danych odpowiedzi.
 */
interface SendOptions {
  readOnly: boolean;
  /** Plik przekazywany jako dane żądania w postaci archiwum. */
  upload?: string;
  dataMax?: number;
}

/** Nazwa katalogu plików przesyłu puli chmurowej w obszarze sesji produktu. */
const TRANSFER_DIRECTORY = "cloud-transfer";

/**
 * Zbieracz wyjścia polecenia. Utrzymuje końcowy fragment wyjścia w granicy znaków oraz przekazuje pełne wiersze na
 * bieżąco do funkcji odbiorczej.
 */
class OutputCollector {
  #text = "";
  #pending = "";
  #dropped = 0;
  readonly #limit: number;
  readonly #line: ((line: string) => void) | undefined;

  /**
   * Tworzy zbieracz wyjścia o zadanej granicy znaków oraz opcjonalnej funkcji odbiorczej wierszy.
   *
   * @param limit Maksymalna liczba utrzymywanych znaków wyjścia.
   * @param line Funkcja odbierająca pełne wiersze wyjścia albo wartość pusta.
   */
  constructor(limit: number, line: ((line: string) => void) | undefined) {
    this.#limit = limit;
    this.#line = line;
  }

  /**
   * Dołącza fragment wyjścia, utrzymując końcowy fragment w granicy znaków oraz przekazując pełne wiersze funkcji odbiorczej.
   *
   * @param text Fragment wyjścia do dołączenia.
   */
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

  /** Kończy zbieranie wyjścia, przekazując niekompletny końcowy wiersz funkcji odbiorczej. */
  finish(): void {
    if (this.#pending !== "") this.#line?.(this.#pending);
    this.#pending = "";
  }

  /** Zwraca zebrane wyjście ograniczone do granicy znaków. */
  get text(): string {
    return this.#text;
  }

  /** Zwraca liczbę znaków wyjścia pominiętych po przekroczeniu granicy. */
  get dropped(): number {
    return this.#dropped;
  }
}

/**
 * Łącze pojedynczego wywołania backendu z pulą chmurową: każde żądanie otrzymuje świeże połączenie wraz z
 * uwierzytelnieniem dla transportu sieciowego, a operacje tylko do odczytu ponawiają wyłącznie nieudane nawiązanie połączenia.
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

  /**
   * Tworzy łącze wywołania dla zadanego celu połączenia oraz sygnału przerwania.
   *
   * @param call Wywołanie backendu dostarczające kontekst, konfigurację oraz kanał wyjścia.
   * @param settings Ustawienia puli chmurowej.
   * @param target Cel połączenia.
   * @param signal Sygnał przerwania operacji.
   */
  constructor(call: BackendCall, settings: CloudSettings, target: Target, signal: AbortSignal) {
    this.call = call;
    this.settings = settings;
    this.target = target;
    this.signal = signal;
    this.output = new OutputCollector(call.settings.numbers.CAPTURE_CHARS, call.output === undefined ? undefined : (text) => call.output?.(this.mask(text)));
  }

  /**
   * Wyznacza nową ścieżkę pliku przesyłu wywołania; plik jest usuwany podczas sprzątania po zakończeniu operacji.
   *
   * @param suffix Przyrostek nazwy pliku.
   * @returns Ścieżka pliku przesyłu.
   */
  transferFile(suffix: string): string {
    const directory = join(this.call.context.session.area(AREA), TRANSFER_DIRECTORY);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, this.call.context.call.id + "-" + randomUUID() + suffix);
    this.#files.push(path);
    return path;
  }

  /** Usuwa pliki przesyłu utworzone przez łącze podczas operacji. */
  cleanup(): void {
    for (const path of this.#files.splice(0)) rmSync(path, { force: true });
  }

  /**
   * Maskuje token w tekście, tak aby nie trafił do wyniku, notatek ani dziennika, również gdy pula powtórzy go w komunikacie.
   *
   * @param text Tekst poddawany maskowaniu.
   * @returns Tekst z zamaskowanym tokenem.
   */
  mask(text: string): string {
    return this.target.token === "" ? text : text.replaceAll(this.target.token, "[MASKED: token]");
  }

  /**
   * Oczekuje zadaną liczbę milisekund, przerywając oczekiwanie na sygnał przerwania.
   *
   * @param ms Czas oczekiwania w milisekundach.
   * @throws Przyczyna przerwania, gdy sygnał zostanie wywołany.
   */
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

  /**
   * Nawiązuje połączenie z pulą chmurową oraz uwierzytelnia je dla transportu sieciowego.
   *
   * @returns Nawiązane połączenie z pulą chmurową.
   * @throws CloudError, gdy nawiązanie albo uwierzytelnienie połączenia nie powiedzie się.
   */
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

  /**
   * Dolicza liczbę przesłanych i odebranych bajtów połączenia do sum łącza.
   *
   * @param connection Połączenie, którego liczniki są doliczane.
   */
  #count(connection: BrokerConnection): void {
    this.sent += connection.sent;
    this.received += connection.received;
  }

  /**
   * Nawiązuje połączenie, ponawiając nieudane nawiązanie dla operacji tylko do odczytu w granicy liczby prób.
   *
   * @param readOnly Znacznik operacji tylko do odczytu dopuszczającej ponowienie.
   * @returns Nawiązane połączenie z pulą chmurową.
   * @throws CloudError, gdy nawiązanie połączenia nie powiedzie się po wyczerpaniu prób.
   */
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

  /**
   * Wykonuje pojedyncze żądanie protokołu puli chmurowej; ramki postępu trafiają do kanału postępu backendu, a wyjście
   * do zbieracza.
   *
   * @param header Nagłówek żądania protokołu.
   * @param options Opcje żądania.
   * @returns Odpowiedź protokołu z zamaskowanym komunikatem błędu.
   */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
