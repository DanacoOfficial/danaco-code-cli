// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/skills/keys.ts
// Responsibility:   moduł definiuje grupę konfiguracji umiejętności, która gromadzi parametry odkrywania i wczytywania: dodatkowe katalogi, limit długości opisu, katalog użytkownika, nazwę katalogu projektowego oraz listę umiejętności wyłączonych.
// Dependencies:     funkcja `defineGroup` z modułu konfiguracji.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineGroup } from "@danaco-code-cli/config/index.ts";

/**
 * Stała dotyczy: grupa konfiguracji umiejętności. Pole `DIRS` zawiera dodatkowe katalogi
 * przeszukiwane poza katalogiem projektu i katalogiem użytkownika,
 * `DESCRIPTION_LIMIT` ogranicza długość opisu wczytywanego z nagłówka pliku,
 * `USER_DIR` wskazuje katalog umiejętności użytkownika, `PROJECT_DIR_NAME`
 * nazwę katalogu umiejętności w obrębie projektu, a `DISABLED` listę nazw
 * umiejętności wyłączonych niezależnie od pozostałych ustawień.
 */
const SKILLS = defineGroup("SKILLS", {
  DIRS: { kind: "list", fallback: [] },
  DESCRIPTION_LIMIT: { kind: "number", fallback: 1024 },
  USER_DIR: { kind: "string", fallback: "" },
  PROJECT_DIR_NAME: { kind: "string", fallback: ".danaco/skills" },
  DISABLED: { kind: "list", fallback: [] },
});

export { SKILLS };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
