// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł hasła Danaco Official. Odpowiada za odblokowanie sesji, ustawienie, zmianę i usunięcie
// hasła (skrót scrypt z solą), za odblokowania w katalogu tmpfs i w znaczniku zakresu, za dostęp
// doraźny do komputera, za licznik nieudanych prób, za wymianę stanu hasła z pozostałymi serwerami
// oraz za przebieg programu `danaco-password` z wierszami wyniku. Port `guards/password.py`.

import { spawnSync } from "bun";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { pythonRepr } from "../hook-run.ts";
import type { HookMessages } from "../messages.ts";
import { pythonStrip } from "../python-format.ts";
import type { MessageValues } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";
import { isPyDict, pyFloat, pythonDumps, pyStr, pyTruthy } from "../work-mode/python-value.ts";
import type { PyDict, PyValue } from "../work-mode/python-value.ts";
import {
  PythonTypeError,
  PythonValueError,
  isOsError,
  isPyIntOrFloat,
  isStrictPyInt,
  loadsJson,
  pyGreaterOrEqual,
  pyNumeric,
  pythonErrorRepr,
  pythonErrorText,
} from "./python-os.ts";
import {
  MODE_MARKER,
  MODE_NONE,
  invalidateUnlocks as invalidateMarkerUnlocks,
  decision as markerDecision,
  logDecision,
  processScope,
  recordUnlock,
  unlockedByMarker,
} from "./session-marker.ts";
import type { GuardAccounts, SessionMarkerContext, SyslogSink } from "./session-marker.ts";

// --- Konfiguracja położeń ---
/**
 * Grupa zmiennych PASSWORD: katalog stanu hasła, katalogi odblokowań, programy, serwery i gniazdo.
 */
const PASSWORD = defineGroup("PASSWORD", {
  DIRECTORY: { kind: "string", fallback: "/etc/danaco/password" },
  UNLOCKS_DIRECTORY: { kind: "string", fallback: "/run/danaco-password" },
  COMPUTER_ACCESS_DIRECTORY: { kind: "string", fallback: "/run/danaco/pc-access" },
  ATTEMPTS_FILE: { kind: "string", fallback: "/run/danaco-password-attempts.json" },
  POLICY_FILE: { kind: "string", fallback: "/danaco-nexus/danaco-config/danaco-server-config/guards/password-policy.json" },
  HELPER: { kind: "string", fallback: "/danaco-nexus/danaco-services/danaco-code-cli/bin/danaco-password" },
  REMOTE_HELPER: { kind: "string", fallback: "/usr/local/sbin/danaco-password" },
  SERVERS: { kind: "list", fallback: ["danaco-nexus"] },
  SOCKET_PATH: { kind: "string", fallback: "/run/danaco-password-socket" },
  SOCKET_LOCK_FILE: { kind: "string", fallback: "/run/danaco-password-socket.blokada" },
});

// --- Stałe hasła i kody wyniku ---
/** Identyfikator sesji Code CLI. */
const SESSION = pythonRegex("^[A-Za-z0-9][A-Za-z0-9-]{7,63}$");

/** Nazwa konta systemowego. */
const ACCOUNT_NAME = pythonRegex("^[a-z][a-z0-9-]{1,31}$");

/** Wiersz kodu wyniku programu. */
const RESULT_MARKER = pythonRegex(String.raw`^wynik=(-?\d+)$`, { multiline: true, global: true });

/** Wiersz serwerów, które nie przyjęły zmiany. */
const UNSENT_MARKER = pythonRegex(String.raw`^niewyslane=(\S+)$`, { multiline: true, global: true });

/** Czas UTC zmiany stanu hasła w postaci `isoformat`. */
const TIME_MARKER = pythonRegex(String.raw`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00$`);

/** Pełne dopasowanie soli (32 znaki szesnastkowe). */
const SALT_TEXT = /^[0-9a-f]{32}$/;

/** Pełne dopasowanie skrótu (64 znaki szesnastkowe). */
const HASH_TEXT = /^[0-9a-f]{64}$/;

/** Najwyższa różnica (sekundy) między czasem wpisu odblokowania z drugiego serwera a odbiorem. */
const UNLOCK_RECEIVE_WINDOW = 300;

/** Parametry scrypt nowego skrótu. */
const SCRYPT: Readonly<ScryptParameters> = { n: 2 ** 15, r: 8, p: 1 };

/** Najmniejsza długość hasła. */
const MIN_LENGTH = 8;

/** Ważność odblokowania (sekundy). */
const VALIDITY = 7 * 86400;

/** Przerwa po złym haśle (sekundy). */
const PAUSE_AFTER_ERROR = 2;

/** Czas (sekundy) wysyłki stanu hasła do drugiego serwera. */
const SEND_TIME = 12;

/** Polecenia programu zmieniające albo sprawdzające hasło. */
const COMMANDS: readonly string[] = ["unlock", "set", "change", "delete"];

/** Kod: złe hasło. */
const WRONG_PASSWORD_CODE = 1;

/** Kod: błąd użycia. */
const USAGE_ERROR_CODE = 2;

/** Kod: hasło nieustawione. */
const NO_PASSWORD_CODE = 3;

/** Kod: sesja zablokowana. */
const SESSION_LOCKED_CODE = 4;

/** Kod: hasło za krótkie. */
const CODE_TOO_SHORT = 5;

/** Kod: hasło ustawione równocześnie w innej sesji. */
const PASSWORD_SET_CODE = 6;

