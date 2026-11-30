// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: path-resolve (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł normalizuje i kanonizuje ścieżki sektora uprawnień, rozwijając katalog
//   domowy, ścieżki względne, człony z dwiema kropkami oraz dowiązania symboliczne rozwiązywane przez
//   port systemu plików, a także ocenia zawieranie się ścieżki w katalogu.
// Zależności: moduł korzysta z funkcji err i ok oraz z typu Result sektora współdzielonego, a także
//   z typów systemu plików i ścieżek modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { FileSystemPort, PathError, PathErrorCode, PathResolver } from "./types.ts";

/**
 * Dane wejściowe funkcji rozwiązywania ścieżek. Pole `cwd` zawiera katalog roboczy, pole `home`
 * katalog domowy, a pole `fs` port systemu plików wykorzystywany przy kanonizacji.
 */
interface PathResolverInput {
  cwd: string;
  home: string;
  fs: FileSystemPort;
}

/** `anchored` równe false oznacza katalog domowy albo bazę niebędące ścieżką bezwzględną. */
interface Anchored {
  text: string;
  anchored: boolean;
}

/** Kanoniczny istniejący przodek i człony, których nie ma na dysku. */
interface Located {
  real: string;
  rest: readonly string[];
}

const SEPARATOR = "/";
const PARENT = "..";
const CURRENT = ".";
const HOME = "~";
const HOME_PREFIX = `${HOME}${SEPARATOR}`;
const NULL_BYTE = "\0";

function pathError(code: PathErrorCode, path: string, message: string): Result<never, PathError> {
  return err({ code, path, message });
}

function isAbsolute(path: string): boolean {
  return path.startsWith(SEPARATOR);
}

function joinPath(base: string, parts: readonly string[]): string {
  if (parts.length === 0) return base;
  const tail = parts.join(SEPARATOR);
  return base === SEPARATOR ? `${SEPARATOR}${tail}` : `${base}${SEPARATOR}${tail}`;
}

function parentOf(path: string): string {
  const cut = path.lastIndexOf(SEPARATOR);
  return cut <= 0 ? SEPARATOR : path.slice(0, cut);
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf(SEPARATOR) + 1);
}

/** Usuwa człony puste, `.` i `..` bez dostępu do dysku; wynik zaczyna się od korzenia. */
function collapse(path: string): string {
  const kept: string[] = [];
  for (const segment of path.split(SEPARATOR)) {
    if (segment === "" || segment === CURRENT) continue;
    if (segment === PARENT) kept.pop();
    else kept.push(segment);
  }
  return joinPath(SEPARATOR, kept);
}

/** Rozwija katalog domowy, a ścieżkę względną dokleja do bazy (domyślnie katalog roboczy). */
function anchor(path: string, base: string | undefined, input: PathResolverInput): Anchored {
  if (path === HOME || path.startsWith(HOME_PREFIX)) {
    return { text: `${input.home}${path.slice(HOME.length)}`, anchored: isAbsolute(input.home) };
  }
  if (isAbsolute(path)) return { text: path, anchored: true };
  const root = base === undefined ? { text: input.cwd, anchored: isAbsolute(input.cwd) } : anchor(base, undefined, input);
  return { text: `${root.text}${SEPARATOR}${path}`, anchored: root.anchored };
}

/** Katalog domowy innego użytkownika rozwija tylko powłoka, więc taki zapis jest odrzucany. */
function inputFault(path: string): Result<never, PathError> | undefined {
  if (path.length === 0) return pathError("empty", path, "path is empty");
  if (path.includes(NULL_BYTE)) return pathError("invalid", path, "path contains a NUL byte");
  if (path.startsWith(HOME) && path !== HOME && !path.startsWith(HOME_PREFIX)) {
    return pathError("invalid", path, "home directory of another user is not supported");
  }
  return undefined;
}

