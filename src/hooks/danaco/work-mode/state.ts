// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/state.
//
// Odpowiedzialność: moduł utrzymuje stan trybu pracy — podpisany kryptograficznie plik sesji,
// dziennik z migawkami, odtwarzanie i stan bezpieczny, ustawienia agentów podrzędnych, zgodę na
// agentów w tle oraz tabele stanu.
//
// Zależności: biblioteki standardowe node:crypto i node:fs oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { createHmac, timingSafeEqual } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { programsPath } from "../host-slots.ts";
import type { Clock } from "../../../shared/clock.ts";
import { flockFileLock } from "../../../shared/file-lock.ts";
import type { FileLock } from "../../../shared/file-lock.ts";
import type { HookMessages } from "../messages.ts";
import type { MessageValues } from "../python-format.ts";
import { pythonRightStrip, pythonStrip } from "../python-format.ts";
import { realPath } from "../state.ts";
import {
  PythonFloat,
  deepCopy,
  formatG,
  isPyDict,
  parsePythonJson,
  pyFloat,
  pyNumber,
  pyStr,
  pyTruthy,
  pythonDumps,
  setKey,
} from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

/** Stała dotyczy: grupa WORK: katalog stanu, dziennik diagnostyczny, blokady startowe i podkatalog stanu. */
const WORK = defineGroup("WORK", {
  STATE: { kind: "optional" },
  DEBUG: { kind: "optional" },
  DEFAULT_LOCKS: { kind: "optional" },
  STATE_SUBDIRECTORY: { kind: "string", fallback: "stan" },
});

/** Grupa PLUGIN: katalog danych pluginu trybów pracy; stan leży w jego podkatalogu stanu. */
const PLUGIN = defineGroup("PLUGIN", {
  DATA: { kind: "optional" },
});

/** Stała dotyczy: grupa MCP: katalog serwerów MCP; bez wartości ścieżka liczona z nazwy hosta. */
const MCP = defineGroup("MCP", {
  DIRECTORY: { kind: "optional" },
});

/** Grupa STOP_HOOK: limit kolejnych blokad hooka Stop; zero lub wartość ujemna znosi limit. */
const STOP_HOOK = defineGroup("STOP_HOOK", {
  BLOCK_CAP: { kind: "optional" },
});

/** Typ dotyczy: źródło losowych bajtów (klucz HMAC i nazwy plików tymczasowych). */
type RandomBytes = (length: number) => Uint8Array;

/**
 * Typ dotyczy: ustawienia konta (opcjonalny `account_variables`): blokady startowe i nazwy blokad na klucze.
 */
interface AccountVariables {
  locksStartupAccounts(): readonly string[] | null;
  lockKeys(names: readonly string[]): readonly string[];
}

/** Typ dotyczy: tryb czatu (`chat_silence`): sygnał po zapisie stanu i wiersz trybu czatu w tabeli stanu. */
interface ChatSilence {
  publishGate(state: PyDict): void;
  statusLine(state: PyDict): string;
}

/** Typ dotyczy: zależności modułu stanu: komunikaty, zegar, losowość, środowisko i moduły opcjonalne. */
interface StateDeps {
  readonly messages: HookMessages;
  readonly clock: Clock;
  readonly randomBytes: RandomBytes;
  readonly env: EnvSource;
  readonly accounts?: AccountVariables;
  readonly chatSilence?: ChatSilence;
  readonly account?: string;
  readonly lock?: FileLock;
}

/** Stała dotyczy: blokady przełączane parami poleceń: klucz stanu i opis techniczny. */
const LOCKS: Readonly<Record<string, string>> = {
  bash: "Bash",
  python: "Python",
  masowe: "praca masowa",
  reczne: "pisanie ręczne",
  sleep: "uśpienie",
  podagenci: "podagenci",
  sudo: "sudo",
  siec: "sieć",
  zapis: "zapis plików",
  pytania: "pytania",
  kopie: "kopie zapasowe",
  usuwanie: "usuwanie plików",
  git: "git (zmiany)",
  produkcja: "produkcja",
};

/** Stała dotyczy: klucze blokad w kolejności definicji. */
const LOCK_KEYS: readonly string[] = Object.keys(LOCKS);

/** Stała dotyczy: temat blokady i odpowiadający mu klucz stanu. */
const TEMATY: Readonly<Record<string, string>> = {
  bash: "bash",
  python: "python",
  masowe: "masowe",
  skrypty: "reczne",
  sleep: "sleep",
  podagenci: "podagenci",
  sudo: "sudo",
  siec: "siec",
  zapis: "zapis",
  pytania: "pytania",
  kopie: "kopie",
  usuwanie: "usuwanie",
  git: "git",
  produkcja: "produkcja",
};

/** Rdzeń pary poleceń tematu: `/<rdzeń>-on` zdejmuje blokadę, `/<rdzeń>-off` ją zakłada. */
const NAMES_COMMANDS: Readonly<Record<string, string>> = {
  bash: "danaco-shell",
  python: "danaco-python",
  masowe: "danaco-bulk",
  skrypty: "danaco-manual",
  sleep: "danaco-sleep",
  podagenci: "danaco-subagent",
  sudo: "danaco-sudo",
  siec: "danaco-web",
  zapis: "danaco-write",
  pytania: "danaco-questions",
  kopie: "danaco-copy",
  usuwanie: "danaco-remove",
  git: "danaco-git",
  produkcja: "danaco-production",
};

/** Stała dotyczy: przedrostek rdzenia poleceń podagentów. */
const PREFIX_SUBAGENTS = "danaco-subagent-";

/** Rdzeń agenta głównego na rdzeń podagentów; `danaco-subagent` daje `danaco-subagent-nested`. */
function agentCore(core: string): string {
  if (core === "danaco-subagent") return PREFIX_SUBAGENTS + "nested";
  if (core.startsWith("danaco-")) return PREFIX_SUBAGENTS + core.slice("danaco-".length);
  return core;
}

/** Rozmiar dziennika, po którego przekroczeniu bieżący plik przechodzi do `.1`. */
const LOG_LIMIT = 5 * 1024 * 1024;

