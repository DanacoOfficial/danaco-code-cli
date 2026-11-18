// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł środowiska sesji. Odpowiada za fakty o sesji, które pierwowzór czyta ze środowiska
// procesu: rodzaj sesji (sesja w tle) oraz identyfikatory kontenera i sesji zdalnej, podawane
// warstwie SDK do nagłówków aplikacji.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

// --- Grupa zmiennych środowiska sesji ---
/**
 * Grupa SESSION: rodzaj sesji (domyślnie interactive; wartość równa BACKGROUND_KIND oznacza
 * sesję w tle), wartość oznaczająca sesję w tle oraz identyfikatory kontenera i sesji zdalnej.
 * Jedyna definicja grupy w silniku; pozostałe sektory importują ją z rdzenia.
 */
const SESSION = defineGroup("SESSION", {
  KIND: { kind: "string", fallback: "interactive" },
  BACKGROUND_KIND: { kind: "string", fallback: "bg" },
  CONTAINER_ID: { kind: "optional" },
  REMOTE_SESSION_ID: { kind: "optional" },
});

// --- Kontekst aplikacji wyprowadzany ze środowiska sesji ---
/**
 * Fakty o sesji dla nagłówków aplikacji: czy sesja działa w tle oraz identyfikatory zdalne.
 * Pole nieobecne oznacza, że odpowiadającego nagłówka nie wysyła się.
 */
interface SessionAppContext {
  readonly background: boolean;
  readonly remoteContainerId?: string;
  readonly remoteSessionId?: string;
}

/**
 * Odczytuje kontekst aplikacji ze wstrzykniętego środowiska. Sesja jest w tle, gdy rodzaj sesji
 * po obcięciu białych znaków równa się wartości BACKGROUND_KIND, tak jak w pierwowzorze.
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
 * Zwraca katalog roboczy sesji albo null dla sesji w tle; pierwowzór ukrywa katalog roboczy
 * procesu w sesji w tle, a pusty katalog wejściowy również daje null.
 */
function sessionWorkingDirectory(env: EnvSource, processCwd: string | null): string | null {
  if (processCwd === null) return null;
  return resolveSessionAppContext(env).background ? null : processCwd;
}

export { SESSION, resolveSessionAppContext, sessionWorkingDirectory };
export type { SessionAppContext };
