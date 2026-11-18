// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł środowiska sesji.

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

// Jak w pierwowzorze: tło rozpoznaje rodzaj sesji po obcięciu białych znaków.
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
