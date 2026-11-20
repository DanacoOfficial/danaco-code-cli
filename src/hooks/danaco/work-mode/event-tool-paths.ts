// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-tool-paths.
//
// Odpowiedzialność: moduł wyznacza ścieżkę rzeczywistą pliku, rozwijając dowiązania symboliczne
// zgodnie z semantyką funkcji `os.path.realpath`; wyznaczenie obejmuje także ścieżki plików, które
// jeszcze nie istnieją, ponieważ ocena narzędzi bierze je pod uwagę.
//
// Zależności: biblioteka standardowa node:fs oraz moduł python-path (składanie i normalizacja ścieżek).
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { lstatSync, readlinkSync } from "node:fs";
import { joinPath, normalizePath } from "../python-path.ts";

type SeenLinks = Map<string, string | null>;

/**
 * Rozdziela ścieżkę na część nadrzędną oraz ostatni jej składnik.
 *
 * @param path Ścieżka wejściowa.
 * @returns Para złożona z części nadrzędnej ścieżki oraz jej ostatniego składnika.
 */
function splitLast(path: string): [string, string] {
  const index = path.lastIndexOf("/") + 1;
  let head = path.slice(0, index);
  const tail = path.slice(index);
  if (head !== "" && head !== "/".repeat(head.length)) head = head.replace(/\/+$/, "");
  return [head, tail];
}

/**
 * Rozstrzyga, czy wskazana ścieżka jest dowiązaniem symbolicznym.
 *
 * @param path Ścieżka poddawana sprawdzeniu.
 * @returns Wartość prawda, gdy ścieżka jest dowiązaniem symbolicznym; w razie błędu odczytu wartość fałsz.
 */
function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Rozwija kolejne składniki ścieżki względem punktu początkowego, śledząc i rozwijając dowiązania
 * symboliczne oraz wykrywając cykle dowiązań.
 *
 * @param start Ścieżka początkowa, od której rozwijane są składniki.
 * @param rest Pozostała część ścieżki do rozwinięcia.
 * @param seen Mapa odwiedzonych dowiązań służąca do wykrywania cykli.
 * @returns Para złożona z rozwiniętej ścieżki oraz znacznika powodzenia rozwinięcia.
 */
function joinReal(start: string, rest: string, seen: SeenLinks): [string, boolean] {
  let path = start;
  let remaining = rest;
  if (remaining.startsWith("/")) {
    remaining = remaining.slice(1);
    path = "/";
  }
  while (remaining !== "") {
    const separator = remaining.indexOf("/");
    const name = separator < 0 ? remaining : remaining.slice(0, separator);
    remaining = separator < 0 ? "" : remaining.slice(separator + 1);
    if (name === "" || name === ".") continue;
    if (name === "..") {
      if (path !== "") {
        const [head, tail] = splitLast(path);
        path = head;
        if (tail === "..") path = joinPath(joinPath(path, ".."), "..");
      } else {
        path = "..";
      }
      continue;
    }
    const candidate = joinPath(path, name);
    if (!isLink(candidate)) {
      path = candidate;
      continue;
    }
    if (seen.has(candidate)) {
      const known = seen.get(candidate);
      if (known !== null && known !== undefined) {
        path = known;
        continue;
      }
      return [joinPath(candidate, remaining), false];
    }
    seen.set(candidate, null);
    const [resolved, ok] = joinReal(path, readlinkSync(candidate), seen);
    if (!ok) return [joinPath(resolved, remaining), false];
    path = resolved;
    seen.set(candidate, path);
  }
  return [path, true];
}

/**
 * Wyznacza ścieżkę rzeczywistą pliku zgodnie z semantyką funkcji `os.path.realpath`, rozwijając
 * dowiązania symboliczne i sprowadzając ścieżkę względną do postaci bezwzględnej.
 *
 * @param path Ścieżka wejściowa, która nie musi wskazywać istniejącego pliku.
 * @returns Znormalizowana, bezwzględna ścieżka rzeczywista.
 */
function realPath(path: string): string {
  const [resolved] = joinReal("", path, new Map());
  return normalizePath(resolved.startsWith("/") ? resolved : joinPath(process.cwd(), resolved));
}

export { realPath };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
