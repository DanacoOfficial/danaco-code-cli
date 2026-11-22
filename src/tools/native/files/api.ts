// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/api (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł udostępnia programowy interfejs programu files przeznaczony dla
//   innych sektorów produktu: wyznaczanie wykazu plików projektu z poszanowaniem reguł
//   dostępu, odczyt skrótu ostatniego odczytu pliku w sesji oraz utrwalenie skrótu
//   odczytu. Interfejs opiera się na kontroli dostępu kontekstu wywołania i na module
//   stanu odczytów, dzięki czemu zachowuje spójność z regułami samych narzędzi programu.
// Zależności: moduł `node:fs`, typ `ToolContext` z sektora rdzenia narzędzi oraz moduły
//   `settings`, `state` i `walk` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { statSync } from "node:fs";
import type { ToolContext } from "../core/index.ts";
import { readFilesSettings } from "./settings.ts";
import { lastRead, recordRead } from "./state.ts";
import { blockedNames, gitRoot, listGit, listTree, listTreeRemote } from "./walk.ts";
import type { ListOptions } from "./walk.ts";

const SKIPPED_PRESETS = ["vcs", "deps", "build", "cache"];

/**
 * Programowy interfejs programu files udostępniany innym sektorom produktu.
 *
 * Metoda `list` wyznacza wykaz plików w obrębie wskazanego katalogu głównego z poszanowaniem
 * reguł dostępu i zestawów wykluczanych katalogów. Metoda `seen` zwraca skrót ostatniego
 * odczytu pliku zapamiętanego w sesji albo wartość `null`. Metoda `note` utrwala skrót odczytu
 * pliku w stanie sesji.
 */
interface FilesApi {
  /**
   * Wyznacza względne ścieżki plików w obrębie wskazanego katalogu głównego.
   *
   * @param context Kontekst wywołania narzędzia dostarczający kontrolę dostępu, katalog roboczy
   *   oraz dostęp do zmiennych środowiskowych.
   * @param request Parametr `root` określa katalog główny przeszukiwania, a `limit` górną liczbę
   *   zwracanych ścieżek.
   * @returns Obietnica rozwiązywana listą względnych ścieżek plików nieprzekraczającą limitu.
   * @throws Błąd kontroli dostępu, gdy katalog główny leży poza dozwolonym obszarem.
   */
  list(context: ToolContext, request: { root: string; limit: number }): Promise<string[]>;
  /**
   * Zwraca skrót sha256 ostatniego odczytu wskazanego pliku zapamiętanego w sesji.
   *
   * @param context Kontekst wywołania narzędzia dostarczający stan sesji.
   * @param path Bezwzględna ścieżka pliku.
   * @returns Skrót sha256 ostatniego odczytu albo wartość `null`, gdy odczyt nie został zapamiętany.
   */
  seen(context: ToolContext, path: string): string | null;
  /**
   * Utrwala w stanie sesji skrót sha256 odczytu wskazanego pliku wraz z jego aktualnymi metadanymi.
   *
   * @param context Kontekst wywołania narzędzia dostarczający stan sesji oraz zegar.
   * @param path Bezwzględna ścieżka pliku.
   * @param sha256 Skrót sha256 treści pliku do zapamiętania.
   * @returns Metoda nie zwraca wartości; przy niepowodzeniu odczytu metadanych nie wprowadza zmian.
   */
  note(context: ToolContext, path: string, sha256: string): void;
}

/** Pojedyncza implementacja interfejsu `FilesApi` udostępniana pozostałym sektorom produktu. */
const filesApi: FilesApi = {
  async list(context, request) {
    const root = context.guard.check("read", request.root, context.cwd);
    const options: ListOptions = { root, includeHidden: false, maxDepth: 0, blockedNames: blockedNames(SKIPPED_PRESETS), excluded: () => false, maxEntries: request.limit };
    const remote = context.transport.kind !== "local";
    const fromGit = !remote && gitRoot(root) === null ? null : await listGit(context, options, readFilesSettings(context.env).searchTimeoutS * 1000);
    const listing = fromGit ?? (await (remote ? listTreeRemote(context, options) : listTree(context, options)));
    return listing.candidates.filter((candidate) => candidate.type === "f").slice(0, request.limit).map((candidate) => candidate.rel);
  },
  seen: (context, path) => lastRead(context, path)?.sha256 ?? null,
  note(context, path, sha256) {
    // Metadane pliku celu zdalnego nie leżą na dysku hosta lokalnego, więc ich tu nie odczytuje się.
    if (context.transport.kind !== "local") return;
    try {
      const stat = statSync(path);
      recordRead(context, path, { sha256, mtimeMs: stat.mtimeMs, size: stat.size, lines: lastRead(context, path)?.lines ?? 0, partial: false, at: context.clock.now() });
    } catch {
      return;
    }
  },
};

export { filesApi };
export type { FilesApi };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
