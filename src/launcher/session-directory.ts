// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/session-directory (układ i cykl życia katalogu sesji).
// Odpowiedzialność: moduł wyznacza, tworzy i zwalnia katalog wykonawczy sesji w układzie
//   `<konto>/sessions/<projekt>/<data>-<id8>/runtime`, odnajduje istniejący katalog sesji po
//   ośmioznakowej końcówce numeru oraz ustala katalog konta i katalog tymczasowy konta.
// Zależności: moduł korzysta z operacji systemu plików oraz z funkcji łączenia ścieżek biblioteki
//   standardowej środowiska uruchomieniowego, a także z modułów profilu uruchomienia i katalogów
//   użytkownika, które rozstrzygają o układzie sesji w profilu samodzielnym i serwerowym.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { EnvSource } from "../config/env.ts";
import { envOptional } from "../config/env.ts";
import { dataHome } from "../config/platform.ts";
import { isServerProfile } from "../config/profile.ts";
import { serverRootOf } from "../hooks/danaco/host-slots.ts";

const RUNTIME_DIRECTORY = "runtime";
// Katalog sesji należy do grupy konta (bit setgid), a katalog `runtime` tylko do konta.
const SESSION_DIRECTORY_MODE = 0o2770;
const RUNTIME_MODE = 0o700;
/** Nazwa projektu sesji w profilu samodzielnym, w którym nie ma serwera Danaco. */
const LOCAL_PROJECT = "local";
/** Przyrostek nazwy projektu sesji serwera, który jeszcze go nie zawiera. */
const SERVER_PROJECT_SUFFIX = "-server";
/** Stała dotyczy: zmienna z katalogiem głównym sesji profilu samodzielnego. */
const SESSIONS_ROOT_VARIABLE = "DANACO_SESSIONS_ROOT";

/** Błąd zgłaszany, gdy katalog sesji nie może zostać wyznaczony ani utworzony. */
class SessionDirectoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionDirectoryError";
  }
}

function isRealDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Gdy `sessions` w katalogu domowym jest dowiązaniem albo nie istnieje, katalog konta leży
 * piętro wyżej.
 */
function accountDirectory(home: string): string {
  return isRealDirectory(join(home, "sessions")) ? home : dirname(home);
}

/**
 * Wyznacza katalog tymczasowy konta. W profilu `server` leży on w przestrzeni danych podanego
 * serwera, a w profilu samodzielnym jest nim systemowy katalog tymczasowy.
 *
 * @param server Nazwa serwera, w którego przestrzeni danych umieszczony jest katalog konta.
 * @param account Nazwa konta, dla którego wyznaczany jest katalog tymczasowy.
 * @param env Źródło zmiennych środowiskowych; domyślnie środowisko procesu.
 * @returns Bezwzględna ścieżka katalogu tymczasowego konta.
 */
function accountTmpdir(server: string, account: string, env: EnvSource = process.env): string {
  if (!isServerProfile({ env })) return tmpdir();
  return `${serverRootOf(server, env)}/danaco-cache/accounts/${account}/tmp`;
}

/**
 * Nazwa projektu sesji: w profilu samodzielnym `local`, a w profilu `server` nazwa serwera z
 * przyrostkiem `-server`, o ile go jeszcze nie zawiera.
 */
function sessionProject(server: string, env: EnvSource = process.env): string {
  if (!isServerProfile({ env })) return LOCAL_PROJECT;
  return server.endsWith(SERVER_PROJECT_SUFFIX) ? server : server + SERVER_PROJECT_SUFFIX;
}

/**
 * Funkcja dotyczy: katalog główny sesji: w profilu `server` podkatalog `sessions` katalogu konta, a w profilu
 * samodzielnym `DANACO_SESSIONS_ROOT` albo podkatalog sesji katalogu danych produktu.
 */
function sessionsRoot(accountDir: string, env: EnvSource = process.env): string {
  if (isServerProfile({ env })) return join(accountDir, "sessions");
  return envOptional(env, SESSIONS_ROOT_VARIABLE) ?? join(dataHome({ env }), "sessions");
}

/**
 * Zapewnia istnienie katalogu głównego sesji w profilu samodzielnym; w profilu `server` katalog
 * zakłada administrator konta, więc funkcja niczego nie tworzy.
 *
 * @param accountDir Katalog konta.
 * @param env Źródło zmiennych środowiskowych; domyślnie środowisko procesu.
 */
function ensureSessionsRoot(accountDir: string, env: EnvSource = process.env): void {
  if (isServerProfile({ env })) return;
  mkdirSync(sessionsRoot(accountDir, env), { recursive: true });
}

