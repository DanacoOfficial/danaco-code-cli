// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { accessSync, constants, existsSync, statfsSync } from "node:fs";
import { availableParallelism, hostname, totalmem } from "node:os";
import { dirname } from "node:path";
import type { EnvSource } from "../../core/index.ts";
import { findProgram } from "./runtime.ts";
import { MEGABYTE } from "./settings.ts";
import type { LocalSettings } from "./settings.ts";
import type { HostResources, StackRequirements } from "./stack.ts";

const GIGABYTE = 1024 * MEGABYTE;

interface HostMeasure {
  host: HostResources;
  missing: string[];
  kvmProblem: string;
}

/** Sufity i minima stosu dla przydziału zasobów maszyny. */
interface ResourceBounds {
  minCpus: number;
  maxCpus: number;
  minMemoryMb: number;
  maxMemoryMb: number;
}

interface Allocation {
  cpus: number;
  memoryMb: number;
}

function existingAncestor(path: string): string {
  let current = path;
  while (!existsSync(current) && dirname(current) !== current) current = dirname(current);
  return current;
}

/** Wolne i całkowite miejsce systemu plików ścieżki w GB z jednym miejscem po przecinku. */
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
 * Problem urządzenia KVM; pusty, gdy go nie ma. Docker z demonem administratora otwiera urządzenie sam (`--device`,
 * `--group-add`), więc wtedy wystarcza istnienie urządzenia; Podman bez uprawnień administratora wymaga odczytu
 * i zapisu przez konto Code CLI.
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

/** Zasoby hosta Code CLI: wątki, pamięć, wolne miejsce katalogu stanu, KVM i programy z `PATH` wywołania. */
function measureHost(env: EnvSource, settings: LocalSettings, stateDir: string, programs: readonly string[], kvmAccount = true): HostMeasure {
  const problem = kvmProblem(settings.KVM_DEVICE, kvmAccount);
  const found: Record<string, string> = {};
  const missing: string[] = [];
  for (const name of programs) {
    const path = findProgram(env, name);
    if (path === null) missing.push(name);
    else found[name] = path;
  }
  const host: HostResources = { cpus: availableParallelism(), memoryMb: Math.floor(totalmem() / MEGABYTE), diskFreeGb: diskSpace(stateDir).freeGb, kvm: problem === "", programs: found };
  return { host, missing, kvmProblem: problem };
}

/** Powody, dla których host nie obsłuży stosu; pusta lista oznacza zdolność. */
function requirementReasons(requirements: StackRequirements, measure: HostMeasure, stateDir: string): string[] {
  const { host } = measure;
  const reasons: string[] = [];
  if (requirements.kvm && !host.kvm) reasons.push("wirtualizacja KVM niedostępna: " + measure.kvmProblem);
  if (host.cpus < requirements.cpus) reasons.push("za mało wątków procesora: host " + host.cpus + ", wymagane " + requirements.cpus);
  if (host.memoryMb < requirements.memoryMb) reasons.push("za mało pamięci: host " + host.memoryMb + " MB, wymagane " + requirements.memoryMb + " MB");
  if (host.diskFreeGb < requirements.diskGb) reasons.push("za mało wolnego miejsca w " + stateDir + ": " + host.diskFreeGb + " GB, wymagane " + requirements.diskGb + " GB");
  if (measure.missing.length > 0) reasons.push("brak programów hosta na PATH: " + measure.missing.join(", "));
  return reasons;
}

/** Przydział maszyny: udział `CPU_SHARE_PCT` i `MEMORY_SHARE_PCT` zasobów hosta w granicach stosu. */
function allocate(host: HostResources, settings: LocalSettings, bounds: ResourceBounds): Allocation {
  const share = (total: number, percent: number, low: number, high: number): number => Math.max(low, Math.min(high, Math.floor((total * percent) / 100)));
  return { cpus: share(host.cpus, settings.CPU_SHARE_PCT, bounds.minCpus, bounds.maxCpus), memoryMb: share(host.memoryMb, settings.MEMORY_SHARE_PCT, bounds.minMemoryMb, bounds.maxMemoryMb) };
}

function hostDetails(host: HostResources, runtime: string, stateDir: string): Record<string, string> {
  return { host: hostname(), runtime, cpus: String(host.cpus), memory_mb: String(host.memoryMb), disk_free_gb: String(host.diskFreeGb), state_dir: stateDir };
}

export { GIGABYTE, existingAncestor, diskSpace, kvmProblem, measureHost, requirementReasons, allocate, hostDetails };
export type { HostMeasure, ResourceBounds, Allocation };
