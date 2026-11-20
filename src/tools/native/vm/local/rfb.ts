// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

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

/** Format pikseli klienta: 32 bpp, głębia 24, little-endian, true colour, kanały 8-bitowe R<<16, G<<8, B. */
const PIXEL_FORMAT = [32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0];

class RfbError extends Error {}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Granica operacji: limit czasu z zegara wykonawcy i przerwanie sygnałem; przyczyna trafia do `signal.reason`. */
class Limit {
  readonly #controller = new AbortController();
  readonly #clock: Clock;
  readonly #external: AbortSignal;
  readonly #cancelTimer: () => void;
  readonly #onExternal = (): void => this.#stop("przerwane");

  constructor(clock: Clock, timeoutMs: number, external: AbortSignal) {
    this.#clock = clock;
    this.#external = external;
    this.#cancelTimer = clock.setTimeout(() => this.#stop("przekroczony czas (" + formatDuration(timeoutMs) + ")"), Math.max(0, timeoutMs), { unref: true });
    if (external.aborted) this.#stop("przerwane");
    else external.addEventListener("abort", this.#onExternal, { once: true });
  }

  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  #stop(reason: string): void {
    if (!this.signal.aborted) this.#controller.abort(new RfbError(reason));
  }

  /** Wynik obietnicy albo przyczyna granicy, gdy granica zadziała wcześniej. */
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

  /** Pauza odmierzana zegarem wykonawcy; granica przerywa ją od razu. */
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

  dispose(): void {
    this.#cancelTimer();
    this.#external.removeEventListener("abort", this.#onExternal);
  }
}

interface Waiter {
  size: number;
  skip: boolean;
  resolve: (bytes: Uint8Array) => void;
  reject: (error: unknown) => void;
}

interface Writer {
  resolve: () => void;
  reject: (error: unknown) => void;
}

/** Strumień bajtów połączenia TCP z odczytem dokładnej liczby bajtów i zapisem odpornym na zapełniony bufor gniazda. */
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

  read(size: number): Promise<Uint8Array> {
    return this.#wait(size, false);
  }

  async skip(size: number): Promise<void> {
    await this.#wait(size, true);
  }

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

  close(): void {
    this.#fail(new RfbError("połączenie zamknięte"));
  }
}

/** Bufor ekranu RGBA z rejestrem pikseli otrzymanych od serwera. */
class Frame {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  readonly #painted: Uint8Array;
  #missing: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8Array(width * height * BYTES_PER_PIXEL);
    this.#painted = new Uint8Array(width * height);
    this.#missing = width * height;
  }

  get complete(): boolean {
    return this.#missing === 0;
  }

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

  /** Prostokąt Raw w formacie `PIXEL_FORMAT` (bajty B, G, R, wypełnienie). */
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

  /** CopyRect: kopia przez bufor pośredni, bo obszar źródłowy i docelowy mogą na siebie zachodzić. */
  copy(x: number, y: number, width: number, height: number, sourceX: number, sourceY: number): void {
    const rows: Uint8Array[] = [];
    for (let row = 0; row < height; row += 1) {
      const start = ((sourceY + row) * this.width + sourceX) * BYTES_PER_PIXEL;
      rows.push(this.pixels.slice(start, start + width * BYTES_PER_PIXEL));
    }
    rows.forEach((pixels, row) => this.pixels.set(pixels, ((y + row) * this.width + x) * BYTES_PER_PIXEL));
    this.#mark(x, y, width, height);
  }

  raster(): Raster {
    return { width: this.width, height: this.height, pixels: this.pixels };
  }
}

interface RfbOptions {
  password: string;
  shared: boolean;
  screenSideMax: number;
  textMaxBytes: number;
}

interface RfbSession {
  stream: RfbStream;
  frame: Frame;
  name: string;
  options: RfbOptions;
}

function setPixelFormat(): Uint8Array {
  const message = new Uint8Array(4 + PIXEL_FORMAT.length);
  message[0] = CLIENT_SET_PIXEL_FORMAT;
  message.set(PIXEL_FORMAT, 4);
  return message;
}

function setEncodings(encodings: readonly number[]): Uint8Array {
  const message = new Uint8Array(4 + encodings.length * 4);
  const data = view(message);
  message[0] = CLIENT_SET_ENCODINGS;
  data.setUint16(2, encodings.length);
  encodings.forEach((encoding, index) => data.setInt32(4 + index * 4, encoding));
  return message;
}

