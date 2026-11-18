// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
export type EnvSource = Record<string, string | undefined>;

export function envString(env: EnvSource, name: string, fallback: string): string {
  const value = env[name];
  return value === undefined || value === "" ? fallback : value;
}

export function envNumber(env: EnvSource, name: string, fallback: number): number {
  const value = env[name];
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function envBoolean(env: EnvSource, name: string, fallback: boolean): boolean {
  const value = env[name];
  if (value === undefined || value === "") return fallback;
  const normalized = value.toLowerCase().trim();
  if (normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on") return true;
  if (normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off") return false;
  return fallback;
}

export function envList(env: EnvSource, name: string, fallback: string[]): string[] {
  const value = env[name];
  if (value === undefined || value === "") return fallback;
  return value.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
}

export function envOptional(env: EnvSource, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === "" ? undefined : value;
}
