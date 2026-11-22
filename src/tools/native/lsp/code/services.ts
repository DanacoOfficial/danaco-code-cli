// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/code/services (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje nazwy i interfejsy usług, przez które narzędzia warstwy operacji
//   na kodzie korzystają z analizy języka oraz z wykazu plików projektu, a także udostępnia pobranie
//   usługi opcjonalnej, które zwraca wartość pustą zamiast błędu, gdy usługa nie jest zarejestrowana.
// Zależności: typ błędu narzędzia oraz typ kontekstu z sektora rdzenia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";

/** Nazwa usługi języka (serwera języka) wyszukiwanej w kontekście narzędzia. */
const LANGUAGE_SERVICE = "lsp";
/** Nazwa usługi plików projektu wyszukiwanej w kontekście narzędzia. */
const PROJECT_FILES_SERVICE = "files";

/** Wiersze i kolumny od 1, kolumny w jednostkach UTF-16. */
interface LanguageTextEdit {
  path: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  newText: string;
}

/** Żądanie zmiany nazwy symbolu kierowane do usługi językowej: położenie symbolu, nowa nazwa, korzeń projektu, limit czasu oraz sygnał zatrzymania. */
interface LanguageRenameRequest {
  file: string;
  line: number;
  column: number;
  newName: string;
  root: string;
  timeoutMs: number;
  signal: AbortSignal;
}

/** Wynik zmiany nazwy z usługi językowej: lista zamian tekstu w plikach oraz nazwa serwera, który je wyznaczył. */
interface LanguageRenameResult {
  edits: LanguageTextEdit[];
  server: string;
}

/** Problem zgłoszony przez usługę językową: położenie w pliku, treść komunikatu oraz opcjonalna waga. */
interface LanguageProblem {
  line: number;
  column: number;
  message: string;
  severity?: "error" | "warning" | "information" | "hint";
}

/** Interfejs programu `lsp`; `null` oznacza brak serwera dla pliku albo upływ limitu. */
interface LanguageService {
  rename(request: LanguageRenameRequest): Promise<LanguageRenameResult | null>;
  diagnostics?(request: { file: string; root: string; timeoutMs: number }): Promise<LanguageProblem[] | null>;
}

/** Interfejs usługi plików projektu udostępniający wykaz plików pod korzeniem; `null` oznacza brak możliwości ich wyliczenia. */
interface ProjectFilesService {
  list(request: { root: string; limit: number }): Promise<string[] | null>;
}

/**
 * Pobiera usługę o zadanej nazwie z kontekstu wywołania, zwracając wartość pustą zamiast błędu, gdy
 * usługa nie jest zarejestrowana.
 *
 * @param context Kontekst wywołania udostępniający rejestr usług.
 * @param name Nazwa poszukiwanej usługi.
 * @returns Instancja usługi albo `null`, gdy usługa nie jest zarejestrowana.
 * @throws Błąd inny niż brak usługi jest przekazywany dalej bez zmiany.
 */
function optionalService<T>(context: ToolContext, name: string): T | null {
  try {
    return context.service<T>(name);
  } catch (failure) {
    if (failure instanceof ToolError && failure.code === "service_missing") return null;
    throw failure;
  }
}

export { LANGUAGE_SERVICE, PROJECT_FILES_SERVICE, optionalService };
export type { LanguageTextEdit, LanguageRenameRequest, LanguageRenameResult, LanguageProblem, LanguageService, ProjectFilesService };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
