// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł gniazda usługi hasła Danaco Official. Odpowiada za drogę hooka do programu hasła bez
// `sudo`: klient wysyła „<polecenie> <sesja>\n<treść>” do gniazda uniksowego roota i odczytuje
// wiersze wyniku, a usługa sprawdza konto rozmówcy (SO_PEERCRED), kształt i rozmiar żądania,
// kolejkuje próby `unlock` blokadą pliku i wykonuje przebieg programu hasła. Port
// `guards/password_socket.py`.

import { dlopen, FFIType, ptr } from "bun:ffi";
import { closeSync, constants, openSync, readFileSync, readSync, writeSync } from "node:fs";
import { connect } from "node:net";
import type { Socket } from "node:net";
import { join } from "node:path";
import { flockFileLock } from "../../../shared/file-lock.ts";
import type { FileLock } from "../../../shared/file-lock.ts";
import { pythonStrip } from "../python-format.ts";
import {
  COMMANDS,
  INTERNAL_ERROR_CODE,
  SESSION,
  USAGE_ERROR_CODE,
  log as passwordLog,
  parseResultRows,
  resultRows,
  runFlow,
} from "./password.ts";
import type { FlowResult, PasswordContext } from "./password.ts";
import { pythonErrorRepr } from "./python-os.ts";

// --- Stałe gniazda ---
/** Największy rozmiar żądania (bajty). */
const MAX_TASK = 4096;

/** Czas (sekundy) odczytu żądania przez usługę. */
const READ_TIME = 10;

/** Czas (sekundy) oczekiwania klienta na odpowiedź. */
const RESPONSE_TIME = 35;

/** Czas (sekundy) oczekiwania próby `unlock` na swoją kolej. */
const QUEUE_TIME = 25;

/** Odstęp (sekundy) kolejnych prób zajęcia blokady kolejki. */
const QUEUE_STEP = 0.05;

/** Domyślny UID nieprzypisanego roota w przestrzeni użytkownika sandbox. */
const DEFAULT_OVERFLOW_UID = 65534;

/** Poziom gniazda i opcja poświadczeń rozmówcy w Linuksie (`SOL_SOCKET`, `SO_PEERCRED`). */
const SOL_SOCKET = 1;

/** Opcja poświadczeń rozmówcy (`SO_PEERCRED`). */
const SO_PEERCRED = 17;

/** Zdarzenie gotowości do odczytu (`POLLIN`). */
const POLL_INPUT = 1;

/** Zamknięcie gniazda w obu kierunkach (`SHUT_RDWR`). */
const SHUT_BOTH = 2;

/** Teksty dziennika odmów usługi; brak kluczy w `messages.json`. */
const SOCKET_LOG = {
  uidRefused: (uid: number): string => "odmowa: uid " + String(uid) + " nie może używać gniazda hasła",
  tooLarge: (account: string): string => "odmowa: żądanie konta " + account + " za duże albo niedokończone",
  badShape: (account: string): string => "odmowa: żądanie konta " + account + " w złym kształcie",
  queueFull: (account: string): string => "odmowa: kolejka prób odblokowania pełna (konto " + account + ")",
  internal: (description: string): string => "błąd wewnętrzny gniazda: " + description,
  rootOnly: "danaco-password-socket działa wyłącznie jako root (jednostka systemd).",
  notSocket: "danaco-password-socket: stdin nie jest gniazdem unixowym (uruchamia je systemd).",
} as const;

// --- Poświadczenia rozmówcy ---
/** Poświadczenia drugiej strony połączenia według jądra: PID, UID i GID. */
type PeerCredentials = [number, number, number];

/** Funkcje biblioteki systemowej potrzebne usłudze: `getsockopt`, `poll` i `shutdown`. */
interface SocketLibrary {
  getsockopt: (descriptor: number, level: number, name: number, value: number, length: number) => number;
  poll: (descriptors: number, count: number, timeout: number) => number;
  shutdown: (descriptor: number, how: number) => number;
}

/** Pamięć podręczna funkcji biblioteki systemowej (`null`: biblioteka niedostępna). */
let cachedLibrary: SocketLibrary | null | undefined;

