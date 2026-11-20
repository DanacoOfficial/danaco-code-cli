// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * ============================================================================
 *  Danaco Code — moduł konfiguracji dostarczania
 * ----------------------------------------------------------------------------
 *  Moduł:          delivery/config
 *  Odpowiedzialność:
 *                  Wyznacza z mapy zmiennych środowiskowych DANACO_* parametry
 *                  dostarczania treści użytkownikowi: katalogi, z których
 *                  Code CLI może udostępniać pliki, limit rozmiaru pliku,
 *                  limit długości wiadomości, tryb transportu oraz katalog
 *                  wyjściowy transportu lokalnego. Moduł nie zawiera stałych
 *                  ścieżek zależnych od hosta.
 *  Zależności:     config (odczyt zmiennych środowiskowych), node:path.
 *  Autor:          Danaco Official — Danaco Agent
 *  Wersja:         1.1.0
 *  Licencja:       własnościowa (© Danaco Holding Group Sp. z o.o.)
 * ============================================================================
 */

import { isAbsolute, join, resolve } from "node:path";
import { envList, envNumber, envString } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";

/** Nazwa zmiennej zawierającej listę katalogów dozwolonych do udostępniania, rozdzielonych przecinkami. */
const DELIVERY_DIRS_VARIABLE = "DANACO_DELIVERY_DIRS";

/** Nazwa zmiennej określającej największy dozwolony rozmiar dostarczanego pliku w bajtach. */
const DELIVERY_MAX_BYTES_VARIABLE = "DANACO_DELIVERY_MAX_BYTES";

/** Nazwa zmiennej określającej największą dozwoloną liczbę znaków wiadomości dla użytkownika. */
const DELIVERY_MAX_MESSAGE_CHARS_VARIABLE = "DANACO_DELIVERY_MAX_MESSAGE_CHARS";

/** Nazwa zmiennej wybierającej tryb transportu pliku: `local` albo `remote`. */
const DELIVERY_MODE_VARIABLE = "DANACO_DELIVERY_MODE";

/** Nazwa zmiennej wskazującej katalog wyjściowy transportu lokalnego. */
const DELIVERY_OUTBOX_VARIABLE = "DANACO_DELIVERY_OUTBOX";

/** Domyślny największy rozmiar dostarczanego pliku: 25 MiB. */
const DEFAULT_MAX_FILE_BYTES = 26_214_400;

/** Domyślna największa liczba znaków wiadomości dla użytkownika. */
const DEFAULT_MAX_MESSAGE_CHARS = 20_000;

/** Nazwa podkatalogu katalogu sesji, w którym transport lokalny składa dostarczane pliki. */
const DEFAULT_OUTBOX_NAME = "outbox";

/** Tryb transportu pliku: lokalny zapis w katalogu wyjściowym albo przekazanie zdalnemu odbiorcy. */
type DeliveryMode = "local" | "remote";

/** Komplet parametrów dostarczania wyznaczony z konfiguracji środowiskowej. */
interface DeliveryConfig {
  /** Bezwzględne katalogi, z których wolno udostępniać pliki. */
  readonly allowedDirectories: readonly string[];
  /** Największy dozwolony rozmiar pliku w bajtach. */
  readonly maxFileBytes: number;
  /** Największa dozwolona liczba znaków wiadomości. */
  readonly maxMessageChars: number;
  /** Wybrany tryb transportu pliku. */
  readonly mode: DeliveryMode;
  /** Bezwzględny katalog wyjściowy transportu lokalnego. */
  readonly outboxDirectory: string;
}

/**
 * Zamienia wartość liczbową z konfiguracji na dodatnią liczbę całkowitą.
 *
 * @param value    Wartość odczytana ze zmiennej środowiskowej.
 * @param fallback Wartość stosowana, gdy odczytana wartość nie jest dodatnią liczbą całkowitą.
 * @returns        Dodatnia liczba całkowita.
 */
function positiveInteger(value: number, fallback: number): number {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/**
 * Wyznacza bezwzględną ścieżkę wpisu konfiguracji; wpisy względne są rozwiązywane względem katalogu roboczego.
 *
 * @param entry Wpis konfiguracji będący ścieżką bezwzględną albo względną.
 * @param cwd   Bezwzględny katalog roboczy wywołania.
 * @returns     Bezwzględna, znormalizowana ścieżka.
 */
function absoluteFrom(entry: string, cwd: string): string {
  return isAbsolute(entry) ? resolve(entry) : resolve(cwd, entry);
}

/**
 * Wyznacza parametry dostarczania z mapy zmiennych środowiskowych. Brak listy katalogów oznacza, że
 * dozwolony jest wyłącznie katalog roboczy; brak katalogu wyjściowego oznacza podkatalog katalogu sesji.
 * Niepoprawne wartości liczbowe i nieznany tryb są zastępowane wartościami domyślnymi.
 *
 * @param env        Mapa zmiennych środowiskowych, z której odczytywana jest konfiguracja.
 * @param cwd        Bezwzględny katalog roboczy wywołania.
 * @param sessionDir Bezwzględny katalog sesji, stanowiący podstawę domyślnego katalogu wyjściowego.
 * @returns          Komplet parametrów dostarczania z bezwzględnymi ścieżkami.
 */
function resolveDeliveryConfig(env: EnvSource, cwd: string, sessionDir: string): DeliveryConfig {
  const listed = envList(env, DELIVERY_DIRS_VARIABLE, [cwd]);
  const entries = listed.length > 0 ? listed : [cwd];
  const outbox = envString(env, DELIVERY_OUTBOX_VARIABLE, join(sessionDir, DEFAULT_OUTBOX_NAME));
  const mode = envString(env, DELIVERY_MODE_VARIABLE, "local").toLowerCase();
  return {
    allowedDirectories: entries.map((entry) => absoluteFrom(entry, cwd)),
    maxFileBytes: positiveInteger(envNumber(env, DELIVERY_MAX_BYTES_VARIABLE, DEFAULT_MAX_FILE_BYTES), DEFAULT_MAX_FILE_BYTES),
    maxMessageChars: positiveInteger(envNumber(env, DELIVERY_MAX_MESSAGE_CHARS_VARIABLE, DEFAULT_MAX_MESSAGE_CHARS), DEFAULT_MAX_MESSAGE_CHARS),
    mode: mode === "remote" ? "remote" : "local",
    outboxDirectory: absoluteFrom(outbox, cwd),
  };
}

export {
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_MESSAGE_CHARS,
  DELIVERY_DIRS_VARIABLE,
  DELIVERY_MAX_BYTES_VARIABLE,
  DELIVERY_MAX_MESSAGE_CHARS_VARIABLE,
  DELIVERY_MODE_VARIABLE,
  DELIVERY_OUTBOX_VARIABLE,
  resolveDeliveryConfig,
};
export type { DeliveryConfig, DeliveryMode };

/**
 * ============================================================================
 *  (c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.].
 *  Wszelkie prawa zastrzeżone. Oprogramowanie własnościowe i poufne.
 *  Wsparcie: support@danaco-group.pl
 *  Danaco Code 1.1.0 — koniec pliku.
 * ============================================================================
 */

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