/** Kod: nie wszystkie serwery przyjęły stan. */
const NOT_SENT_CODE = 7;

/** Kod: błąd wewnętrzny. */
const INTERNAL_ERROR_CODE = 8;

/** Kod: przyjmowanie hasła wstrzymane po nieudanych próbach. */
const CODE_TOO_MANY_ATTEMPTS = 9;

/** Treść błędu złej sesji albo konta dostępu doraźnego; brak klucza w `messages.json`. */
const BAD_ACCESS_ENTRY = "nieprawidłowa sesja albo konto";

// --- Typy i zależności ---
/** Parametry scrypt: koszt, rozmiar bloku i równoległość. */
interface ScryptParameters {
  n: number;
  r: number;
  p: number;
}

/** Polityka licznika nieudanych prób (`password-policy.json`). */
interface AttemptsPolicy {
  lockEnabled: boolean;
  limit: number;
  windowS: number;
  lockS: number;
}

/** Wynik polecenia zewnętrznego: kod wyjścia i wyjście standardowe. */
interface CommandResult {
  exitCode: number;
  stdout: string;
}

/**
 * Uruchomienie polecenia z wejściem i limitem czasu; brak programu albo przekroczenie czasu to
 * wyjątek.
 */
type CommandRunner = (argv: string[], input: string, timeoutSeconds: number) => CommandResult;

/** Przekroczenie czasu polecenia, jak `subprocess.TimeoutExpired`. */
class CommandTimeout extends Error {
  readonly argv: string[];
  readonly timeout: number;

  /** Tworzy błąd z poleceniem i limitem czasu; `repr()` podaje listę argumentów i limit. */
  constructor(argv: string[], timeout: number) {
    super("Command timed out after " + String(timeout) + " seconds");
    this.name = "TimeoutExpired";
    this.argv = argv;
    this.timeout = timeout;
  }
}

/**
 * Otoczenie hasła: położenia, parametry, rozmówca gniazda, konfiguracja zmiennych, zegar, procesy i
 * dziennik.
 */
interface PasswordContext {
  hashFile: string;
  removalFile: string;
  unlocksDirectory: string;
  computerAccessDirectory: string;
  attemptsFile: string;
  remoteHelper: string;
  servers: readonly string[];
  sendTime: number;
  scrypt: ScryptParameters;
  minLength: number;
  validity: number;
  pauseAfterError: number;
  policy: AttemptsPolicy;
  interlocutorAccount: string | null;
  interlocutorPid: number | null;
  env: EnvSource;
  marker: SessionMarkerContext;
  accounts: GuardAccounts;
  messages: HookMessages;
  now: () => number;
  sleep: (seconds: number) => void;
  hostname: () => string;
  pid: number;
  randomBytes: (size: number) => Uint8Array;
  run: CommandRunner;
  syslog: SyslogSink;
  writeError: (text: string) => void;
}

/**
 * Zależności otoczenia hasła podawane przez wywołującego: konfiguracja zmiennych, znacznik, konta i
 * komunikaty.
 */
interface PasswordSources {
  env: EnvSource;
  marker: SessionMarkerContext;
  accounts: GuardAccounts;
  messages: HookMessages;
  syslog: SyslogSink;
  writeError: (text: string) => void;
}

// --- Polityka prób i otoczenie ---
/**
 * Zamienia wartość jak `int()` Pythona (liczba, wartość logiczna, napis z cyframi); inna to
 * wyjątek.
 */
function pythonInt(value: unknown): number {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (isPyIntOrFloat(value)) return Math.trunc(pyNumeric(value));
  if (typeof value === "string" && /^\s*[+-]?[0-9]+(?:_[0-9]+)*\s*$/.test(value)) return Number(value.trim().replaceAll("_", ""));
  if (typeof value === "string") throw new PythonValueError("invalid literal for int() with base 10: " + pythonRepr(value));
  throw new PythonTypeError("int() argument must be a string, a bytes-like object or a real number");
}

/** Czyta politykę prób z pliku JSON; brak pliku albo zła treść daje wartości domyślne. */
function loadAttemptsPolicy(path: string): AttemptsPolicy {
  let data: unknown;
  try {
    data = loadsJson(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)));
  } catch {
    data = {};
  }
  const policy: PyDict = isPyDict(data) ? data : {};
  const pick = (key: string, fallback: number): number => pythonInt(Object.hasOwn(policy, key) ? policy[key] : fallback);
  return {
    lockEnabled: policy["attempts_lock_enabled"] === true,
    limit: pick("attempts_limit", 5),
    windowS: pick("attempts_window_s", 15 * 60),
    lockS: pick("attempts_lock_s", 15 * 60),
  };
}

/** Uruchamia polecenie synchronicznie z wejściem; przekroczenie czasu daje `CommandTimeout`. */
function runCommand(argv: string[], input: string, timeoutSeconds: number): CommandResult {
  const result = spawnSync({ cmd: argv, stdin: Buffer.from(input, "utf8"), stdout: "pipe", stderr: "pipe", timeout: timeoutSeconds * 1000 });
  if (result.exitedDueToTimeout) throw new CommandTimeout(argv, timeoutSeconds);
  return { exitCode: result.exitCode ?? -1, stdout: new TextDecoder("utf-8").decode(result.stdout) };
}