/** Zwraca funkcje gniazd z biblioteki systemowej albo `null`. */
function socketLibrary(): SocketLibrary | null {
  if (cachedLibrary !== undefined) return cachedLibrary;
  cachedLibrary = null;
  for (const name of ["libc.so.6", "libc.musl-x86_64.so.1", "libc.so"]) {
    try {
      const library = dlopen(name, {
        getsockopt: { args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
        poll: { args: [FFIType.ptr, FFIType.u64, FFIType.i32], returns: FFIType.i32 },
        shutdown: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
      });
      cachedLibrary = {
        getsockopt: (descriptor, level, option, value, length) => library.symbols.getsockopt(descriptor, level, option, value, length),
        poll: (descriptors, count, timeout) => library.symbols.poll(descriptors, count, timeout),
        shutdown: (descriptor, how) => library.symbols.shutdown(descriptor, how),
      };
      break;
    } catch {
      continue;
    }
  }
  return cachedLibrary;
}

/** Zgłasza błąd systemu z kodem, jak `OSError` Pythona. */
function systemError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

/** Odczytuje SO_PEERCRED deskryptora gniazda uniksowego. */
function descriptorCredentials(descriptor: number): PeerCredentials {
  const library = socketLibrary();
  if (library === null) throw systemError("ENOTSOCK", "getsockopt unavailable");
  const value = new Int32Array(3);
  const length = new Uint32Array([12]);
  if (library.getsockopt(descriptor, SOL_SOCKET, SO_PEERCRED, Number(ptr(value)), Number(ptr(length))) !== 0) {
    throw systemError("ENOTSOCK", "Socket operation on non-socket");
  }
  return [value[0] ?? 0, value[1] ?? 0, value[2] ?? 0];
}

/** Zwraca deskryptor gniazda `node:net` (uchwyt silnika). */
function socketDescriptor(socket: Socket): number {
  const handle = (socket as unknown as { _handle?: { fd?: unknown } })._handle;
  if (typeof handle?.fd !== "number" || handle.fd < 0) throw systemError("EBADF", "socket has no descriptor");
  return handle.fd;
}

/** Zwraca poświadczenia rozmówcy gniazda `node:net`. */
function socketCredentials(socket: Socket): PeerCredentials {
  return descriptorCredentials(socketDescriptor(socket));
}

// --- Połączenie ---
/**
 * Jedno połączenie gniazda: poświadczenia rozmówcy, odczyt do końca zapisu, wysyłka i zamknięcie.
 */
interface SocketConnection {
  credentials(): PeerCredentials;
  readToEnd(limit: number, timeoutSeconds: number): Promise<Uint8Array>;
  sendAll(data: Uint8Array, timeoutSeconds: number): Promise<void>;
  shutdownWrite(): void;
  close(): void;
}

/** Połączenie oparte na gnieździe `node:net` z buforem odebranych danych. */
class NetConnection implements SocketConnection {
  readonly #socket: Socket;
  readonly #chunks: Buffer[] = [];
  readonly #credentials: (socket: Socket) => PeerCredentials;
  #ended = false;
  #failure: Error | null = null;
  #wake: (() => void) | null = null;

  /** Obejmuje gniazdo; dane i koniec zapisu drugiej strony trafiają do bufora. */
  constructor(socket: Socket, credentials: (socket: Socket) => PeerCredentials = socketCredentials) {
    this.#socket = socket;
    this.#credentials = credentials;
    socket.on("data", (chunk: Buffer) => {
      this.#chunks.push(chunk);
      this.#notify();
    });
    socket.on("end", () => {
      this.#ended = true;
      this.#notify();
    });
    socket.on("error", (error: Error) => {
      this.#failure = error;
      this.#notify();
    });
    socket.on("close", () => {
      this.#ended = true;
      this.#notify();
    });
  }

  /** Budzi oczekujący odczyt. */
  #notify(): void {
    const wake = this.#wake;
    this.#wake = null;
    if (wake !== null) wake();
  }

  /** Zwraca poświadczenia rozmówcy według jądra. */
  credentials(): PeerCredentials {
    return this.#credentials(this.#socket);
  }

  /**
   * Czyta do końca zapisu drugiej strony albo ponad limit; brak danych przez limit czasu to błąd.
   */
  async readToEnd(limit: number, timeoutSeconds: number): Promise<Uint8Array> {
    let total = 0;
    const taken: Buffer[] = [];
    while (total <= limit) {
      const chunk = this.#chunks.shift();
      if (chunk !== undefined) {
        taken.push(chunk);
        total += chunk.length;
        continue;
      }
      if (this.#failure !== null) throw this.#failure;
      if (this.#ended) break;
      const woken = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), timeoutSeconds * 1000);
        this.#wake = () => {
          clearTimeout(timer);
          resolve(true);
        };
      });
      if (!woken) throw systemError("ETIMEDOUT", "timed out");
    }
    return Buffer.concat(taken);
  }

  /** Wysyła wszystkie dane; błąd albo przekroczenie czasu jest zgłaszane. */
  async sendAll(data: Uint8Array, timeoutSeconds: number): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(systemError("ETIMEDOUT", "timed out")), timeoutSeconds * 1000);
      this.#socket.write(data, (error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      });
    });
  }

  /** Zamyka zapis (druga strona dostaje koniec danych). */
  shutdownWrite(): void {
    this.#socket.end();
  }

  /** Zamyka połączenie. */
  close(): void {
    this.#socket.destroy();
  }
}

