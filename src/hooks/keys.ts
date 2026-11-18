// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kluczy konfiguracji hooków. Odpowiada za grupę HOOK (domyślny budżet, twardy limit
// czasu, włączone site'y) czytaną z konfiguracji silnika zgodnie z układem nazw DANACO_HOOK_*.

// --- Grupa zmiennych HOOK ---
import { defineGroup } from "../config/index.ts";

const HOOK = defineGroup("HOOK", {
  BUDGET_MS_DEFAULT: { kind: "number", fallback: 2000 },
  HARD_KILL_ON_BUDGET: { kind: "boolean", fallback: false },
  SITES_ENABLED: { kind: "list", fallback: [] },
});

export { HOOK };
