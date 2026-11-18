// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł znacznika sesji Code CLI. Odpowiada za rozstrzygnięcie trybu decyzji guardów z zakresu
// systemd procesu (`znacznik`, `brak-znacznika`, `konto`), za odczyt i zapis znacznika zakresu,
// za znacznik wyniku procesu nadzorcy, za zapis i unieważnienie odblokowania w znacznikach oraz za
// wykaz znaczników do sprzątania. Port `guards/session_marker.py`.

import { spawnSync } from "bun";
import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { pythonSplit, pythonStrip } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";
import { isPyDict, pythonDumps, pyStr, pyTruthy } from "../work-mode/python-value.ts";
import type { PyDict } from "../work-mode/python-value.ts";
import { PythonValueError, isPyInt, isPyIntOrFloat, loadsJson, pyNumeric } from "./python-os.ts";

// --- Konfiguracja i stałe znacznika ---
/** Grupa zmiennych SESSION_MARKER: katalog znaczników i katalog `/proc`. */
const SESSION_MARKER = defineGroup("SESSION_MARKER", {
  DIRECTORY: { kind: "string", fallback: "/run/danaco-sessions" },
  PROC_ROOT: { kind: "string", fallback: "/proc" },
});

/** Nazwa zakresu sesji `danaco-agent-<projekt>-<profil>-<id>`. */
const SCOPE_NAME = pythonRegex("^danaco-agent-[a-z0-9][a-z0-9-]*-[0-9a-f]{8}$");

/** Nazwa zakresu procesu nadzorcy. */
const SUPERVISOR_SCOPE = pythonRegex("^danaco-agent-supervisor-[0-9a-f]{8}$");

/** Profil procesu nadzorcy (podprofil weryfikatora). */
const SUPERVISOR_PROFILE = pythonRegex("^danaco-official/subagent-verifier-[a-z0-9][a-z0-9-]*$");

/** Skrót SHA-256 wyniku w zapisie szesnastkowym. */
const HASH = pythonRegex("^[0-9a-f]{64}$");

/** Czas (sekundy) zachowania znacznika zakończonego nadzorcy przy sprzątaniu. */
const RESULT_RETENTION_S = 24 * 3600;

/** Zakres `danaco-agent-*` w wierszu pliku cgroup. */
const SCOPE_IN_CGROUP = pythonRegex(String.raw`/(danaco-agent-[A-Za-z0-9_.:-]+)\.scope$`);

/** Tryb decyzji: zakres z ważnym znacznikiem. */
const MODE_MARKER = "znacznik";

/** Tryb decyzji: zakres `danaco-agent-*` bez ważnego znacznika. */
const MODE_NONE = "brak-znacznika";

/** Tryb decyzji: proces poza zakresem sesji (listy kont guardów). */
const MODE_ACCOUNT = "konto";

/** Początek treści błędu złej nazwy zakresu; brak klucza w `messages.json`. */
const BAD_SCOPE_PREFIX = "zła nazwa zakresu: ";

// --- Zależności modułu ---
/** Listy kont guardów (`accounts.conf`) potrzebne guardom hasła; dostarcza je guard kont. */
interface GuardAccounts {
  alwaysUnlocked(account: string): boolean;
  computerAccess(): readonly string[];
  sshPasswordAccount(): string;
  identityGroups(): readonly string[];
}

/** Wpis dziennika systemowego: identyfikator, kanał, poziom i treść. */
type SyslogSink = (ident: string, facility: string, priority: string, text: string) => void;

/**
 * Otoczenie znacznika: katalogi, plik cgroup do prób, wymóg roota, zegar, dziennik i listy kont.
 */
interface SessionMarkerContext {
  directory: string;
  procRoot: string;
  cgroupFile: string | null;
  requireRoot: boolean;
  now: () => number;
  syslog: SyslogSink | null;
  accounts: GuardAccounts;
}

/** Decyzja trybu: tryb, nazwa zakresu i odczytany znacznik. */
interface MarkerDecision {
  mode: string;
  scope: string | null;
  marker: PyDict | null;
}

