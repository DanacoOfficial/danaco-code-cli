// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * Moduł: tools/core/settings — konfiguracja grupy TOOLS_CORE narzędzi rdzenia.
 *
 * Odpowiedzialność: moduł definiuje grupę zmiennych konfiguracyjnych `DANACO_TOOLS_CORE_*`
 * wraz z ich wartościami domyślnymi oraz udostępnia funkcje pochodne, które wyprowadzają
 * z tych zmiennych wartości wtórne i przełączniki wykorzystywane przez narzędzia rdzenia
 * (limit długości wyniku, podpowiedź narzędzia odczytu, maskowanie, kanał podglądu, nadpis
 * zapisu oraz listę chronioną polityki ścieżek).
 *
 * Zależności: moduł korzysta z rejestru konfiguracji (`defineGroup`, `readGroup`) oraz z typów
 * `EnvSource` i `Values` udostępnianych przez moduł konfiguracji produktu.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource, Values } from "../../config/index.ts";

/**
 * Definicja grupy konfiguracyjnej `DANACO_TOOLS_CORE_<NAZWA>`. Każdy element deklaruje rodzaj
 * wartości oraz wartość domyślną stosowaną przy braku odpowiedniej zmiennej środowiskowej,
 * dzięki czemu logika modułu nie zawiera stałych liczbowych zapisanych bezpośrednio w kodzie.
 *
 * Grupa obejmuje parametry długości i granic etykiety etag, pamięci podręcznej, kursorów,
 * pliku audytu, maskowania wyników, limitów długości wyniku i jego przelewu, zapisu do pliku
 * oraz kanału podglądu.
 *
 * Efekty uboczne: wywołanie rejestruje grupę w rejestrze konfiguracji produktu.
 */
const TOOLS_CORE = defineGroup("TOOLS_CORE", {
  ETAG_LEN: { kind: "number", fallback: 12 },
  ETAG_LEN_MIN: { kind: "number", fallback: 4 },
  ETAG_LEN_MAX: { kind: "number", fallback: 64 },
  CACHE_DIR: { kind: "string", fallback: "" },
  CACHE_MAX_MB: { kind: "number", fallback: 64 },
  CACHE_MEMORY_BYTES: { kind: "number", fallback: 32 * 1024 * 1024 },
  CURSOR_TTL_S: { kind: "number", fallback: 300 },
  CURSOR_MAX: { kind: "number", fallback: 32 },
  CURSOR_ID_BYTES: { kind: "number", fallback: 9 },
  AUDIT_FILE: { kind: "string", fallback: "" },
  GUARDS_DIR: { kind: "string", fallback: "" },
  MASK_RESULTS: { kind: "boolean", fallback: true },
  MASK_MIN_VALUE: { kind: "number", fallback: 8 },
  MASK_MIN_RESULT_VALUE: { kind: "number", fallback: 16 },
  PATH_HASH_LEN: { kind: "number", fallback: 12 },
  RESULT_MAX_CHARS: { kind: "number", fallback: 10000 },
  CHARS_PER_TOKEN: { kind: "number", fallback: 2 },
  RESULT_MARGIN_PCT: { kind: "number", fallback: 20 },
  RESULT_MIN_CHARS: { kind: "number", fallback: 500 },
  OUTPUT_TOKENS: { kind: "number", fallback: 25000 },
  READ_TOOL: { kind: "string", fallback: "mcp__Danaco__Read" },
  OVERFLOW_DIR_NAME: { kind: "string", fallback: "danaco-tools-results" },
  OVERFLOW_KEEP_S: { kind: "number", fallback: 2 * 86400 },
  OVERFLOW_ATTEMPTS: { kind: "number", fallback: 5 },
  LINK_DESCRIPTION_MAX: { kind: "number", fallback: 80 },
  RESULTS_DIR: { kind: "string", fallback: "" },
  SAVE_TO_ROOTS: { kind: "string", fallback: "" },
  SAVE_TO_OVERWRITE: { kind: "string", fallback: "0" },
  SAVE_PREVIEW_LINES: { kind: "number", fallback: 10 },
  SAVE_NAME_ATTEMPTS: { kind: "number", fallback: 999 },
  SESSION_NAME_MAX: { kind: "number", fallback: 80 },
  PREVIEW_ENABLED: { kind: "string", fallback: "1" },
  PREVIEW_KEEP_PER_KIND: { kind: "number", fallback: 20 },
  PREVIEW_MAX_BYTES: { kind: "number", fallback: 8 * 1024 * 1024 },
  PREVIEW_DIFF_MAX_BYTES: { kind: "number", fallback: 2 * 1024 * 1024 },
  PREVIEW_DIFFS_MAX_FILES: { kind: "number", fallback: 500 },
  PREVIEW_DIFFS_MAX_BYTES: { kind: "number", fallback: 200 * 1024 * 1024 },
  PREVIEW_PRUNE_EVERY: { kind: "number", fallback: 50 },
  PREVIEW_NAME_MAX: { kind: "number", fallback: 100 },
  PREVIEW_ROWS: { kind: "number", fallback: 10 },
  PREVIEW_TARGET_MAX: { kind: "number", fallback: 120 },
  PREVIEW_SUMMARY_MAX: { kind: "number", fallback: 160 },
});