/** Tworzy otoczenie hasła ze zmiennych grupy PASSWORD, polityki prób i zależności systemowych. */
function passwordContext(sources: PasswordSources): PasswordContext {
  const values = readGroup(PASSWORD, sources.env);
  return {
    hashFile: join(values.DIRECTORY, "hash"),
    removalFile: join(values.DIRECTORY, "usunieto"),
    unlocksDirectory: values.UNLOCKS_DIRECTORY,
    computerAccessDirectory: values.COMPUTER_ACCESS_DIRECTORY,
    attemptsFile: values.ATTEMPTS_FILE,
    remoteHelper: values.REMOTE_HELPER,
    servers: values.SERVERS,
    sendTime: SEND_TIME,
    scrypt: { ...SCRYPT },
    minLength: MIN_LENGTH,
    validity: VALIDITY,
    pauseAfterError: PAUSE_AFTER_ERROR,
    policy: loadAttemptsPolicy(values.POLICY_FILE),
    interlocutorAccount: null,
    interlocutorPid: null,
    env: sources.env,
    marker: sources.marker,
    accounts: sources.accounts,
    messages: sources.messages,
    now: () => Date.now() / 1000,
    sleep: (seconds) => Bun.sleepSync(seconds * 1000),
    hostname,
    pid: process.pid,
    randomBytes: (size) => randomBytes(size),
    run: runCommand,
    syslog: sources.syslog,
    writeError: sources.writeError,
  };
}

// --- Dziennik, skrót i czas ---
/** Zwraca tekst komunikatu dziennika hasła z `messages.json`. */
function message(context: PasswordContext, key: string, values: MessageValues = {}): string {
  return context.messages.text(key, values);
}

/** Zwraca konto rozmówcy: konto z gniazda, `SUDO_USER` albo `root`. */
function callerAccount(context: PasswordContext): string {
  return context.interlocutorAccount || context.env["SUDO_USER"] || "root";
}

/** Zapisuje wpis w dzienniku systemowym (`danaco-password`, authpriv, notice) z kontem rozmówcy. */
function log(context: PasswordContext, text: string): void {
  context.syslog("danaco-password", "authpriv", "notice", message(context, "guard.password_log.entry", { text, account: callerAccount(context) }));
}

/** Zgłasza brak klucza słownika jak `KeyError` Pythona. */
function keyError(key: string): Error {
  const error = new Error(key);
  error.name = "KeyError";
  return error;
}

/** Zwraca wartość klucza słownika; brak klucza albo wartość niebędąca słownikiem to wyjątek. */
function item(data: unknown, key: string): PyValue {
  if (!isPyDict(data)) throw new PythonTypeError("object is not subscriptable");
  if (!Object.hasOwn(data, key)) throw keyError(key);
  return data[key] ?? null;
}

/** Zamienia zapis szesnastkowy na bajty jak `bytes.fromhex` (białe znaki ASCII między bajtami). */
function fromHex(value: unknown): Buffer {
  if (typeof value !== "string") throw new PythonTypeError("fromhex() argument must be str");
  const bytes: number[] = [];
  let index = 0;
  while (index < value.length) {
    if (" \t\n\r\x0b\x0c".includes(value[index] ?? "")) {
      index++;
      continue;
    }
    const pair = value.slice(index, index + 2);
    if (!/^[0-9a-fA-F]{2}$/.test(pair)) {
      const position = /^[0-9a-fA-F]/.test(pair) ? index + 1 : index;
      throw new PythonValueError("non-hexadecimal number found in fromhex() arg at position " + String(position));
    }
    bytes.push(Number.parseInt(pair, 16));
    index += 2;
  }
  return Buffer.from(bytes);
}

/** Liczy skrót scrypt hasła (32 bajty, pamięć do 128 MiB). */
function compute(password: string, salt: Uint8Array, parameters: ScryptParameters): Buffer {
  for (const value of [parameters.n, parameters.r, parameters.p]) {
    if (!isStrictPyInt(value)) throw new PythonTypeError("an integer is required");
  }
  try {
    return scryptSync(Buffer.from(password, "utf8"), salt, 32, { N: parameters.n, r: parameters.r, p: parameters.p, maxmem: 128 * 1024 * 1024 });
  } catch (error) {
    throw new PythonValueError(error instanceof Error ? error.message : String(error));
  }
}

/** Czyta plik JSON (UTF-8 ścisłe); brak pliku daje `null`, inne błędy są zgłaszane. */
function readJsonOrNull(path: string): PyValue | null {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    if (isOsError(error) && error.code === "ENOENT") return null;
    throw error;
  }
  return loadsJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

/** Czyta zapis skrótu; brak pliku daje `null`, inne błędy są zgłaszane. */
function load(context: PasswordContext): PyValue | null {
  return readJsonOrNull(context.hashFile);
}

/** Czy hasło pasuje do zapisu skrótu (porównanie w stałym czasie). */
function compatible(password: string, record: PyValue): boolean {
  const salt = fromHex(item(record, "sol"));
  const parameters = { n: item(record, "n") as number, r: item(record, "r") as number, p: item(record, "p") as number };
  const result = compute(password, salt, parameters);
  const expected = fromHex(item(record, "skrot"));
  return result.length === expected.length && timingSafeEqual(result, expected);
}

/** Zwraca bieżący czas UTC jak `isoformat(timespec="seconds")` (`…+00:00`). */
function nowText(context: PasswordContext): string {
  return new Date(Math.floor(context.now()) * 1000).toISOString().slice(0, 19) + "+00:00";
}

