// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { defineGroup } from "../config/index.ts";
const PROGRAMS = defineGroup("PROGRAMS", {
  CONFIG: { kind: "optional" },
  CONNECT_TIMEOUT_MS: { kind: "number", fallback: 30000 },
  CALL_TIMEOUT_MS: { kind: "number", fallback: 0 },
  PROTOCOL_VERSION: { kind: "string", fallback: "2025-06-18" },
  CLIENT_NAME: { kind: "string", fallback: "danaco-code" },
  CLIENT_VERSION: { kind: "string", fallback: "1.1.0" },
});
export { PROGRAMS };
