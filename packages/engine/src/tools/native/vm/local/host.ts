// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/host.ts
// Responsibility:   Moduł host.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/host — pomiar zasobów hosta oraz przydział zasobów maszyny.
 *
 * Odpowiedzialność: moduł mierzy zasoby hosta, w tym liczbę wątków procesora, rozmiar pamięci, wolne miejsce
 * katalogu stanu, dostępność akceleracji sprzętowej oraz obecność wymaganych programów, ocenia zdolność hosta
 * do obsługi stosu, przydziela zasoby maszyny w granicach stosu oraz składa opis hosta.
 *
 * Zależności: moduł korzysta z operacji systemu plików, informacji o systemie i ścieżkach, z typu źródła
 * środowiska, z wyszukiwania programów, ze stałych i typu konfiguracji lokalnej oraz z typów zasobów hosta
 * i wymagań stosu.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { accessSync, constants, existsSync, statfsSync } from "node:fs";
import { availableParallelism, hostname, totalmem } from "node:os";
import { dirname } from "node:path";
import type { EnvSource } from "../../core/index.ts";
import { readAccelerationSettings, selectAcceleration } from "./acceleration.ts";
import { findProgram } from "./runtime.ts";
import { MEGABYTE } from "./settings.ts";
import type { LocalSettings } from "./settings.ts";
import type { HostResources, StackRequirements } from "./stack.ts";

const GIGABYTE = 1024 * MEGABYTE;

/**
 * Wynik pomiaru hosta. Pole `host` niesie zmierzone zasoby, pole `missing` listę brakujących programów, a pole
 * `kvmProblem` opis przyczyny niedostępności akceleracji sprzętowej albo ciąg pusty.
 */
interface HostMeasure {
  host: HostResources;
  missing: string[];
  kvmProblem: string;
}

/** Granice przydziału zasobów maszyny: dolne i górne ograniczenia liczby rdzeni oraz rozmiaru pamięci stosu. */
interface ResourceBounds {
  minCpus: number;
  maxCpus: number;
  minMemoryMb: number;
  maxMemoryMb: number;
}

/** Przydział zasobów maszyny: liczba rdzeni oraz rozmiar pamięci w megabajtach. */
interface Allocation {
  cpus: number;
  memoryMb: number;
}

/**
 * Wyznacza najbliższy istniejący katalog nadrzędny wskazanej ścieżki.
 *
 * @param path Ścieżka początkowa.
 * @returns Najbliższy istniejący katalog nadrzędny albo sama ścieżka, gdy istnieje.
 */
function existingAncestor(path: string): string {
  let current = path;
  while (!existsSync(current) && dirname(current) !== current) current = dirname(current);
  return current;
}

/**
 * Mierzy wolne i całkowite miejsce systemu plików dla wskazanej ścieżki, z dokładnością do jednego miejsca
 * po przecinku w gigabajtach.
 *
 * @param path Ścieżka, której system plików jest mierzony.
 * @returns Struktura z wolnym i całkowitym miejscem w gigabajtach; wartości zerowe przy błędzie pomiaru.
 */
function diskSpace(path: string): { freeGb: number; totalGb: number } {
  const tenths = (bytes: number): number => Math.floor((bytes * 10) / GIGABYTE) / 10;
  try {
    const stats = statfsSync(existingAncestor(path));
    return { freeGb: tenths(stats.bavail * stats.bsize), totalGb: tenths(stats.blocks * stats.bsize) };
  } catch {
    return { freeGb: 0, totalGb: 0 };
  }
}

/**
 * Rozpoznaje przyczynę niedostępności urządzenia akceleracji sprzętowej; ciąg pusty oznacza jego dostępność.
 * Środowisko kontenerów z demonem administratora otwiera urządzenie samodzielnie, dlatego wystarcza jego
 * istnienie; środowisko bez uprawnień administratora wymaga prawa odczytu i zapisu dla konta bieżącego.
 *
 * @param device Ścieżka urządzenia akceleracji sprzętowej.
 * @param accountAccess Wartość prawda wymaga prawa odczytu i zapisu; wartość fałsz wymaga jedynie istnienia urządzenia.
 * @returns Opis przyczyny niedostępności albo ciąg pusty, gdy urządzenie jest dostępne.
 */
function kvmProblem(device: string, accountAccess = true): string {
  try {
    if (accountAccess) accessSync(device, constants.R_OK | constants.W_OK);
    else accessSync(device, constants.F_OK);
    return "";
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "";
    return code === "ENOENT" ? "brak urządzenia " + device : "brak dostępu do " + device + " (odczyt i zapis" + (code === "" ? "" : ", " + code) + ")";
  }
}

/**
 * Mierzy zasoby hosta: liczbę wątków procesora, rozmiar pamięci, wolne miejsce katalogu stanu, dostępność
 * akceleracji sprzętowej oraz obecność wymaganych programów na ścieżce wyszukiwania wywołania.
 *
 * @param env źródło zmiennych środowiskowych.
 * @param settings Ustawienia rdzenia puli lokalnej.
 * @param stateDir Katalog stanu, którego wolne miejsce jest mierzone.
 * @param programs Lista nazw wymaganych programów.
 * @param kvmAccount Wartość prawda wymaga prawa odczytu i zapisu urządzenia akceleracji; domyślnie prawda.
 * @param platform Nazwa systemu hosta; domyślnie system bieżącego procesu.
 * @returns Wynik pomiaru hosta wraz z listą brakujących programów, wybraną akceleracją i przyczyną niedostępności
 *   urządzenia akceleracji.
 */