/** Stała dotyczy: domyślny limit kolejnych blokad hooka Stop stosowany przez klienta. */
const CLIENT_LOCKS_LIMIT = 8;

/** Stała dotyczy: domyślny czas ważności zgody na starty agentów w tle ponad limit, w minutach. */
const APPROVAL_DEFAULT_MINUTES = 15;

/** Standard blokad startowych serwera, gdy ustawienia nie podają własnego. */
const STANDARD_STARTUP: readonly string[] = ["sleep", "kopie", "masowe", "sudo"];

/** Blokady wymuszone per konto (obecnie żadne konto nie ma wymuszeń). */
const ALWAYS_LOCKED_PER_ACCOUNT: Readonly<Record<string, readonly string[]>> = {};

/** Stała dotyczy: blokady wymuszone dla konta spoza listy (obecnie żadne). */
const ALWAYS_LOCKED: readonly string[] = [];

/** Stała dotyczy: nazwa stanu sesji bez identyfikatora. */
const NO_SESSION = "bez-sesji";

/** Funkcja dotyczy: pierwsze `count` punktów kodowych tekstu, jak wycinek tekst[:n] Pythona. */
function headCodePoints(text: string, count: number): string {
  return Array.from(text).slice(0, count).join("");
}

/** Funkcja dotyczy: liczba dwucyfrowa z zerem wiodącym. */
function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Funkcja dotyczy: czas lokalny ISO co do sekundy z przesunięciem strefy (jak isoformat timespec="seconds"). */
function teraz(clock: Clock): string {
  const date = new Date(Math.floor(clock.now() / 1000) * 1000);
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const zone = sign + pad2(Math.floor(Math.abs(offset) / 60)) + ":" + pad2(Math.abs(offset) % 60);
  const day = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  return `${day}T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}${zone}`;
}

/** Stała dotyczy: wzorzec zapisu ISO przyjmowanego przez datetime.fromisoformat. */
const ISO_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:[\s\S](\d{2})(?::(\d{2})(?::(\d{2})(?:[.,](\d{1,6}))?)?)?(Z|[+-]\d{2}(?::?\d{2}(?::?\d{2})?)?)?)?$/;

/**
 * Funkcja dotyczy: sekundy epoki z ISO (jak fromisoformat().timestamp()); bez strefy lokalnie; null, gdy nie data.
 */
function timeIso(value: unknown): number | null {
  const match = ISO_PATTERN.exec(pyStr(value));
  if (!match) return null;
  const [, year, month, day, hour = "0", minute = "0", second = "0", fraction = "", zone] = match;
  const parts = [Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)] as const;
  const micro = Number((fraction + "000000").slice(0, 6));
  if (parts[1] > 11 || parts[2] < 1 || parts[2] > 31 || parts[3] > 23 || parts[4] > 59 || parts[5] > 59) return null;
  if (zone === undefined) {
    const local = new Date(parts[0], parts[1], parts[2], parts[3], parts[4], parts[5]);
    if (local.getDate() !== parts[2]) return null;
    return local.getTime() / 1000 + micro / 1e6;
  }
  let offsetSeconds = 0;
  if (zone !== "Z") {
    const digits = zone.slice(1).replace(/:/g, "");
    const hours = Number(digits.slice(0, 2)) * 3600;
    const minutes = Number(digits.slice(2, 4) || "0") * 60;
    offsetSeconds = (hours + minutes + Number(digits.slice(4, 6) || "0")) * (zone[0] === "-" ? -1 : 1);
  }
  const utc = Date.UTC(parts[0], parts[1], parts[2], parts[3], parts[4], parts[5]);
  if (new Date(utc).getUTCDate() !== parts[2]) return null;
  return utc / 1000 - offsetSeconds + micro / 1e6;
}

/**
 * Funkcja dotyczy: katalog serwerów MCP: zmienna DANACO_MCP_DIRECTORY albo podkatalog agentów korzenia katalogu
 * programów (`DANACO_PROGRAMS_ROOT`). Nazwa hosta nie bierze udziału w wyznaczeniu ścieżki.
 */
function agentsDirectory(env: EnvSource, _hostname = ""): string {
  return readGroup(MCP, env).DIRECTORY || programsPath("agents/danaco-mcp", env);
}

/** Dopisuje wiersz diagnostyczny do pliku z DANACO_WORK_DEBUG (tylko ścieżka bezwzględna). */
function diagnostic(description: string, env: EnvSource, clock: Clock, pid: number): void {
  const file = readGroup(WORK, env).DEBUG ?? "";
  if (!file.startsWith("/")) return;
  try {
    appendFileSync(file, `${teraz(clock)} pid=${pid} ${description}\n`, "utf8");
  } catch {
    return;
  }
}

/**
 * Funkcja dotyczy: liczba całkowita jak int() dla napisu (znak, podkreślenia między cyframi); null przy błędzie.
 */
function pythonInt(text: string): number | null {
  const stripped = pythonStrip(text);
  if (!/^[+-]?\d+(?:_\d+)*$/.test(stripped)) return null;
  return Number(stripped.replace(/_/g, ""));
}

/** Limit kolejnych blokad hooka Stop stosowany przez klienta; null, gdy limitu nie ma. */
function clientLocksLimit(env: EnvSource): number | null {
  const raw = pythonStrip(readGroup(STOP_HOOK, env).BLOCK_CAP ?? "");
  const parsed = raw ? pythonInt(raw) : CLIENT_LOCKS_LIMIT;
  const limit = parsed === null ? CLIENT_LOCKS_LIMIT : parsed;
  return limit > 0 ? limit : null;
}

/**
 * Funkcja dotyczy: katalog stanu: DANACO_WORK_STATE, podkatalog danych pluginu albo katalog zapasowy; realpath.
 */
function stateDir(env: EnvSource, fallbackDirectory: string): string {
  const work = readGroup(WORK, env);
  if (work.STATE) return realPath(work.STATE);
  const data = readGroup(PLUGIN, env).DATA;
  if (data) return realPath(join(data, work.STATE_SUBDIRECTORY));
  return realPath(fallbackDirectory);
}