// --- Klient (hook) ---
/** Zależności klienta: ścieżka gniazda, katalog `/proc` i poświadczenia serwera. */
interface SocketClient {
  socketPath: string;
  procRoot: string;
  credentials?: (socket: Socket) => PeerCredentials;
}

/** Zwraca UID, który jądro pokazuje w sandbox zamiast nieprzypisanego roota. */
function overflowUid(procRoot: string): number {
  try {
    const text = pythonStrip(new TextDecoder("ascii").decode(readFileSync(join(procRoot, "sys/kernel/overflowuid"))));
    if (!/^[+-]?[0-9]+$/.test(text)) return DEFAULT_OVERFLOW_UID;
    return Number(text);
  } catch {
    return DEFAULT_OVERFLOW_UID;
  }
}

/** Czy po drugiej stronie połączenia stoi root (także nieprzypisany root sandbox). */
function serverIsRoot(connection: SocketConnection, procRoot: string): boolean {
  const uid = connection.credentials()[1];
  return uid === 0 || uid === overflowUid(procRoot);
}

/** Łączy z gniazdem uniksowym; zwraca gniazdo albo błąd połączenia. */
function connectSocket(path: string, timeoutSeconds: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect(path);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(systemError("ETIMEDOUT", "timed out"));
    }, timeoutSeconds * 1000);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/**
 * Czy błąd połączenia oznacza brak dostępnej usługi (brak pliku, odmowa połączenia, brak
 * uprawnień).
 */
function serviceUnavailable(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "ENOENT" || code === "ECONNREFUSED" || code === "EACCES" || code === "EPERM";
}

/**
 * Wysyła polecenie hasła do usługi gniazda; zwraca kod wyniku i serwery niewysłane, `[-1, []]` przy
 * błędzie po połączeniu albo `null`, gdy gniazda nie ma lub nie można do niego dotrzeć.
 */
async function invokeSocket(client: SocketClient, command: string, session: string, content: string, timeoutSeconds = RESPONSE_TIME): Promise<FlowResult | null> {
  const request = Buffer.from(command + " " + session + "\n" + content, "utf8");
  let socket: Socket;
  try {
    socket = await connectSocket(client.socketPath, timeoutSeconds);
  } catch (error) {
    return serviceUnavailable(error) ? null : [-1, []];
  }
  const connection = new NetConnection(socket, client.credentials ?? socketCredentials);
  let answer: string;
  try {
    if (!serverIsRoot(connection, client.procRoot)) return [-1, []];
    await connection.sendAll(request, timeoutSeconds);
    connection.shutdownWrite();
    answer = new TextDecoder("utf-8").decode(await connection.readToEnd(4096, timeoutSeconds));
  } catch {
    return [-1, []];
  } finally {
    connection.close();
  }
  return parseResultRows(answer);
}

// --- Usługa (root) ---
/** Konto systemowe: nazwa i grupa główna. */
interface SystemUser {
  name: string;
  gid: number;
}

/** Grupa systemowa: numer i członkowie dodatkowi. */
interface SystemGroup {
  gid: number;
  members: readonly string[];
}

/** Wykaz kont i grup systemu (odpowiednik modułów `pwd` i `grp`). */
interface UserDirectory {
  userById(uid: number): SystemUser | null;
  groupByName(name: string): SystemGroup | null;
}

/** Czyta wiersze pliku wykazu (`/etc/passwd`, `/etc/group`) rozdzielone dwukropkami. */
function directoryRows(path: string): string[][] {
  try {
    return readFileSync(path, "utf8").split("\n").filter((line) => line !== "" && !line.startsWith("#")).map((line) => line.split(":"));
  } catch {
    return [];
  }
}

/** Tworzy wykaz kont i grup z plików `passwd` i `group` w podanym katalogu. */
function fileUserDirectory(directory = "/etc"): UserDirectory {
  return {
    userById(uid) {
      const row = directoryRows(join(directory, "passwd")).find((fields) => Number(fields[2]) === uid && fields[2] !== "");
      return row === undefined ? null : { name: row[0] ?? "", gid: Number(row[3]) };
    },
    groupByName(name) {
      const row = directoryRows(join(directory, "group")).find((fields) => fields[0] === name);
      if (row === undefined) return null;
      return { gid: Number(row[2]), members: (row[3] ?? "").split(",").filter((member) => member !== "") };
    },
  };
}