/** Zapisuje wpis dziennika systemowego programem `logger`; błąd zapisu jest pomijany. */
function loggerSyslog(ident: string, facility: string, priority: string, text: string): void {
  try {
    spawnSync(["logger", "-t", ident, "-p", facility + "." + priority, "--", text], { stdout: "ignore", stderr: "ignore" });
  } catch {
    return;
  }
}

/** Tworzy otoczenie znacznika ze zmiennych grupy SESSION_MARKER i podanych zależności. */
function sessionMarkerContext(env: EnvSource, accounts: GuardAccounts, syslog: SyslogSink | null = loggerSyslog): SessionMarkerContext {
  const values = readGroup(SESSION_MARKER, env);
  return {
    directory: values.DIRECTORY,
    procRoot: values.PROC_ROOT,
    cgroupFile: null,
    requireRoot: true,
    now: () => Date.now() / 1000,
    syslog,
    accounts,
  };
}

// --- Zakres i start procesu ---
/** Zwraca część wiersza cgroup po drugim dwukropku, jak `split(":", 2)[-1]`. */
function cgroupPath(line: string): string {
  const parts = line.split(":");
  return parts.length <= 3 ? (parts[parts.length - 1] ?? "") : parts.slice(2).join(":");
}

/** Czyta plik tekstowy UTF-8 ze ścisłym dekodowaniem (błąd kodowania jak `UnicodeDecodeError`). */
function readStrictText(path: string): string {
  const bytes = readFileSync(path);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const error = new Error("'utf-8' codec can't decode bytes in " + path);
    error.name = "UnicodeDecodeError";
    throw error;
  }
}

/** Zwraca nazwę zakresu `danaco-agent-*` z pliku cgroup procesu albo `null`. */
function processScope(context: SessionMarkerContext, pid: number | string = "self", file: string | null = null): string | null {
  let text: string;
  try {
    text = readStrictText(file || context.cgroupFile || join(context.procRoot, String(pid), "cgroup"));
  } catch (error) {
    if (error instanceof Error && error.name === "UnicodeDecodeError") throw error;
    return null;
  }
  for (const line of text.split(/(?<=\r\n|\r(?!\n)|\n)/)) {
    const match = SCOPE_IN_CGROUP.exec(cgroupPath(pythonStrip(line)));
    if (match) return match[1] ?? null;
  }
  return null;
}

/** Zwraca czas startu procesu w taktach (pole 22 `stat`) albo `null`, gdy procesu nie ma. */
function processStart(context: SessionMarkerContext, pid: unknown): number | null {
  let text: string;
  try {
    text = new TextDecoder("utf-8").decode(readFileSync(join(context.procRoot, pyStr(pid), "stat")));
  } catch {
    return null;
  }
  const field = pythonSplit(text.slice(text.lastIndexOf(")") + 2))[19];
  if (field === undefined) return null;
  const compact = pythonStrip(field);
  if (!/^[+-]?[0-9]+(?:_[0-9]+)*$/.test(compact)) return null;
  return Number(compact.replaceAll("_", ""));
}

/** Zwraca ścieżkę znacznika zakresu w katalogu. */
function markerPath(scope: string, directory: string): string {
  return join(directory, scope);
}

/**
 * Otwiera znacznik bez podążania za dowiązaniem i zwraca stan pliku oraz odczytaną wartość JSON.
 */
function readMarkerFile(path: string): { mode: number; uid: number; data: unknown } | null {
  let descriptor: number;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return null;
  }
  try {
    const info = fstatSync(descriptor);
    if (!info.isFile()) return { mode: info.mode, uid: info.uid, data: undefined };
    const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(descriptor));
    return { mode: info.mode, uid: info.uid, data: loadsJson(text) };
  } catch {
    return null;
  } finally {
    closeSync(descriptor);
  }
}

// --- Odczyt znaczników ---
/**
 * Zwraca znacznik zakresu: zwykły plik roota, opisuje ten zakres i żywy proces o zapisanym starcie.
 */
