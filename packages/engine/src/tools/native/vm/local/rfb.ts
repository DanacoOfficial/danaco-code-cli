// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/rfb.ts
// Responsibility:   Moduł rfb.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/rfb — klient protokołu ekranu zdalnego puli lokalnej.
 *
 * Odpowiedzialność: moduł nawiązuje i obsługuje połączenie z serwerem ekranu zdalnego: uzgadnia wersję, zabezpieczenia
 * i inicjalizację, buduje komunikaty klienta, odbiera i składa prostokąty obrazu w buforze ekranu, przechwytuje pełny
 * obraz oraz potwierdza przetworzenie zdarzeń, egzekwując limit czasu i przerwanie operacji.
 *
 * Zależności: moduł korzysta z typu gniazda środowiska uruchomieniowego, z funkcji formatu czasu i typu zegara rdzenia,
 * z typu obrazu oraz z odpowiedzi uwierzytelnienia protokołu.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { Socket } from "bun";
import { formatDuration } from "../../core/index.ts";
import type { Clock } from "../../core/index.ts";
import type { Raster } from "../png.ts";
import { vncAuthResponse } from "./cipher.ts";

const SECURITY_INVALID = 0;
const SECURITY_NONE = 1;
const SECURITY_VNC = 2;
const CHALLENGE_BYTES = 16;
const VERSION_BYTES = 12;
const SERVER_INIT_BYTES = 24;
const RECT_HEADER_BYTES = 12;
const BYTES_PER_PIXEL = 4;
const COLOUR_ENTRY_BYTES = 6;

const ENCODING_RAW = 0;
const ENCODING_COPY_RECT = 1;
const ENCODING_DESKTOP_SIZE = -223;

const CLIENT_SET_PIXEL_FORMAT = 0;
const CLIENT_SET_ENCODINGS = 2;
const CLIENT_UPDATE_REQUEST = 3;
const CLIENT_KEY_EVENT = 4;
const CLIENT_POINTER_EVENT = 5;

const SERVER_UPDATE = 0;
const SERVER_COLOUR_MAP = 1;
const SERVER_BELL = 2;
const SERVER_CUT_TEXT = 3;

/** To format pikseli klienta: 32 bity na piksel, głębia 24, kolejność little-endian, barwa rzeczywista, kanały ośmiobitowe. */
const PIXEL_FORMAT = [32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0];

/** To błąd protokołu ekranu zdalnego. */
class RfbError extends Error {}

/** Tworzy widok danych nad ciągiem bajtów. */
function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * Granica operacji łącząca limit czasu z zegara wykonawcy z przerwaniem sygnałem zewnętrznym; przyczyna przerwania
 * trafia do przyczyny sygnału granicy.
 */
class Limit {
  readonly #controller = new AbortController();
  readonly #clock: Clock;
  readonly #external: AbortSignal;
  readonly #cancelTimer: () => void;
  readonly #onExternal = (): void => this.#stop("przerwane");

  /**
   * Tworzy granicę operacji z limitem czasu oraz sygnałem zewnętrznym.
   *
   * @param clock Zegar wykonawcy odmierzający limit czasu.
   * @param timeoutMs Limit czasu operacji w milisekundach.
   * @param external Zewnętrzny sygnał przerwania operacji.
   */
  constructor(clock: Clock, timeoutMs: number, external: AbortSignal) {
    this.#clock = clock;
    this.#external = external;
    this.#cancelTimer = clock.setTimeout(() => this.#stop("przekroczony czas (" + formatDuration(timeoutMs) + ")"), Math.max(0, timeoutMs), { unref: true });
    if (external.aborted) this.#stop("przerwane");
    else external.addEventListener("abort", this.#onExternal, { once: true });
  }

  /** Zwraca sygnał przerwania granicy operacji. */
  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  #stop(reason: string): void {
    if (!this.signal.aborted) this.#controller.abort(new RfbError(reason));
  }