/** Zwraca czas UTC w postaci `%Y-%m-%dT%H:%M:%SZ`. */
function utcStamp(seconds: number): string {
  return new Date(Math.floor(seconds) * 1000).toISOString().slice(0, 19) + "Z";
}

// --- Zapis skrótu i stanu ---
/** Zapisuje dane do nowego pliku 0600 obok docelowego (katalog 0700) i zwraca jego ścieżkę. */
function temporaryFile(context: PasswordContext, path: string, data: PyValue): string {
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const temporary = path + "." + String(context.pid);
  const descriptor = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try {
    writeSync(descriptor, pythonDumps(data, false, true));
  } finally {
    closeSync(descriptor);
  }
  return temporary;
}

/** Usuwa plik, gdy istnieje. */
function removeIfPresent(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    if (!(isOsError(error) && error.code === "ENOENT")) throw error;
  }
}

/** Zapisuje skrót; przy pierwszym ustawieniu zwraca `false`, gdy hasło pojawiło się wcześniej. */
function saveHash(context: PasswordContext, data: PyValue, onlyNew: boolean): boolean {
  const temporary = temporaryFile(context, context.hashFile, data);
  if (!onlyNew) {
    renameSync(temporary, context.hashFile);
  } else {
    try {
      linkSync(temporary, context.hashFile);
    } catch (error) {
      if (isOsError(error) && error.code === "EEXIST") return false;
      throw error;
    } finally {
      unlinkSync(temporary);
    }
  }
  removeIfPresent(context.removalFile);
  return true;
}

/** Zapisuje nowy skrót hasła z losową solą. */
function save(context: PasswordContext, password: string, onlyNew: boolean): boolean {
  const salt = Buffer.from(context.randomBytes(16));
  const data: PyDict = {
    algorytm: "scrypt",
    n: context.scrypt.n,
    r: context.scrypt.r,
    p: context.scrypt.p,
    sol: salt.toString("hex"),
    skrot: compute(password, salt, context.scrypt).toString("hex"),
    zmieniono: nowText(context),
  };
  return saveHash(context, data, onlyNew);
}

/** Zwraca stan hasła: zapis skrótu, znacznik usunięcia albo `null`, gdy hasła nigdy nie było. */
function passwordState(context: PasswordContext): PyValue | null {
  const record = load(context);
  if (record !== null) return record;
  const removal = readJsonOrNull(context.removalFile);
  if (removal === null && !existsAsEntry(context.removalFile)) return null;
  return { usuniete: true, zmieniono: item(removal, "zmieniono") };
}