function load(context: SessionMarkerContext, scope: string, directory = context.directory, requireRoot = context.requireRoot): PyDict | null {
  if (!SCOPE_NAME.test(scope || "")) return null;
  const file = readMarkerFile(markerPath(scope, directory));
  if (file === null || file.data === undefined || (requireRoot && file.uid !== 0)) return null;
  const data = file.data;
  if (!isPyDict(data) || data["scope"] !== scope) return null;
  const pid = data["pid"];
  const start = data["start"];
  if (!isPyInt(pid) || !isPyInt(start)) return null;
  const started = processStart(context, pid);
  if (started === null || started !== pyNumeric(start)) return null;
  return data;
}

/** Zwraca znacznik procesu nadzorcy ze skrótem wyniku (bez warunku żywego procesu) albo `null`. */
function supervisorResult(context: SessionMarkerContext, scope: string, directory = context.directory, requireRoot = context.requireRoot): PyDict | null {
  if (!SUPERVISOR_SCOPE.test(scope || "")) return null;
  const file = readMarkerFile(markerPath(scope, directory));
  if (file === null || file.data === undefined) return null;
  if (requireRoot && (file.uid !== 0 || (file.mode & 0o022) !== 0)) return null;
  const data = file.data;
  if (!isPyDict(data) || data["scope"] !== scope) return null;
  const profile = pyTruthy(data["profile"]) ? pyStr(data["profile"]) : "";
  const hash = pyTruthy(data["result_sha256"]) ? pyStr(data["result_sha256"]) : "";
  if (!SUPERVISOR_PROFILE.test(profile) || data["pipe"] !== true || !HASH.test(hash)) return null;
  return data;
}

/**
 * Rozstrzyga tryb decyzji dla procesu: `konto` poza zakresem, inaczej `znacznik` albo
 * `brak-znacznika`.
 */
function decision(context: SessionMarkerContext, pid: number | string = "self", directory = context.directory, cgroupFile: string | null = null, requireRoot = context.requireRoot): MarkerDecision {
  const scope = processScope(context, pid, cgroupFile);
  if (scope === null) return { mode: MODE_ACCOUNT, scope: null, marker: null };
  const marker = load(context, scope, directory, requireRoot);
  return { mode: marker ? MODE_MARKER : MODE_NONE, scope, marker };
}

/** Czy odblokowanie zapisane w znaczniku (`unlocked_until`, czas uniksowy) jest jeszcze ważne. */
function unlockedByMarker(context: SessionMarkerContext, value: MarkerDecision, now: number | null = null): boolean {
  if (value.mode !== MODE_MARKER) return false;
  const until = (value.marker ?? {})["unlocked_until"];
  return isPyIntOrFloat(until) && (now ?? context.now()) < pyNumeric(until);
}

/** Czy sesja jest zawsze odblokowana: pole znacznika albo lista kont w trybie `konto`. */
function alwaysUnlocked(context: SessionMarkerContext, account: string, value: MarkerDecision = decision(context)): boolean {
  if (value.mode === MODE_MARKER) return pyTruthy(value.marker?.["always_unlocked"]);
  if (value.mode === MODE_NONE) return false;
  return context.accounts.alwaysUnlocked(account);
}

/**
 * Czy sesja ma dostęp do komputera Danaco Official: pole znacznika albo lista kont w trybie
 * `konto`.
 */
function computerAccess(context: SessionMarkerContext, account: string, value: MarkerDecision = decision(context)): boolean {
  if (value.mode === MODE_MARKER) return pyTruthy(value.marker?.["computer"]);
  if (value.mode === MODE_NONE) return false;
  return context.accounts.computerAccess().includes(account);
}

/** Zwraca opis decyzji do dziennika: tryb, zakres i profil. */
function describe(value: MarkerDecision): string {
  const marker = value.marker ?? {};
  const profile = Object.hasOwn(marker, "profile") ? pyStr(marker["profile"]) : "-";
  return "tryb=" + value.mode + " zakres=" + (value.scope || "-") + " profile=" + profile;
}

/**
 * Zapisuje decyzję guarda w dzienniku systemowym (`danaco-guard`, auth, info), gdy dziennik jest
 * włączony.
 */
function logDecision(context: SessionMarkerContext, value: MarkerDecision, account: string, result: string): void {
  if (context.syslog === null) return;
  context.syslog("danaco-guard", "auth", "info", describe(value) + " konto=" + account + " " + result);
}