  /**
   * Zwraca wynik obietnicy albo przyczynę granicy, gdy granica zadziała wcześniej.
   *
   * @param work Obietnica, której wynik jest oczekiwany.
   * @returns Wynik obietnicy.
   */
  race<T>(work: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const stop = (): void => reject(this.signal.reason);
      if (this.signal.aborted) return stop();
      this.signal.addEventListener("abort", stop, { once: true });
      work.then(
        (value) => {
          this.signal.removeEventListener("abort", stop);
          resolve(value);
        },
        (error: unknown) => {
          this.signal.removeEventListener("abort", stop);
          reject(error);
        },
      );
    });
  }

  /**
   * Oczekuje zadaną liczbę milisekund, odmierzając czas zegarem wykonawcy; granica przerywa oczekiwanie natychmiast.
   *
   * @param ms Czas oczekiwania w milisekundach.
   */
  sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.signal.aborted) return reject(this.signal.reason);
      const stop = (): void => {
        cancel();
        reject(this.signal.reason);
      };
      const cancel = this.#clock.setTimeout(() => {
        this.signal.removeEventListener("abort", stop);
        resolve();
      }, ms);
      this.signal.addEventListener("abort", stop, { once: true });
    });
  }

  /** Zwalnia zasoby granicy: zegar limitu oraz nasłuch sygnału zewnętrznego. */
  dispose(): void {
    this.#cancelTimer();
    this.#external.removeEventListener("abort", this.#onExternal);
  }
}

/** To oczekiwanie na odczyt: liczba bajtów, znacznik pominięcia oraz procedury rozstrzygnięcia obietnicy. */
interface Waiter {
  size: number;
  skip: boolean;
  resolve: (bytes: Uint8Array) => void;
  reject: (error: unknown) => void;
}

/** To oczekiwanie na zapis: procedury rozstrzygnięcia obietnicy zapisu. */
interface Writer {
  resolve: () => void;
  reject: (error: unknown) => void;
}

/**
 * To strumień bajtów połączenia sieciowego z odczytem dokładnej liczby bajtów oraz zapisem odpornym na zapełniony bufor
 * gniazda.
 */
class RfbStream {
  #socket: Socket | null = null;
  #chunks: Uint8Array[] = [];
  #offset = 0;
  #buffered = 0;
  #waiter: Waiter | null = null;
  #outgoing: Uint8Array[] = [];
  #writers: Writer[] = [];
  #failure: unknown = null;

