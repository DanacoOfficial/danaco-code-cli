// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { defineGroup } from "../config/index.ts";

const HOOK = defineGroup("HOOK", {
  BUDGET_MS_DEFAULT: { kind: "number", fallback: 2000 },
  HARD_KILL_ON_BUDGET: { kind: "boolean", fallback: true },
  SITES_ENABLED: { kind: "list", fallback: [] },
  MESSAGES: { kind: "optional" },
});

export { HOOK };
