// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/scopes.ts
// Responsibility:   moduł wyznacza zakresy serwerów programowych projektu oraz utrwala decyzje zatwierdzenia dla każdego katalogu projektu. Obejmuje listy serwerów włączonych i wyłączonych, automatyczne zatwierdzenie całego projektu oraz magazyn decyzji w pamięci albo w pliku. Serwer projektu bez zatwierdzenia nie jest kwalifikowany do załadowania, a brak decyzji oznacza stan oczekujący.
// Dependencies:     moduł korzysta z funkcji systemu plików modułu node:fs, z funkcji dirname modułu node:path, z funkcji homedir modułu node:os, z funkcji err, ok i writeFileAtomicSync oraz typu Result modułu shared, z typu EnvSource modułu config oraz z odczytu konfiguracji połączeń z programami.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolvePlatformPaths } from "@danaco-code-cli/config/platform.ts";
import { homedir } from "node:os";
import { DanacoError, err, ok, writeFileAtomicSync } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { readProgramsMcp } from "./mcp-keys.ts";

/** Typ dotyczy: stan zatwierdzenia serwera projektu: zatwierdzony, odrzucony, oczekujący albo wyłączony. */
type ApprovalState = "approved" | "rejected" | "pending" | "disabled";

/** Typ dotyczy: ustawienia zakresów projektu: listy serwerów włączonych i wyłączonych oraz przełącznik zatwierdzenia całego projektu. */
interface ScopeSettings {
  enabledJsonServers: string[];
  disabledJsonServers: string[];
  enableAllProject: boolean;
}

/** Typ dotyczy: migawka decyzji zatwierdzenia dla katalogu projektu: zbiór nazw zatwierdzonych oraz zbiór nazw odrzuconych. */
interface ApprovalSnapshot {
  approved: ReadonlySet<string>;
  rejected: ReadonlySet<string>;
}

/**
 * Typ dotyczy: magazyn decyzji zatwierdzenia serwerów projektu udostępniający odczyt migawki oraz operacje
 * zatwierdzenia, odrzucenia i wyzerowania decyzji dla wskazanego katalogu projektu.
 */
interface ApprovalStore {
  snapshot(projectDir: string): ApprovalSnapshot;
  approve(projectDir: string, name: string): Result<void, string>;
  reject(projectDir: string, name: string): Result<void, string>;
  resetProject(projectDir: string): Result<void, string>;
}

interface ProjectApprovals {
  approved: string[];
  rejected: string[];
}

type ApprovalData = Record<string, ProjectApprovals>;

/**
 * Odczytuje ustawienia zakresów serwerów projektu z konfiguracji połączeń z programami.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są ustawienia zakresów.
 * @returns Struktura ScopeSettings z listami włączeń i wyłączeń oraz przełącznikiem całego projektu.
 */
function readScopeSettings(env: EnvSource): ScopeSettings {
  const values = readProgramsMcp(env);
  return {
    enabledJsonServers: values.ENABLED_JSON_SERVERS,
    disabledJsonServers: values.DISABLED_JSON_SERVERS,
    enableAllProject: values.ENABLE_ALL_PROJECT,
  };
}

function entryFor(data: ApprovalData, dir: string): ProjectApprovals {
  const current = data[dir];
  return current ?? { approved: [], rejected: [] };
}

function without(list: string[], name: string): string[] {
  return list.filter((item) => item !== name);
}

function withUnique(list: string[], name: string): string[] {
  return list.includes(name) ? list : [...list, name];
}

class BaseApprovalStore implements ApprovalStore {
  readonly #data: ApprovalData;
  readonly #persist: (data: ApprovalData) => Result<void, string>;

  constructor(data: ApprovalData, persist: (data: ApprovalData) => Result<void, string>) {
    this.#data = data;
    this.#persist = persist;
  }

  snapshot(projectDir: string): ApprovalSnapshot {
    const entry = entryFor(this.#data, projectDir);
    return { approved: new Set(entry.approved), rejected: new Set(entry.rejected) };
  }

  approve(projectDir: string, name: string): Result<void, string> {
    const entry = entryFor(this.#data, projectDir);
    this.#data[projectDir] = { approved: withUnique(entry.approved, name), rejected: without(entry.rejected, name) };
    return this.#persist(this.#data);
  }

  reject(projectDir: string, name: string): Result<void, string> {
    const entry = entryFor(this.#data, projectDir);
    this.#data[projectDir] = { approved: without(entry.approved, name), rejected: withUnique(entry.rejected, name) };
    return this.#persist(this.#data);
  }

  resetProject(projectDir: string): Result<void, string> {
    delete this.#data[projectDir];
    return this.#persist(this.#data);
  }
}

/**
 * Tworzy magazyn decyzji zatwierdzenia przechowywany wyłącznie w pamięci, stosowany tam, gdzie trwałość
 * decyzji nie jest wymagana.
 *
 * @param initial Początkowy zestaw decyzji, kopiowany przy utworzeniu magazynu.
 * @returns Magazyn decyzji zatwierdzenia działający w pamięci.
 */
function memoryApprovalStore(initial: ApprovalData = {}): ApprovalStore {
  return new BaseApprovalStore(structuredClone(initial), () => ok(undefined));
}

function loadApprovalData(path: string): ApprovalData {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as ApprovalData) : {};
  } catch {
    return {};
  }
}

/**
 * Tworzy magazyn decyzji zatwierdzenia utrwalany w pliku JSON z prawami dostępu 0600; katalog
 * nadrzędny jest tworzony podczas zapisu, a wynik zapisu zgłasza ewentualny błąd operacji na pliku.
 *
 * @param path Ścieżka pliku, w którym utrwalane są decyzje zatwierdzenia.
 * @returns Magazyn decyzji zatwierdzenia utrwalany w pliku.
 */
function fileApprovalStore(path: string): ApprovalStore {
  const persist = (data: ApprovalData): Result<void, string> => {
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileAtomicSync(path, JSON.stringify(data, null, 2), { mode: 0o600 });
      return ok(undefined);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return err(`cannot write the approval store ${path}: ${reason}; set DANACO_CODE_CLI_PROGRAMS_APPROVALS_STORE to a writable file path`);
    }
  };
  return new BaseApprovalStore(loadApprovalData(path), persist);
}

