// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Tolerancyjny odczyt zmiennej środowiska: pusta wartość to brak, a błędna jest zastępowana
// domyślną.

type EnvSource = Record<string, string | undefined>;

function raw(env: EnvSource, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === "" ? undefined : value;
}

function envString(env: EnvSource, name: string, fallback: string): string {
  return raw(env, name) ?? fallback;
}

function envNumber(env: EnvSource, name: string, fallback: number): number {
  const value = raw(env, name);
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Przełącznik rozpoznaje `1`, `true`, `yes`, `on` oraz `0`, `false`, `no`, `off` w dowolnej
 * wielkości liter.
 */
function envBoolean(env: EnvSource, name: string, fallback: boolean): boolean {
  const value = raw(env, name)?.toLowerCase().trim();
  if (value === undefined) return fallback;
  if (value === "1" || value === "true" || value === "yes" || value === "on") return true;
  if (value === "0" || value === "false" || value === "no" || value === "off") return false;
  return fallback;
}

function envList(env: EnvSource, name: string, fallback: string[]): string[] {
  const value = raw(env, name);
  if (value === undefined) return fallback;
  return value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function envOptional(env: EnvSource, name: string): string | undefined {
  return raw(env, name);
}

export { envString, envNumber, envBoolean, envList, envOptional };
export type { EnvSource };