/**
 * Definicja częściowej grupy `TOOLS_FILES` ograniczonej do pojedynczego elementu
 * `PATHS_PROTECTED`, który przechowuje listę ścieżek chronionych rozdzieloną dwukropkami.
 * Element jest odczytywany przez politykę ścieżek narzędzi plikowych; wartością domyślną
 * jest ciąg pusty oznaczający brak ścieżek chronionych.
 *
 * Efekty uboczne: wywołanie rejestruje grupę w rejestrze konfiguracji produktu.
 */
const TOOLS_FILES_GUARD = defineGroup("TOOLS_FILES", {
  PATHS_PROTECTED: { kind: "string", fallback: "" },
});

/**
 * Typ reprezentujący komplet wartości grupy `TOOLS_CORE` po ich odczytaniu ze źródła
 * środowiska. Każde pole odpowiada jednemu elementowi grupy, a jego typ wynika z rodzaju
 * zadeklarowanego w definicji.
 */
type CoreSettings = Values<typeof TOOLS_CORE.members>;

/**
 * Odczytuje komplet wartości grupy `TOOLS_CORE` ze wskazanego źródła środowiska, stosując
 * wartości domyślne dla zmiennych nieobecnych lub nieczytelnych.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są wartości grupy.
 * @returns Komplet wartości grupy `TOOLS_CORE` typu `CoreSettings`.
 */
function coreSettings(env: EnvSource): CoreSettings {
  return readGroup(TOOLS_CORE, env);
}

/** Wzorzec dopasowujący zapis liczby całkowitej z opcjonalnym znakiem. */
const INTEGER_PATTERN = /^[+-]?\d+$/;

/**
 * Odczytuje limit tokenów wyniku ze zmiennej `MAX_MCP_OUTPUT_TOKENS`.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywany jest limit tokenów.
 * @param fallback Wartość zwracana, gdy zmienna jest nieobecna, pusta albo nieczytelna.
 * @returns Liczba tokenów wyniku; wartość `fallback`, gdy zapis nie jest liczbą całkowitą.
 */
function outputTokens(env: EnvSource, fallback: number): number {
  const raw = (env["MAX_MCP_OUTPUT_TOKENS"] ?? "").trim();
  return INTEGER_PATTERN.test(raw) ? Number.parseInt(raw, 10) : fallback;
}

/**
 * Wyznacza najwyższą dopuszczalną liczbę znaków wyniku. Wartość powstaje z iloczynu liczby
 * tokenów oraz liczby znaków przypadających na token, pomniejszonego o margines procentowy,
 * a następnie zostaje ograniczona do przedziału wyznaczonego przez wartości minimalną
 * i maksymalną z konfiguracji.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są parametry obliczenia.
 * @returns Najwyższa liczba znaków wyniku mieszcząca się w granicach konfiguracji.
 */
