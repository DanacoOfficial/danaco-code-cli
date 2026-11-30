// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/settings (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje zbiór ustawień programu files oraz ich wartości
//   domyślne i czyta je ze zmiennych środowiskowych o przedrostku `DANACO_TOOLS_FILES_`.
//   Ustawienia obejmują granice rozmiaru i liczby wierszy odczytu, parametry przetwarzania
//   dokumentów PDF oraz limity i progi wyszukiwania. Wartości spoza dozwolonego formatu
//   są zastępowane wartościami domyślnymi.
// Zależności: typ `EnvSource` z sektora rdzenia narzędzi.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../core/index.ts";

/**
 * Zbiór ustawień programu files ustalanych przez Operatora za pośrednictwem zmiennych
 * środowiskowych. Ustawienia te nie podlegają nadpisaniu przez parametry pojedynczego wywołania
 * narzędzia i określają wspólne limity oraz progi obowiązujące dla wszystkich narzędzi programu.
 */
interface FilesSettings {
  readMaxBytes: number;
  /** Górna granica rozmiaru pliku czytanego z selektorem zakresu. */
  readSelectMaxBytes: number;
  readMaxLines: number;
  readLineMax: number;
  readImageMaxBytes: number;
  readPdfMaxPages: number;
  readPdfImagePages: number;
  readPdfDpi: number;
  programTimeoutS: number;
  searchMaxEntries: number;
  searchTimeoutS: number;
  searchMaxFilesize: string;
  searchAdaptiveThreshold: number;
  searchStructureMaxBytes: number;
  /** Liczba wierszy treści, po której przeszukiwanie jest przerywane. */
  searchMaxRows: number;
  statMaxPaths: number;
}

const PREFIX = "DANACO_TOOLS_FILES_";

/** Wartości domyślne ustawień programu files stosowane wobec braku lub niepoprawnej wartości zmiennej. */
const DEFAULTS: Readonly<FilesSettings> = {
  readMaxBytes: 10_000_000,
  readSelectMaxBytes: 200_000_000,
  readMaxLines: 2000,
  readLineMax: 2000,
  readImageMaxBytes: 5_000_000,
  readPdfMaxPages: 20,
  readPdfImagePages: 3,
  readPdfDpi: 100,
  programTimeoutS: 30,
  searchMaxEntries: 200_000,
  searchTimeoutS: 30,
  searchMaxFilesize: "5M",
  searchAdaptiveThreshold: 50,
  searchStructureMaxBytes: 1_000_000,
  searchMaxRows: 50_000,
  statMaxPaths: 200,
};

/**
 * Odczytuje wartość całkowitą ustawienia ze zmiennej środowiskowej o podanej nazwie.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param name Nazwa ustawienia dopisywana do przedrostka `DANACO_TOOLS_FILES_`.
 * @param fallback Wartość domyślna stosowana wobec braku lub niepoprawnego formatu zmiennej.
 * @param minimum Dolna granica zwracanej wartości; wartości mniejsze są do niej podnoszone.
 * @returns Wartość całkowita ustawienia nie mniejsza niż zadane minimum.
 */
function integer(env: EnvSource, name: string, fallback: number, minimum = 1): number {
  const raw = env[PREFIX + name];
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return fallback;
  return Math.max(minimum, Number.parseInt(raw.trim(), 10));
}

/**
 * Odczytuje wartość tekstową ustawienia rozmiaru (liczba z opcjonalnym przyrostkiem K, M lub G).
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param name Nazwa ustawienia dopisywana do przedrostka `DANACO_TOOLS_FILES_`.
 * @param fallback Wartość domyślna stosowana wobec braku lub niepoprawnego formatu zmiennej.
 * @returns Poprawnie sformatowany tekst rozmiaru albo wartość domyślna.
 */
function sizeText(env: EnvSource, name: string, fallback: string): string {
  const raw = (env[PREFIX + name] ?? "").trim();
  return /^\d+[KMG]?$/.test(raw) ? raw : fallback;
}

/**
 * Czyta pełny zbiór ustawień programu files ze zmiennych środowiskowych o przedrostku
 * `DANACO_TOOLS_FILES_`, uzupełniając wartościami domyślnymi każde ustawienie nieokreślone
 * lub podane w niepoprawnym formacie.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Kompletny zbiór ustawień programu files.
 */
function readFilesSettings(env: EnvSource): FilesSettings {
  return {
    readMaxBytes: integer(env, "READ_MAX_BYTES", DEFAULTS.readMaxBytes),
    readSelectMaxBytes: integer(env, "READ_SELECT_MAX_BYTES", DEFAULTS.readSelectMaxBytes),
    readMaxLines: integer(env, "READ_MAX_LINES", DEFAULTS.readMaxLines),
    readLineMax: integer(env, "READ_LINE_MAX", DEFAULTS.readLineMax, 20),
    readImageMaxBytes: integer(env, "READ_IMAGE_MAX_BYTES", DEFAULTS.readImageMaxBytes),
    readPdfMaxPages: integer(env, "READ_PDF_MAX_PAGES", DEFAULTS.readPdfMaxPages),
    readPdfImagePages: integer(env, "READ_PDF_IMAGE_PAGES", DEFAULTS.readPdfImagePages),
    readPdfDpi: integer(env, "READ_PDF_DPI", DEFAULTS.readPdfDpi, 30),
    programTimeoutS: integer(env, "PROGRAM_TIMEOUT_S", DEFAULTS.programTimeoutS),
    searchMaxEntries: integer(env, "SEARCH_MAX_ENTRIES", DEFAULTS.searchMaxEntries),
    searchTimeoutS: integer(env, "SEARCH_TIMEOUT_S", DEFAULTS.searchTimeoutS),
    searchMaxFilesize: sizeText(env, "SEARCH_MAX_FILESIZE", DEFAULTS.searchMaxFilesize),
    searchAdaptiveThreshold: integer(env, "SEARCH_ADAPTIVE_THRESHOLD", DEFAULTS.searchAdaptiveThreshold),
    searchStructureMaxBytes: integer(env, "SEARCH_STRUCTURE_MAX_BYTES", DEFAULTS.searchStructureMaxBytes),
    searchMaxRows: integer(env, "SEARCH_MAX_ROWS", DEFAULTS.searchMaxRows),
    statMaxPaths: integer(env, "STAT_MAX_PATHS", DEFAULTS.statMaxPaths),
  };
}

export { DEFAULTS, readFilesSettings };
export type { FilesSettings };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
