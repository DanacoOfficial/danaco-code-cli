// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-git (sektor session Danaco Code).
// Odpowiedzialność: moduł ustala nazwę bieżącej gałęzi repozytorium Git dla katalogu
//   roboczego sesji na podstawie odczytu pliku referencyjnego `HEAD`, bez uruchamiania
//   zewnętrznego procesu Git. Moduł obsługuje zarówno zwykły katalog `.git`, jak i plik
//   `.git` zawierający wskazanie `gitdir` stosowane w drzewach roboczych i modułach
//   podrzędnych.
// Zależności: funkcje systemu plików oraz operacje na ścieżkach ze standardowej biblioteki
//   środowiska uruchomieniowego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const BRANCH_REF = "ref: refs/heads/";
const GITDIR_LINE = /^gitdir:\s*(.+)$/m;

/**
 * Wyznacza ścieżkę pliku `HEAD` dla wskazanego katalogu lub pliku `.git`.
 *
 * Gdy argument wskazuje katalog, zwracana jest ścieżka pliku `HEAD` wewnątrz tego katalogu.
 * Gdy argument wskazuje plik zawierający wskazanie `gitdir`, ścieżka `HEAD` jest rozwiązywana
 * względem katalogu wskazanego tym wpisem.
 *
 * @param git Ścieżka katalogu lub pliku `.git`.
 * @returns Bezwzględna ścieżka pliku `HEAD` albo wartość `undefined`, gdy ścieżki nie da się ustalić.
 */
function headOf(git: string): string | undefined {
  try {
    if (statSync(git).isDirectory()) return join(git, "HEAD");
    const pointer = GITDIR_LINE.exec(readFileSync(git, "utf8"))?.[1];
    return pointer === undefined ? undefined : join(resolve(dirname(git), pointer.trim()), "HEAD");
  } catch {
    return undefined;
  }
}

/**
 * Odnajduje plik `HEAD` repozytorium obejmującego wskazany katalog roboczy.
 *
 * Przeszukiwanie postępuje od wskazanego katalogu w stronę korzenia systemu plików i kończy się
 * na pierwszym napotkanym repozytorium albo na katalogu głównym.
 *
 * @param cwd Katalog roboczy, od którego rozpoczyna się przeszukiwanie.
 * @returns Bezwzględna ścieżka pliku `HEAD` albo wartość `undefined`, gdy katalog nie należy do repozytorium.
 */
function headFile(cwd: string): string | undefined {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    const head = headOf(join(dir, ".git"));
    if (head !== undefined || dirname(dir) === dir) return head;
  }
}

/**
 * Tworzy funkcję odczytującą bieżącą nazwę gałęzi repozytorium dla katalogu roboczego sesji.
 *
 * Położenie pliku `HEAD` jest ustalane jednorazowo przy tworzeniu funkcji, natomiast sama nazwa
 * gałęzi jest odczytywana przy każdym wywołaniu zwróconej funkcji, co pozwala odzwierciedlić zmianę
 * gałęzi w trakcie trwania sesji. Gdy zawartość pliku `HEAD` wskazuje konkretny stan bez nazwy gałęzi,
 * zwracany jest napis `HEAD`.
 *
 * @param cwd Katalog roboczy, dla którego ustalane jest repozytorium.
 * @returns Funkcja zwracająca nazwę bieżącej gałęzi albo wartość `undefined`, gdy repozytorium jest
 *   niedostępne lub pliku `HEAD` nie da się odczytać.
 */
function gitBranchReader(cwd: string): () => string | undefined {
  const head = headFile(cwd);
  return () => {
    if (head === undefined) return undefined;
    try {
      const text = readFileSync(head, "utf8").trim();
      return text.startsWith(BRANCH_REF) ? text.slice(BRANCH_REF.length) : "HEAD";
    } catch {
      return undefined;
    }
  };
}

export { gitBranchReader };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
