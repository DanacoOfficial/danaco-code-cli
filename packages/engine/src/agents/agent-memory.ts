// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/agent-memory.ts
// Responsibility:   moduł realizuje pamięć definicji agenta, to jest odczyt i zapis plików pamięci w wyznaczonym katalogu z kontrolą ścieżek, która odrzuca ścieżki bezwzględne, wyjścia poza katalog oraz znaki sterujące.
// Dependencies:     operacje systemu plików i ścieżek z bibliotek standardowych; konstruktory wyniku i atomowy zapis pliku z modułu shared; typ odwołania do pamięci z modułu agents/shared-types.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdir, readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { err, ok, writeFileAtomic } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { AgentMemoryRef } from "./shared-types.ts";

/** Przyczyna odrzucenia operacji pamięci: wyłączenie, nieprawidłowy magazyn lub ścieżka, brak pliku lub błąd wejścia-wyjścia. */
type MemoryReject = "disabled" | "invalid_store" | "invalid_path" | "not_found" | "io_error";

const ALLOWED_STORES: readonly string[] = ["file"];

const MAX_PATH_BYTES = 1024;

const MAX_SEGMENTS = 16;

/**
 * Sprawdza poprawność ścieżki względnej pamięci, odrzucając ścieżki bezwzględne, nadmiernie długie,
 * o zbyt wielu segmentach, zawierające segmenty puste, kropkowe albo znaki sterujące oraz postać
 * niekanoniczną względem normalizacji NFC.
 *
 * @param path Ścieżka względna podlegająca sprawdzeniu.
 * @returns Wynik pomyślny ze ścieżką albo wynik błędny z przyczyną invalid_path.
 */
function validatePath(path: string): Result<string, MemoryReject> {
  if (path === "" || isAbsolute(path)) return err("invalid_path");
  if (Buffer.byteLength(path, "utf8") > MAX_PATH_BYTES) return err("invalid_path");
  const segments = path.split("/");
  if (segments.length > MAX_SEGMENTS) return err("invalid_path");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) return err("invalid_path");
  if (/[\p{Cc}\p{Cf}]/u.test(path)) return err("invalid_path");
  if (path.normalize("NFC") !== path) return err("invalid_path");
  return ok(path);
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";
}

/**
 * Magazyn pamięci agenta zakorzeniony w wyznaczonym katalogu, udostępniający sprawdzenie
 * dostępności, rozwiązanie bezwzględnej ścieżki oraz asynchroniczny odczyt i zapis plików pamięci.
 */
class AgentMemoryStore {
  private readonly root: string;
  constructor(root: string) {
    this.root = root;
  }

  /**
   * Sprawdza, czy magazyn pamięci jest dostępny, to jest czy katalog główny został określony.
   *
   * @returns Wartość prawdziwa, gdy magazyn jest dostępny; w przeciwnym razie wartość fałszywa.
   */
  enabled(): boolean {
    return this.root !== "";
  }

  /**
   * Rozwiązuje bezwzględną ścieżkę pliku pamięci dla odwołania, pilnując, aby pozostała w granicach
   * katalogu głównego.
   *
   * @param ref Odwołanie do pamięci zawierające magazyn oraz ścieżkę względną.
   * @returns Wynik pomyślny z bezwzględną ścieżką albo wynik błędny z przyczyną odrzucenia.
   */
  resolve(ref: AgentMemoryRef): Result<string, MemoryReject> {
    if (this.root === "") return err("disabled");
    if (!ALLOWED_STORES.includes(ref.store)) return err("invalid_store");
    const valid = validatePath(ref.path);
    if (!valid.ok) return valid;
    const full = normalize(join(this.root, valid.value));
    const base = normalize(this.root).replace(/\/*$/, "") + "/";
    if (full !== base.slice(0, -1) && !full.startsWith(base)) return err("invalid_path");
    return ok(full);
  }

  /**
   * Odczytuje zawartość pliku pamięci wskazanego odwołaniem.
   *
   * @param ref Odwołanie do pamięci podlegające odczytowi.
   * @returns Wynik pomyślny z zawartością pliku albo wynik błędny z przyczyną not_found lub io_error.
   * @remarks Metoda wykonuje odczyt z systemu plików.
   */
  async read(ref: AgentMemoryRef): Promise<Result<string, MemoryReject>> {
    const target = this.resolve(ref);
    if (!target.ok) return target;
    try {
      return ok(await readFile(target.value, "utf8"));
    } catch (error) {
      return err(isNotFound(error) ? "not_found" : "io_error");
    }
  }

  /**
   * Zapisuje zawartość do pliku pamięci wskazanego odwołaniem, tworząc brakujące katalogi nadrzędne.
   *
   * @param ref Odwołanie do pamięci wyznaczające plik docelowy.
   * @param content Zawartość do zapisania.
   * @returns Wynik pomyślny albo wynik błędny z przyczyną odrzucenia lub io_error.
   * @remarks Metoda tworzy katalogi nadrzędne i wykonuje atomowy zapis do systemu plików.
   */
  async write(ref: AgentMemoryRef, content: string): Promise<Result<void, MemoryReject>> {
    const target = this.resolve(ref);
    if (!target.ok) return target;
    try {
      await mkdir(dirname(target.value), { recursive: true });
      await writeFileAtomic(target.value, content);
      return ok(undefined);
    } catch {
      return err("io_error");
    }
  }
}

/**
 * Tworzy magazyn pamięci agenta zakorzeniony w podanym katalogu.
 *
 * @param root Katalog główny magazynu; wartość niezdefiniowana daje magazyn niedostępny.
 * @returns Nowy magazyn pamięci agenta.
 */
function createAgentMemory(root: string | undefined): AgentMemoryStore {
  return new AgentMemoryStore(root ?? "");
}

export { AgentMemoryStore, createAgentMemory, validatePath };
export type { MemoryReject };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