/** Czy wpis katalogowy istnieje (także plik z wartością `null`). */
function existsAsEntry(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Czy zbiór kluczy słownika jest dokładnie równy podanemu. */
function hasExactKeys(data: PyDict, keys: readonly string[]): boolean {
  const present = Object.keys(data);
  return present.length === keys.length && keys.every((key) => Object.hasOwn(data, key));
}

/** Czy stan hasła z drugiego serwera ma poprawny kształt (skrót scrypt albo znacznik usunięcia). */
function validState(data: unknown): data is PyDict {
  if (!isPyDict(data)) return false;
  if (!TIME_MARKER.test(pyStr(Object.hasOwn(data, "zmieniono") ? data["zmieniono"] : ""))) return false;
  if (data["usuniete"] === true) return hasExactKeys(data, ["usuniete", "zmieniono"]);
  const numbers = ["n", "r", "p"].every((key) => isStrictPyInt(data[key]));
  if (!hasExactKeys(data, ["algorytm", "n", "r", "p", "sol", "skrot", "zmieniono"]) || data["algorytm"] !== "scrypt" || !numbers) return false;
  const n = data["n"] as number;
  const r = data["r"] as number;
  const p = data["p"] as number;
  return 2 ** 10 <= n && n <= 2 ** 20 && (n & (n - 1)) === 0 && 1 <= r && r <= 32 && 1 <= p && p <= 16
    && 128 * r * n <= 64 * 1024 * 1024 && SALT_TEXT.test(pyStr(data["sol"])) && HASH_TEXT.test(pyStr(data["skrot"]));
}

/**
 * Przyjmuje stan hasła albo odblokowanie z drugiego serwera; stan nie nowszy od miejscowego jest
 * pomijany.
 */
function receive(context: PasswordContext, text: string): number {
  let data: unknown;
  try {
    data = loadsJson(text);
  } catch {
    data = null;
  }
  if (isPyDict(data) && Object.hasOwn(data, "unlock")) {
    return hasExactKeys(data, ["unlock"]) ? receiveUnlock(context, data["unlock"]) : USAGE_ERROR_CODE;
  }
  if (!validState(data)) {
    log(context, message(context, "guard.password_log.invalid_remote_state"));
    return USAGE_ERROR_CODE;
  }
  const current = passwordState(context);
  if (current !== null && pyGreaterOrEqual(item(current, "zmieniono"), data["zmieniono"])) return 0;
  const changed = data["zmieniono"] as string;
  if (pyTruthy(data["usuniete"])) {
    removeIfPresent(context.hashFile);
    renameSync(temporaryFile(context, context.removalFile, { zmieniono: changed }), context.removalFile);
    const count = invalidateUnlocks(context, "");
    log(context, message(context, "guard.password_log.remote_deleted", { changed, count }));
  } else {
    saveHash(context, data, false);
    log(context, message(context, "guard.password_log.remote_changed", { changed }));
  }
  return 0;
}

// --- Wymiana z pozostałymi serwerami ---
/** Zwraca serwery ze wspólnym hasłem poza miejscowym. */
function otherServers(context: PasswordContext): string[] {
  const own = context.hostname().split(".")[0];
  return context.servers.filter((server) => server !== own);
}

/** Zwraca opis `repr()` wyjątku wysyłki (przekroczenie czasu z listą argumentów polecenia). */
function sendErrorRepr(error: unknown): string {
  if (error instanceof CommandTimeout) {
    return "TimeoutExpired([" + error.argv.map((argument) => pythonRepr(argument)).join(", ") + "], " + String(error.timeout) + ")";
  }
  return pythonErrorRepr(error);
}

/** Wysyła stan do serwera przez ssh konta wymiany hasła; `true`, gdy serwer zgłosił wynik 0. */
function sendTo(context: PasswordContext, server: string, state: PyValue): boolean {
  const command = [
    "runuser", "-u", context.accounts.sshPasswordAccount(), "--", "ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
    server, "sudo", "-n", context.remoteHelper, "receive",
  ];
  let result: CommandResult;
  try {
    result = context.run(command, pythonDumps(state, false, true), context.sendTime);
  } catch (error) {
    if (!(error instanceof CommandTimeout) && !isOsError(error)) throw error;
    log(context, message(context, "guard.password_log.send_failed", { server, error: sendErrorRepr(error) }));
    return false;
  }
  const markers = findAll(RESULT_MARKER, result.stdout);
  const last = markers[markers.length - 1];
  if (last === "0") return true;
  const shown = last === undefined ? "brak" : "[" + pythonRepr(last) + "]";
  log(context, message(context, "guard.password_log.send_rejected", { server, code: result.exitCode, result: shown }));
  return false;
}

/** Wysyła miejscowy stan hasła pozostałym serwerom; zwraca te, które go nie przyjęły. */
function broadcast(context: PasswordContext): string[] {
  const state = passwordState(context);
  if (state === null) return [];
  return otherServers(context).filter((server) => !sendTo(context, server, state));
}

/**
 * Przekazuje odblokowanie sesji (bez hasła) pozostałym serwerom; zwraca te, które go nie przyjęły.
 */
function broadcastUnlock(context: PasswordContext, session: string): string[] {
  const entry: PyDict = { unlock: { session, account: callerAccount(context), since: nowText(context) } };
  return otherServers(context).filter((server) => !sendTo(context, server, entry));
}

/** Zwraca czas uniksowy z czasu `…+00:00` jak `datetime.fromisoformat(...).timestamp()`. */
function isoTimestamp(text: string): number {
  const digits = Array.from(text, (character) => decimalDigit(character)).join("");
  const parsed = Date.parse(digits.slice(0, 19) + "Z");
  if (Number.isNaN(parsed)) throw new PythonValueError("Invalid isoformat string: " + pythonRepr(text));
  return parsed / 1000;
}

/**
 * Przyjmuje odblokowanie z drugiego serwera, gdy pola są poprawne, a czas wpisu mieści się w oknie.
 */
function receiveUnlock(context: PasswordContext, entry: unknown): number {
  const shaped = isPyDict(entry) && hasExactKeys(entry, ["session", "account", "since"]) && SESSION.test(pyStr(entry["session"]))
    && ACCOUNT_NAME.test(pyStr(entry["account"])) && TIME_MARKER.test(pyStr(entry["since"]));
  if (!shaped || !isPyDict(entry)) {
    log(context, message(context, "guard.password_log.invalid_remote_state"));
    return USAGE_ERROR_CODE;
  }
  if (Math.abs(context.now() - isoTimestamp(entry["since"] as string)) > UNLOCK_RECEIVE_WINDOW) {
    log(context, message(context, "guard.password_log.invalid_remote_state"));
    return USAGE_ERROR_CODE;
  }
  const session = entry["session"] as string;
  writeUnlock(context, session, entry["account"] as string);
  log(context, message(context, "guard.password_log.unlocked", { session }));
  return 0;
}

// --- Odblokowania ---
/** Zwraca ścieżkę pliku odblokowania sesji. */
function unlockPath(context: PasswordContext, session: string): string {
  return join(context.unlocksDirectory, session);
}

/**
 * Czy guardy mają traktować sesję konta jak odblokowaną (według znacznika sesji albo list kont).
 */
function unlockedForGuard(context: PasswordContext, session: string, account: string): boolean {
  const value = markerDecision(context.marker);
  let result: boolean;
  if (value.mode === MODE_MARKER) {
    result = pyTruthy(value.marker?.["always_unlocked"]) || unlockedByMarker(context.marker, value)
      || unlockedFlag(context, session) || unlockedByParent(context);
  } else if (value.mode === MODE_NONE) {
    result = false;
  } else {
    result = context.accounts.alwaysUnlocked(account) || unlockedFlag(context, session) || unlockedByParent(context);
  }
  logDecision(context.marker, value, account, "odblokowana=" + (result ? "tak" : "nie"));
  return result;
}

/** Czy podagent (`DANACO_SUBAGENT=1`) dziedziczy odblokowanie sesji, która go uruchomiła. */
function unlockedByParent(context: PasswordContext): boolean {
  if (context.env["DANACO_SUBAGENT"] !== "1") return false;
  return unlockedFlag(context, context.env["DANACO_PARENT_SESSION"] ?? "");
}

/** Czy sesja ma ważne odblokowanie (zwykły plik młodszy niż czas ważności). */
function unlockedFlag(context: PasswordContext, session: string): boolean {
  if (!SESSION.test(session || "")) return false;
  try {
    const entry = statSync(unlockPath(context, session));
    return entry.isFile() && context.now() - entry.mtimeMs / 1000 <= context.validity;
  } catch {
    return false;
  }
}

/** Usuwa z katalogu zwykłe pliki starsze niż czas ważności. */
function removeExpired(context: PasswordContext, directory: string, now: number): void {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    let expired: boolean;
    try {
      const entry = statSync(path);
      expired = entry.isFile() && now - entry.mtimeMs / 1000 > context.validity;
    } catch {
      expired = false;
    }
    if (expired) unlinkSync(path);
  }
}