/** Otoczenie usługi: przebieg hasła, wykaz kont, grupy tożsamości, blokada kolejki i zegar. */
interface SocketService {
  password: PasswordContext;
  users: UserDirectory;
  identityGroups: () => readonly string[];
  lockFile: string;
  lock: FileLock;
  monotonic: () => number;
  sleep: (seconds: number) => void;
}

/**
 * Zwraca nazwę konta, gdy to root albo członek grupy tożsamości (główny lub dodatkowy); inaczej
 * `null`.
 */
function accountAllowed(service: SocketService, uid: number): string | null {
  const account = service.users.userById(uid);
  if (account === null) return null;
  if (uid === 0) return account.name;
  for (const name of service.identityGroups()) {
    const group = service.users.groupByName(name);
    if (group === null) continue;
    if (group.members.includes(account.name) || account.gid === group.gid) return account.name;
  }
  return null;
}

/** Czyta żądanie do końca zapisu klienta; `null`, gdy za duże albo klient nie skończył w czasie. */
async function loadTask(connection: SocketConnection): Promise<Uint8Array | null> {
  let raw: Uint8Array;
  try {
    raw = await connection.readToEnd(MAX_TASK, READ_TIME);
  } catch {
    return null;
  }
  return raw.length <= MAX_TASK ? raw : null;
}

/** Rozbiera żądanie „<polecenie> <sesja>\n<treść>”; zły kształt albo kodowanie daje `null`. */
function parseTask(raw: Uint8Array): [string, string, string] | null {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    return null;
  }
  const newline = text.indexOf("\n");
  const header = newline < 0 ? text : text.slice(0, newline);
  const content = newline < 0 ? "" : text.slice(newline + 1);
  const parts = header.split(" ");
  if (parts.length !== 2 || !COMMANDS.includes(parts[0] ?? "") || !SESSION.test(parts[1] ?? "")) return null;
  return [parts[0] ?? "", parts[1] ?? "", pythonStrip(content)];
}

/** Wykonuje przebieg w kolejce prób `unlock`; `null`, gdy kolejka nie zwolniła się w czasie. */
function inQueue(service: SocketService, action: () => FlowResult): FlowResult | null {
  closeSync(openSync(service.lockFile, constants.O_RDWR | constants.O_CREAT, 0o600));
  const deadline = service.monotonic() + QUEUE_TIME;
  for (;;) {
    const attempt = service.lock.tryExclusive(service.lockFile, action);
    if (attempt.ok) return attempt.value;
    if (service.monotonic() >= deadline) return null;
    service.sleep(QUEUE_STEP);
  }
}

/** Wykonuje żądanie konta o danym UID i zwraca kod wyniku oraz serwery niewysłane. */
function executeTask(service: SocketService, raw: Uint8Array | null, uid: number): FlowResult {
  const context = service.password;
  const account = accountAllowed(service, uid);
  if (account === null) {
    passwordLog(context, SOCKET_LOG.uidRefused(uid));
    return [USAGE_ERROR_CODE, []];
  }
  if (raw === null) {
    passwordLog(context, SOCKET_LOG.tooLarge(account));
    return [USAGE_ERROR_CODE, []];
  }
  const task = parseTask(raw);
  if (task === null) {
    passwordLog(context, SOCKET_LOG.badShape(account));
    return [USAGE_ERROR_CODE, []];
  }
  const [command, session, content] = task;
  context.interlocutorAccount = account;
  const argv = ["danaco-password", command, session];
  if (command !== "unlock") return runFlow(context, argv, content);
  const result = inQueue(service, () => runFlow(context, argv, content));
  if (result === null) {
    passwordLog(context, SOCKET_LOG.queueFull(account));
    return [INTERNAL_ERROR_CODE, []];
  }
  return result;
}

/** Obsługuje jedno połączenie; zawsze odpowiada wierszem `wynik=<kod>` i zwraca kod. */
async function handleConnection(service: SocketService, connection: SocketConnection): Promise<number> {
  let result: FlowResult;
  try {
    const [pid, uid] = connection.credentials();
    service.password.interlocutorPid = pid;
    result = executeTask(service, await loadTask(connection), uid);
  } catch (error) {
    passwordLog(service.password, SOCKET_LOG.internal(pythonErrorRepr(error)));
    result = [INTERNAL_ERROR_CODE, []];
  }
  const [code, unsent] = result;
  try {
    await connection.sendAll(Buffer.from(resultRows(code, unsent), "utf8"), RESPONSE_TIME);
    connection.shutdownWrite();
  } catch {
    return code;
  }
  return code;
}

