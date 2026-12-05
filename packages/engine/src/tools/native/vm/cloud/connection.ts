// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/cloud/connection.ts
// Responsibility:   Moduł connection.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/cloud/connection — transport protokołu puli chmurowej.
 *
 * Odpowiedzialność: moduł nawiązuje połączenie z usługą puli chmurowej z weryfikacją certyfikatu transportu
 * szyfrowanego, uwierzytelnia je, buforuje odebrane bajty, odczytuje wiersze ramek i dane o znanej długości,
 * zapisuje żądania z obsługą przeciwciśnienia oraz wymienia ramki protokołu, zapisując dane odpowiedzi do plików.
 *
 * Zależności: moduł korzysta z typów gniazda środowiska uruchomieniowego, z operacji systemu plików, z typu zegara,
 * ze stałej rozmiaru porcji oraz z typu celu połączenia.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { Socket, SocketHandler } from "bun";
import { closeSync, constants, createReadStream, openSync, writeSync } from "node:fs";
import type { Clock } from "../../core/index.ts";
import { CHUNK } from "../archive.ts";
import type { Target } from "./endpoint.ts";

/**
 * To etap błędu połączenia. Wartości rozróżniają nawiązanie połączenia dopuszczające ponowienie, odrzucenie certyfikatu
 * transportu szyfrowanego, odmowę uwierzytelnienia, przekroczenie czasu i zatrzymanie zadania, odmowę usługi oraz
 * błędy protokołu, limitu i archiwum.
 */
type Stage = "connect" | "tls" | "auth" | "timeout" | "aborted" | "refused" | "protocol" | "limit" | "archive";

/** Błąd operacji chmurowej z oznaczeniem etapu, na którym wystąpił. */
class CloudError extends Error {
  readonly stage: Stage;

  constructor(stage: Stage, message: string) {
    super(message);
    this.stage = stage;
  }
}

const NEWLINE = 10;
const DATA_MODE = 0o600;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * To bufor bajtów odebranych z gniazda. Udostępnia odczyt wierszy ramek oraz danych o znanej długości, oczekując na kolejne
 * bajty, gdy jest ich zbyt mało.
 */
class ByteQueue {
  #chunks: Uint8Array[] = [];
  #size = 0;
  #total = 0;
  #searched = 0;
  #ended = false;
  #failure: CloudError | null = null;
  #wake: (() => void) | null = null;

  /** Dołącza porcję odebranych bajtów do bufora i budzi oczekujący odczyt. */
  push(chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    this.#chunks.push(chunk);
    this.#size += chunk.byteLength;
    this.#total += chunk.byteLength;
    this.#notify();
  }

  /** Zwraca łączną liczbę bajtów odebranych do bufora. */
  get total(): number {
    return this.#total;
  }

  /** Oznacza zakończenie strumienia, opcjonalnie z błędem, i budzi oczekujący odczyt. */
  end(failure: CloudError | null): void {
    this.#ended = true;
    this.#failure ??= failure;
    this.#notify();
  }

  /** Zwraca błąd zakończenia strumienia albo wartość pustą. */
  get failure(): CloudError | null {
    return this.#failure;
  }

  /** Informuje, czy strumień został zakończony. */
  get ended(): boolean {
    return this.#ended;
  }

