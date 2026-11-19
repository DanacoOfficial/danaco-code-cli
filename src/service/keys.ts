// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Progi trybu usługi w grupie zmiennych DANACO_SERVICE.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

// Puls keep_alive o wartości zero oznacza brak pulsu.
const SERVICE = defineGroup("SERVICE", {
  PROTOCOL_VERSION: { kind: "string", fallback: "1" },
  MAX_LINE_CHARS: { kind: "number", fallback: 268435456 },
  READ_BURST_LINES: { kind: "number", fallback: 64 },
  READ_BURST_CHARS: { kind: "number", fallback: 1048576 },
  FATAL_FLUSH_MS: { kind: "number", fallback: 2000 },
  KEEP_ALIVE_MS: { kind: "number", fallback: 0 },
  ERROR_SNIPPET_CHARS: { kind: "number", fallback: 512 },
  ERROR_FIELD_CHARS: { kind: "number", fallback: 200 },
  ERROR_TYPE_CHARS: { kind: "number", fallback: 40 },
  HOOK_CALLBACK_TIMEOUT_MS: { kind: "number", fallback: 60000 },
  AGENT_RUN_LIMIT: { kind: "number", fallback: 200 },
  CHAT_GATE_CHECK_MS: { kind: "number", fallback: 250 },
});

function readServiceConfig(env?: EnvSource) {
  return readGroup(SERVICE, env);
}

/** Wartości grupy trybu usługi. */
type ServiceConfig = ReturnType<typeof readServiceConfig>;

export { SERVICE, readServiceConfig };
export type { ServiceConfig };
