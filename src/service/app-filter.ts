// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/app-filter (sektor service Danaco Code).
// Odpowiedzialność: moduł filtruje żądania konfiguracji sesji pochodzące od aplikacji. Reguły uprawnień
//   nie obejmują serwerów MCP aplikacji, dlatego z żądań usuwane są serwery spoza listy dozwolonej
//   profilu, a także konfiguracja systemowa oraz hooki aplikacji, ponieważ konfigurację sesji
//   wyznacza profil.
// Zależności: brak zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Pola konfiguracji sesji pochodzące od aplikacji, usuwane z żądania inicjalizacji. */
const APPLICATION_SESSION_FIELDS = [
  "appendSystemPrompt",
  "appendSystemPromptFile",
  "systemPrompt",
  "customSystemPrompt",
  "hooks",
] as const;

/**
 * Zwraca kopię mapowania ograniczoną do nazw dozwolonych albo wartość pustą, gdy filtrowanie nie jest
 * potrzebne.
 *
 * @param mapping Wartość traktowana jako mapowanie nazwa–wartość.
 * @param allowed Zbiór nazw dozwolonych.
 * @returns Kopia mapowania zawierająca wyłącznie nazwy dozwolone, albo wartość pusta, gdy argument
 *   nie jest mapowaniem lub wszystkie nazwy są już dozwolone.
 */
function keepNames(mapping: unknown, allowed: ReadonlySet<string>): Record<string, unknown> | null {
  if (typeof mapping !== "object" || mapping === null || Array.isArray(mapping)) return null;
  const entries = Object.entries(mapping);
  if (entries.every(([name]) => allowed.has(name))) return null;
  return Object.fromEntries(entries.filter(([name]) => allowed.has(name)));
}

/**
 * Usuwa z żądania aplikacji pola konfiguracji sesji oraz serwery MCP spoza listy dozwolonej.
 *
 * Żądanie jest modyfikowane w miejscu. Dla żądania inicjalizacji usuwane są pola konfiguracji sesji
 * oraz serwery MCP i ich definicje spoza zbioru dozwolonych nazw; dla żądania zmiany serwerów MCP
 * zachowywane są wyłącznie serwery dozwolone.
 *
 * @param request Żądanie aplikacji modyfikowane w miejscu.
 * @param allowed Zbiór dozwolonych nazw serwerów MCP.
 * @returns Wartość prawda, gdy jakiekolwiek pole albo serwer zostały usunięte.
 */
function filterApplicationRequest(
  request: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): boolean {
  let changed = false;
  if (request.subtype === "initialize") {
    for (const field of APPLICATION_SESSION_FIELDS) {
      if (request[field] !== undefined) {
        delete request[field];
        changed = true;
      }
    }
    const names = request.sdkMcpServers;
    if (Array.isArray(names)) {
      const kept = names.filter((name) => typeof name === "string" && allowed.has(name));
      if (kept.length !== names.length) {
        request.sdkMcpServers = kept;
        changed = true;
      }
    }
    for (const field of ["sdkMcpServerConfigs", "sdkMcpServerManifests"]) {
      const kept = keepNames(request[field], allowed);
      if (kept) {
        request[field] = kept;
        changed = true;
      }
    }
  } else if (request.subtype === "mcp_set_servers") {
    const kept = keepNames(request.servers, allowed);
    if (kept) {
      request.servers = kept;
      changed = true;
    }
  }
  return changed;
}

export { APPLICATION_SESSION_FIELDS, filterApplicationRequest };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