/** Rozwiązuje dowiązania najdłuższego istniejącego przodka; dowiązanie bez celu jest błędem, bo zapis trafiłby poza ścieżkę. */
function locate(path: string, fs: FileSystemPort): Result<Located, PathError> {
  const rest: string[] = [];
  let current = path;
  for (;;) {
    const real = fs.realPath(current);
    if (real.ok) {
      if (!isAbsolute(real.value)) return pathError("unresolvable", path, "resolved path is not absolute");
      return ok({ real: collapse(real.value), rest });
    }
    if (real.error.code !== "not-found") return pathError("unresolvable", path, `links cannot be resolved: ${real.error.message}`);
    const kind = fs.entryKind(current);
    if (kind.ok) return pathError("unresolvable", path, "path leads through a link whose target does not exist");
    if (kind.error.code !== "not-found") return pathError("unresolvable", path, `entry cannot be inspected: ${kind.error.message}`);
    if (current === SEPARATOR) return pathError("unresolvable", path, "filesystem root cannot be resolved");
    rest.unshift(nameOf(current));
    current = parentOf(current);
  }
}

function resolveLexical(text: string, fs: FileSystemPort): Result<string, PathError> {
  const located = locate(collapse(text), fs);
  return located.ok ? ok(joinPath(located.value.real, located.value.rest)) : located;
}

/** Rozwiązuje `..` jak system plików: względem rzeczywistego położenia przedrostka. */
function resolvePhysical(text: string, fs: FileSystemPort): Result<string, PathError> {
  let prefix = SEPARATOR;
  let pending: string[] = [];
  for (const segment of text.split(SEPARATOR)) {
    if (segment === "" || segment === CURRENT) continue;
    if (segment !== PARENT) {
      pending.push(segment);
      continue;
    }
    const located = locate(joinPath(prefix, pending), fs);
    if (!located.ok) return located;
    const { real, rest } = located.value;
    prefix = rest.length > 0 ? joinPath(real, rest.slice(0, -1)) : parentOf(real);
    pending = [];
  }
  const located = locate(joinPath(prefix, pending), fs);
  return located.ok ? ok(joinPath(located.value.real, located.value.rest)) : located;
}

/** Narzędzia plikowe usuwają `..` z zapisu, a powłoka rozwiązuje je na dysku; różne cele obu odczytań dają błąd. */
function canonicalize(path: string, base: string | undefined, input: PathResolverInput): Result<string, PathError> {
  const fault = inputFault(path) ?? (base === undefined ? undefined : inputFault(base));
  if (fault !== undefined) return fault;
  const anchored = anchor(path, base, input);
  if (!anchored.anchored) return pathError("invalid", path, "path has no absolute anchor");
  const lexical = resolveLexical(anchored.text, input.fs);
  if (!lexical.ok || !anchored.text.split(SEPARATOR).includes(PARENT)) return lexical;
  const physical = resolvePhysical(anchored.text, input.fs);
  if (!physical.ok) return physical;
  if (physical.value !== lexical.value) return pathError("unresolvable", path, "a '..' segment follows a link, so the target is ambiguous");
  return lexical;
}

/**
 * Tworzy funkcję rozwiązywania ścieżek udostępniającą normalizację leksykalną oraz kanonizację z
 * rozwiązywaniem dowiązań przez port systemu plików.
 *
 * @param input Dane wejściowe obejmujące katalogi oraz port systemu plików.
 * @returns Funkcja rozwiązywania ścieżek.
 */
function createPathResolver(input: PathResolverInput): PathResolver {
  return {
    normalize: (path, base) => collapse(anchor(path, base, input).text),
    canonicalize: (path, base) => canonicalize(path, base, input),
  };
}

/** Brak wyniku dla ścieżki względnej, z bajtem zerowym albo z członem `.` lub `..`. */
function strictSegments(path: string): string[] | undefined {
  if (!isAbsolute(path) || path.includes(NULL_BYTE)) return undefined;
  const segments = path.split(SEPARATOR).filter((segment) => segment !== "");
  return segments.some((segment) => segment === CURRENT || segment === PARENT) ? undefined : segments;
}

/**
 * Sprawdza, czy ścieżka jest równa katalogowi albo leży pod nim, porównując całe człony. Zapis
 * nieznormalizowany daje wynik fałszywy.
 *
 * @param path Ścieżka poddawana sprawdzeniu.
 * @param directory Katalog odniesienia.
 * @returns Wartość logiczna „prawda”, gdy ścieżka leży w katalogu albo jest mu równa.
 */
function isWithin(path: string, directory: string): boolean {
  const inner = strictSegments(path);
  const outer = strictSegments(directory);
  if (inner === undefined || outer === undefined || outer.length > inner.length) return false;
  return outer.every((segment, index) => inner[index] === segment);
}

export { createPathResolver, isWithin };
export type { PathResolverInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