/**
 * Funkcja dotyczy: bezpieczna nazwa sesji: znaki spoza [A-Za-z0-9_.-] na `_`, do 120 znaków, bez kropek skrajnych.
 */
function safeSession(session: unknown): string {
  const text = session === null || session === undefined || session === false || session === "" ? "" : pyStr(session);
  const replaced = text.replace(/[^A-Za-z0-9_.-]/gu, "_");
  const trimmed = headCodePoints(replaced, 120).replace(/^\.+|\.+$/g, "");
  return trimmed || NO_SESSION;
}

/** Słownik blokad z jedną wartością dla wszystkich kluczy. */
function allLocks(value: boolean): PyDict {
  const result: PyDict = {};
  for (const key of LOCK_KEYS) result[key] = value;
  return result;
}

/** Budżet pracy (klucze angielskie, zapisuje go tylko hook budżetu). */
function emptyLimit(): PyDict {
  return {
    enabled: false,
    usd: null,
    turns: null,
    minutes: null,
    tokens_m: null,
    initial: {},
    since: null,
    base: {},
    warned: false,
    reached: false,
    case: null,
    resume: null,
  };
}

/** Zakres zapisu: katalogi bezwzględne, poza którymi zapis jest odrzucany. */
function emptyScope(): PyDict {
  return { enabled: false, dirs: [], since: null };
}

/** Skrót zespołu ról w stanie sesji. */
function emptyTeam(): PyDict {
  return { active: false, id: null, since: null, budget_usd: null, stopped_at: null, refreshed_at: new PythonFloat(0) };
}

/** Funkcja dotyczy: licznik kosztu z transkryptu: sumy, przesunięcia odczytu i identyfikatory odpowiedzi. */
function emptyCost(): PyDict {
  return { usd: new PythonFloat(0), tokens: 0, turns: 0, offsets: {}, ids: {}, by_model: {} };
}

/** Ustawienia debugera „Danaco Official Agent”. */
function emptyDebug(): PyDict {
  return { wlaczony: false, model: "", model_nazwa: "", uwagi: "", zakres: [], repo: "", od: null, wylaczony: null };
}

/** Ustawienia nadzorcy „Danaco Official Agent”. */
function emptySupervision(): PyDict {
  return { wlaczony: false, minuty: null, model: "", model_nazwa: "", wytyczne: "", od: null, wylaczony: null };
}

/** Ustawienia trybów podagentów i agentów w tle; bez ustawienia dziedziczą tryby nowej sesji. */
function emptyAgents(): PyDict {
  return { ustawione: false, praca: false, czytanie: false, blokady: allLocks(false) };
}

/** Pusty stan sesji o podanej nazwie. */
function empty(session: string): PyDict {
  return {
    wersja: 1,
    sesja: session,
    praca: {
      wlaczona: false,
      zlecenie: "",
      od: null,
      oddania: 0,
      obsluzone: null,
      czytanie: false,
      zastosowane: [],
      zastosowane_id: {},
    },
    flagi: {},
    blokady: allLocks(false),
    agenci: emptyAgents(),
    nadzor: emptySupervision(),
    debug: emptyDebug(),
    limit: emptyLimit(),
    scope: emptyScope(),
    cost: emptyCost(),
    team: emptyTeam(),
    zmieniono: null,
  };
}

/**
 * Dopisuje brakujące klucze wzoru rekurencyjnie; nie-słownik pod kluczem słownika zastępuje
 * kopią.
 */
function uzupelnijRekurencyjnie(state: PyDict, wzor: PyDict): void {
  for (const [key, value] of Object.entries(wzor)) {
    if (!Object.hasOwn(state, key) || (isPyDict(value) && !isPyDict(state[key]))) setKey(state, key, deepCopy(value));
    else if (isPyDict(value) && Object.keys(value).length > 0) uzupelnijRekurencyjnie(state[key] as PyDict, value);
  }
}

/** Klasa dotyczy: błąd odpowiadający AttributeError Pythona (wywołanie metody słownika na innym typie). */
class AttributeFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttributeError";
  }
}

/** Słownik do wywołania setdefault/get; inny typ zgłasza AttributeFailure jak w Pythonie. */
function asDict(value: unknown, method: string): PyDict {
  if (!isPyDict(value)) throw new AttributeFailure(`object has no attribute '${method}'`);
  return value;
}

/** Odpowiednik dict.setdefault: wstawia wartość, gdy klucza brak, i zwraca bieżącą wartość. */
function setDefault(target: unknown, key: string, value: PyValue): PyValue {
  const dict = asDict(target, "setdefault");
  if (!Object.hasOwn(dict, key)) setKey(dict, key, value);
  return dict[key] as PyValue;
}

/** Funkcja dotyczy: blokady wymuszone dla konta sesji (pusty zestaw dla kont spoza listy). */
function alwaysLockedForAccount(account: string | undefined): readonly string[] {
  return ALWAYS_LOCKED_PER_ACCOUNT[account ?? ""] ?? ALWAYS_LOCKED;
}

/**
 * Blokady startowe z ustawień konta, gdy DANACO_WORK_DEFAULT_LOCKS pusta; brak modułu daje null.
 */
function locksStartupAccounts(deps: Pick<StateDeps, "env" | "accounts">): readonly string[] | null {
  if (readGroup(WORK, deps.env).DEFAULT_LOCKS !== undefined) return null;
  if (!deps.accounts) return null;
  try {
    return deps.accounts.locksStartupAccounts();
  } catch {
    return null;
  }
}

/** Funkcja dotyczy: klucze stanu z nazw blokad; bez modułu ustawień konta tylko nazwy będące kluczami stanu. */
function lockKeys(names: readonly string[], deps: Pick<StateDeps, "accounts">): readonly string[] {
  const fallback = (): readonly string[] =>
    names.map((name) => pythonStrip(name)).filter((name) => Object.hasOwn(LOCKS, name));
  if (!deps.accounts) return fallback();
  try {
    return deps.accounts.lockKeys(names);
  } catch {
    return fallback();
  }
}