function measureHost(env: EnvSource, settings: LocalSettings, stateDir: string, programs: readonly string[], kvmAccount = true, platform: string = process.platform): HostMeasure {
  const problem = platform === "linux" ? kvmProblem(settings.KVM_DEVICE, kvmAccount) : "";
  const acceleration = selectAcceleration({ platform, mode: readAccelerationSettings(env).ACCEL, deviceProblem: problem, containerized: true });
  const found: Record<string, string> = {};
  const missing: string[] = [];
  for (const name of programs) {
    const path = findProgram(env, name);
    if (path === null) missing.push(name);
    else found[name] = path;
  }
  const host: HostResources = { cpus: availableParallelism(), memoryMb: Math.floor(totalmem() / MEGABYTE), diskFreeGb: diskSpace(stateDir).freeGb, acceleration, programs: found };
  return { host, missing, kvmProblem: problem };
}

/**
 * Wyprowadza ostrzeżenie o braku akceleracji sprzętowej wymaganej przez stos; brak akceleracji nie wyklucza hosta,
 * lecz oznacza emulację programową.
 *
 * @param requirements Wymagania stosu wobec hosta.
 * @param measure Wynik pomiaru hosta.
 * @returns Treść ostrzeżenia albo ciąg pusty, gdy ostrzeżenie nie jest potrzebne.
 */
function accelerationWarning(requirements: StackRequirements, measure: HostMeasure): string {
  return requirements.accelerated && !measure.host.acceleration.hardware ? measure.host.acceleration.warning : "";
}

/**
 * Wyprowadza listę przyczyn, dla których host nie obsłuży stosu; pusta lista oznacza zdolność hosta. Brak
 * akceleracji sprzętowej nie jest przyczyną niezdolności.
 *
 * @param requirements Wymagania stosu wobec hosta.
 * @param measure Wynik pomiaru hosta.
 * @param stateDir Katalog stanu uwzględniany w opisie przyczyny braku miejsca.
 * @returns Lista przyczyn niezdolności hosta; pusta, gdy host spełnia wymagania.
 */
function requirementReasons(requirements: StackRequirements, measure: HostMeasure, stateDir: string): string[] {
  const { host } = measure;
  const reasons: string[] = [];
  if (host.cpus < requirements.cpus) reasons.push("za mało wątków procesora: host " + host.cpus + ", wymagane " + requirements.cpus);
  if (host.memoryMb < requirements.memoryMb) reasons.push("za mało pamięci: host " + host.memoryMb + " MB, wymagane " + requirements.memoryMb + " MB");
  if (host.diskFreeGb < requirements.diskGb) reasons.push("za mało wolnego miejsca w " + stateDir + ": " + host.diskFreeGb + " GB, wymagane " + requirements.diskGb + " GB");
  if (measure.missing.length > 0) reasons.push("brak programów hosta na PATH: " + measure.missing.join(", "));
  return reasons;
}

/**
 * Przydziela zasoby maszyny jako udział zasobów hosta określony konfiguracją, ograniczony granicami stosu.
 *
 * @param host Zmierzone zasoby hosta.
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące udziały procesora i pamięci.
 * @param bounds Granice przydziału zasobów maszyny.
 * @returns Przydział zasobów maszyny.
 */
function allocate(host: HostResources, settings: LocalSettings, bounds: ResourceBounds): Allocation {
  const share = (total: number, percent: number, low: number, high: number): number => Math.max(low, Math.min(high, Math.floor((total * percent) / 100)));
  return { cpus: share(host.cpus, settings.CPU_SHARE_PCT, bounds.minCpus, bounds.maxCpus), memoryMb: share(host.memoryMb, settings.MEMORY_SHARE_PCT, bounds.minMemoryMb, bounds.maxMemoryMb) };
}

/**
 * Składa opis hosta oraz środowiska uruchomieniowego na potrzeby prezentacji stanu puli.
 *
 * @param host Zmierzone zasoby hosta.
 * @param runtime Nazwa środowiska uruchomieniowego kontenerów.
 * @param stateDir Katalog stanu puli.
 * @returns Odwzorowanie nazw pól opisu na ich wartości tekstowe.
 */
function hostDetails(host: HostResources, runtime: string, stateDir: string): Record<string, string> {
  return { host: hostname(), runtime, cpus: String(host.cpus), memory_mb: String(host.memoryMb), disk_free_gb: String(host.diskFreeGb), state_dir: stateDir, acceleration: host.acceleration.kind };
}

export { GIGABYTE, existingAncestor, diskSpace, kvmProblem, measureHost, accelerationWarning, requirementReasons, allocate, hostDetails };
export type { HostMeasure, ResourceBounds, Allocation };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
