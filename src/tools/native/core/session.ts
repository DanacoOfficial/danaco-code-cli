// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł udostępnia magazyn plików ograniczony do podkatalogu katalogu sesji
//   przydzielonego narzędziom natywnym. Rozwiązuje ścieżki względne, odrzucając każdą próbę
//   wyjścia poza katalog sesji, w tym poprzez dowiązania symboliczne, oraz realizuje atomowy
//   zapis, bezpieczne dopisanie, utworzenie pliku bez nadpisania i odczyt treści.
// Zależności: moduły środowiska uruchomieniowego `node:crypto`, `node:fs` i `node:path`, klasa
//   błędu narzędzia z modułu kontraktu oraz źródło zmiennych środowiskowych z modułu ustawień.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, sep } from "node:path";
import { ToolError } from "./contract.ts";
import type { SessionAccess } from "./contract.ts";
import type { EnvSource } from "./settings.ts";

/** Podkatalog katalogu sesji zajmowany przez narzędzia natywne. */
const NATIVE_AREA = "native";

const SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function outside(detail: string): ToolError {
  return new ToolError("outside_session", "Zapis poza katalogiem sesji jest niedozwolony: " + detail + ".");
}

function isInside(path: string, root: string): boolean {
  return path === root || path.startsWith(root + sep);
}

/** Rozwiązuje najgłębszy istniejący przodek ścieżki i dokleja brakującą resztę. */
function resolveExisting(path: string): string {
  let current = path;
  const rest: string[] = [];
  while (!entryExists(current)) {
    const parent = dirname(current);
    if (parent === current) return path;
    rest.unshift(basename(current));
    current = parent;
  }
  try {
    return join(realpathSync(current), ...rest);
  } catch {
    throw outside(path);
  }
}

/** Czy wpis istnieje, także jako dowiązanie bez celu. */
function entryExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Magazyn plików w `$DANACO_SESSION/native`; każda ścieżka jest sprawdzana także po rozwiązaniu dowiązań. */
class SessionStore implements SessionAccess {
  readonly dir: string;
  readonly id: string;
  readonly root: string;

  constructor(env: EnvSource) {
    const raw = (env["DANACO_SESSION"] ?? "").trim();
    if (raw === "" || !isAbsolute(raw)) throw new ToolError("session_missing", "Zmienna DANACO_SESSION nie wskazuje bezwzględnej ścieżki katalogu sesji.");
    if (!existsSync(raw) || !statSync(raw).isDirectory()) throw new ToolError("session_missing", "Katalog sesji z DANACO_SESSION nie istnieje.");
    this.dir = realpathSync(raw);
    this.id = basename(this.dir);
    this.root = join(this.dir, NATIVE_AREA);
    this.#makeDirectory(this.root);
  }

  /**
   * Rozwiązuje ścieżkę w obrębie obszaru sesji ze składowych względnych i sprawdza, że jej cel
   * pozostaje w katalogu sesji także po rozwinięciu dowiązań symbolicznych.
   *
   * @param segments Składowe względnej ścieżki wewnątrz obszaru sesji.
   * @returns Bezwzględna ścieżka wewnątrz obszaru sesji.
   * @throws ToolError o kodzie `outside_session`, gdy ścieżka wychodzi poza katalog sesji.
   */
  path(...segments: string[]): string {
    const joined = normalize(join(...segments));
    if (segments.length === 0 || isAbsolute(joined) || joined === ".." || joined.startsWith(".." + sep)) throw outside(segments.join("/"));
    const target = join(this.root, joined);
    if (!isInside(resolveExisting(target), this.root)) throw outside(joined);
    return target;
  }

  /**
   * Tworzy i zwraca podkatalog obszaru sesji przeznaczony dla wskazanego programu.
   *
   * @param program Nazwa programu wyznaczająca podkatalog; dopuszczalne są wyłącznie znaki nazwy prostej.
   * @returns Bezwzględna ścieżka utworzonego podkatalogu.
   * @throws ToolError o kodzie `invalid_argument`, gdy nazwa programu jest niepoprawna.
   */
  area(program: string): string {
    if (!SEGMENT_PATTERN.test(program)) throw new ToolError("invalid_argument", "Niepoprawna nazwa obszaru sesji: " + program + ".");
    const directory = this.path(program);
    this.#makeDirectory(directory);
    return directory;
  }

  /** Zapis przez plik tymczasowy o nazwie losowej, tworzony wyłącznie jako nowy plik (bez podążania za dowiązaniem). */
  write(relative: string, text: string): string {
    const target = this.target(relative);
    const temporary = target + "." + randomBytes(12).toString("hex") + ".tmp";
    writeFileSync(temporary, text, { mode: 0o600, flag: "wx" });
    try {
      renameSync(temporary, target);
    } catch (failure) {
      rmSync(temporary, { force: true });
      throw failure;
    }
    return target;
  }

  /**
   * Dopisuje treść na końcu pliku we wskazanej ścieżce względnej, tworząc go przy pierwszym zapisie.
   *
   * @param relative Ścieżka względna pliku w obszarze sesji.
   * @param text Treść dopisywana na końcu pliku.
   * @returns Bezwzględna ścieżka zapisanego pliku.
   */
  append(relative: string, text: string): string {
    const target = this.target(relative);
    appendFileSync(target, text, { mode: 0o600 });
    return target;
  }

  /** Tworzy plik wyłącznie wtedy, gdy nie istnieje; `false` oznacza zajętą nazwę. */
  create(relative: string, text: string): boolean {
    const target = this.target(relative);
    try {
      writeFileSync(target, text, { mode: 0o600, flag: "wx" });
      return true;
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw failure;
    }
  }

  /**
   * Odczytuje treść pliku we wskazanej ścieżce względnej.
   *
   * @param relative Ścieżka względna pliku w obszarze sesji.
   * @returns Treść pliku w kodowaniu UTF-8 albo `null`, gdy plik nie istnieje.
   */
  read(relative: string): string | null {
    const target = this.path(relative);
    return existsSync(target) ? readFileSync(target, "utf8") : null;
  }

  /** Ścieżka pliku do zapisu: katalog nadrzędny istnieje, a cel nie jest dowiązaniem. */
  target(relative: string): string {
    const target = this.path(relative);
    this.#makeDirectory(dirname(target));
    if (entryExists(target) && lstatSync(target).isSymbolicLink()) throw outside(relative);
    return target;
  }

  #makeDirectory(directory: string): void {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!isInside(realpathSync(directory), this.dir)) throw outside(directory);
  }
}

export { NATIVE_AREA, SessionStore };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