/** Zapisuje odblokowanie sesji konta (katalog 0711, plik 0644) i usuwa wygasłe pliki. */
function writeUnlock(context: PasswordContext, session: string, account: string): void {
  mkdirSync(context.unlocksDirectory, { recursive: true, mode: 0o711 });
  chmodSync(context.unlocksDirectory, 0o711);
  removeExpired(context, context.unlocksDirectory, context.now());
  writeFileSync(unlockPath(context, session), pythonDumps({ od: nowText(context), account }, false, true), "utf8");
  chmodSync(unlockPath(context, session), 0o644);
}

/**
 * Zapisuje dostęp doraźny konta do komputera dla sesji (ważny jak odblokowanie); zwraca ścieżkę.
 */
function writeComputerAccess(context: PasswordContext, session: string, account: string, directory = context.computerAccessDirectory): string {
  if (!SESSION.test(session || "") || !ACCOUNT_NAME.test(account || "")) throw new PythonValueError(BAD_ACCESS_ENTRY);
  const accountDirectory = join(directory, account);
  for (const path of [directory, accountDirectory]) {
    mkdirSync(path, { recursive: true, mode: 0o755 });
    chmodSync(path, 0o755);
  }
  const now = context.now();
  removeExpired(context, accountDirectory, now);
  const data: PyDict = {
    account,
    session,
    server: context.hostname().split(".")[0] ?? "",
    since: utcStamp(now),
    expires: utcStamp(now + context.validity),
  };
  const target = join(accountDirectory, session + ".json");
  const temporary = target + "." + String(context.pid);
  writeFileSync(temporary, pythonDumps(data, false, true), "utf8");
  chmodSync(temporary, 0o644);
  renameSync(temporary, target);
  return target;
}

/** Czy ścieżka jest katalogiem (z podążaniem za dowiązaniem). */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Czy ścieżka jest zwykłym plikiem (z podążaniem za dowiązaniem). */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Usuwa wpisy dostępu doraźnego wszystkich sesji poza wskazaną; zwraca liczbę usuniętych. */
function removeComputerAccess(context: PasswordContext, except: string, directory = context.computerAccessDirectory): number {
  let removed = 0;
  if (!isDirectory(directory)) return 0;
  for (const account of readdirSync(directory)) {
    const accountPath = join(directory, account);
    if (!isDirectory(accountPath)) continue;
    for (const name of readdirSync(accountPath)) {
      const path = join(accountPath, name);
      if (isFile(path) && name !== except + ".json") {
        unlinkSync(path);
        removed++;
      }
    }
  }
  return removed;
}

/** Czy wyjątek odpowiada `ValueError` Pythona (także błąd dekodowania i JSON). */
function isValueError(error: unknown): boolean {
  return error instanceof Error && ["ValueError", "UnicodeDecodeError", "JSONDecodeError"].includes(error.name);
}

/** Odblokowuje sesję: plik odblokowania, wysyłka, dostęp doraźny i znacznik zakresu rozmówcy. */
function unlockSession(context: PasswordContext, session: string): void {
  writeUnlock(context, session, callerAccount(context));
  broadcastUnlock(context, session);
  try {
    writeComputerAccess(context, session, callerAccount(context));
  } catch (error) {
    if (!isOsError(error) && !isValueError(error)) throw error;
    log(context, message(context, "guard.password_log.computer_access_not_saved", { session, error: pythonErrorText(error) }));
  }
  const pid = context.interlocutorPid;
  if (!pid) return;
  try {
    if (recordUnlock(context.marker, pid, context.validity)) {
      log(context, message(context, "guard.password_log.marker_saved", { session, scope: pyStr(processScope(context.marker, pid)) }));
    }
  } catch (error) {
    if (!isOsError(error) && !isValueError(error)) throw error;
    log(context, message(context, "guard.password_log.marker_failed", { session, error: pythonErrorText(error) }));
  }
}

/** Unieważnia odblokowania wszystkich sesji poza bieżącą (pliki, znaczniki, dostęp doraźny). */
function invalidateUnlocks(context: PasswordContext, except: string): number {
  let invalidated = 0;
  if (isDirectory(context.unlocksDirectory)) {
    for (const name of readdirSync(context.unlocksDirectory)) {
      const path = join(context.unlocksDirectory, name);
      if (name !== except && isFile(path)) {
        unlinkSync(path);
        invalidated++;
      }
    }
  }
  try {
    const exceptScope = context.interlocutorPid ? processScope(context.marker, context.interlocutorPid) : null;
    invalidated += invalidateMarkerUnlocks(context.marker, exceptScope);
  } catch (error) {
    if (!isOsError(error) && !isValueError(error)) throw error;
    log(context, message(context, "guard.password_log.markers_not_revoked", { error: pythonErrorText(error) }));
  }
  try {
    removeComputerAccess(context, except);
  } catch (error) {
    if (!isOsError(error)) throw error;
    log(context, message(context, "guard.password_log.computer_access_not_revoked", { error: pythonErrorText(error) }));
  }
  return invalidated;
}

