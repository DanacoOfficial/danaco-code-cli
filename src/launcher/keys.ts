// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Progi launchera administrator zmienia bez nowego wydania, więc są zmiennymi grupy.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

const LAUNCHER = defineGroup("LAUNCHER", {
  SESSION_MAX_HOURS_DEFAULT: { kind: "number", fallback: 168 },
  DEFAULT_LANG: { kind: "string", fallback: "pl_PL.UTF-8" },
  DEFAULT_TERM: { kind: "string", fallback: "xterm-256color" },
  SCHEMA_ERRORS_SHOWN: { kind: "number", fallback: 12 },
  CONFIG_ROOT: { kind: "optional" },
});

function readLauncherConfig(env?: EnvSource) {
  return readGroup(LAUNCHER, env);
}

type LauncherConfig = ReturnType<typeof readLauncherConfig>;

export { LAUNCHER, readLauncherConfig };
export type { LauncherConfig };