// --- Zapis i unieważnienie (root) ---
/** Zapisuje znacznik: katalog 0755, plik 0644 przez plik tymczasowy i podmianę; zwraca ścieżkę. */
function save(scope: string, data: PyDict, directory: string): string {
  if (!SCOPE_NAME.test(scope)) throw new PythonValueError(BAD_SCOPE_PREFIX + scope);
  mkdirSync(directory, { recursive: true, mode: 0o755 });
  chmodSync(directory, 0o755);
  const temporary = join(directory, "." + scope + ".tmp");
  writeFileSync(temporary, pythonDumps(data, false, false), "utf8");
  chmodSync(temporary, 0o644);
  const target = markerPath(scope, directory);
  renameSync(temporary, target);
  return target;
}

/**
 * Dopisuje `unlocked_until` do znacznika zakresu procesu klienta; `false` bez ważnego znacznika.
 */
function recordUnlock(context: SessionMarkerContext, pid: number, validity: number, directory = context.directory, requireRoot = context.requireRoot): boolean {
  const scope = processScope(context, pid);
  if (scope === null) return false;
  const data = load(context, scope, directory, requireRoot);
  if (data === null) return false;
  data["unlocked_until"] = Math.trunc(context.now() + validity);
  save(scope, data, directory);
  return true;
}

/** Czyta wartość JSON pliku (UTF-8 ścisłe); błąd odczytu albo zapisu daje `undefined`. */
function readJsonFile(path: string): unknown {
  try {
    return loadsJson(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)));
  } catch {
    return undefined;
  }
}

/**
 * Zeruje `unlocked_until` we wszystkich znacznikach poza wskazanym zakresem; zwraca liczbę zmian.
 */
function invalidateUnlocks(context: SessionMarkerContext, exceptScope: string | null = null, directory = context.directory): number {
  let changed = 0;
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return 0;
  }
  for (const name of names) {
    if (name === exceptScope || !SCOPE_NAME.test(name)) continue;
    const data = readJsonFile(join(directory, name));
    if (isPyDict(data) && data["unlocked_until"] !== undefined && data["unlocked_until"] !== null) {
      data["unlocked_until"] = null;
      save(name, data, directory);
      changed++;
    }
  }
  return changed;
}

/** Zwraca nazwy znaczników bez żywego procesu oraz stare pliki `.<zakres>.tmp` do sprzątania. */
function deadMarkers(context: SessionMarkerContext, directory = context.directory, temporaryAge = 3600): string[] {
  const result: string[] = [];
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return result;
  }
  for (const name of names) {
    if (name.startsWith(".") && name.endsWith(".tmp")) {
      try {
        if (context.now() - statSync(join(directory, name)).mtimeMs / 1000 > temporaryAge) result.push(name);
      } catch {
        continue;
      }
      continue;
    }
    if (!SCOPE_NAME.test(name)) continue;
    const data = readJsonFile(join(directory, name));
    if (!isPyDict(data)) {
      result.push(name);
      continue;
    }
    const pid = data["pid"];
    const start = data["start"];
    if (!isPyInt(pid) || !isPyInt(start) || processStart(context, pid) !== pyNumeric(start)) {
      const end = data["end"];
      if (pyTruthy(data["result_sha256"]) && isPyIntOrFloat(end) && context.now() - pyNumeric(end) < RESULT_RETENTION_S) continue;
      result.push(name);
    }
  }
  return result;
}

export {
  HASH,
  MODE_ACCOUNT,
  MODE_MARKER,
  MODE_NONE,
  RESULT_RETENTION_S,
  SCOPE_NAME,
  SESSION_MARKER,
  SUPERVISOR_PROFILE,
  SUPERVISOR_SCOPE,
  alwaysUnlocked,
  computerAccess,
  deadMarkers,
  decision,
  describe,
  invalidateUnlocks,
  load,
  logDecision,
  loggerSyslog,
  markerPath,
  processScope,
  processStart,
  recordUnlock,
  save,
  sessionMarkerContext,
  supervisorResult,
  unlockedByMarker,
};
export type { GuardAccounts, MarkerDecision, SessionMarkerContext, SyslogSink };