function resultLimit(env: EnvSource): number {
  const settings = coreSettings(env);
  const tokens = outputTokens(env, settings.OUTPUT_TOKENS);
  const margin = Math.min(Math.max(Math.trunc(settings.RESULT_MARGIN_PCT), 0), 90);
  const computed = Math.trunc((Math.max(tokens, 1) * Math.max(settings.CHARS_PER_TOKEN, 0.1) * (100 - margin)) / 100);
  return Math.max(settings.RESULT_MIN_CHARS, Math.min(computed, settings.RESULT_MAX_CHARS));
}

/**
 * Zwraca nazwę narzędzia odczytu podawaną w komunikatach o przelewie wyniku do pliku.
 * Gdy skonfigurowana wartość jest pusta po usunięciu białych znaków, zwracana jest
 * wartość domyślna elementu `READ_TOOL`.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest nazwa narzędzia.
 * @returns Nazwa narzędzia odczytu w postaci niepustego ciągu znaków.
 */
function readToolHint(env: EnvSource): string {
  return coreSettings(env).READ_TOOL.trim() || TOOLS_CORE.members.READ_TOOL.fallback;
}

/**
 * Rozstrzyga, czy treść wyniku podlega maskowaniu wartości wrażliwych. Maskowanie pozostaje
 * włączone dla każdej wartości poza jawnie fałszywą.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywany jest przełącznik.
 * @returns Wartość prawda, gdy maskowanie jest włączone; wartość fałsz w przeciwnym razie.
 */
function maskResultsEnabled(env: EnvSource): boolean {
  return coreSettings(env).MASK_RESULTS !== false;
}

/**
 * Rozstrzyga, czy kanał podglądu jest włączony. Kanał pozostaje włączony dla każdej wartości
 * poza dosłownym ciągiem `0`.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywany jest przełącznik.
 * @returns Wartość prawda, gdy kanał podglądu jest włączony; wartość fałsz w przeciwnym razie.
 */
function previewEnabled(env: EnvSource): boolean {
  return coreSettings(env).PREVIEW_ENABLED.trim() !== "0";
}

/**
 * Rozstrzyga, czy operacja `save_to` nadpisuje istniejący plik zamiast dokładać do nazwy
 * sufiks rozróżniający. Nadpisanie włącza wyłącznie dosłowny ciąg `1`.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywany jest przełącznik.
 * @returns Wartość prawda, gdy nadpisanie jest włączone; wartość fałsz w przeciwnym razie.
 */
function saveOverwriteEnabled(env: EnvSource): boolean {
  return coreSettings(env).SAVE_TO_OVERWRITE.trim() === "1";
}

/**
 * Zwraca listę ścieżek chronionych polityki ścieżek, odczytaną z grupy `TOOLS_FILES`.
 * Lista jest ciągiem znaków, w którym kolejne ścieżki rozdziela znak dwukropka.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest lista chroniona.
 * @returns Lista ścieżek chronionych rozdzielona dwukropkami; ciąg pusty oznacza brak ścieżek.
 */
function protectedPathsSetting(env: EnvSource): string {
  return readGroup(TOOLS_FILES_GUARD, env).PATHS_PROTECTED;
}

/**
 * Publiczny interfejs modułu: definicje grup konfiguracyjnych, funkcja odczytu wartości grupy
 * oraz funkcje pochodne wyprowadzające limity i przełączniki używane przez narzędzia rdzenia.
 */
export {
  TOOLS_CORE,
  TOOLS_FILES_GUARD,
  coreSettings,
  resultLimit,
  readToolHint,
  maskResultsEnabled,
  previewEnabled,
  saveOverwriteEnabled,
  protectedPathsSetting,
};
export type { CoreSettings };

/**
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 *
 * Oprogramowanie własnościowe Danaco. Kopiowanie, rozpowszechnianie i modyfikowanie wymaga
 * zgody podmiotu uprawnionego z tytułu praw autorskich. Kontakt wsparcia: support@danaco-group.pl.
 *
 * Koniec pliku.
 */