  #notify(): void {
    const wake = this.#wake;
    this.#wake = null;
    wake?.();
  }

  #wait(): Promise<void> {
    return new Promise((resolve) => {
      this.#wake = resolve;
    });
  }

  /** Pozycja znaku końca wiersza; bajty przejrzane bez wyniku nie są przeglądane ponownie przy długiej ramce. */
  #newline(): number {
    let offset = 0;
    for (const chunk of this.#chunks) {
      if (offset + chunk.byteLength > this.#searched) {
        const found = chunk.indexOf(NEWLINE, Math.max(this.#searched - offset, 0));
        if (found >= 0) return offset + found;
      }
      offset += chunk.byteLength;
    }
    this.#searched = offset;
    return -1;
  }

  #take(count: number): Uint8Array {
    this.#searched = Math.max(this.#searched - count, 0);
    const first = this.#chunks[0];
    if (first !== undefined && first.byteLength >= count) {
      this.#chunks[0] = first.subarray(count);
      if (first.byteLength === count) this.#chunks.shift();
      this.#size -= count;
      return first.subarray(0, count);
    }
    const out = new Uint8Array(count);
    let filled = 0;
    while (filled < count) {
      const chunk = this.#chunks[0] as Uint8Array;
      const part = Math.min(chunk.byteLength, count - filled);
      out.set(chunk.subarray(0, part), filled);
      filled += part;
      if (part === chunk.byteLength) this.#chunks.shift();
      else this.#chunks[0] = chunk.subarray(part);
    }
    this.#size -= count;
    return out;
  }

  /**
   * Odczytuje następny wiersz bez znaku końca; zwraca wartość pustą po zamknięciu strumienia bez danych. Wiersz dłuższy
   * niż dopuszczalna długość jest błędem protokołu. Ramki odebrane przed zerwaniem połączenia są oddawane przed błędem,
   * aby odmowa usługi nie ginęła za błędem zapisu.
   *
   * @param max Maksymalna dopuszczalna długość wiersza w bajtach.
   * @returns Odczytany wiersz albo wartość pusta po zamknięciu bez danych.
   * @throws CloudError, gdy wiersz przekracza długość albo strumień zostaje przerwany.
   */
  async line(max: number): Promise<string | null> {
    for (;;) {
      const end = this.#newline();
      if (end >= 0) {
        if (end > max) throw new CloudError("limit", "wiersz odpowiedzi przekracza " + max + " bajtów");
        const line = this.#take(end + 1);
        return decoder.decode(line.subarray(0, end));
      }
      if (this.#size > max) throw new CloudError("limit", "wiersz odpowiedzi przekracza " + max + " bajtów");
      if (this.#failure !== null) throw this.#failure;
      if (this.#ended) {
        if (this.#size === 0) return null;
        throw new CloudError("protocol", "urwany wiersz odpowiedzi");
      }
      await this.#wait();
    }
  }

  /**
   * Odczytuje zadaną liczbę bajtów, oczekując na ich odbiór.
   *
   * @param count Liczba bajtów do odczytania.
   * @returns Odczytane bajty.
   * @throws CloudError, gdy strumień zostaje przerwany przed odebraniem wszystkich bajtów.
   */
  async bytes(count: number): Promise<Uint8Array> {
    for (;;) {
      if (this.#size >= count) return this.#take(count);
      if (this.#failure !== null) throw this.#failure;
      if (this.#ended) throw new CloudError("protocol", "urwane dane odpowiedzi");
      await this.#wait();
    }
  }

  /**
   * Przekazuje zadaną liczbę bajtów porcjami w kolejności odbioru, bez sklejania ich w pamięci.
   *
   * @param count Liczba bajtów do przekazania.
   * @param write Funkcja odbierająca kolejne porcje bajtów.
   * @throws CloudError, gdy strumień zostaje przerwany przed przekazaniem wszystkich bajtów.
   */
  async pipe(count: number, write: (chunk: Uint8Array) => void): Promise<void> {
    let left = count;
    while (left > 0) {
      const first = this.#chunks[0];
      if (first !== undefined) {
        const part = this.#take(Math.min(first.byteLength, left));
        write(part);
        left -= part.byteLength;
        continue;
      }
      if (this.#failure !== null) throw this.#failure;
      if (this.#ended) throw new CloudError("protocol", "urwane dane odpowiedzi");
      await this.#wait();
    }
  }
}

/** To opcje nawiązania połączenia: cel połączenia, zegar, sygnał przerwania oraz limit czasu nawiązania. */
interface ConnectOptions {
  target: Target;
  clock: Clock;
  signal: AbortSignal;
  connectTimeoutMs: number;
}

/**
 * Wyprowadza przyczynę przerwania z sygnału operacji: przekroczenie czasu albo zatrzymanie zadania.
 *
 * @param signal Sygnał przerwania operacji.
 * @returns Błąd opisujący przyczynę przerwania.
 */
function abortReason(signal: AbortSignal): CloudError {
  return signal.reason instanceof CloudError ? signal.reason : new CloudError("aborted", "operacja przerwana");
}

/**
 * To otwarte połączenie z usługą puli chmurowej. Udostępnia zapis z obsługą przeciwciśnienia, odczyt wierszy i danych oraz
 * liczniki przesłanych i odebranych bajtów.
 */
class BrokerConnection {
  readonly #socket: Socket<undefined>;
  readonly #queue: ByteQueue;
  readonly #signal: AbortSignal;
  #drained: (() => void) | null = null;
  sent = 0;

  /**
   * Tworzy połączenie na podstawie otwartego gniazda, bufora odebranych bajtów oraz sygnału przerwania.
   *
   * @param socket Otwarte gniazdo połączenia.
   * @param queue Bufor odebranych bajtów.
   * @param signal Sygnał przerwania operacji.
   */
  constructor(socket: Socket<undefined>, queue: ByteQueue, signal: AbortSignal) {
    this.#socket = socket;
    this.#queue = queue;
    this.#signal = signal;
    signal.addEventListener("abort", this.#onAbort, { once: true });
  }

  readonly #onAbort = (): void => this.fail(abortReason(this.#signal));

  /** Zwraca łączną liczbę odebranych bajtów. */
  get received(): number {
    return this.#queue.total;
  }

  /** Budzi oczekujący zapis po opróżnieniu bufora gniazda. */
  drain(): void {
    const drained = this.#drained;
    this.#drained = null;
    drained?.();
  }

  /**
   * Kończy połączenie błędem; oczekujący odczyt i zapis otrzymują ten błąd.
   *
   * @param error Błąd kończący połączenie.
   */
  fail(error: CloudError): void {
    this.#queue.end(error);
    this.drain();
    this.#socket.terminate();
  }

  /**
   * Zapisuje bajty do połączenia z obsługą przeciwciśnienia gniazda.
   *
   * @param bytes Bajty do zapisania.
   * @throws CloudError, gdy połączenie zostanie zamknięte podczas wysyłania.
   */
  async write(bytes: Uint8Array): Promise<void> {
    let offset = 0;
    while (offset < bytes.byteLength) {
      if (this.#queue.failure !== null) throw this.#queue.failure;
      if (this.#queue.ended) throw new CloudError("protocol", "połączenie z chmurą zamknięte podczas wysyłania");
      offset += Math.max(this.#socket.write(bytes.subarray(offset)), 0);
      if (offset < bytes.byteLength) await new Promise<void>((resolve) => (this.#drained = resolve));
    }
    this.sent += bytes.byteLength;
  }

  /**
   * Wysyła plik porcjami z obsługą przeciwciśnienia gniazda; zużycie pamięci nie zależy od rozmiaru pliku.
   *
   * @param path Ścieżka pliku do wysłania.
   */
  async writeFile(path: string): Promise<void> {
    for await (const chunk of createReadStream(path, { highWaterMark: CHUNK })) await this.write(chunk as Uint8Array);
  }

  /**
   * Odczytuje następny wiersz ramki z połączenia.
   *
   * @param max Maksymalna dopuszczalna długość wiersza w bajtach.
   * @returns Odczytany wiersz albo wartość pusta po zamknięciu bez danych.
   */
  line(max: number): Promise<string | null> {
    return this.#queue.line(max);
  }

  /**
   * Odczytuje zadaną liczbę bajtów z połączenia.
   *
   * @param count Liczba bajtów do odczytania.
   * @returns Odczytane bajty.
   */
  bytes(count: number): Promise<Uint8Array> {
    return this.#queue.bytes(count);
  }

  /**
   * Przekazuje zadaną liczbę bajtów z połączenia porcjami.
   *
   * @param count Liczba bajtów do przekazania.
   * @param write Funkcja odbierająca kolejne porcje bajtów.
   */
  pipe(count: number, write: (chunk: Uint8Array) => void): Promise<void> {
    return this.#queue.pipe(count, write);
  }

  /** Zamyka połączenie i odłącza obsługę sygnału przerwania. */
  close(): void {
    this.#signal.removeEventListener("abort", this.#onAbort);
    this.#socket.end();
  }
}

/**
 * Składa opis błędu nawiązania połączenia bez ujawniania szczegółów obiektu błędu.
 *
 * @param error Wartość błędu nawiązania połączenia.
 * @returns Opis błędu nawiązania połączenia.
 */
function connectText(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
  const known: Record<string, string> = { ENOENT: "brak gniazda", ECONNREFUSED: "połączenie odrzucone", EACCES: "brak dostępu do gniazda", ETIMEDOUT: "brak odpowiedzi hosta" };
  return known[code] ?? (error instanceof Error ? error.message : String(error));
}

/**
 * Nawiązuje połączenie w zadanym limicie czasu; dla transportu szyfrowanego oczekuje na uzgodnienie z weryfikacją
 * certyfikatu, a dla gniazda uniksowego oraz transportu lokalnego na otwarcie gniazda.
 *
 * @param options Opcje nawiązania połączenia.
 * @returns Otwarte połączenie z usługą puli chmurowej.
 * @throws CloudError, gdy nawiązanie połączenia nie powiedzie się albo certyfikat zostanie odrzucony.
 */
function connect(options: ConnectOptions): Promise<BrokerConnection> {
  const { target, clock, signal } = options;
  const endpoint = target.endpoint;
  const queue = new ByteQueue();
  return new Promise((resolve, reject) => {
    let socket: Socket<undefined> | null = null;
    let connection: BrokerConnection | null = null;
    let ready = false;
    let settled = false;
    const finish = (error: CloudError | null): void => {
      if (settled || (error === null && (socket === null || !ready))) return;
      settled = true;
      cancelTimer();
      signal.removeEventListener("abort", onAbort);
      if (error !== null) {
        queue.end(error);
        socket?.terminate();
        reject(error);
        return;
      }
      connection = new BrokerConnection(socket as Socket<undefined>, queue, signal);
      resolve(connection);
    };
    const opened = (): void => {
      ready = true;
      finish(null);
    };
    const onAbort = (): void => finish(abortReason(signal));
    const cancelTimer = clock.setTimeout(() => finish(new CloudError("connect", "brak połączenia w " + options.connectTimeoutMs / 1000 + " s")), options.connectTimeoutMs);
    const handlers: SocketHandler<undefined> = {
      open: () => {
        if (endpoint.kind !== "tls") opened();
      },
      data: (_socket, chunk) => queue.push(chunk),
      drain: () => connection?.drain(),
      close: (_socket, error) => {
        finish(new CloudError("connect", "połączenie zamknięte przed nawiązaniem"));
        queue.end(error === undefined ? null : new CloudError("protocol", "połączenie z chmurą przerwane: " + error.message));
        connection?.drain();
      },
      error: (_socket, error) => queue.end(new CloudError("protocol", "błąd połączenia z chmurą: " + error.message)),
      ...(endpoint.kind === "tls"
        ? {
            handshake: (_socket: Socket<undefined>, success: boolean, failure: Error | null) => {
              if (success && failure === null) opened();
              else finish(new CloudError("tls", "certyfikat chmury odrzucony: " + (failure?.message ?? "brak zaufania")));
            },
          }
        : {}),
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    const connecting =
      endpoint.kind === "unix"
        ? Bun.connect({ unix: endpoint.path, socket: handlers })
        : Bun.connect({
            hostname: endpoint.host,
            port: endpoint.port,
            socket: handlers,
            ...(endpoint.kind === "tls" ? { tls: { rejectUnauthorized: true, ...(target.ca === "" ? {} : { ca: target.ca }), ...(target.serverName === "" ? {} : { serverName: target.serverName }) } } : {}),
          });
    connecting.then(
      (created) => {
        socket = created;
        if (settled) created.terminate();
        else finish(null);
      },
      (error: unknown) => finish(new CloudError("connect", connectText(error))),
    );
  });
}

/** Koduje wiersz żądania jako dokument JSON zakończony znakiem końca wiersza. */
function encodeLine(value: Record<string, unknown>): Uint8Array {
  return encoder.encode(JSON.stringify(value) + "\n");
}

/**
 * Rozpoznaje ramkę odpowiedzi jako obiekt JSON z polem rodzaju.
 *
 * @param line Wiersz ramki odpowiedzi.
 * @returns Rekord pól ramki odpowiedzi.
 * @throws CloudError, gdy ramka nie jest poprawnym obiektem JSON.
 */
function parseFrame(line: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    throw new CloudError("protocol", "ramka odpowiedzi nie jest JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new CloudError("protocol", "ramka odpowiedzi musi być obiektem");
  return value as Record<string, unknown>;
}

/** To żądanie uwierzytelnienia: wiersz uwierzytelnienia, limit czasu, maksymalna długość ramki oraz zegar. */
interface AuthRequest {
  line: Record<string, unknown>;
  timeoutMs: number;
  frameMax: number;
  clock: Clock;
}

const CLOSED_BEFORE_AUTH = "połączenie zamknięte przed uwierzytelnieniem";

/**
 * Wysyła wiersz uwierzytelnienia i oczekuje na potwierdzenie; zamknięcie połączenia przed odpowiedzią jest błędem
 * nawiązania połączenia.
 *
 * @param connection Otwarte połączenie z usługą puli chmurowej.
 * @param request Żądanie uwierzytelnienia.
 * @throws CloudError, gdy uwierzytelnienie zostanie odrzucone albo połączenie zostanie zamknięte przed odpowiedzią.
 */
async function authenticate(connection: BrokerConnection, request: AuthRequest): Promise<void> {
  const cancel = request.clock.setTimeout(() => connection.fail(new CloudError("connect", "brak odpowiedzi na uwierzytelnienie w " + request.timeoutMs / 1000 + " s")), request.timeoutMs);
  let line: string | null;
  try {
    await connection.write(encodeLine(request.line));
    line = await connection.line(request.frameMax);
  } catch (error) {
    throw error instanceof CloudError && error.stage === "protocol" ? new CloudError("connect", CLOSED_BEFORE_AUTH) : error;
  } finally {
    cancel();
  }
  if (line === null) throw new CloudError("connect", CLOSED_BEFORE_AUTH);
  const frame = parseFrame(line);
  if (frame["typ"] === "uwierzytelniono") return;
  if (frame["typ"] === "koniec") throw new CloudError("auth", "chmura odrzuciła uwierzytelnienie: " + String(frame["blad"] ?? "bez powodu"));
  throw new CloudError("auth", "nieoczekiwana odpowiedź na uwierzytelnienie");
}

/** To plik przekazywany po nagłówku jako dane żądania wraz z jego rozmiarem. */
interface Upload {
  path: string;
  size: number;
}

/**
 * To opcje wymiany żądania. Pola wskazują opcjonalny plik danych żądania, funkcję ścieżki pliku dla danych kolejnej ramki,
 * granice nagłówka, ramki i danych oraz funkcje odbioru postępu i wyjścia.
 */
interface ExchangeOptions {
  upload?: Upload;
  /** To funkcja zwracająca ścieżkę nowego pliku na dane kolejnej ramki danych odpowiedzi. */
  spool(index: number): string;
  headerMax: number;
  frameMax: number;
  dataMax: number;
  progress(text: string): void;
  output(text: string): void;
}

/** To odpowiedź wymiany: znacznik powodzenia, wynik, komunikat błędu oraz ścieżki plików z danymi ramek. */
interface Reply {
  ok: boolean;
  result: unknown;
  error: string;
  data: string[];
}

/**
 * Zapisuje dane ramki porcjami do nowego pliku o prawach ograniczonych do konta i grupy pliku.
 *
 * @param connection Otwarte połączenie z usługą puli chmurowej.
 * @param size Rozmiar danych ramki w bajtach.
 * @param path Ścieżka pliku docelowego.
 */
async function receiveData(connection: BrokerConnection, size: number, path: string): Promise<void> {
  const descriptor = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, DATA_MODE);
  try {
    await connection.pipe(size, (chunk) => {
      let offset = 0;
      while (offset < chunk.byteLength) offset += writeSync(descriptor, chunk, offset);
    });
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Wysyła żądanie jako wiersz JSON z opcjonalnymi danymi z pliku oraz odbiera ramki odpowiedzi do ramki końcowej; dane
 * odpowiedzi zapisywane są do plików.
 *
 * @param connection Otwarte połączenie z usługą puli chmurowej.
 * @param header Nagłówek żądania.
 * @param options Opcje wymiany żądania.
 * @returns Odpowiedź wymiany wraz ze ścieżkami plików danych.
 * @throws CloudError, gdy nagłówek przekracza limit, dane przekraczają limit albo połączenie zostanie przerwane.
 */
async function exchange(connection: BrokerConnection, header: Record<string, unknown>, options: ExchangeOptions): Promise<Reply> {
  const line = encodeLine(options.upload === undefined ? header : { ...header, rozmiar: options.upload.size });
  if (line.byteLength > options.headerMax) throw new CloudError("limit", "nagłówek żądania ma " + line.byteLength + " bajtów, limit " + options.headerMax + " (DANACO_CODE_CLI_VM_CLOUD_HEADER_MAX_BYTES)");
  await connection.write(line);
  let unsent: CloudError | null = null;
  try {
    if (options.upload !== undefined) await connection.writeFile(options.upload.path);
  } catch (error) {
    if (!(error instanceof CloudError) || error.stage !== "protocol") throw error;
    unsent = error;
  }
  const data: string[] = [];
  let total = 0;
  for (;;) {
    const row = await connection.line(options.frameMax);
    if (row === null) throw unsent ?? new CloudError("protocol", "połączenie z chmurą przerwane przed końcem operacji");
    const frame = parseFrame(row);
    if (frame["typ"] === "wyjscie") options.output(String(frame["tekst"] ?? ""));
    else if (frame["typ"] === "postep") options.progress(String(frame["tekst"] ?? ""));
    else if (frame["typ"] === "koniec") return { ok: frame["ok"] === true, result: frame["wynik"] ?? null, error: String(frame["blad"] ?? ""), data };
    else if (frame["typ"] === "dane") {
      const size = Number(frame["rozmiar"] ?? 0);
      if (!Number.isInteger(size) || size < 0) throw new CloudError("protocol", "niepoprawny rozmiar danych odpowiedzi");
      total += size;
      if (total > options.dataMax) throw new CloudError("limit", "dane odpowiedzi przekraczają limit " + Math.floor(options.dataMax / (1024 * 1024)) + " MB");
      const path = options.spool(data.length);
      data.push(path);
      await receiveData(connection, size, path);
    }
  }
}

export { CloudError, ByteQueue, BrokerConnection, abortReason, connect, authenticate, exchange, encodeLine, parseFrame };
export type { Stage, ConnectOptions, AuthRequest, ExchangeOptions, Reply, Upload };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
