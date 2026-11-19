// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { EnvSource } from "../core/index.ts";

/** Ustawienia Operatora programu files; agent nie ma parametru, który je znosi. */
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

function integer(env: EnvSource, name: string, fallback: number, minimum = 1): number {
  const raw = env[PREFIX + name];
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return fallback;
  return Math.max(minimum, Number.parseInt(raw.trim(), 10));
}

function sizeText(env: EnvSource, name: string, fallback: string): string {
  const raw = (env[PREFIX + name] ?? "").trim();
  return /^\d+[KMG]?$/.test(raw) ? raw : fallback;
}

/** Czyta ustawienia programu ze zmiennych `DANACO_TOOLS_FILES_<NAZWA>`. */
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
