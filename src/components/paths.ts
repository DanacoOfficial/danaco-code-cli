// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: components/paths.
// Odpowiedzialność: wyznacza katalog komponentów produktu i udostępnia bibliotekom natywnym ścieżki plików
//   komponentów. W skompilowanym pliku wykonywalnym komponenty leżą w katalogu danych produktu; przy
//   uruchomieniu ze źródeł biblioteki są czytane z katalogu node_modules repozytorium.
// Zależności: config/platform oraz moduły node:module, node:path i node:url.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dataHome } from "../config/platform.ts";
import type { PlatformInput } from "../config/platform.ts";

/** Nazwa podkatalogu katalogu danych produktu, w którym leżą komponenty. */
const COMPONENTS_DIRECTORY_NAME = "components";

/** Nazwa podkatalogu komponentów, w którym leżą pliki danych narzędzi mediów. */
const MEDIA_DIRECTORY_NAME = "media";

/**
 * Sprawdza, czy kod działa w skompilowanym pliku wykonywalnym. Wynik nie zależy od stanu modułów,
 * więc jest taki sam w wątku głównym i w wątkach roboczych.
 *
 * @param url Adres modułu, który wywołuje sprawdzenie; domyślnie adres tego modułu.
 * @returns Prawda, gdy adres wskazuje wirtualny system plików skompilowanego pliku wykonywalnego.
 */
function isCompiledExecutable(url: string = import.meta.url): boolean {
  return /\$bunfs|~BUN/.test(url);
}

/**
 * Zwraca katalog komponentów produktu, który leży w katalogu danych z modułu config/platform.
 *
 * @param input Opcjonalne dane wejściowe rozwiązywania katalogów, używane głównie w testach.
 * @returns Bezwzględna ścieżka katalogu komponentów.
 */
function componentsDirectory(input: PlatformInput = {}): string {
  return join(dataHome(input), COMPONENTS_DIRECTORY_NAME);
}

/**
 * Zwraca korzeń drzewa, w którym leży katalog node_modules z bibliotekami: katalog komponentów w pliku
 * wykonywalnym albo korzeń repozytorium przy uruchomieniu ze źródeł.
 *
 * @returns Bezwzględna ścieżka korzenia drzewa bibliotek.
 */
function librariesRoot(): string {
  return isCompiledExecutable() ? componentsDirectory() : join(import.meta.dir, "..", "..");
}

/**
 * Zwraca ścieżkę pliku biblioteki w drzewie node_modules komponentów.
 *
 * @param relative Ścieżka pliku względem katalogu node_modules, zaczynająca się od nazwy pakietu.
 * @returns Bezwzględna ścieżka pliku.
 */
function libraryFile(relative: string): string {
  return join(librariesRoot(), "node_modules", relative);
}

/**
 * Importuje moduł JavaScript biblioteki z drzewa node_modules komponentów.
 *
 * @param relative Ścieżka pliku modułu względem katalogu node_modules.
 * @returns Obiekt eksportów modułu.
 */
async function importLibraryModule<T>(relative: string): Promise<T> {
  return (await import(pathToFileURL(libraryFile(relative)).href)) as T;
}

/**
 * Wczytuje bibliotekę CommonJS z drzewa node_modules komponentów, tak aby biblioteka odnajdywała swoje
 * pliki natywne obok siebie.
 *
 * @param name Nazwa pakietu, na przykład `sherpa-onnx-node`.
 * @returns Obiekt eksportów biblioteki.
 */
function requireLibrary<T>(name: string): T {
  return createRequire(join(librariesRoot(), "resolver.cjs"))(name) as T;
}

/**
 * Zwraca katalog plików danych narzędzi mediów: katalog w komponentach w pliku wykonywalnym albo
 * wskazaną wartość domyślną przy uruchomieniu ze źródeł.
 *
 * @param fallback Katalog stosowany przy uruchomieniu ze źródeł.
 * @returns Bezwzględna ścieżka katalogu danych mediów.
 */
function mediaDataDirectory(fallback: string): string {
  return isCompiledExecutable() ? join(componentsDirectory(), MEDIA_DIRECTORY_NAME) : fallback;
}

export {
  COMPONENTS_DIRECTORY_NAME,
  MEDIA_DIRECTORY_NAME,
  componentsDirectory,
  importLibraryModule,
  isCompiledExecutable,
  libraryFile,
  librariesRoot,
  mediaDataDirectory,
  requireLibrary,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
