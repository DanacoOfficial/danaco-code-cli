// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: access (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł przygotowuje dostęp do indeksu katalogu programów dla pojedynczego
//   wywołania narzędzia. Katalog programów leży na maszynie użytkownika i jest wskazany jawnie
//   zmienną DANACO_PROGRAMS_ROOT albo DANACO_CATALOG; moduł nie łączy się z żadnym zdalnym
//   serwerem.
// Zależności: typ kontekstu narzędzia, otwarcie indeksu katalogu oraz odczyt ustawień grupy
//   programów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolContext } from "../core/index.ts";
import { openCatalog } from "./catalog.ts";
import type { Catalog } from "./catalog.ts";
import { readProgramsSettings } from "./settings.ts";
import type { ProgramsSettings } from "./settings.ts";

/**
 * Ten opis zawiera dostęp do indeksu katalogu programów przygotowany dla jednego wywołania
 * narzędzia. Pole `settings` niesie obowiązujące ustawienia grupy, pole `catalog` aktualny indeks
 * katalogu, a pole `warning` opis ostrzeżenia, który jest pusty, gdy nic nie wymaga uwagi.
 */
interface CatalogAccess {
  settings: ProgramsSettings;
  catalog: Catalog;
  warning: string;
}

/**
 * Funkcja przygotowuje dostęp do katalogu programów dla jednego wywołania narzędzia: odczytuje
 * ustawienia i otwiera indeks katalogu.
 *
 * @param context Kontekst narzędzia udostępniający środowisko oraz obszar sesji.
 * @returns Zestaw złożony z ustawień, indeksu katalogu oraz pustego ostrzeżenia.
 */
async function openAccess(context: ToolContext): Promise<CatalogAccess> {
  const settings = readProgramsSettings(context.env, context.session.area("programs"));
  return { settings, catalog: openCatalog(settings), warning: "" };
}

/**
 * Funkcja poprzedza tekst wyniku ostrzeżeniem, gdy ostrzeżenie wystąpiło; gdy ostrzeżenie jest puste,
 * tekst pozostaje bez zmian.
 *
 * @param access Dostęp do katalogu zawierający ewentualne ostrzeżenie.
 * @param text Tekst wyniku narzędzia.
 * @returns Tekst wyniku poprzedzony ostrzeżeniem albo tekst niezmieniony.
 */
function withWarning(access: CatalogAccess, text: string): string {
  return access.warning === "" ? text : access.warning + "\n" + text;
}

export { openAccess, withWarning };
export type { CatalogAccess };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