  private constructor(limit: Limit) {
    limit.signal.addEventListener("abort", () => this.#fail(limit.signal.reason), { once: true });
  }

  /**
   * Nawiązuje połączenie sieciowe w granicy operacji i zwraca strumień bajtów.
   *
   * @param host Host serwera.
   * @param port Port serwera.
   * @param limit Granica operacji.
   * @returns Strumień bajtów połączenia.
   * @throws RfbError, gdy połączenie nie powiedzie się.
   */
  static async open(host: string, port: number, limit: Limit): Promise<RfbStream> {
    if (limit.signal.aborted) throw limit.signal.reason;
    const stream = new RfbStream(limit);
    const connecting = Bun.connect({
      hostname: host,
      port,
      socket: {
        binaryType: "uint8array",
        open: (socket) => stream.#attach(socket),
        data: (_socket, data) => stream.#receive(data),
        drain: () => stream.#flush(),
        end: () => stream.#fail(new RfbError("serwer zamknął połączenie")),
        close: (_socket, error) => stream.#fail(new RfbError(error === undefined ? "serwer zamknął połączenie" : "połączenie przerwane: " + error.message)),
        error: (_socket, error) => stream.#fail(new RfbError("błąd połączenia: " + error.message)),
      },
    }).catch((error: unknown) => {
      const code = (error as { code?: unknown }).code;
      throw new RfbError("brak połączenia z " + host + ":" + port + " (" + (typeof code === "string" ? code : error instanceof Error ? error.message : String(error)) + ")");
    });
    stream.#attach(await limit.race(connecting));
    return stream;
  }

  #attach(socket: Socket): void {
    if (this.#failure !== null) socket.end();
    else this.#socket = socket;
  }

  #receive(data: Uint8Array): void {
    if (this.#failure !== null || data.length === 0) return;
    this.#chunks.push(data.slice());
    this.#buffered += data.length;
    this.#pump();
  }

  #fail(error: unknown): void {
    if (this.#failure !== null) return;
    this.#failure = error;
    this.#socket?.end();
    const waiter = this.#waiter;
    this.#waiter = null;
    waiter?.reject(error);
    for (const writer of this.#writers.splice(0)) writer.reject(error);
  }

  #advance(count: number): void {
    this.#offset += count;
    this.#buffered -= count;
    if (this.#offset >= (this.#chunks[0]?.length ?? 0)) {
      this.#chunks.shift();
      this.#offset = 0;
    }
  }

  #take(size: number): Uint8Array {
    const first = this.#chunks[0];
    if (first !== undefined && first.length - this.#offset >= size) {
      const part = first.subarray(this.#offset, this.#offset + size);
      if (size > 0) this.#advance(size);
      return part;
    }
    const result = new Uint8Array(size);
    let filled = 0;
    while (filled < size) {
      const chunk = this.#chunks[0] ?? new Uint8Array(0);
      const part = Math.min(size - filled, chunk.length - this.#offset);
      result.set(chunk.subarray(this.#offset, this.#offset + part), filled);
      filled += part;
      this.#advance(part);
    }
    return result;
  }

  #pump(): void {
    const waiter = this.#waiter;
    if (waiter === null) return;
    if (waiter.skip) {
      const dropped = Math.min(waiter.size, this.#buffered);
      if (dropped > 0) this.#take(dropped);
      waiter.size -= dropped;
      if (waiter.size > 0) return;
    } else if (this.#buffered < waiter.size) return;
    this.#waiter = null;
    waiter.resolve(waiter.skip ? new Uint8Array(0) : this.#take(waiter.size));
  }

  /** Dane odebrane przed zamknięciem połączenia pozostają do odczytu: serwer wysyła powód odmowy tuż przed zamknięciem. */
  #wait(size: number, skip: boolean): Promise<Uint8Array> {
    return new Promise<Uint8Array>((resolve, reject) => {
      this.#waiter = { size, skip, resolve, reject };
      this.#pump();
      if (this.#waiter === null || this.#failure === null) return;
      this.#waiter = null;
      reject(this.#failure);
    });
  }

  /**
   * Odczytuje dokładną liczbę bajtów ze strumienia.
   *
   * @param size Liczba bajtów do odczytania.
   * @returns Odczytane bajty.
   */
  read(size: number): Promise<Uint8Array> {
    return this.#wait(size, false);
  }

  /**
   * Pomija dokładną liczbę bajtów ze strumienia.
   *
   * @param size Liczba bajtów do pominięcia.
   */
  async skip(size: number): Promise<void> {
    await this.#wait(size, true);
  }

  /**
   * Zapisuje bajty do strumienia z obsługą zapełnionego bufora gniazda.
   *
   * @param bytes Bajty do zapisania.
   */
  write(bytes: Uint8Array): Promise<void> {
    if (this.#failure !== null) return Promise.reject(this.#failure);
    this.#outgoing.push(bytes);
    return new Promise<void>((resolve, reject) => {
      this.#writers.push({ resolve, reject });
      this.#flush();
    });
  }

  #flush(): void {
    const socket = this.#socket;
    if (socket === null || this.#failure !== null) return;
    for (let head = this.#outgoing[0]; head !== undefined; head = this.#outgoing[0]) {
      const written = socket.write(head);
      if (written < head.length) {
        this.#outgoing[0] = head.subarray(Math.max(written, 0));
        return;
      }
      this.#outgoing.shift();
    }
    for (const writer of this.#writers.splice(0)) writer.resolve();
  }

  /** Zamyka strumień i odrzuca oczekujące operacje. */
  close(): void {
    this.#fail(new RfbError("połączenie zamknięte"));
  }
}

/** To bufor ekranu w formacie RGBA z rejestrem pikseli otrzymanych od serwera. */
class Frame {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  readonly #painted: Uint8Array;
  #missing: number;

  /**
   * Tworzy bufor ekranu o zadanych wymiarach.
   *
   * @param width Szerokość ekranu w pikselach.
   * @param height Wysokość ekranu w pikselach.
   */
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8Array(width * height * BYTES_PER_PIXEL);
    this.#painted = new Uint8Array(width * height);
    this.#missing = width * height;
  }

  /** Informuje, czy każdy piksel ekranu został otrzymany. */
  get complete(): boolean {
    return this.#missing === 0;
  }

  /**
   * Sprawdza, czy prostokąt mieści się w granicach ekranu.
   *
   * @param x Współrzędna pozioma lewego górnego rogu.
   * @param y Współrzędna pionowa lewego górnego rogu.
   * @param width Szerokość prostokąta.
   * @param height Wysokość prostokąta.
   * @returns Wartość prawda, gdy prostokąt mieści się w granicach ekranu.
   */
  contains(x: number, y: number, width: number, height: number): boolean {
    return x + width <= this.width && y + height <= this.height;
  }

  #mark(x: number, y: number, width: number, height: number): void {
    for (let row = y; row < y + height; row += 1) {
      for (let index = row * this.width + x; index < row * this.width + x + width; index += 1) {
        if (this.#painted[index] === 0) {
          this.#painted[index] = 1;
          this.#missing -= 1;
        }
      }
    }
  }

  /**
   * Nanosi prostokąt obrazu w kodowaniu nieskompresowanym, przekształcając kolejność kanałów na format bufora.
   *
   * @param x Współrzędna pozioma prostokąta.
   * @param y Współrzędna pionowa prostokąta.
   * @param width Szerokość prostokąta.
   * @param height Wysokość prostokąta.
   * @param data Dane pikseli prostokąta.
   */
  paintRaw(x: number, y: number, width: number, height: number, data: Uint8Array): void {
    for (let row = 0; row < height; row += 1) {
      for (let column = 0; column < width; column += 1) {
        const source = (row * width + column) * BYTES_PER_PIXEL;
        const target = ((y + row) * this.width + x + column) * BYTES_PER_PIXEL;
        this.pixels[target] = data[source + 2] ?? 0;
        this.pixels[target + 1] = data[source + 1] ?? 0;
        this.pixels[target + 2] = data[source] ?? 0;
        this.pixels[target + 3] = 255;
      }
    }
    this.#mark(x, y, width, height);
  }

  /**
   * Kopiuje prostokąt obrazu z innego obszaru bufora przez bufor pośredni, ponieważ obszar źródłowy i docelowy mogą na
   * siebie zachodzić.
   *
   * @param x Współrzędna pozioma obszaru docelowego.
   * @param y Współrzędna pionowa obszaru docelowego.
   * @param width Szerokość prostokąta.
   * @param height Wysokość prostokąta.
   * @param sourceX Współrzędna pozioma obszaru źródłowego.
   * @param sourceY Współrzędna pionowa obszaru źródłowego.
   */
  copy(x: number, y: number, width: number, height: number, sourceX: number, sourceY: number): void {
    const rows: Uint8Array[] = [];
    for (let row = 0; row < height; row += 1) {
      const start = ((sourceY + row) * this.width + sourceX) * BYTES_PER_PIXEL;
      rows.push(this.pixels.slice(start, start + width * BYTES_PER_PIXEL));
    }
    rows.forEach((pixels, row) => this.pixels.set(pixels, ((y + row) * this.width + x) * BYTES_PER_PIXEL));
    this.#mark(x, y, width, height);
  }

  /** Zwraca obraz bufora w postaci oczekiwanej przez koder obrazu. */
  raster(): Raster {
    return { width: this.width, height: this.height, pixels: this.pixels };
  }
}

/** To opcje sesji protokołu: hasło, tryb współdzielony, maksymalny bok ekranu oraz maksymalna długość tekstu serwera. */
interface RfbOptions {
  password: string;
  shared: boolean;
  screenSideMax: number;
  textMaxBytes: number;
}

/** To sesja protokołu: strumień bajtów, bufor ekranu, nazwa serwera oraz opcje sesji. */
interface RfbSession {
  stream: RfbStream;
  frame: Frame;
  name: string;
  options: RfbOptions;
}

/** Składa komunikat klienta ustawiający format pikseli. */
function setPixelFormat(): Uint8Array {
  const message = new Uint8Array(4 + PIXEL_FORMAT.length);
  message[0] = CLIENT_SET_PIXEL_FORMAT;
  message.set(PIXEL_FORMAT, 4);
  return message;
}

/**
 * Składa komunikat klienta ustawiający listę obsługiwanych kodowań.
 *
 * @param encodings Lista kodowań w kolejności preferencji.
 * @returns Komunikat klienta.
 */
function setEncodings(encodings: readonly number[]): Uint8Array {
  const message = new Uint8Array(4 + encodings.length * 4);
  const data = view(message);
  message[0] = CLIENT_SET_ENCODINGS;
  data.setUint16(2, encodings.length);
  encodings.forEach((encoding, index) => data.setInt32(4 + index * 4, encoding));
  return message;
}

/**
 * Składa komunikat klienta żądający aktualizacji wskazanego prostokąta ekranu.
 *
 * @param incremental Znacznik żądania przyrostowego.
 * @param x Współrzędna pozioma prostokąta.
 * @param y Współrzędna pionowa prostokąta.
 * @param width Szerokość prostokąta.
 * @param height Wysokość prostokąta.
 * @returns Komunikat klienta.
 */
function updateRequest(incremental: boolean, x: number, y: number, width: number, height: number): Uint8Array {
  const message = new Uint8Array(10);
  const data = view(message);
  message[0] = CLIENT_UPDATE_REQUEST;
  message[1] = incremental ? 1 : 0;
  [x, y, width, height].forEach((value, index) => data.setUint16(2 + index * 2, value));
  return message;
}

/**
 * Składa komunikat klienta zdarzenia klawisza.
 *
 * @param down Znacznik wciśnięcia klawisza.
 * @param keysym Kod symbolu klawiatury.
 * @returns Komunikat klienta.
 */
function keyEvent(down: boolean, keysym: number): Uint8Array {
  const message = new Uint8Array(8);
  message[0] = CLIENT_KEY_EVENT;
  message[1] = down ? 1 : 0;
  view(message).setUint32(4, keysym);
  return message;
}

/**
 * Składa komunikat klienta zdarzenia wskaźnika.
 *
 * @param mask Maska przycisków wskaźnika.
 * @param x Współrzędna pozioma wskaźnika.
 * @param y Współrzędna pionowa wskaźnika.
 * @returns Komunikat klienta.
 */
function pointerEvent(mask: number, x: number, y: number): Uint8Array {
  const message = new Uint8Array(6);
  const data = view(message);
  message[0] = CLIENT_POINTER_EVENT;
  message[1] = mask;
  data.setUint16(2, x);
  data.setUint16(4, y);
  return message;
}

/**
 * Odczytuje tekst serwera o zadanej długości, ograniczając liczbę odczytanych bajtów i pomijając nadmiar.
 *
 * @param stream Strumień bajtów połączenia.
 * @param length Deklarowana długość tekstu w bajtach.
 * @param maxBytes Maksymalna liczba odczytanych bajtów.
 * @returns Odczytany tekst.
 */
async function readText(stream: RfbStream, length: number, maxBytes: number): Promise<string> {
  const shown = Math.min(length, maxBytes);
  const text = Buffer.from(await stream.read(shown)).toString("utf8");
  if (length > shown) await stream.skip(length - shown);
  return text;
}

/**
 * Odczytuje powód odmowy serwera poprzedzony jego długością.
 *
 * @param stream Strumień bajtów połączenia.
 * @param maxBytes Maksymalna liczba odczytanych bajtów.
 * @returns Odczytany powód odmowy.
 */
async function readReason(stream: RfbStream, maxBytes: number): Promise<string> {
  return readText(stream, view(await stream.read(4)).getUint32(0), maxBytes);
}

/**
 * Uzgadnia wersję protokołu z serwerem, wybierając najwyższą obsługiwaną wspólną wersję.
 *
 * @param stream Strumień bajtów połączenia.
 * @returns Numer wybranej podwersji protokołu.
 * @throws RfbError, gdy serwer nie przedstawi obsługiwanego protokołu.
 */
async function negotiateVersion(stream: RfbStream): Promise<number> {
  const greeting = Buffer.from(await stream.read(VERSION_BYTES)).toString("latin1");
  const match = /^RFB (\d{3})\.(\d{3})\n$/.exec(greeting);
  if (match === null) throw new RfbError("serwer nie przedstawił się protokołem RFB (" + JSON.stringify(greeting) + ")");
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major < 3) throw new RfbError("nieobsługiwana wersja RFB " + major + "." + minor);
  const chosen = major > 3 || minor >= 8 ? 8 : minor === 7 ? 7 : 3;
  await stream.write(Buffer.from("RFB 003.00" + chosen + "\n", "latin1"));
  return chosen;
}

/** Składa błąd braku obsługiwanego zabezpieczenia na podstawie zabezpieczeń oferowanych przez serwer. */
function unsupported(offered: readonly number[]): RfbError {
  return new RfbError("brak obsługiwanego zabezpieczenia (serwer: " + offered.join(", ") + "; klient: " + SECURITY_NONE + " None, " + SECURITY_VNC + " VNC Authentication)");
}

/**
 * Wybiera rodzaj zabezpieczenia uzgadniany z serwerem spośród obsługiwanych.
 *
 * @param stream Strumień bajtów połączenia.
 * @param minor Podwersja protokołu.
 * @param textMaxBytes Maksymalna długość tekstu serwera.
 * @returns Wybrany rodzaj zabezpieczenia.
 * @throws RfbError, gdy serwer odrzuci połączenie albo nie zaoferuje obsługiwanego zabezpieczenia.
 */
async function chooseSecurity(stream: RfbStream, minor: number, textMaxBytes: number): Promise<number> {
  if (minor === 3) {
    const type = view(await stream.read(4)).getUint32(0);
    if (type === SECURITY_INVALID) throw new RfbError("serwer odrzucił połączenie: " + (await readReason(stream, textMaxBytes)));
    if (type !== SECURITY_NONE && type !== SECURITY_VNC) throw unsupported([type]);
    return type;
  }
  const count = (await stream.read(1))[0] ?? 0;
  if (count === 0) throw new RfbError("serwer odrzucił połączenie: " + (await readReason(stream, textMaxBytes)));
  const offered = [...(await stream.read(count))];
  const type = offered.includes(SECURITY_NONE) ? SECURITY_NONE : offered.includes(SECURITY_VNC) ? SECURITY_VNC : SECURITY_INVALID;
  if (type === SECURITY_INVALID) throw unsupported(offered);
  await stream.write(Uint8Array.of(type));
  return type;
}

/**
 * Przeprowadza uwierzytelnienie oraz odczytuje jego wynik; wersje bez uwierzytelnienia nie wysyłają wyniku, a powód
 * odmowy podaje dopiero najnowsza wersja protokołu.
 *
 * @param stream Strumień bajtów połączenia.
 * @param minor Podwersja protokołu.
 * @param type - Rodzaj zabezpieczenia.
 * @param options Opcje sesji protokołu.
 * @throws RfbError, gdy uwierzytelnienie zostanie odrzucone.
 */
async function authenticate(stream: RfbStream, minor: number, type: number, options: RfbOptions): Promise<void> {
  if (type === SECURITY_VNC) await stream.write(vncAuthResponse(options.password, await stream.read(CHALLENGE_BYTES)));
  else if (minor < 8) return;
  if (view(await stream.read(4)).getUint32(0) === 0) return;
  const reason = minor >= 8 ? await readReason(stream, options.textMaxBytes) : "";
  const subject = type === SECURITY_VNC ? "uwierzytelnienie VNC odrzucone" : "serwer odrzucił połączenie";
  throw new RfbError(subject + (reason !== "" ? ": " + reason : type === SECURITY_VNC ? " (złe hasło)" : ""));
}

/**
 * Weryfikuje wymiary ekranu zgłoszone przez serwer.
 *
 * @param width Szerokość ekranu w pikselach.
 * @param height Wysokość ekranu w pikselach.
 * @param sideMax Maksymalny dopuszczalny bok ekranu w pikselach.
 * @throws RfbError, gdy ekran jest pusty albo przekracza dopuszczalny bok.
 */
function checkScreen(width: number, height: number, sideMax: number): void {
  if (width === 0 || height === 0) throw new RfbError("serwer zgłosił pusty ekran " + width + "x" + height);
  if (width > sideMax || height > sideMax) throw new RfbError("ekran " + width + "x" + height + " przekracza limit " + sideMax + " px boku");
}

/**
 * Przeprowadza uzgodnienie wersji, zabezpieczeń oraz inicjalizacji sesji; po nim serwer wysyła piksele w ustalonym formacie.
 *
 * @param stream Strumień bajtów połączenia.
 * @param options Opcje sesji protokołu.
 * @returns Sesja protokołu wraz z buforem ekranu.
 * @throws RfbError, gdy uzgodnienie sesji nie powiedzie się.
 */
async function handshake(stream: RfbStream, options: RfbOptions): Promise<RfbSession> {
  const minor = await negotiateVersion(stream);
  await authenticate(stream, minor, await chooseSecurity(stream, minor, options.textMaxBytes), options);
  await stream.write(Uint8Array.of(options.shared ? 1 : 0));
  const init = view(await stream.read(SERVER_INIT_BYTES));
  const name = await readText(stream, init.getUint32(20), options.textMaxBytes);
  const [width, height] = [init.getUint16(0), init.getUint16(2)];
  checkScreen(width, height, options.screenSideMax);
  await stream.write(Buffer.concat([setPixelFormat(), setEncodings([ENCODING_RAW, ENCODING_COPY_RECT, ENCODING_DESKTOP_SIZE])]));
  return { stream, frame: new Frame(width, height), name, options };
}

/**
 * Odbiera i nanosi pojedynczy prostokąt aktualizacji ekranu albo zmienia rozmiar ekranu.
 *
 * @param session Sesja protokołu.
 * @throws RfbError, gdy prostokąt wykracza poza ekran albo kodowanie nie jest obsługiwane.
 */
async function readRectangle(session: RfbSession): Promise<void> {
  const header = view(await session.stream.read(RECT_HEADER_BYTES));
  const [x, y, width, height] = [header.getUint16(0), header.getUint16(2), header.getUint16(4), header.getUint16(6)];
  const encoding = header.getInt32(8);
  if (encoding === ENCODING_DESKTOP_SIZE) {
    checkScreen(width, height, session.options.screenSideMax);
    session.frame = new Frame(width, height);
    return;
  }
  if (!session.frame.contains(x, y, width, height)) throw new RfbError("prostokąt " + x + "," + y + " " + width + "x" + height + " poza ekranem " + session.frame.width + "x" + session.frame.height);
  if (encoding === ENCODING_RAW) return session.frame.paintRaw(x, y, width, height, await session.stream.read(width * height * BYTES_PER_PIXEL));
  if (encoding !== ENCODING_COPY_RECT) throw new RfbError("nieobsługiwane kodowanie prostokąta: " + encoding);
  const source = view(await session.stream.read(4));
  const [sourceX, sourceY] = [source.getUint16(0), source.getUint16(2)];
  if (!session.frame.contains(sourceX, sourceY, width, height)) throw new RfbError("źródło CopyRect " + sourceX + "," + sourceY + " poza ekranem");
  session.frame.copy(x, y, width, height, sourceX, sourceY);
}

/**
 * Odbiera pojedynczy komunikat serwera; zwraca prawdę, gdy był to komunikat aktualizacji ekranu. Dzwonek, paletę barw
 * oraz schowek serwera pomija.
 *
 * @param session Sesja protokołu.
 * @returns Wartość prawda, gdy odebrano komunikat aktualizacji ekranu.
 * @throws RfbError, gdy komunikat serwera nie jest obsługiwany.
 */
async function readServerMessage(session: RfbSession): Promise<boolean> {
  const stream = session.stream;
  const type = (await stream.read(1))[0] ?? -1;
  if (type === SERVER_UPDATE) {
    const count = view(await stream.read(3)).getUint16(1);
    for (let index = 0; index < count; index += 1) await readRectangle(session);
    return true;
  }
  if (type === SERVER_COLOUR_MAP) await stream.skip(view(await stream.read(5)).getUint16(3) * COLOUR_ENTRY_BYTES);
  else if (type === SERVER_CUT_TEXT) await stream.skip(view(await stream.read(7)).getUint32(3));
  else if (type !== SERVER_BELL) throw new RfbError("nieobsługiwany komunikat serwera: " + type);
  return false;
}

/**
 * Przechwytuje pełny obraz ekranu, powtarzając żądanie bez przyrostu, aż każdy piksel bieżącego rozmiaru ekranu zostanie odebrany.
 *
 * @param session Sesja protokołu.
 * @returns Bufor ekranu z pełnym obrazem.
 */
async function captureFrame(session: RfbSession): Promise<Frame> {
  for (;;) {
    await session.stream.write(updateRequest(false, 0, 0, session.frame.width, session.frame.height));
    while (!(await readServerMessage(session)));
    if (session.frame.complete) return session.frame;
  }
}

/**
 * Potwierdza przetworzenie zdarzeń; serwer obsługuje komunikaty po kolei, dlatego odpowiedź na żądanie najmniejszego
 * prostokąta przychodzi po nich.
 *
 * @param session Sesja protokołu.
 */
async function confirmEvents(session: RfbSession): Promise<void> {
  await session.stream.write(updateRequest(false, 0, 0, 1, 1));
  while (!(await readServerMessage(session)));
}

export { RfbError, RfbStream, Limit, Frame, handshake, captureFrame, confirmEvents, setPixelFormat, setEncodings, updateRequest, keyEvent, pointerEvent, PIXEL_FORMAT };
export type { RfbOptions, RfbSession };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
