// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zmienne `DANACO_SESSION_*`: rodzaj sesji (interaktywna albo w tle) i identyfikatory zdalne.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

const SESSION = defineGroup("SESSION", {
  KIND: { kind: "string", fallback: "interactive" },
  BACKGROUND_KIND: { kind: "string", fallback: "bg" },
  CONTAINER_ID: { kind: "optional" },
  REMOTE_SESSION_ID: { kind: "optional" },
});

interface SessionAppContext {
  readonly background: boolean;
  readonly remoteContainerId?: string;
  readonly remoteSessionId?: string;
}

// Rodzaj sesji jest porównywany po obcięciu białych znaków, zgodnie z pierwowzorem.
function resolveSessionAppContext(env: EnvSource): SessionAppContext {
  const values = readGroup(SESSION, env);
  return {
    background: values.KIND.trim() === values.BACKGROUND_KIND,
    ...(values.CONTAINER_ID !== undefined && { remoteContainerId: values.CONTAINER_ID }),
    ...(values.REMOTE_SESSION_ID !== undefined && { remoteSessionId: values.REMOTE_SESSION_ID }),
  };
}

function sessionWorkingDirectory(env: EnvSource, processCwd: string | null): string | null {
  if (processCwd === null) return null;
  return resolveSessionAppContext(env).background ? null : processCwd;
}

export { SESSION, resolveSessionAppContext, sessionWorkingDirectory };
export type { SessionAppContext };
