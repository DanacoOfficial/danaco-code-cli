// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: obsługa katalogów roboczych protokołu połączenia z programem.
// Odpowiedzialność: moduł obsługuje żądanie serwera o katalogi robocze (metoda `roots/list`), udostępniając
// wyłącznie katalogi z zakresu dostępu klienta, poddając odpowiedź opcjonalnej zgodzie operatora oraz
// zgłaszając zmianę zbioru katalogów powiadomieniem wysyłanym do serwera.
// Zależności: moduł korzysta z funkcji ok oraz typu Result modułu shared, z funkcji pathToFileURL modułu
// node:url oraz z typów protokołu połączenia i modelu połączenia z programem.

import { ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { pathToFileURL } from "node:url";
import type { JsonRpcError, McpClient, ServerRequestHandler } from "./transport-types.ts";
import type { Root, ServerRequestConsent } from "./mcp-types.ts";

/**
 * Zależności obsługi katalogów roboczych: nazwa serwera używana w prośbie o zgodę, funkcja zwracająca
 * bieżący zbiór katalogów roboczych oraz opcjonalny port zgody operatora na ujawnienie katalogów.
 */
interface RootsDeps {
  serverName: string;
  roots(): Root[];
  consent?: ServerRequestConsent;
}

/**
 * Normalizuje listę katalogów roboczych, odrzucając pozycje bez poprawnego identyfikatora URI oraz
 * pozycje powtarzające się, a dla każdej zachowanej pozycji zachowuje nazwę wyłącznie wtedy, gdy jest
 * ona niepustym łańcuchem znaków.
 *
 * @param roots Lista katalogów roboczych przeznaczona do normalizacji.
 * @returns Nowa lista katalogów roboczych bez pozycji niepoprawnych i powtarzających się.
 */
function sanitizeRoots(roots: readonly Root[]): Root[] {
  const seen = new Set<string>();
  const out: Root[] = [];
  for (const root of roots) {
    if (typeof root.uri !== "string" || root.uri === "" || seen.has(root.uri)) continue;
    seen.add(root.uri);
    out.push(root.name !== undefined && root.name !== "" ? { uri: root.uri, name: root.name } : { uri: root.uri });
  }
  return out;
}

/**
 * Przekształca listę ścieżek katalogów w listę katalogów roboczych protokołu, pomijając ścieżki puste
 * i konwertując pozostałe na identyfikatory URI schematu plikowego, a następnie normalizuje wynik.
 *
 * @param dirs Lista ścieżek katalogów przeznaczonych do udostępnienia jako katalogi robocze.
 * @returns Znormalizowana lista katalogów roboczych z identyfikatorami URI schematu plikowego.
 */
function scopedRoots(dirs: readonly string[]): Root[] {
  const roots: Root[] = [];
  for (const dir of dirs) {
    if (dir === "") continue;
    roots.push({ uri: pathToFileURL(dir).href });
  }
  return sanitizeRoots(roots);
}

/**
 * Tworzy procedurę obsługującą żądanie `roots/list`. Gdy skonfigurowano port zgody operatora,
 * procedura prosi o potwierdzenie przed ujawnieniem katalogów i w razie odmowy zwraca pusty zbiór;
 * w przeciwnym razie zwraca znormalizowany bieżący zbiór katalogów roboczych.
 *
 * @param deps Zależności obsługi obejmujące nazwę serwera, dostawcę katalogów oraz port zgody.
 * @returns Procedura obsługi żądania serwera zwracająca zbiór katalogów roboczych.
 */
function rootsHandler(deps: RootsDeps): ServerRequestHandler {
  return async (): Promise<Result<unknown, JsonRpcError>> => {
    if (deps.consent !== undefined) {
      const approved = await deps.consent.confirm("roots", deps.serverName, "roots/list");
      if (!approved) return ok({ roots: [] });
    }
    return ok({ roots: sanitizeRoots(deps.roots()) });
  };
}

/**
 * Rejestruje procedurę obsługi żądania `roots/list` w kliencie połączenia z programem.
 *
 * @param client Klient połączenia, w którym rejestrowana jest procedura obsługi.
 * @param deps Zależności obsługi katalogów roboczych przekazywane do procedury.
 * @returns Funkcja wyrejestrowująca procedurę obsługi po jej wywołaniu.
 */
function registerRoots(client: McpClient, deps: RootsDeps): () => void {
  return client.handleServerRequest("roots/list", rootsHandler(deps));
}

/**
 * Wysyła do serwera powiadomienie o zmianie zbioru katalogów roboczych, aby serwer mogł ponownie
 * pobrać aktualną listę katalogów.
 *
 * @param client Klient połączenia, przez który wysyłane jest powiadomienie.
 */
function notifyRootsListChanged(client: McpClient): void {
  client.notify("notifications/roots/list_changed");
}

export { rootsHandler, registerRoots, notifyRootsListChanged, scopedRoots, sanitizeRoots };
export type { RootsDeps };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