/** Klucze blokad startowych; blokady wymuszone dla konta sesji należą do zestawu zawsze. */
function startupLocks(deps: Pick<StateDeps, "env" | "accounts" | "account">): string[] {
  const accounts = locksStartupAccounts(deps);
  let keys: string[];
  if (accounts !== null) keys = accounts.filter((key) => Object.hasOwn(LOCKS, key));
  else {
    const raw = readGroup(WORK, deps.env).DEFAULT_LOCKS;
    keys = raw ? [...lockKeys(raw.split(","), deps)] : [...STANDARD_STARTUP];
  }
  return [...keys, ...alwaysLockedForAccount(deps.account).filter((key) => !keys.includes(key))];
}

/** Funkcja dotyczy: stan nowej sesji: blokady ze standardu serwera i blokady wymuszone dla konta sesji. */
function newState(session: string, deps: Pick<StateDeps, "env" | "accounts" | "account">): PyDict {
  const state = empty(session);
  const accounts = locksStartupAccounts(deps);
  const raw = readGroup(WORK, deps.env).DEFAULT_LOCKS ?? "";
  const keys = accounts !== null ? accounts : lockKeys(raw.split(","), deps);
  const locks = state["blokady"] as PyDict;
  for (const key of keys) if (Object.hasOwn(LOCKS, key)) locks[key] = true;
  for (const key of alwaysLockedForAccount(deps.account)) setKey(locks, key, true);
  return state;
}

/** Stan maksymalnie ograniczający: fallback, gdy stanu nie da się zweryfikować. */
function bezpieczny(session: string, clock: Clock): PyDict {
  const state = empty(session);
  const work = state["praca"] as PyDict;
  work["wlaczona"] = true;
  work["od"] = teraz(clock);
  state["blokady"] = allLocks(true);
  state["agenci"] = { ustawione: true, praca: true, czytanie: false, blokady: allLocks(true), nadpisane: {} };
  return state;
}

/** Typ dotyczy: wynik przeglądu dziennika: ostatnia zweryfikowana i ostatnia odczytywalna migawka sesji. */
interface LogScan {
  readonly verified: PyDict | null;
  readonly any: PyDict | null;
}

/** Klasa dotyczy: stan jednej instalacji: plik klucza, katalog sesji, dziennik i plik blokady. */
class Store {
  readonly katalog: string;
  readonly sesje: string;
  readonly log: string;
  readonly #deps: StateDeps;

  constructor(katalog: string, deps: StateDeps) {
    this.katalog = katalog;
    this.sesje = join(katalog, "sesje");
    this.log = join(katalog, "dziennik.jsonl");
    this.#deps = deps;
  }

