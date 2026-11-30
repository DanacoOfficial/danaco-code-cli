// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: boundary (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wyznacza granicę widoczności agenta debugowania ograniczoną do jednego
//   repozytorium, rozwiązuje i kontroluje ścieżki oraz wzorce względem tej granicy i odrzuca każde
//   wyjście poza repozytorium oraz dostęp do katalogu danych repozytorium.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego oraz klasa błędu rdzenia
//   narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { ToolError } from "../../core/index.ts";

const HINT = "Agent widzi wyłącznie przypisane repozytorium; podaj ścieżkę względną wewnątrz niego.";
const GIT_HINT = "Katalog .git jest zablokowany.";

function segments(value: string): string[] {
  return value.split(/[\\/]+/).filter((item) => item !== "");
}

/** Odrzuca napis, który nie może być ścieżką ani wzorcem wewnątrz repozytorium. */
function checkText(value: unknown, label: string): string {
  if (typeof value !== "string" || value === "") throw new ToolError("invalid_argument", label + " musi być niepustym napisem.");
  if (value.includes("\0")) throw new ToolError("outside_repository", label + " zawiera znak zerowy.", HINT);
  if (value.startsWith("~")) throw new ToolError("outside_repository", label + " wskazuje katalog domowy: " + value + ".", HINT);
  const parts = segments(value);
  if (parts.includes("..")) throw new ToolError("outside_repository", label + " zawiera człon „..”: " + value + ".", HINT);
  if (parts.includes(".git")) throw new ToolError("blocked_path", label + " wskazuje wnętrze katalogu .git: " + value + ".", GIT_HINT);
  return value;
}

/** Najgłębszy istniejący przodek ścieżki po rozwiązaniu dowiązań, z dołączoną resztą nieistniejącą. */
function realTarget(path: string): string {
  let existing = path;
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) break;
    rest.unshift(existing.slice(parent.length).replace(/^[\\/]+/, ""));
    existing = parent;
  }
  return join(realpathSync(existing), ...rest);
}

/**
 * Wyznacza granicę widoczności agenta debugowania ograniczoną do jednego repozytorium, bez wyjścia
 * poza nie żadną drogą.
 */
class Boundary {
  /** Katalog główny repozytorium po rozwiązaniu dowiązań. */
  readonly root: string;

  constructor(root: string) {
    this.root = realpathSync(root);
  }

  /**
   * Ocenia, czy ścieżka leży wewnątrz repozytorium granicy.
   *
   * @param path Ścieżka rzeczywista do oceny.
   * @returns Wartość prawda, gdy ścieżka leży w repozytorium; w przeciwnym razie wartość fałsz.
   */
  contains(path: string): boolean {
    return path === this.root || path.startsWith(this.root + sep);
  }

  /**
   * Rozwiązuje wejście do ścieżki rzeczywistej wewnątrz repozytorium.
   *
   * @param input Ścieżka względna albo bezwzględna podana przez agenta.
   * @param label Etykieta używana w komunikatach błędu.
   * @returns Ścieżka rzeczywista wewnątrz repozytorium.
   * @throws ToolError, gdy ścieżka leży poza repozytorium albo wskazuje wnętrze katalogu danych repozytorium.
   */
  resolve(input: unknown, label = "Ścieżka"): string {
    const text = checkText(input, label);
    const lexical = isAbsolute(text) ? normalize(text) : resolve(this.root, text);
    const real = realTarget(lexical);
    if (!this.contains(real)) throw new ToolError("outside_repository", label + " leży poza przypisanym repozytorium: " + text + ".", HINT);
    if (segments(relative(this.root, real)).includes(".git")) throw new ToolError("blocked_path", label + " wskazuje wnętrze katalogu .git: " + text + ".", GIT_HINT);
    return real;
  }

  /** Ścieżka względna repozytorium z ukośnikami. */
  relative(path: string): string {
    return relative(this.root, path).split(sep).join("/");
  }

  absolute(relativePath: string): string {
    return join(this.root, relativePath);
  }

  /**
   * Kontroluje wzorzec ścieżek względnych wewnątrz repozytorium.
   *
   * @param input Wzorzec ścieżek podany przez agenta.
   * @param label Etykieta używana w komunikatach błędu.
   * @returns Wzorzec ścieżek względnych po kontroli.
   * @throws ToolError, gdy wzorzec jest ścieżką bezwzględną albo zawiera człon wyjścia poza repozytorium.
   */
  pattern(input: unknown, label = "Wzorzec"): string {
    const text = checkText(input, label);
    if (isAbsolute(text) || /^[A-Za-z]:/.test(text)) throw new ToolError("outside_repository", label + " jest ścieżką bezwzględną: " + text + ".", HINT);
    return text.replace(/^(\.\/)+/, "");
  }
}

export { Boundary };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
