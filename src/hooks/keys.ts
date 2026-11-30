// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: klucze konfiguracji hooków (sektor hooków Danaco Code).
// Odpowiedzialność: moduł definiuje grupę konfiguracji warstwy hooków wraz z wartościami
//   domyślnymi: domyślny limit czasu handlera, tryb twardego limitu budżetu, listę włączonych
//   punktów rozszerzenia oraz opcjonalne źródło komunikatów.
// Zależności: procedura definicji grupy konfiguracji z modułu konfiguracji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup } from "../config/index.ts";

/** Grupa konfiguracji warstwy hooków: limit czasu, tryb budżetu, punkty rozszerzenia i komunikaty. */
const HOOK = defineGroup("HOOK", {
  BUDGET_MS_DEFAULT: { kind: "number", fallback: 2000 },
  HARD_KILL_ON_BUDGET: { kind: "boolean", fallback: true },
  SITES_ENABLED: { kind: "list", fallback: [] },
  MESSAGES: { kind: "optional" },
});

export { HOOK };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