  /** Zakłada katalog sesji z prawami 0700 i ustawia prawa katalogu stanu. */
  #prepare(): void {
    mkdirSync(this.sesje, { recursive: true, mode: 0o700 });
    try {
      chmodSync(this.katalog, 0o700);
    } catch {
      return;
    }
  }

  /** Metoda dotyczy: losowy napis szesnastkowy o podanej liczbie bajtów (jak secrets.token_hex). */
  #tokenHex(length: number): string {
    return Buffer.from(this.#deps.randomBytes(length)).toString("hex");
  }

  /** Klucz z pliku, gdy ma co najmniej 32 bajty; null, gdy go brak albo jest obcięty. */
  static readKey(path: string): Buffer | null {
    let key: Buffer;
    try {
      key = readFileSync(path);
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw failure;
    }
    return key.length >= 32 ? key : null;
  }

  /** Metoda dotyczy: klucz HMAC: przy pierwszym użyciu zakładany atomowo dowiązaniem, obcięty podmieniany. */
  key(): Buffer {
    const path = join(this.katalog, "klucz");
    const existing = Store.readKey(path);
    if (existing !== null) return existing;
    this.#prepare();
    const temporary = `${path}.${this.#tokenHex(8)}.nowy`;
    const descriptor = openSync(temporary, "wx", 0o600);
    try {
      writeSync(descriptor, this.#deps.randomBytes(32));
    } finally {
      closeSync(descriptor);
    }
    try {
      linkSync(temporary, path);
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code !== "EEXIST") {
        removeQuietly(temporary);
        throw failure;
      }
      if (Store.readKey(path) === null) renameSync(temporary, path);
    }
    removeQuietly(temporary);
    const key = Store.readKey(path);
    if (key === null) throw new Error(this.#deps.messages.text("work_mode.state.key_failed"));
    return key;
  }

  /** Metoda dotyczy: podpis HMAC-SHA256 wartości zapisanej jak json.dumps(sort_keys=True, ensure_ascii=False). */
  signature(data: PyValue | undefined): string {
    const content = Buffer.from(pythonDumps(data, true, false), "utf8");
    return createHmac("sha256", this.key()).update(content).digest("hex");
  }

  /**
   * Sprawdza podpis jak compare_digest; nie-napis nie pasuje, napis spoza ASCII zgłasza błąd
   * typu.
   */
  matching(data: PyValue | undefined, podpis: unknown): boolean {
    if (typeof podpis !== "string") return false;
    if (/[^\x00-\x7f]/.test(podpis)) throw new TypeError("comparing strings with non-ASCII characters is not supported");
    const expected = Buffer.from(this.signature(data), "ascii");
    const given = Buffer.from(podpis, "ascii");
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  /** Wykonuje czynność pod wyłączną blokadą pliku `blokada` katalogu stanu. */
  lock<T>(action: () => T): T {
    this.#prepare();
    return (this.#deps.lock ?? flockFileLock).exclusive(join(this.katalog, "blokada"), action);
  }

  /** Metoda dotyczy: ścieżka pliku stanu sesji. */
  file(session: string): string {
    return join(this.sesje, safeSession(session) + ".json");
  }

  /**
   * Metoda dotyczy: odczyt stanu: podpisany plik, inaczej migawka dziennika, inaczej stan bezpieczny lub nowy.
   */
  load(session: string): PyDict {
    const name = safeSession(session);
    const path = this.file(name);
    let violation = false;
    if (existsSync(path)) {
      try {
        const stored = asDict(parsePythonJson(decodeUtf8(readFileSync(path))), "get");
        if (this.matching(stored["stan"], stored["podpis"])) return Store.uzupelnij(stored["stan"], name);
        violation = true;
      } catch (failure) {
        if (!isCaughtLoadFailure(failure)) throw failure;
        violation = true;
      }
    } else if (!isDirectory(this.katalog)) {
      return newState(name, this.#deps);
    }
    const scan = this.scanLog(name);
    if (scan.verified !== null) {
      const state = Store.uzupelnij(scan.verified, name);
      this.#recordQuietly("naruszenie-stanu", "work_mode.state.restored", name, state);
      return state;
    }
    if (violation || scan.any !== null) {
      const state = scan.any !== null ? Store.uzupelnij(scan.any, name) : bezpieczny(name, this.#deps.clock);
      this.#recordQuietly("stan-bezpieczny", "work_mode.state.unverified", name, state);
      return state;
    }
    return newState(name, this.#deps);
  }

  /** Wpis zdarzenia do dziennika i zapis pliku sesji; błędy systemu plików są pomijane. */
  #recordQuietly(event: string, key: string, session: string, state: PyDict): void {
    try {
      this.appendEntry({ zdarzenie: event, sesja: session, opis: this.#deps.messages.text(key) });
      this.writeFile(state);
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
    }
  }

  /**
   * Metoda dotyczy: ostatnia zweryfikowana i ostatnia odczytywalna migawka stanu sesji z dziennika (`.1`,
   * bieżący).
   */
  scanLog(session: string): LogScan {
    let verified: PyDict | null = null;
    let any: PyDict | null = null;
    const needle = `"sesja": "${session}"`;
    const needleCompact = `"sesja":"${session}"`;
    for (const path of [this.log + ".1", this.log]) {
      const lines = readLines(path);
      if (lines === null) continue;
      for (const line of lines) {
        if (!line.includes(needle) && !line.includes(needleCompact)) continue;
        let entry: PyValue;
        try {
          entry = parsePythonJson(line);
        } catch {
          continue;
        }
        const dict = asDict(entry, "get");
        if (dict["sesja"] !== session) continue;
        const snapshot = dict["migawka"];
        if (isPyDict(snapshot)) {
          any = snapshot;
          if (this.matching(snapshot, dict["podpis_migawki"])) verified = snapshot;
        }
      }
    }
    return { verified, any };
  }

  /**
   * Uzupełnia odczytany stan brakującymi kluczami wzoru (stare stany czytają się bez migracji).
   */
  static uzupelnij(source: PyValue | undefined, session: string): PyDict {
    const wzor = empty(session);
    const state = isPyDict(source) ? deepCopy(source) : wzor;
    for (const [key, value] of Object.entries(wzor)) setDefault(state, key, value);
    for (const [key, value] of Object.entries(wzor["praca"] as PyDict)) setDefault(state["praca"], key, value);
    for (const key of LOCK_KEYS) setDefault(state["blokady"], key, false);
    if (!isPyDict(state["agenci"])) state["agenci"] = emptyAgents();
    for (const [key, value] of Object.entries(emptyAgents())) setDefault(state["agenci"], key, value);
    for (const key of LOCK_KEYS) setDefault((state["agenci"] as PyDict)["blokady"], key, false);
    if (!isPyDict(state["nadzor"])) state["nadzor"] = emptySupervision();
    for (const [key, value] of Object.entries(emptySupervision())) setDefault(state["nadzor"], key, value);
    if (!isPyDict(state["debug"])) state["debug"] = emptyDebug();
    for (const [key, value] of Object.entries(emptyDebug())) setDefault(state["debug"], key, value);
    const patterns: readonly (readonly [string, PyDict])[] = [
      ["limit", emptyLimit()],
      ["scope", emptyScope()],
      ["cost", emptyCost()],
      ["team", emptyTeam()],
    ];
    for (const [key, pattern] of patterns) {
      if (!isPyDict(state[key])) state[key] = pattern;
      uzupelnijRekurencyjnie(state[key] as PyDict, pattern);
    }
    return state;
  }

  /** Metoda dotyczy: zapis atomowy pliku stanu sesji z podpisem (plik tymczasowy 0600 i podmiana). */
  writeFile(state: PyDict): void {
    this.#prepare();
    const path = this.file(String(state["sesja"]));
    const temporary = `${path}.${this.#tokenHex(6)}.nowy`;
    try {
      const content = pythonDumps({ stan: state, podpis: this.signature(state) }, false, false);
      const descriptor = openSync(temporary, "w");
      try {
        writeSync(descriptor, Buffer.from(content, "utf8"));
      } finally {
        closeSync(descriptor);
      }
      chmodSync(temporary, 0o600);
      renameSync(temporary, path);
    } catch (failure) {
      if (isOsError(failure)) removeQuietly(temporary);
      throw failure;
    }
  }

  /**
   * Metoda dotyczy: zapis stanu z czasem zmiany; sygnał trybu czatu; z wpisem także dziennik z podpisaną migawką.
   */
  save(state: PyDict, entry?: PyDict | null): void {
    state["zmieniono"] = teraz(this.#deps.clock);
    this.writeFile(state);
    try {
      this.#deps.chatSilence?.publishGate(state);
    } catch {
      this.#deps.clock.now();
    }
    if (entry !== undefined && entry !== null) {
      const record: PyDict = { ...entry };
      setKey(record, "sesja", state["sesja"] as PyValue);
      setKey(record, "migawka", state);
      setKey(record, "podpis_migawki", this.signature(state));
      this.appendEntry(record);
    }
  }

  /** Dopisuje wpis dziennika z czasem na początku; dziennik ponad limit przechodzi do `.1`. */
  appendEntry(entry: PyDict): void {
    this.#prepare();
    const record: PyDict = { czas: teraz(this.#deps.clock) };
    for (const [key, value] of Object.entries(entry)) setKey(record, key, value);
    try {
      if (statSync(this.log).size > LOG_LIMIT) renameSync(this.log, this.log + ".1");
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
    }
    const descriptor = openSync(this.log, "a", 0o600);
    try {
      writeSync(descriptor, Buffer.from(pythonDumps(record, false, false) + "\n", "utf8"));
    } finally {
      closeSync(descriptor);
    }
  }
}

function removeQuietly(path: string): void {
  try {
    unlinkSync(path);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
  }
}

/** Funkcja dotyczy: dekodowanie UTF-8 w trybie ścisłym (błąd jak UnicodeDecodeError Pythona). */
function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}

/** Podział na wiersze jak iteracja pliku tekstowego Pythona (uniwersalne końce wierszy). */
function universalLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Wiersze pliku albo null przy błędzie systemu plików (błąd dekodowania jest zgłaszany). */
function readLines(path: string): string[] | null {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (failure) {
    if (isOsError(failure)) return null;
    throw failure;
  }
  return universalLines(decodeUtf8(bytes));
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isOsError(failure: unknown): boolean {
  return typeof failure === "object" && failure !== null && typeof (failure as NodeJS.ErrnoException).code === "string";
}

/**
 * Czy błąd odczytu należy do łapanych: OSError, ValueError (JSON, dekodowanie), AttributeError,
 * TypeError.
 */
function isCaughtLoadFailure(failure: unknown): boolean {
  if (isOsError(failure)) return true;
  if (!(failure instanceof Error)) return false;
  return failure.name === "JSONDecodeError" || failure.name === "AttributeError" || failure instanceof TypeError;
}

/** Wartość słownika albo wzór, gdy wartość jest fałszywa (odpowiednik `x or wzór`). */
function orDict(value: PyValue | undefined, fallback: PyDict): PyDict {
  return (pyTruthy(value) ? value : fallback) as PyDict;
}

/**
 * Funkcja dotyczy: stan trybów podagenta: blokady z wyjątków albo sesji głównej, praca z ustawień, budżet wspólny.
 */
function agentState(state: PyDict): PyDict {
  const agenci = orDict(state["agenci"], emptyAgents());
  const nadpisane = orDict(agenci["nadpisane"], {});
  const result = empty(String(state["sesja"]));
  result["agenci"] = null;
  result["limit"] = orDict(state["limit"], emptyLimit());
  result["scope"] = orDict(state["scope"], emptyScope());
  const sessionLocks = orDict(state["blokady"], {});
  const locks: PyDict = {};
  for (const key of LOCK_KEYS) {
    locks[key] = Object.hasOwn(nadpisane, key) ? pyTruthy(nadpisane[key]) : pyTruthy(sessionLocks[key]);
  }
  result["blokady"] = locks;
  const work = result["praca"] as PyDict;
  work["wlaczona"] = pyTruthy(agenci["praca"]);
  const mainReading = pyTruthy(orDict(state["praca"], {})["czytanie"]);
  work["czytanie"] = Object.hasOwn(nadpisane, "czytanie") ? pyTruthy(nadpisane["czytanie"]) : mainReading;
  return result;
}

/**
 * Funkcja dotyczy: zgoda na `count` startów ponad limit, ważna `minutes` minut od `nowSeconds`; termin jako float.
 */
function grantApproval(state: PyDict, count: number, nowSeconds: number, minutes: number = APPROVAL_DEFAULT_MINUTES): PyDict {
  const approval: PyDict = { pozostalo: Math.trunc(count), do: pyFloat(nowSeconds + minutes * 60) };
  (state["agenci"] as PyDict)["zgoda"] = approval;
  return approval;
}

function revertApproval(state: PyDict): boolean {
  const agenci = state["agenci"] as PyDict;
  const existed = Object.hasOwn(agenci, "zgoda") && agenci["zgoda"] !== null;
  delete agenci["zgoda"];
  return existed;
}

/** Wartość całkowita jak int() Pythona dla liczby albo napisu; inne typy zgłaszają błąd typu. */
function toInt(value: unknown): number {
  if (typeof value === "string") {
    const parsed = pythonInt(value);
    if (parsed === null) throw new Error(`invalid literal for int() with base 10: '${value}'`);
    return parsed;
  }
  const number = pyNumber(value);
  if (Number.isNaN(number)) throw new TypeError("int() argument must be a string or a real number");
  return Math.trunc(number);
}

/**
 * Zużywa jednostkę zgody; zwraca pozostałe albo null, gdy brak/wygasła/wyczerpana; 0 usuwa zgodę.
 */
function consumeApproval(state: PyDict, nowSeconds: number): number | null {
  const agenci = state["agenci"] as PyDict;
  const approval = agenci["zgoda"];
  if (!isPyDict(approval) || pyNumber(approval["do"] ?? 0) <= nowSeconds || toInt(approval["pozostalo"] ?? 0) <= 0) {
    delete agenci["zgoda"];
    return null;
  }
  const left = toInt(approval["pozostalo"]) - 1;
  approval["pozostalo"] = left;
  if (left <= 0) {
    delete agenci["zgoda"];
    return 0;
  }
  return left;
}

/**
 * Funkcja dotyczy: ustawienia podagentów do zmiany przez Danaco Official; przy pierwszej zmianie kopia bieżących.
 */
function setAgents(state: PyDict): PyDict {
  const agenci = state["agenci"] as PyDict;
  setDefault(agenci, "nadpisane", {});
  if (!pyTruthy(agenci["ustawione"])) {
    const current = agentState(state);
    const update: PyDict = { ustawione: true, praca: false, czytanie: false, blokady: { ...(current["blokady"] as PyDict) } };
    for (const [key, value] of Object.entries(update)) setKey(agenci, key, value);
  }
  return agenci;
}

/** Funkcja dotyczy: wyjątek `/danaco-subagent-*` dla jednego trybu (klucz blokady albo `czytanie`). */
function overrideAgents(state: PyDict, key: string, value: boolean): void {
  const agenci = setAgents(state);
  setKey(agenci["nadpisane"] as PyDict, key, Boolean(value));
  if (Object.hasOwn(LOCKS, key)) setKey(agenci["blokady"] as PyDict, key, Boolean(value));
  else if (key === "czytanie") agenci["czytanie"] = Boolean(value);
}

/** Polecenie sesji głównej dla trybu: wyjątek podagentów znika i tryb znów jest dziedziczony. */
function removeOverridesAgents(state: PyDict, keys: readonly string[]): void {
  const agenci = state["agenci"];
  if (!pyTruthy(agenci)) return;
  const dict = agenci as PyDict;
  const overrides = orDict(dict["nadpisane"], {});
  for (const key of keys) delete overrides[key];
  setKey(dict, "nadpisane", overrides);
}

/** Funkcja dotyczy: nazwy aktywnych ograniczeń: tryb pracy i włączone blokady. */
function active(state: PyDict): string[] {
  const result = pyTruthy((state["praca"] as PyDict)["wlaczona"]) ? ["praca"] : [];
  const locks = Object.entries(state["blokady"] as PyDict).filter(([, value]) => pyTruthy(value));
  return [...result, ...locks.map(([key]) => key)];
}

/** Funkcja dotyczy: tekst komunikatu z wartościami w postaci str() Pythona. */
function message(messages: HookMessages, key: string, values: Readonly<Record<string, unknown>> = {}): string {
  const converted: MessageValues = {};
  for (const [name, value] of Object.entries(values)) {
    converted[name] = typeof value === "number" && Number.isInteger(value) ? value : pyStr(value);
  }
  return messages.text(key, converted);
}

/** Funkcja dotyczy: wiersze tabeli blokad agenta głównego albo podagentów z poleceniami włączenia i wyłączenia. */
function locksRows(messages: HookMessages, locks: PyDict, workEnabled: boolean, agent: boolean): string[] {
  const rows: string[] = [];
  const topicOfKey: Record<string, string> = {};
  for (const [topic, key] of Object.entries(TEMATY)) topicOfKey[key] = topic;
  for (const key of LOCK_KEYS) {
    let core = NAMES_COMMANDS[topicOfKey[key] as string] as string;
    if (agent) core = agentCore(core);
    const name = message(messages, "work_mode.state.lock_name." + (key === "produkcja" ? "production" : key));
    const lock = `/${core}-off`;
    const release = `/${core}-on`;
    if (pyTruthy(locks[key])) rows.push(message(messages, "work_mode.state.lock_on", { name, release }));
    else if (key === "sleep" && workEnabled) rows.push(message(messages, "work_mode.state.lock_sleep_work", { name, lock }));
    else if (key === "pytania" && workEnabled) {
      rows.push(message(messages, "work_mode.state.lock_questions_work", { name, lock }));
    } else rows.push(message(messages, "work_mode.state.lock_off", { name, lock }));
  }
  return rows;
}

/** Funkcja dotyczy: wiersze zakresu zapisu i budżetu pracy dla tabeli stanu. */
function rowsBoundaries(messages: HookMessages, state: PyDict): string[] {
  const scope = orDict(state["scope"], emptyScope());
  const limit = orDict(state["limit"], emptyLimit());
  const rows: string[] = [];
  if (pyTruthy(scope["enabled"])) {
    const dirs = (pyTruthy(scope["dirs"]) ? (scope["dirs"] as PyValue[]) : []).map((item) => pyStr(item));
    rows.push(message(messages, "work_mode.state.scope_on", { dirs: dirs.join(", ") }));
  } else rows.push(message(messages, "work_mode.state.scope_off"));
  if (pyTruthy(limit["enabled"])) {
    const parts = ["usd", "turns", "minutes", "tokens_m"]
      .filter((key) => pyTruthy(limit[key]))
      .map((key) => `${formatG(limit[key])} ${message(messages, "work_mode.state.limit_unit." + key)}`);
    const stateKey = pyTruthy(limit["reached"]) ? "work_mode.state.limit_state_reached" : "work_mode.state.limit_state_on";
    rows.push(message(messages, "work_mode.state.limit_on", { state: message(messages, stateKey), parts: parts.join(", ") }));
  } else rows.push(message(messages, "work_mode.state.limit_off"));
  return rows;
}

/** Typ dotyczy: zależności tabel stanu: komunikaty, środowisko i moduł trybu czatu. */
type DescriptionDeps = Pick<StateDeps, "messages" | "env" | "chatSilence">;

/** Funkcja dotyczy: tabela stanu agenta głównego dla Danaco Official i dla modelu po kompakcji. */
function stateDescription(state: PyDict, deps: DescriptionDeps): string {
  const messages = deps.messages;
  const work = state["praca"] as PyDict;
  const rows = [message(messages, "work_mode.state.main_header", { session: headCodePoints(String(state["sesja"]), 8) }), ""];
  if (pyTruthy(work["wlaczona"])) {
    const order = pythonStrip(pyTruthy(work["zlecenie"]) ? pyStr(work["zlecenie"]) : "").replace(/\n/g, " ");
    rows.push(message(messages, "work_mode.state.work_on", { since: work["od"] }));
    if (order) rows.push(message(messages, "work_mode.state.work_order", { order: headCodePoints(order, 300) }));
    const limit = clientLocksLimit(deps.env);
    if (limit === null) rows.push(message(messages, "work_mode.state.client_cap_none"));
    else {
      const count = toInt(pyTruthy(work["oddania"]) ? work["oddania"] : 0);
      rows.push(message(messages, "work_mode.state.client_cap", { limit, count }));
    }
  } else rows.push(message(messages, "work_mode.state.work_off"));
  rows.push(message(messages, pyTruthy(work["czytanie"]) ? "work_mode.state.read_only_on" : "work_mode.state.read_only_off"));
  if (!deps.chatSilence) throw new Error("No module named 'chat_silence'");
  rows.push(deps.chatSilence.statusLine(state));
  rows.push(...locksRows(messages, state["blokady"] as PyDict, pyTruthy(work["wlaczona"]), false));
  return [...rows, ...rowsBoundaries(messages, state)].join("\n");
}

/** Funkcja dotyczy: tabela trybów podagentów i agentów w tle. */
function agentsDescription(state: PyDict, messages: HookMessages): string {
  const agenci = orDict(state["agenci"], emptyAgents());
  const effective = agentState(state);
  const work = effective["praca"] as PyDict;
  const sourceKey = pyTruthy(agenci["ustawione"]) ? "work_mode.state.agents_source_set" : "work_mode.state.agents_source_default";
  const rows = [message(messages, "work_mode.state.agents_header", { source: message(messages, sourceKey) }), ""];
  rows.push(message(messages, pyTruthy(work["wlaczona"]) ? "work_mode.state.agents_work_on" : "work_mode.state.agents_work_off"));
  const readKey = pyTruthy(work["czytanie"]) ? "work_mode.state.agents_read_only_on" : "work_mode.state.agents_read_only_off";
  rows.push(message(messages, readKey));
  return [...rows, ...locksRows(messages, effective["blokady"] as PyDict, pyTruthy(work["wlaczona"]), true)].join("\n");
}

/** Funkcja dotyczy: oba zestawy trybów (agent główny i podagenci) oraz wiersze nadzorcy i debugera. */
function descriptionWhole(state: PyDict, deps: DescriptionDeps): string {
  const messages = deps.messages;
  const supervision = orDict(state["nadzor"], {});
  let row: string;
  if (pyTruthy(supervision["wlaczony"])) {
    const rhythm = pyTruthy(supervision["minuty"])
      ? message(messages, "work_mode.state.supervisor_rhythm_minutes", { minutes: formatG(supervision["minuty"]) })
      : message(messages, "work_mode.state.supervisor_rhythm_continuous");
    const model = pyTruthy(supervision["model_nazwa"]) ? supervision["model_nazwa"] : supervision["model"];
    row = message(messages, "work_mode.state.supervisor_on", { rhythm, model });
  } else row = message(messages, "work_mode.state.supervisor_off");
  const debug = orDict(state["debug"], {});
  const debuggerModel = pyTruthy(debug["model_nazwa"]) ? debug["model_nazwa"] : debug["model"];
  const debuggerRow = pyTruthy(debug["wlaczony"])
    ? message(messages, "work_mode.state.debugger_on", { model: debuggerModel })
    : message(messages, "work_mode.state.debugger_off");
  return stateDescription(state, deps) + "\n\n" + agentsDescription(state, messages) + "\n\n" + row + "\n" + debuggerRow;
}

/** Funkcja dotyczy: pole tekstowe sformatowane jak `{wartość:18}` Pythona (napisy do lewej, liczby do prawej). */
function formatWidth(value: unknown, width: number): string {
  if (typeof value === "string") return value + " ".repeat(Math.max(0, width - Array.from(value).length));
  if (typeof value === "number" || value instanceof PythonFloat || typeof value === "boolean") {
    const text = typeof value === "boolean" ? (value ? "1" : "0") : pyStr(value);
    return " ".repeat(Math.max(0, width - text.length)) + text;
  }
  throw new TypeError("unsupported format string passed to NoneType.__format__");
}

/**
 * Ostatnie wpisy dziennika sesji jako wiersze tekstu; brak wpisów daje komunikat pustego
 * dziennika.
 */
function logTail(store: Store, session: string, messages: HookMessages, count = 15): string[] {
  const result: string[] = [];
  for (const path of [store.log + ".1", store.log]) {
    const lines = readLines(path);
    if (lines === null) continue;
    for (const line of lines) {
      if (!line.includes(`"sesja": "${session}"`) && !line.includes(`"sesja":"${session}"`)) continue;
      let entry: PyValue;
      try {
        entry = parsePythonJson(line);
      } catch {
        continue;
      }
      const dict = asDict(entry, "get");
      if (dict["sesja"] !== session) continue;
      const elapsed = headCodePoints(pyTruthy(dict["czas"]) ? (dict["czas"] as string) : "", 19);
      const event = Object.hasOwn(dict, "zdarzenie") ? dict["zdarzenie"] : "?";
      const commands = dict["polecenia"];
      let detail = pyTruthy(commands) ? (commands as PyValue[]).join(" ") : "";
      if (!detail) detail = pyTruthy(dict["narzedzie"]) ? pyStr(dict["narzedzie"]) : "";
      if (pyTruthy(dict["agent"])) detail = `[${pyStr(dict["agent"])}] ${detail}`;
      const reason = headCodePoints((pyTruthy(dict["powod"]) ? pyStr(dict["powod"]) : "").split(".")[0] ?? "", 80);
      result.push(pythonRightStrip(`  ${elapsed}  ${formatWidth(event, 18)} ${detail} ${reason}`));
    }
  }
  if (result.length === 0) return [message(messages, "work_mode.state.journal_empty")];
  return count === 0 ? result : result.slice(-count);
}

export {
  WORK,
  PLUGIN,
  MCP,
  STOP_HOOK,
  LOCKS,
  LOCK_KEYS,
  TEMATY,
  NAMES_COMMANDS,
  LOG_LIMIT,
  CLIENT_LOCKS_LIMIT,
  APPROVAL_DEFAULT_MINUTES,
  STANDARD_STARTUP,
  ALWAYS_LOCKED_PER_ACCOUNT,
  ALWAYS_LOCKED,
  AttributeFailure,
  Store,
  agentCore,
  teraz,
  timeIso,
  agentsDirectory,
  diagnostic,
  clientLocksLimit,
  stateDir,
  safeSession,
  empty,
  emptyLimit,
  emptyScope,
  emptyTeam,
  emptyCost,
  emptyDebug,
  emptySupervision,
  emptyAgents,
  uzupelnijRekurencyjnie,
  alwaysLockedForAccount,
  startupLocks,
  newState,
  bezpieczny,
  agentState,
  grantApproval,
  revertApproval,
  consumeApproval,
  setAgents,
  overrideAgents,
  removeOverridesAgents,
  active,
  stateDescription,
  agentsDescription,
  descriptionWhole,
  logTail,
};
export type { RandomBytes, AccountVariables, ChatSilence, StateDeps, LogScan, DescriptionDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
