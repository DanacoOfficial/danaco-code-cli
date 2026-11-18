// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł źródła treści komunikatów. Odpowiada za katalog komunikatów z pliku treści wbudowanego
// w silnik (kopia `messages.json` serwera) albo z pliku wskazanego przez operatora.

// --- Wczytanie katalogu komunikatów ---
import { readFileSync } from "node:fs";
import embedded from "./messages.json";
import { HookMessages } from "./messages.ts";

/**
 * Zwraca katalog komunikatów. Bez ścieżki używa treści wbudowanej; ze ścieżką czyta wskazany plik,
 * a błąd odczytu albo niepoprawny JSON daje katalog pusty, tak jak na serwerze.
 */
function danacoMessages(path?: string): HookMessages {
  if (path === undefined) return new HookMessages(embedded);
  try {
    return new HookMessages(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return new HookMessages(undefined);
  }
}

export { danacoMessages };
