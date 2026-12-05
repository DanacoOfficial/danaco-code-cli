// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/hooks/keys.ts
// Responsibility:   moduł definiuje grupę konfiguracji warstwy hooków wraz z wartościami domyślnymi: domyślny limit czasu handlera, tryb twardego limitu budżetu, listę włączonych punktów rozszerzenia oraz opcjonalne źródło komunikatów.
// Dependencies:     procedura definicji grupy konfiguracji z modułu konfiguracji.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineGroup } from "@danaco-code-cli/config/index.ts";

/** Grupa konfiguracji warstwy hooków: limit czasu, tryb budżetu, punkty rozszerzenia i komunikaty. */
const HOOK = defineGroup("HOOK", {
  BUDGET_MS_DEFAULT: { kind: "number", fallback: 2000 },
  HARD_KILL_ON_BUDGET: { kind: "boolean", fallback: true },
  SITES_ENABLED: { kind: "list", fallback: [] },
  MESSAGES: { kind: "optional" },
});

export { HOOK };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
