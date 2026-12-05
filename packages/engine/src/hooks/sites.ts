// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/hooks/sites.ts
// Responsibility:   moduł definiuje typ nazwy punktu rozszerzenia hooków, listę rdzennych punktów rozszerzenia oraz predykat rozpoznający, czy nazwa należy do zestawu rdzennego.
// Dependencies:     brak zależności zewnętrznych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Nazwa punktu rozszerzenia. */
type HookSite = string;

/** Lista nazw rdzennych punktów rozszerzenia obsługiwanych przez warstwę hooków. */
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
  "session.compact",
];

/** Sprawdza, czy podana nazwa punktu rozszerzenia należy do zestawu rdzennego. */
function isCoreSite(value: string): boolean {
  return CORE_SITES.includes(value);
}

export { CORE_SITES, isCoreSite };
export type { HookSite };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