function children(path: string): string[] {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}

/**
 * Odnajduje istniejący katalog sesji na podstawie ośmioznakowej końcówki numeru sesji. Przeszukuje
 * katalogi projektów oraz katalogi procesów w tle; spośród katalogów o tej samej końcówce zwraca
 * ten o najwcześniejszej dacie, zgodnie z regułą hooka sesji.
 *
 * @param accountDir Katalog konta, w którym umieszczone są katalogi sesji poszczególnych projektów.
 * @param number Numer sesji, którego ośmioznakowa końcówka identyfikuje katalog sesji.
 * @param env Źródło zmiennych środowiskowych; domyślnie środowisko procesu.
 * @returns Bezwzględna ścieżka odnalezionego katalogu sesji albo wartość undefined przy jej braku.
 */
function findSessionDirectory(accountDir: string, number: string, env: EnvSource = process.env): string | undefined {
  const suffix = number.slice(0, 8);
  const safe = suffix.replace(/[^0-9A-Za-z-]/g, "");
  const pattern = new RegExp(`^[0-9]{4}-[0-9]{2}-[0-9]{2}-${safe}$`);
  const sessions = sessionsRoot(accountDir, env);
  const found: string[] = [];
  for (const project of children(sessions)) {
    const base = join(sessions, project);
    for (const name of children(base)) {
      if (pattern.test(name) && isRealDirectory(join(base, name))) found.push(join(base, name));
      for (const sub of children(join(base, name, "subagents"))) {
        const path = join(base, name, "subagents", sub);
        if (pattern.test(sub) && isRealDirectory(path)) found.push(path);
      }
    }
  }
  const byName = (path: string): string => `${path.split("/").pop()}\u0000${path}`;
  return found.sort((left, right) => byName(left).localeCompare(byName(right)))[0];
}

/** Typ dotyczy: parametry wyznaczenia katalogu wykonawczego sesji przekazywane funkcji runtimeDirectory. */
interface RuntimeRequest {
  accountDir: string;
  number: string;
  role: string;
  parent: string | undefined;
  server: string;
  today?: Date;
  env?: EnvSource;
}

/** Nowy katalog procesu w tle leży w `subagents` sesji nadrzędnej; funkcja niczego nie tworzy. */
function runtimeDirectory(request: RuntimeRequest): string {
  const env = request.env ?? process.env;
  const existing = findSessionDirectory(request.accountDir, request.number, env);
  if (existing) return join(existing, RUNTIME_DIRECTORY);
  let base = join(sessionsRoot(request.accountDir, env), sessionProject(request.server, env));
  if (request.role === "background" && request.parent) {
    const parent = findSessionDirectory(request.accountDir, request.parent, env);
    if (parent) base = join(parent, "subagents");
  }
  const day = (request.today ?? new Date()).toISOString().slice(0, 10);
  return join(base, `${day}-${request.number.slice(0, 8)}`, RUNTIME_DIRECTORY);
}

/** Zwraca utworzone katalogi od najwyższego, żeby po sesji usunąć tylko to, co powstało. */
function createRuntimeDirectory(runtime: string): string[] {
  const missing: string[] = [];
  for (const path of [runtime, dirname(runtime), dirname(dirname(runtime))]) {
    if (existsSync(path)) break;
    missing.push(path);
  }
  const top = missing.at(-1);
  if (top !== undefined && !existsSync(dirname(top))) {
    throw new SessionDirectoryError(`The directory ${dirname(top)} is missing.`);
  }
  const created: string[] = [];
  for (const path of missing.reverse()) {
    const mode = path === runtime ? RUNTIME_MODE : SESSION_DIRECTORY_MODE;
    mkdirSync(path, { mode });
    chmodSync(path, mode);
    created.push(path);
  }
  return created;
}

/** Katalogi sesji uzupełnione przez hook zostają, bo usuwa się tylko puste katalogi nadrzędne. */
function releaseRuntimeDirectory(runtime: string, created: readonly string[]): void {
  rmSync(runtime, { recursive: true, force: true });
  for (const path of [...created].reverse().filter((item) => item !== runtime)) {
    try {
      rmdirSync(path);
    } catch {
      continue;
    }
  }
}

export {
  RUNTIME_DIRECTORY,
  SessionDirectoryError,
  accountDirectory,
  accountTmpdir,
  ensureSessionsRoot,
  findSessionDirectory,
  sessionProject,
  sessionsRoot,
  runtimeDirectory,
  createRuntimeDirectory,
  releaseRuntimeDirectory,
};
export type { RuntimeRequest };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
