// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: keys (sektor umiejętności Danaco Code).
// Odpowiedzialność: moduł definiuje grupę konfiguracji umiejętności, która
//   gromadzi parametry odkrywania i wczytywania: dodatkowe katalogi, limit
//   długości opisu, katalog użytkownika, nazwę katalogu projektowego oraz
//   listę umiejętności wyłączonych.
// Zależności: funkcja `defineGroup` z modułu konfiguracji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup } from "../config/index.ts";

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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
