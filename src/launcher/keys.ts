// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/keys (grupa zmiennych środowiskowych sektora launcher).
// Odpowiedzialność: moduł definiuje grupę zmiennych środowiskowych LAUNCHER sterujących
//   przygotowaniem sesji oraz udostępnia funkcję odczytu tej grupy do znormalizowanej struktury,
//   dzięki czemu progi przygotowania sesji pozostają konfigurowalne bez wydania nowej wersji.
// Zależności: moduł korzysta z funkcji defineGroup i readGroup oraz z typu EnvSource modułu config.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

/**
 * Definicja grupy zmiennych środowiskowych LAUNCHER wraz z wartością domyślną każdej zmiennej.
 * Grupa obejmuje maksymalny czas trwania sesji, domyślne wartości ustawień regionalnych i typu
 * terminala, liczbę prezentowanych błędów walidacji schematu oraz opcjonalny katalog konfiguracji.
 */
const LAUNCHER = defineGroup("LAUNCHER", {
  SESSION_MAX_HOURS_DEFAULT: { kind: "number", fallback: 168 },
  DEFAULT_LANG: { kind: "string", fallback: "pl_PL.UTF-8" },
  DEFAULT_TERM: { kind: "string", fallback: "xterm-256color" },
  SCHEMA_ERRORS_SHOWN: { kind: "number", fallback: 12 },
  CONFIG_ROOT: { kind: "optional" },
});

/**
 * Odczytuje grupę LAUNCHER z podanego źródła środowiska i zwraca znormalizowaną strukturę ustawień
 * przygotowania sesji. Zmienne nieustawione przyjmują wartości domyślne zadeklarowane w grupie.
 *
 * @param env Opcjonalne źródło zmiennych środowiskowych; wartość pominięta oznacza odczyt z procesu.
 * @returns Struktura ustawień grupy LAUNCHER ze znormalizowanymi wartościami poszczególnych pól.
 */
function readLauncherConfig(env?: EnvSource) {
  return readGroup(LAUNCHER, env);
}

/** Znormalizowany zestaw ustawień sektora launcher odczytany z grupy LAUNCHER. */
type LauncherConfig = ReturnType<typeof readLauncherConfig>;

export { LAUNCHER, readLauncherConfig };
export type { LauncherConfig };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
