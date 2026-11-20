// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * ============================================================================
 *  Danaco Code — moduł polityki dostępu do plików dostarczanych
 * ----------------------------------------------------------------------------
 *  Moduł:          delivery/policy
 *  Odpowiedzialność:
 *                  Rozstrzyga, czy wskazany plik może zostać dostarczony
 *                  użytkownikowi. Moduł rozwiązuje dowiązania symboliczne,
 *                  sprawdza przynależność pliku do dozwolonych katalogów,
 *                  rodzaj wpisu systemu plików oraz limit rozmiaru, a także
 *                  normalizuje nazwę, pod którą plik zostanie dostarczony.
 *  Zależności:     tool (ToolError), delivery/config, node:fs/promises,
 *                  node:path.
 *  Autor:          Danaco Official — Danaco Agent
 *  Wersja:         1.1.0
 *  Licencja:       własnościowa (© Danaco Holding Group Sp. z o.o.)
 * ============================================================================
 */

import { realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { ToolError } from "../tool.ts";
import type { DeliveryConfig } from "./config.ts";

/** Plik zakwalifikowany do dostarczenia, ze ścieżką rozwiązaną i rozmiarem. */
interface Deliverable {
  /** Bezwzględna ścieżka pliku po rozwiązaniu dowiązań symbolicznych. */
  readonly path: string;
  /** Rozmiar pliku w bajtach. */
  readonly size: number;
  /** Nazwa pliku w katalogu źródłowym. */
  readonly name: string;
}

/**
 * Sprawdza, czy ścieżka leży wewnątrz katalogu albo jest tym katalogiem.
 *
 * @param directory Bezwzględna ścieżka katalogu po rozwiązaniu dowiązań.
 * @param target    Bezwzględna ścieżka sprawdzanego wpisu po rozwiązaniu dowiązań.
 * @returns         `true`, gdy wpis należy do katalogu; w przeciwnym razie `false`.
 */
function isInside(directory: string, target: string): boolean {
  const path = relative(directory, target);
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

/**
 * Rozwiązuje listę katalogów dozwolonych do postaci kanonicznej; katalogi nieistniejące są pomijane.
 *
 * @param directories Bezwzględne katalogi z konfiguracji.
 * @returns           Katalogi po rozwiązaniu dowiązań symbolicznych.
 */
async function canonicalDirectories(directories: readonly string[]): Promise<string[]> {
  const resolved: string[] = [];
  for (const directory of directories) {
    try {
      resolved.push(await realpath(directory));
    } catch {
      continue;
    }
  }
  return resolved;
}

/**
 * Wyznacza plik do dostarczenia i weryfikuje go względem polityki dostępu.
 *
 * @param requested Ścieżka pliku podana w wywołaniu narzędzia, bezwzględna albo względna wobec katalogu roboczego.
 * @param config    Parametry dostarczania zawierające katalogi dozwolone i limit rozmiaru.
 * @param cwd       Bezwzględny katalog roboczy wywołania.
 * @returns         Opis pliku zakwalifikowanego do dostarczenia.
 * @throws ToolError z kodem `not_found`, gdy plik nie istnieje; `protected_path`, gdy plik leży poza dozwolonymi
 *                  katalogami; `invalid_argument`, gdy wpis nie jest zwykłym plikiem; `file_too_large`, gdy
 *                  rozmiar przekracza limit; `empty_file`, gdy plik nie zawiera danych.
 */
async function resolveDeliverable(requested: string, config: DeliveryConfig, cwd: string): Promise<Deliverable> {
  const candidate = isAbsolute(requested) ? resolve(requested) : resolve(cwd, requested);
  let real: string;
  try {
    real = await realpath(candidate);
  } catch {
    throw new ToolError("not_found", "File does not exist: " + requested, "Provide a path to an existing file.");
  }
  const allowed = await canonicalDirectories(config.allowedDirectories);
  if (!allowed.some((directory) => isInside(directory, real)))
    throw new ToolError(
      "protected_path",
      "File is outside the directories allowed for delivery: " + requested,
      "Place the file in a directory listed in DANACO_DELIVERY_DIRS.",
    );
  const entry = await stat(real);
  if (!entry.isFile()) throw new ToolError("invalid_argument", "Path is not a regular file: " + requested, "Provide a path to a file, not a directory.");
  if (entry.size === 0) throw new ToolError("empty_file", "File is empty: " + requested, "An empty file carries no content to deliver.");
  if (entry.size > config.maxFileBytes)
    throw new ToolError(
      "file_too_large",
      "File size " + entry.size + " bytes exceeds the limit of " + config.maxFileBytes + " bytes.",
      "Reduce the file or raise DANACO_DELIVERY_MAX_BYTES.",
    );
  return { path: real, size: entry.size, name: basename(real) };
}

/**
 * Normalizuje nazwę dostarczanego pliku: usuwa składowe ścieżki oraz znaki sterujące i separatory.
 *
 * @param requested Nazwa zażądana przez wywołującego; wartość pusta albo niezdatna oznacza użycie nazwy źródłowej.
 * @param fallback  Nazwa pliku w katalogu źródłowym.
 * @returns         Bezpieczna nazwa pliku, niezawierająca separatorów ścieżki.
 */
function deliveredName(requested: string | undefined, fallback: string): string {
  const cleaned = basename((requested ?? "").replace(/\\/g, "/"))
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  return cleaned === "" || cleaned === "." || cleaned === ".." ? fallback : cleaned;
}

export { deliveredName, resolveDeliverable };
export type { Deliverable };

/**
 * ============================================================================
 *  (c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.].
 *  Wszelkie prawa zastrzeżone. Oprogramowanie własnościowe i poufne.
 *  Wsparcie: support@danaco-group.pl
 *  Danaco Code 1.1.0 — koniec pliku.
 * ============================================================================
 */

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