/** Wynik programu usługi: kod wyjścia i wyjście błędów. */
interface SocketRun {
  exitCode: number;
  stderr: string;
}

/** Uruchamia usługę dla połączenia z deskryptora 0 (aktywacja gniazdem systemd); wyłącznie root. */
async function passwordSocketMain(service: SocketService, effectiveUid: number, open: () => SocketConnection): Promise<SocketRun> {
  if (effectiveUid !== 0) return { exitCode: USAGE_ERROR_CODE, stderr: SOCKET_LOG.rootOnly + "\n" };
  let connection: SocketConnection;
  try {
    connection = open();
    connection.credentials();
  } catch {
    return { exitCode: USAGE_ERROR_CODE, stderr: SOCKET_LOG.notSocket + "\n" };
  }
  await handleConnection(service, connection);
  connection.close();
  return { exitCode: 0, stderr: "" };
}

/** Połączenie na deskryptorze gniazda (stdin usługi): odczyt i zapis wywołaniami systemowymi. */
class DescriptorConnection implements SocketConnection {
  readonly #descriptor: number;

  /** Obejmuje deskryptor gniazda uniksowego. */
  constructor(descriptor: number) {
    this.#descriptor = descriptor;
  }

  /** Zwraca poświadczenia rozmówcy według jądra. */
  credentials(): PeerCredentials {
    return descriptorCredentials(this.#descriptor);
  }

  /** Czeka, aż deskryptor będzie gotowy do odczytu; `false` po upływie czasu. */
  #readable(timeoutSeconds: number): boolean {
    const library = socketLibrary();
    if (library === null) return true;
    const entry = new Int32Array([this.#descriptor, POLL_INPUT]);
    return library.poll(Number(ptr(entry)), 1, Math.round(timeoutSeconds * 1000)) > 0;
  }

  /**
   * Czyta do końca zapisu drugiej strony albo ponad limit; brak danych przez limit czasu to błąd.
   */
  async readToEnd(limit: number, timeoutSeconds: number): Promise<Uint8Array> {
    const chunks: Buffer[] = [];
    let total = 0;
    while (total <= limit) {
      if (!this.#readable(timeoutSeconds)) throw systemError("ETIMEDOUT", "timed out");
      const chunk = Buffer.alloc(4096);
      const count = readSync(this.#descriptor, chunk, 0, chunk.length, null);
      if (count === 0) break;
      chunks.push(chunk.subarray(0, count));
      total += count;
    }
    return Buffer.concat(chunks);
  }

  /** Wysyła wszystkie dane. */
  async sendAll(data: Uint8Array): Promise<void> {
    let offset = 0;
    while (offset < data.length) offset += writeSync(this.#descriptor, data, offset);
  }

  /** Zamyka połączenie w obu kierunkach (`SHUT_RDWR`), jak usługa serwera. */
  shutdownWrite(): void {
    socketLibrary()?.shutdown(this.#descriptor, SHUT_BOTH);
  }

  /** Zamyka deskryptor. */
  close(): void {
    try {
      closeSync(this.#descriptor);
    } catch {
      return;
    }
  }
}

/**
 * Otwiera połączenie z deskryptora (stdin usługi aktywowanej gniazdem); inny deskryptor to błąd.
 */
function descriptorConnection(descriptor: number): SocketConnection {
  descriptorCredentials(descriptor);
  return new DescriptorConnection(descriptor);
}

/** Tworzy otoczenie usługi z przebiegu hasła, wykazu kont i grup tożsamości. */
function socketService(password: PasswordContext, identityGroups: () => readonly string[], lockFile: string, users: UserDirectory = fileUserDirectory()): SocketService {
  return {
    password,
    users,
    identityGroups,
    lockFile,
    lock: flockFileLock,
    monotonic: () => performance.now() / 1000,
    sleep: (seconds) => Bun.sleepSync(seconds * 1000),
  };
}

export {
  DescriptorConnection,
  MAX_TASK,
  QUEUE_TIME,
  READ_TIME,
  RESPONSE_TIME,
  NetConnection,
  accountAllowed,
  descriptorConnection,
  descriptorCredentials,
  executeTask,
  fileUserDirectory,
  handleConnection,
  invokeSocket,
  loadTask,
  overflowUid,
  parseTask,
  passwordSocketMain,
  serverIsRoot,
  socketCredentials,
  socketService,
};
export type { PeerCredentials, SocketClient, SocketConnection, SocketRun, SocketService, SystemGroup, SystemUser, UserDirectory };
