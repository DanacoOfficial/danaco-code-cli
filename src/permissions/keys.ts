// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kluczy konfiguracji sektora uprawnień. Odpowiada za grupę PERMISSION czytaną z
// konfiguracji silnika zgodnie z nazwami DANACO_CODE_CLI_PERMISSION / DANACO_PERMISSION_*.

// --- Grupa zmiennych PERMISSION ---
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
