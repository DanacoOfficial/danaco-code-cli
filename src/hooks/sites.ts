// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł nazwanych punktów rozszerzeń. Odpowiada za katalog site'ów, w których handlery
// rdzenia i wtyczek przekształcają dane silnika, na przykład opis narzędzia albo złożenie promptu.

// --- Punkty rozszerzeń rdzenia ---
type HookSite = string;

const CORE_SITES: readonly string[] = [
  "tool.describe",
  "prompt.compose",
  "prompt.context",
  "turn.start",
  "turn.complete",
  "attribution.text",
  "command.describe",
  "config.describe",
  "session.receive",
];

function isCoreSite(value: string): boolean {
  return CORE_SITES.includes(value);
}

export { CORE_SITES, isCoreSite };
export type { HookSite };
