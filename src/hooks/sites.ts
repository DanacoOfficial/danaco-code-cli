// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł nazwanych punktów rozszerzeń. Odpowiada za katalog punktów, w których handlery
// rdzenia i wtyczek przekształcają dane silnika, na przykład opis narzędzia albo złożenie promptu.

// --- Punkty rozszerzeń rdzenia ---
/** Nazwa punktu rozszerzenia; dowolny łańcuch, bo wtyczki mogą dodawać własne punkty. */
type HookSite = string;

/** Punkty rozszerzeń rdzenia, w których handlery mogą przekształcać dane silnika. */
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

/** Sprawdza, czy podana nazwa należy do punktów rozszerzeń rdzenia. */
function isCoreSite(value: string): boolean {
  return CORE_SITES.includes(value);
}

export { CORE_SITES, isCoreSite };
export type { HookSite };
