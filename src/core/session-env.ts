// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-env (sektor core Danaco Code).
// Odpowiedzialność: moduł odczytuje zmienne środowiskowe z grupy `DANACO_SESSION_*` i wyprowadza
//   z nich kontekst sesji, obejmujący rodzaj sesji (interaktywna albo działająca w tle) oraz
//   identyfikatory środowiska zdalnego. Moduł udostępnia również rozstrzygnięcie katalogu roboczego
//   sesji zależne od tego rodzaju.
// Zależności: procedury `defineGroup` oraz `readGroup` z sektora konfiguracji wraz z typem
//   `EnvSource` opisującym źródło zmiennych środowiskowych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

/**
 * Definicja grupy zmiennych środowiskowych `DANACO_SESSION_*`. Obejmuje rodzaj sesji wraz z
 * wartością odniesienia dla sesji w tle oraz opcjonalne identyfikatory kontenera i sesji zdalnej.
 */
const SESSION = defineGroup("SESSION", {
  KIND: { kind: "string", fallback: "interactive" },
  BACKGROUND_KIND: { kind: "string", fallback: "bg" },
  CONTAINER_ID: { kind: "optional" },
  REMOTE_SESSION_ID: { kind: "optional" },
});

/**
 * Kontekst aplikacyjny sesji wyprowadzony ze zmiennych środowiskowych.
 *
 * Pole `background` informuje, czy sesja działa w trybie w tle. Pola opcjonalne `remoteContainerId`
 * oraz `remoteSessionId` zawierają identyfikatory środowiska zdalnego, gdy zostały określone.
 */
interface SessionAppContext {
  readonly background: boolean;
  readonly remoteContainerId?: string;
  readonly remoteSessionId?: string;
}

/**
 * Wyprowadza kontekst aplikacyjny sesji z przekazanego źródła zmiennych środowiskowych.
 *
 * Rodzaj sesji jest ustalany przez porównanie wartości zmiennej rodzaju z wartością odniesienia
 * dla sesji w tle; porównanie następuje po obcięciu białych znaków z obu stron. Identyfikatory
 * środowiska zdalnego są dołączane wyłącznie wtedy, gdy odpowiednie zmienne zostały ustawione.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest grupa `SESSION`.
 * @returns Kontekst aplikacyjny sesji.
 */
function resolveSessionAppContext(env: EnvSource): SessionAppContext {
  const values = readGroup(SESSION, env);
  return {
    background: values.KIND.trim() === values.BACKGROUND_KIND,
    ...(values.CONTAINER_ID !== undefined && { remoteContainerId: values.CONTAINER_ID }),
    ...(values.REMOTE_SESSION_ID !== undefined && { remoteSessionId: values.REMOTE_SESSION_ID }),
  };
}

/**
 * Rozstrzyga katalog roboczy raportowany dla sesji.
 *
 * @param env Źródło zmiennych środowiskowych służące do ustalenia rodzaju sesji.
 * @param processCwd Katalog roboczy procesu albo wartość `null`, gdy nie jest dostępny.
 * @returns Katalog roboczy procesu dla sesji interaktywnej; wartość `null` dla sesji w tle oraz
 *   wtedy, gdy katalog roboczy procesu jest nieznany.
 */
function sessionWorkingDirectory(env: EnvSource, processCwd: string | null): string | null {
  if (processCwd === null) return null;
  return resolveSessionAppContext(env).background ? null : processCwd;
}

export { SESSION, resolveSessionAppContext, sessionWorkingDirectory };
export type { SessionAppContext };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