/**
 * Rozwija przedrostek katalogu domowego w ścieżce: pojedynczy znak tyldy albo tylda z następującym
 * ukośnikiem jest zastępowana podanym katalogiem domowym, a pozostałe ścieżki są zwracane bez zmiany.
 *
 * @param path Ścieżka, w której rozwijany jest przedrostek katalogu domowego.
 * @param home Ścieżka katalogu domowego podstawiana w miejsce przedrostka.
 * @returns Ścieżka z rozwiniętym przedrostkiem katalogu domowego.
 */
function expandHome(path: string, home: string): string {
  return path === "~" || path.startsWith("~/") ? home + path.slice(1) : path;
}

/**
 * Funkcja wyznacza ścieżkę magazynu decyzji zatwierdzenia na podstawie konfiguracji, rozwijając przedrostek
 * katalogu domowego.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest ścieżka magazynu.
 * @param home Ścieżka katalogu domowego używana do rozwinięcia przedrostka; domyślnie katalog domowy konta.
 * @returns Bezwzględna ścieżka pliku magazynu decyzji zatwierdzenia.
 * @throws DanacoError o kodzie PROGRAMS_HOME_UNAVAILABLE, gdy ścieżka zaczyna się od tyldy, a katalog domowy jest niedostępny; komunikat wskazuje zmienną, w której podaje się ścieżkę bezwzględną.
 */
function approvalStorePath(env: EnvSource, home: string = homedir()): string {
  const configured = readProgramsMcp(env).APPROVALS_STORE;
  if (configured === "") return join(resolvePlatformPaths({ env, homeDir: home }).configHome, "mcp-approvals.json");
  if ((configured === "~" || configured.startsWith("~/")) && home === "")
    throw new DanacoError(
      "PROGRAMS_HOME_UNAVAILABLE",
      "The home directory is unavailable, so the approval store path cannot be expanded: set DANACO_CODE_CLI_PROGRAMS_APPROVALS_STORE to an absolute file path.",
    );
  return expandHome(configured, home);
}

/**
 * Otwiera plikowy magazyn decyzji zatwierdzenia dla ścieżki wyznaczonej z konfiguracji.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest ścieżka magazynu.
 * @param home Ścieżka katalogu domowego używana do rozwinięcia przedrostka; domyślnie katalog domowy konta.
 * @returns Plikowy magazyn decyzji zatwierdzenia.
 */
function openApprovalStore(env: EnvSource, home: string = homedir()): ApprovalStore {
  return fileApprovalStore(approvalStorePath(env, home));
}

/**
 * Wyznacza stan zatwierdzenia serwera projektu. Pierwszeństwo ma wyłączenie, następnie jawne
 * odrzucenie, następnie źródła zatwierdzające (zatwierdzenie całego projektu, lista włączeń albo
 * magazyn decyzji); brak jakiejkolwiek decyzji daje stan oczekujący.
 *
 * @param name Nazwa serwera projektu, dla którego wyznaczany jest stan zatwierdzenia.
 * @param settings Ustawienia zakresów projektu uwzględniane przy wyznaczaniu stanu.
 * @param approvals Migawka decyzji zatwierdzenia dla katalogu projektu.
 * @returns Stan zatwierdzenia serwera projektu.
 */
function projectApproval(name: string, settings: ScopeSettings, approvals: ApprovalSnapshot): ApprovalState {
  if (settings.disabledJsonServers.includes(name)) return "disabled";
  if (approvals.rejected.has(name)) return "rejected";
  if (settings.enableAllProject || settings.enabledJsonServers.includes(name) || approvals.approved.has(name))
    return "approved";
  return "pending";
}

export {
  approvalStorePath,
  expandHome,
  fileApprovalStore,
  memoryApprovalStore,
  openApprovalStore,
  projectApproval,
  readScopeSettings,
};
export type { ApprovalSnapshot, ApprovalState, ApprovalStore, ScopeSettings };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