function updateRequest(incremental: boolean, x: number, y: number, width: number, height: number): Uint8Array {
  const message = new Uint8Array(10);
  const data = view(message);
  message[0] = CLIENT_UPDATE_REQUEST;
  message[1] = incremental ? 1 : 0;
  [x, y, width, height].forEach((value, index) => data.setUint16(2 + index * 2, value));
  return message;
}

function keyEvent(down: boolean, keysym: number): Uint8Array {
  const message = new Uint8Array(8);
  message[0] = CLIENT_KEY_EVENT;
  message[1] = down ? 1 : 0;
  view(message).setUint32(4, keysym);
  return message;
}

function pointerEvent(mask: number, x: number, y: number): Uint8Array {
  const message = new Uint8Array(6);
  const data = view(message);
  message[0] = CLIENT_POINTER_EVENT;
  message[1] = mask;
  data.setUint16(2, x);
  data.setUint16(4, y);
  return message;
}

async function readText(stream: RfbStream, length: number, maxBytes: number): Promise<string> {
  const shown = Math.min(length, maxBytes);
  const text = Buffer.from(await stream.read(shown)).toString("utf8");
  if (length > shown) await stream.skip(length - shown);
  return text;
}

async function readReason(stream: RfbStream, maxBytes: number): Promise<string> {
  return readText(stream, view(await stream.read(4)).getUint32(0), maxBytes);
}

/** Wersja odpowiedzi: 3.8 dla serwera 3.8 i nowszego, 3.7 dla 3.7, w pozostałych przypadkach 3.3. */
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

function unsupported(offered: readonly number[]): RfbError {
  return new RfbError("brak obsługiwanego zabezpieczenia (serwer: " + offered.join(", ") + "; klient: " + SECURITY_NONE + " None, " + SECURITY_VNC + " VNC Authentication)");
}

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

/** Wynik zabezpieczeń: RFB 3.3 i 3.7 bez uwierzytelnienia go nie wysyłają, powód odmowy podaje dopiero 3.8. */
async function authenticate(stream: RfbStream, minor: number, type: number, options: RfbOptions): Promise<void> {
  if (type === SECURITY_VNC) await stream.write(vncAuthResponse(options.password, await stream.read(CHALLENGE_BYTES)));
  else if (minor < 8) return;
  if (view(await stream.read(4)).getUint32(0) === 0) return;
  const reason = minor >= 8 ? await readReason(stream, options.textMaxBytes) : "";
  const subject = type === SECURITY_VNC ? "uwierzytelnienie VNC odrzucone" : "serwer odrzucił połączenie";
  throw new RfbError(subject + (reason !== "" ? ": " + reason : type === SECURITY_VNC ? " (złe hasło)" : ""));
}

function checkScreen(width: number, height: number, sideMax: number): void {
  if (width === 0 || height === 0) throw new RfbError("serwer zgłosił pusty ekran " + width + "x" + height);
  if (width > sideMax || height > sideMax) throw new RfbError("ekran " + width + "x" + height + " przekracza limit " + sideMax + " px boku");
}

/** Uzgodnienie wersji, zabezpieczeń i inicjalizacji; po nim serwer wysyła piksele w formacie `PIXEL_FORMAT`. */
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

/** Jeden komunikat serwera; `true`, gdy był to FramebufferUpdate. Dzwonek, paletę i schowek serwera pomija. */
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

/** Pełny ekran: żądanie bez przyrostu powtarzane, aż każdy piksel bieżącego rozmiaru ekranu przyjdzie od serwera. */
async function captureFrame(session: RfbSession): Promise<Frame> {
  for (;;) {
    await session.stream.write(updateRequest(false, 0, 0, session.frame.width, session.frame.height));
    while (!(await readServerMessage(session)));
    if (session.frame.complete) return session.frame;
  }
}

/** Potwierdzenie przetworzenia zdarzeń: serwer obsługuje komunikaty po kolei, więc odpowiedź na żądanie 1x1 przychodzi po nich. */
async function confirmEvents(session: RfbSession): Promise<void> {
  await session.stream.write(updateRequest(false, 0, 0, 1, 1));
  while (!(await readServerMessage(session)));
}

export { RfbError, RfbStream, Limit, Frame, handshake, captureFrame, confirmEvents, setPixelFormat, setEncodings, updateRequest, keyEvent, pointerEvent, PIXEL_FORMAT };
export type { RfbOptions, RfbSession };
