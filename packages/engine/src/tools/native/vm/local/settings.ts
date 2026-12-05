// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/settings.ts
// Responsibility:   Moduł settings.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/settings — konfiguracja rdzenia puli lokalnej.
 *
 * Odpowiedzialność: moduł definiuje grupy ustawień katalogu programów oraz rdzenia puli lokalnej, odczytuje
 * je ze źródła środowiska, rozwiązuje konfigurację oraz sygnał przerwania kontekstu, wyznacza katalog stanu
 * o prawach ograniczonych do konta, wyprowadza limity archiwów oraz wypełnia wzorce ustawień wartościami
 * i dzieli je na argumenty.
 *
 * Zależności: moduł korzysta z operacji systemu plików, katalogu domowego i ścieżek, z typu źródła środowiska,
 * z gałęzi konfiguracji oraz z typu kontekstu puli lokalnej.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { chmodSync, mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { programsRoot } from "@danaco-code-cli/config/programs-root.ts";
import type { EnvSource } from "../../core/index.ts";
import { LOCAL_PREFIX, readBranch } from "../branches.ts";
import type { Branch } from "../branches.ts";
import type { LocalContext } from "./stack.ts";

/**
 * Stała dotyczy: ustawienia dostępu do katalogu programów puli lokalnej odczytywane z gałęzi `DANACO_VM_LOCAL_<NAZWA>`.
 * Każde pole deklaruje wartość domyślną stosowaną przy braku odpowiedniej zmiennej środowiskowej.
 */
const CATALOG = {
  CATALOG_DIR: "",
  CATALOG_HOST: "",
  CATALOG_CACHE_DIR: "",
  CATALOG_SYNC_PROGRAM: "rsync",
  CATALOG_SYNC_SHELL: "ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=30",
  CATALOG_SYNC_INTERVAL_S: 600,
  CATALOG_SYNC_TIMEOUT_S: 300,
} as const;

/**
 * Ustawienia rdzenia puli lokalnej odczytywane z gałęzi `DANACO_VM_LOCAL_<NAZWA>`, obejmujące środowisko
 * kontenerów, udział zasobów hosta, katalog stanu, nazwy i etykiety, adresy oraz parametry połączenia SSH;
 * każde pole deklaruje wartość domyślną stosowaną przy braku odpowiedniej zmiennej środowiskowej.
 */
const LOCAL = {
  RUNTIME: "auto",
  RUNTIME_ORDER: "docker podman",
  RUNTIME_PROBE_TIMEOUT_S: 15,
  RUNTIME_PROBE_TTL_S: 300,
  DOCKER_HOST_ID: "{uid}:{gid}",
  PODMAN_HOST_ID: "0:0",
  DOCKER_KVM_ARGS: "--group-add {kvm_gid}",
  PODMAN_KVM_ARGS: "--group-add keep-groups",
  KVM_DEVICE: "/dev/kvm",
  STORAGE_DIR: "",
  CPU_SHARE_PCT: 75,
  MEMORY_SHARE_PCT: 50,
  SLOTS: 2,
  CONTAINER_PREFIX: "danaco-vm",
  LABEL_PREFIX: "pl.danaco.vm",
  NAME_MAX_CHARS: 40,
  BIND_ADDRESS: "127.0.0.1",
  COMMAND_TIMEOUT_S: 60,
  PULL_TIMEOUT_S: 1800,
  READY_INTERVAL_S: 2,
  HELPER_MOUNT: "/cel",
  PURGE_COMMAND: "find {mount} -mindepth 1 -delete",
  CHOWN_COMMAND: "chown -R {id} {mount}",
  ERROR_CODE: 1,
  ERROR_TAIL_CHARS: 300,
  SSH_PROGRAM: "ssh",
  SSH_KEYGEN_PROGRAM: "ssh-keygen",
  SCP_PROGRAM: "scp",
  SSH_KEY_FILE: "ssh/id_ed25519",
  SSH_KEY_COMMENT: "danaco-code@{host}",
  SSH_CONNECT_TIMEOUT_S: 10,
  SSH_ALIVE_INTERVAL_S: 30,
  SSH_PROBE_TIMEOUT_S: 15,
  UPLOAD_MAX_MB: 2048,
  RESULTS_MAX_MB: 2048,
  ARCHIVE_MAX_FILES: 20000,
  DOWNLOAD_MAX_PATHS: 50,
} as const;

/** Typ dotyczy: komplet ustawień dostępu do katalogu programów po odczytaniu wartości z gałęzi konfiguracji. */
type CatalogSettings = Branch<typeof CATALOG>;
/** Typ dotyczy: komplet ustawień rdzenia puli lokalnej po odczytaniu wartości z gałęzi konfiguracji. */
type LocalSettings = Branch<typeof LOCAL>;

const MEGABYTE = 1024 * 1024;
const STATE_MODE = 0o700;

/**
 * Odczytuje komplet ustawień dostępu do katalogu programów ze wskazanego źródła środowiska.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Komplet ustawień dostępu do katalogu programów. Katalog domyślny to podkatalog `catalog` korzenia katalogu programów (`DANACO_CODE_CLI_PROGRAMS_ROOT`), a host katalogu pochodzi z `DANACO_CODE_CLI_CATALOG_HOST`; bez hosta kopia zdalna nie jest odświeżana.
 */
function readCatalogSettings(env: EnvSource): CatalogSettings {
  const settings = readBranch(env, LOCAL_PREFIX, CATALOG);
  const host = settings.CATALOG_HOST || (env["DANACO_CODE_CLI_CATALOG_HOST"] ?? "").trim();
  return { ...settings, CATALOG_DIR: settings.CATALOG_DIR || (programsRoot(env) === "" ? "" : join(programsRoot(env), "catalog")), CATALOG_HOST: host };
}

/**
 * Odczytuje komplet ustawień rdzenia puli lokalnej ze wskazanego źródła środowiska.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Komplet ustawień rdzenia puli lokalnej.
 */
function readLocalSettings(env: EnvSource): LocalSettings {
  return readBranch(env, LOCAL_PREFIX, LOCAL);
}

/**
 * Rozwiązuje ustawienia rdzenia puli lokalnej dla kontekstu stosu; kontekst bez własnych ustawień odczytuje
 * gałąź ze środowiska wywołania.
 *
 * @param local Kontekst puli lokalnej albo jego część z polami wywołania i ustawień.
 * @returns Komplet ustawień rdzenia puli lokalnej.
 */
function settingsOf(local: Pick<LocalContext, "call" | "settings">): LocalSettings {
  return local.settings ?? readLocalSettings(local.call.context.env);
}

/**
 * Rozwiązuje sygnał przerwania operacji stosu dla kontekstu; kontekst bez własnego sygnału korzysta z sygnału
 * zadania.
 *
 * @param local Kontekst puli lokalnej albo jego część z polami wywołania i sygnału.
 * @returns Sygnał przerwania operacji.
 */
function signalOf(local: Pick<LocalContext, "call" | "signal">): AbortSignal {
  return local.signal ?? local.call.context.signal;
}

/**
 * Wyznacza katalog stanu puli lokalnej: wartość ustawienia katalogu stanu, a przy jej braku katalog danych
 * użytkownika rozwiązywany w czasie uruchomienia na podstawie zmiennych środowiskowych.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące katalog stanu.
 * @returns Ścieżka katalogu stanu puli lokalnej.
 */
function storageRoot(env: EnvSource, settings: LocalSettings): string {
  if (settings.STORAGE_DIR !== "") return settings.STORAGE_DIR;
  const data = (env["XDG_DATA_HOME"] ?? "").trim() || join((env["HOME"] ?? "").trim() || homedir(), ".local", "share");
  return join(data, "danaco-code", "vm");
}

/**
 * Tworzy katalog o prawach ograniczonych do konta i grupy pliku oraz zawęża prawa istniejącego katalogu tego
 * konta, gdy są szersze niż wymagane.
 *
 * @param path Ścieżka katalogu.
 * @returns Ścieżka utworzonego katalogu.
 * Efekty uboczne: tworzy katalog oraz może zmienić prawa istniejącego katalogu.
 */
function privateDirectory(path: string): string {
  mkdirSync(path, { recursive: true, mode: STATE_MODE });
  const stat = statSync(path);
  if ((stat.mode & 0o077) !== 0 && stat.uid === process.getuid?.()) chmodSync(path, STATE_MODE);
  return path;
}

/**
 * Wyprowadza limity archiwum przesyłu puli lokalnej dla wskazanego rodzaju przesyłu.
 *
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące limity rozmiaru i liczby plików.
 * @param kind Rodzaj przesyłu: przesłanie danych albo pobranie wyników.
 * @returns Struktura z maksymalnym rozmiarem w bajtach oraz maksymalną liczbą plików.
 */
function transferLimits(settings: LocalSettings, kind: "upload" | "results"): { maxBytes: number; maxFiles: number } {
  return { maxBytes: (kind === "upload" ? settings.UPLOAD_MAX_MB : settings.RESULTS_MAX_MB) * MEGABYTE, maxFiles: settings.ARCHIVE_MAX_FILES };
}

/**
 * Wypełnia wzorzec ustawienia, zastępując pola w postaci `{nazwa}` odpowiadającymi wartościami; pole bez
 * odpowiednika pozostaje bez zmian.
 *
 * @param template Wzorzec ustawienia z polami w nawiasach klamrowych.
 * @param values Odwzorowanie nazw pól na wartości.
 * @returns Wzorzec z polami zastąpionymi wartościami.
 */
function filled(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{([a-z_]+)\}/g, (whole, name: string) => (values[name] === undefined ? whole : String(values[name])));
}

/**
 * Wyprowadza listę argumentów z ustawienia, wypełniając jego pola wartościami i dzieląc wynik na słowa według
 * białych znaków.
 *
 * @param template Wzorzec ustawienia.
 * @param values Odwzorowanie nazw pól na wartości; domyślnie brak.
 * @returns Lista argumentów wyprowadzona z ustawienia.
 */
function argumentsOf(template: string, values: Readonly<Record<string, string | number>> = {}): string[] {
  return filled(template, values)
    .split(/\s+/)
    .filter((word) => word !== "");
}

export { CATALOG, LOCAL, MEGABYTE, STATE_MODE, readCatalogSettings, readLocalSettings, settingsOf, signalOf, storageRoot, privateDirectory, transferLimits, filled, argumentsOf };
export type { CatalogSettings, LocalSettings };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
