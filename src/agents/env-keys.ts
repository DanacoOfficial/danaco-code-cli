// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł odczytu pojedynczej zmiennej dwuczłonowej. Odpowiada za odczyt wartości spod pełnej nazwy
// DANACO_CODE_CLI_<GRUPA>_<NAZWA> i skróconej DANACO_<GRUPA>_<NAZWA>, z wartością domyślną.

import type { EnvSource } from "../config/index.ts";

/**
 * Odczytuje zmienną dwuczłonową: pełną nazwę, potem skróconą, w braku wartość domyślną.
 */
function readKeyPair(env: EnvSource, group: string, name: string, fallback: string): string {
  const full = env["DANACO_CODE_CLI_" + group + "_" + name];
  if (full !== undefined && full !== "") return full;
  const short = env["DANACO_" + group + "_" + name];
  if (short !== undefined && short !== "") return short;
  return fallback;
}

export { readKeyPair };
