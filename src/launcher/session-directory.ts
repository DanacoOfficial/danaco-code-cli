// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/session-directory (układ i cykl życia katalogu sesji).
// Odpowiedzialność: moduł wyznacza, tworzy i zwalnia katalog wykonawczy sesji w układzie
//   `<konto>/sessions/<projekt>/<data>-<id8>/runtime`, odnajduje istniejący katalog sesji po
//   ośmioznakowej końcówce numeru oraz ustala katalog konta i katalog tymczasowy konta.
// Zależności: moduł korzysta z operacji systemu plików oraz z funkcji łączenia ścieżek biblioteki
//   standardowej środowiska uruchomieniowego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { rmSync, rmdirSync } from "node:fs";
import { dirname, join } from "node:path";

const RUNTIME_DIRECTORY = "runtime";
// Katalog sesji należy do grupy konta (bit setgid), a katalog `runtime` tylko do konta.
const SESSION_DIRECTORY_MODE = 0o2770;
const RUNTIME_MODE = 0o700;
const SESSION_PROJECTS: Record<string, string> = {
  "danaco-nexus": "danaco-nexus-server",
  "danaco-server": "danaco-server",
};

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
 * Wyznacza katalog tymczasowy konta na podanym serwerze.
 *
 * @param server Nazwa serwera, w którego przestrzeni danych umieszczony jest katalog konta.
 * @param account Nazwa konta, dla którego wyznaczany jest katalog tymczasowy.
 * @returns Bezwzględna ścieżka katalogu tymczasowego konta.
 */
function accountTmpdir(server: string, account: string): string {
  return `/${server}/danaco-cache/accounts/${account}/tmp`;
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
 * @returns Bezwzględna ścieżka odnalezionego katalogu sesji albo wartość undefined przy jej braku.
 */
function findSessionDirectory(accountDir: string, number: string): string | undefined {
  const suffix = number.slice(0, 8);
  const safe = suffix.replace(/[^0-9A-Za-z-]/g, "");
  const pattern = new RegExp(`^[0-9]{4}-[0-9]{2}-[0-9]{2}-${safe}$`);
  const sessions = join(accountDir, "sessions");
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

/** Parametry wyznaczenia katalogu wykonawczego sesji przekazywane funkcji runtimeDirectory. */
interface RuntimeRequest {
  accountDir: string;
  number: string;
  role: string;
  parent: string | undefined;
  server: string;
  today?: Date;
}

/** Nowy katalog procesu w tle leży w `subagents` sesji nadrzędnej; funkcja niczego nie tworzy. */
function runtimeDirectory(request: RuntimeRequest): string {
  const existing = findSessionDirectory(request.accountDir, request.number);
  if (existing) return join(existing, RUNTIME_DIRECTORY);
  const project = SESSION_PROJECTS[request.server] ?? "danaco-nexus-server";
  let base = join(request.accountDir, "sessions", project);
  if (request.role === "background" && request.parent) {
    const parent = findSessionDirectory(request.accountDir, request.parent);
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
  findSessionDirectory,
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