/** Usuwa skrót i odblokowania wszystkich sesji poza bieżącą; zwraca liczbę unieważnionych. */
function removePassword(context: PasswordContext, session: string): number {
  renameSync(temporaryFile(context, context.removalFile, { zmieniono: nowText(context) }), context.removalFile);
  unlinkSync(context.hashFile);
  return invalidateUnlocks(context, session);
}

// --- Licznik nieudanych prób ---
/** Zwraca czasy nieudanych prób z okna polityki (starsze odpadają). */
function failedAttempts(context: PasswordContext): number[] {
  let data: unknown;
  try {
    data = loadsJson(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(context.attemptsFile)));
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const limit = context.now() - Math.max(context.policy.windowS, context.policy.lockS);
  return data.filter((value) => isPyIntOrFloat(value) && pyNumeric(value) >= limit).map((value) => pyNumeric(value));
}

/**
 * Zapisuje ostatnie 50 czasów nieudanych prób (plik 0600 przez podmianę); błąd trafia do dziennika.
 */
function saveAttempts(context: PasswordContext, times: number[]): void {
  try {
    const temporary = context.attemptsFile + "." + String(context.pid);
    const descriptor = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC, 0o600);
    try {
      writeSync(descriptor, pythonDumps(times.slice(-50).map((value) => pyFloat(value)), false, true));
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporary, context.attemptsFile);
  } catch (error) {
    if (!isOsError(error)) throw error;
    log(context, message(context, "guard.password_log.attempts_not_saved", { error: pythonErrorText(error) }));
  }
}

/** Czy przyjmowanie hasła jest wstrzymane: limit prób w oknie, a czas wstrzymania nie upłynął. */
function attemptsLocked(context: PasswordContext, now: number | null = null): boolean {
  const policy = context.policy;
  if (!policy.lockEnabled) return false;
  const current = now ?? context.now();
  const times = failedAttempts(context).sort((a, b) => a - b);
  for (let index = 0; index < times.length - policy.limit + 1; index++) {
    const first = times[index] ?? 0;
    const last = times[index + policy.limit - 1] ?? 0;
    if (last - first <= policy.windowS && current - last < policy.lockS) return true;
  }
  return false;
}

// --- Polecenia programu ---
/** Wykonuje polecenie hasła dla sesji i zwraca kod wyniku. */
function execute(context: PasswordContext, requested: string, session: string, password: string): number {
  let command = requested;
  const record = load(context);
  if (COMMANDS.includes(command) && attemptsLocked(context)) {
    log(context, message(context, "guard.password_log.attempts_refused", { limit: context.policy.limit, command, session }));
    return CODE_TOO_MANY_ATTEMPTS;
  }
  if (command === "unlock") {
    if (record === null) return NO_PASSWORD_CODE;
    if (!compatible(password, record)) {
      saveAttempts(context, [...failedAttempts(context), context.now()]);
      log(context, message(context, "guard.password_log.failed_unlock", { session }));
      if (attemptsLocked(context)) {
        const minutes = Math.floor(context.policy.lockS / 60);
        log(context, message(context, "guard.password_log.attempts_locked", { minutes, limit: context.policy.limit }));
      }
      context.sleep(context.pauseAfterError);
      return WRONG_PASSWORD_CODE;
    }
    unlockSession(context, session);
    log(context, message(context, "guard.password_log.unlocked", { session }));
    return 0;
  }
  if (command === "set" && record !== null) {
    command = "change";
  } else if (command === "set") {
    if (Array.from(password).length < context.minLength) return CODE_TOO_SHORT;
    if (!save(context, password, true)) return PASSWORD_SET_CODE;
    unlockSession(context, session);
    log(context, message(context, "guard.password_log.set", { session }));
    return 0;
  }
  if (record === null) return NO_PASSWORD_CODE;
  if (!unlockedFlag(context, session)) {
    log(context, message(context, "guard.password_log.locked_refused", { command, session }));
    return SESSION_LOCKED_CODE;
  }
  if (command === "change") {
    if (Array.from(password).length < context.minLength) return CODE_TOO_SHORT;
    save(context, password, false);
    log(context, message(context, "guard.password_log.changed", { session }));
    return 0;
  }
  const count = removePassword(context, session);
  log(context, message(context, "guard.password_log.deleted", { session, count }));
  return 0;
}

/** Wynik przebiegu: kod i serwery, które nie przyjęły zmiany hasła. */
type FlowResult = [number, string[]];

