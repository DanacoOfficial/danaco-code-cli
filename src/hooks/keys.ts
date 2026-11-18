// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kluczy konfiguracji hooków. Odpowiada za grupę HOOK (domyślny limit czasu, twardy limit
// i włączone punkty rozszerzeń) czytaną z konfiguracji zgodnie z nazwami DANACO_HOOK_*.

// --- Grupa zmiennych HOOK ---
import { defineGroup } from "../config/index.ts";

/** Grupa zmiennych HOOK: limit czasu, twardy limit, punkty rozszerzeń i plik treści komunikatów. */
const HOOK = defineGroup("HOOK", {
  BUDGET_MS_DEFAULT: { kind: "number", fallback: 2000 },
  HARD_KILL_ON_BUDGET: { kind: "boolean", fallback: false },
  SITES_ENABLED: { kind: "list", fallback: [] },
  MESSAGES: { kind: "optional" },
});

export { HOOK };
