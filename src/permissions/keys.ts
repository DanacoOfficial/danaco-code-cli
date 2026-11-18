// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Grupa PERMISSION czytana z konfiguracji silnika pod nazwami DANACO_CODE_CLI_PERMISSION i
// DANACO_PERMISSION_*.

import { defineGroup } from "../config/index.ts";

/** Grupa zmiennych PERMISSION: tryb, ścieżka reguł, always-allow, klasyfikator i bypass. */
const PERMISSION = defineGroup("PERMISSION", {
  MODE_DEFAULT: { kind: "string", fallback: "default" },
  RULES_PATH: { kind: "optional" },
  ALWAYS_ALLOW: { kind: "list", fallback: [] },
  CLASSIFIER_ENABLED: { kind: "boolean", fallback: false },
  BYPASS_AVAILABLE: { kind: "boolean", fallback: false },
});

export { PERMISSION };
