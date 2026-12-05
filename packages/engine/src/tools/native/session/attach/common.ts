// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/attach/common.ts
// Responsibility:   moduł udostępnia nazwę narzędzia, obszar magazynu sesji, odczyt limitów ustawianych przez Operatora, formatowanie rozmiarów, bezpieczne nazwy plików oraz pobieranie opcjonalnych usług innych programów.
// Dependencies:     moduł korzysta z rdzenia narzędzi.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../../core/index.ts";
import type { EnvSource, ToolContext } from "../../core/index.ts";

/** Obszar w katalogu sesji; limity ustawia wyłącznie Operator. */
const TOOL = "SessionAttach";
/** Nazwa obszaru magazynu sesji, w którym przechowywane są dane programu załączników. */
const AREA = "session/attach";
/** Przedrostek zmiennych środowiska konfigurujących limity programu załączników. */
const ENV_PREFIX = "DANACO_CODE_CLI_TOOLS_SESSION_ATTACH_";
/** Liczba bajtów w mebibajcie. */
const MEBIBYTE = 1024 * 1024;

/** Limity programu załączników ustawiane wyłącznie przez Operatora: największy rozmiar, liczba plików i pozostałe limity. */
interface AttachLimits {
  maxBytes: number;
  maxFiles: number;
  maxTotalBytes: number;
  maxBatch: number;
}

function settingNumber(env: EnvSource, name: string, fallback: number): number {
  const raw = (env[ENV_PREFIX + name] ?? "").trim();
  if (raw === "") return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 ? value : fallback;
}

/**
 * Odczytuje limity programu załączników ze zmiennych środowiska, stosując wartości domyślne.
 *
 * @param env Mapa zmiennych środowiska.
 * @returns Limity programu załączników.
 */
function readLimits(env: EnvSource): AttachLimits {
  return {
    maxBytes: settingNumber(env, "MAX_BYTES", 64 * MEBIBYTE),
    maxFiles: settingNumber(env, "MAX_FILES", 200),
    maxTotalBytes: settingNumber(env, "MAX_TOTAL_BYTES", 1024 * MEBIBYTE),
    maxBatch: settingNumber(env, "MAX_BATCH", 50),
  };
}

/**
 * Formatuje liczbę bajtów w postaci czytelnej, z jednostką B, KB albo większą.
 *
 * @param bytes Liczba bajtów.
 * @returns Rozmiar w postaci tekstu.
 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return String(bytes) + " B";
  if (bytes < MEBIBYTE) return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1024 * MEBIBYTE) return (bytes / MEBIBYTE).toFixed(1) + " MB";
  return (bytes / (1024 * MEBIBYTE)).toFixed(2) + " GB";
}

/**
 * Wybiera elementy tekstowe z wartości będącej tablicą.
 *
 * @param value Dowolna wartość.
 * @returns Tablica tekstów; pusta, gdy wartość nie jest tablicą.
 */
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** Pobiera opcjonalny interfejs innego programu; brak podłączenia daje `null`. */
function optionalService<T>(context: ToolContext, name: string): T | null {
  try {
    return context.service<T>(name);
  } catch (failure) {
    if (failure instanceof ToolError && failure.code === "service_missing") return null;
    throw failure;
  }
}

/** Nazwa pliku bezpieczna do zapisu: bez katalogów, znaków sterujących i kropki wiodącej. */
function safeName(raw: string): string {
  const last = raw.replace(/\\/g, "/").split("/").pop() ?? "";
  const cleaned = [...last].filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).join("").trim().replace(/^\.+/, "");
  return cleaned === "" ? "plik" : cleaned.slice(0, 200);
}

export { TOOL, AREA, ENV_PREFIX, MEBIBYTE, readLimits, formatBytes, strings, optionalService, safeName };
export type { AttachLimits };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
