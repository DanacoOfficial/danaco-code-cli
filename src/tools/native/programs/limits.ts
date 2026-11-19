// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ProgramsSettings } from "./settings.ts";
import { quote } from "./text.ts";

/** Limity zasobów jednego uruchomienia po zastosowaniu limitów Operatora; 0 oznacza brak limitu. */
interface RunLimits {
  memMb: number;
  cpuS: number;
  nice: number;
  /** Parametry obniżone do limitu Operatora. */
  clamped: string[];
}

interface LimitInput {
  max_mem_mb?: number;
  max_cpu_s?: number;
  nice?: number;
}

function capped(requested: number, limit: number, name: string, clamped: string[]): number {
  if (limit === 0) return requested;
  if (requested === 0) return limit;
  if (requested > limit) clamped.push(name);
  return Math.min(requested, limit);
}

/** Wartość 0 albo brak parametru oznacza limit Operatora; wartość ponad limit Operatora jest obniżana i zgłaszana. */
function runLimits(input: LimitInput, settings: ProgramsSettings): RunLimits {
  const clamped: string[] = [];
  return {
    memMb: capped(input.max_mem_mb ?? 0, settings.maxMemMb, "max_mem_mb", clamped),
    cpuS: capped(input.max_cpu_s ?? 0, settings.maxCpuS, "max_cpu_s", clamped),
    nice: Math.min(19, Math.max(input.nice ?? 0, settings.nice)),
    clamped,
  };
}

/** Fragment skryptu ustawiający limity powłoki przed poleceniem; pusty bez limitów. */
function limitPrelude(limits: RunLimits): string {
  const parts: string[] = [];
  if (limits.memMb > 0) parts.push("ulimit -v " + String(limits.memMb * 1024));
  if (limits.cpuS > 0) parts.push("ulimit -t " + String(limits.cpuS));
  return parts.map((part) => part + " && ").join("");
}

/** Wywołanie polecenia w osobnej powłoce z obniżonym priorytetem, gdy jest ustawiony. */
function commandWords(limits: RunLimits, command: string): string {
  return (limits.nice > 0 ? "nice -n " + String(limits.nice) + " " : "") + "bash -c " + quote(command);
}

export { runLimits, limitPrelude, commandWords };
export type { RunLimits, LimitInput };