/** Wykonuje program według argumentów (status, receive, send albo polecenie hasła dla sesji). */
function run(context: PasswordContext, argv: readonly string[], input: string): FlowResult {
  if (argv.length === 2 && argv[1] === "status") return [pyTruthy(load(context)) ? 0 : NO_PASSWORD_CODE, []];
  if (argv.length === 2 && argv[1] === "receive") return [receive(context, input), []];
  if (argv.length === 2 && argv[1] === "send") {
    const unsent = broadcast(context);
    return [unsent.length > 0 ? NOT_SENT_CODE : 0, unsent];
  }
  if (argv.length !== 3 || !COMMANDS.includes(argv[1] ?? "") || !SESSION.test(argv[2] ?? "")) {
    context.writeError(message(context, "guard.password_log.usage") + "\n");
    return [USAGE_ERROR_CODE, []];
  }
  const code = execute(context, argv[1] ?? "", argv[2] ?? "", input);
  if (code === 0 && argv[1] !== "unlock") return [code, broadcast(context)];
  return [code, []];
}

/** Wykonuje program; wyjątek daje kod błędu wewnętrznego (nigdy 1, czytany jako złe hasło). */
function runFlow(context: PasswordContext, argv: readonly string[], input: string): FlowResult {
  try {
    return run(context, argv, input);
  } catch (error) {
    const description = pythonErrorRepr(error);
    log(context, message(context, "guard.password_log.internal_error", { error: description }));
    context.writeError(message(context, "guard.password_log.internal_error_stderr", { error: description }) + "\n");
    return [INTERNAL_ERROR_CODE, []];
  }
}

/** Zwraca wiersze wyniku dla hooka: opcjonalne `niewyslane=…` i `wynik=<kod>`. */
function resultRows(code: number, unsent: readonly string[]): string {
  return (unsent.length > 0 ? "niewyslane=" + unsent.join(",") + "\n" : "") + "wynik=" + String(code) + "\n";
}

/** Wynik uruchomienia programu: kod wyjścia, wyjście standardowe i wyjście błędów. */
interface PasswordRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Uruchamia program `danaco-password` (wyłącznie root); wejście czytają polecenia hasła i
 * `receive`.
 */
function passwordMain(context: PasswordContext, argv: readonly string[], effectiveUid: number, readInput: () => string): PasswordRun {
  const errors: string[] = [];
  const writeError = context.writeError;
  context.writeError = (text) => {
    errors.push(text);
  };
  try {
    if (effectiveUid !== 0) return { exitCode: USAGE_ERROR_CODE, stdout: "", stderr: message(context, "guard.password_log.root_only") + "\n" };
    const reads = argv.length === 3 || (argv.length === 2 && argv[1] === "receive");
    const input = reads ? pythonStrip(readInput()) : "";
    const [code, unsent] = runFlow(context, argv, input);
    return { exitCode: code, stdout: resultRows(code, unsent), stderr: errors.join("") };
  } finally {
    context.writeError = writeError;
  }
}

// --- Wiersze wyniku programu ---
/** Zwraca wartość cyfry dziesiętnej Unicode (`\p{Nd}`) jako cyfrę ASCII; inny znak bez zmian. */
function decimalDigit(character: string): string {
  if (!/^\p{Nd}$/u.test(character)) return character;
  const code = character.codePointAt(0) ?? 0;
  let start = code;
  while (start > 0 && /^\p{Nd}$/u.test(String.fromCodePoint(start - 1))) start--;
  return String((code - start) % 10);
}

/** Zwraca wartości pierwszej grupy wszystkich dopasowań wzorca globalnego (`re.findall`). */
function findAll(pattern: RegExp, text: string): string[] {
  return Array.from(text.matchAll(pattern), (match) => match[1] ?? "");
}

/** Odczytuje kod wyniku i serwery niewysłane z wyjścia programu albo usługi gniazda. */
function parseResultRows(output: string): FlowResult {
  const codes = findAll(RESULT_MARKER, output);
  const unsent = findAll(UNSENT_MARKER, output);
  const lastCode = codes[codes.length - 1];
  const lastUnsent = unsent[unsent.length - 1];
  const code = lastCode === undefined ? -1 : Number(Array.from(lastCode, (character) => decimalDigit(character)).join(""));
  return [code, lastUnsent === undefined ? [] : lastUnsent.split(",")];
}

export {
  ACCOUNT_NAME,
  CODE_TOO_MANY_ATTEMPTS,
  CODE_TOO_SHORT,
  COMMANDS,
  CommandTimeout,
  INTERNAL_ERROR_CODE,
  MIN_LENGTH,
  NOT_SENT_CODE,
  NO_PASSWORD_CODE,
  PASSWORD,
  PASSWORD_SET_CODE,
  RESULT_MARKER,
  SCRYPT,
  SESSION,
  SESSION_LOCKED_CODE,
  TIME_MARKER,
  UNLOCK_RECEIVE_WINDOW,
  UNSENT_MARKER,
  USAGE_ERROR_CODE,
  VALIDITY,
  WRONG_PASSWORD_CODE,
  attemptsLocked,
  broadcast,
  broadcastUnlock,
  callerAccount,
  compatible,
  compute,
  execute,
  failedAttempts,
  invalidateUnlocks,
  load,
  loadAttemptsPolicy,
  log,
  otherServers,
  parseResultRows,
  passwordContext,
  passwordMain,
  passwordState,
  receive,
  receiveUnlock,
  removeComputerAccess,
  removePassword,
  resultRows,
  run,
  runCommand,
  runFlow,
  save,
  saveAttempts,
  saveHash,
  sendTo,
  unlockSession,
  unlockedByParent,
  unlockedFlag,
  unlockedForGuard,
  validState,
  writeComputerAccess,
  writeUnlock,
};
export type { AttemptsPolicy, CommandResult, CommandRunner, FlowResult, PasswordContext, PasswordRun, PasswordSources, ScryptParameters };
