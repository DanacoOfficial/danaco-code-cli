// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/keys.ts
// Responsibility:   moduł definiuje grupę zmiennych środowiskowych PROGRAMS obejmującą ścieżkę opcjonalnego pliku konfiguracyjnego, limit czasu nawiązania połączenia, limit czasu pojedynczego wywołania, wersję protokołu uzgadnianą z serwerem oraz nazwę i wersję klienta zgłaszane podczas inicjalizacji połączenia.
// Dependencies:     moduł korzysta z funkcji defineGroup modułu config.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineGroup } from "@danaco-code-cli/config/index.ts";
/**
 * Definicja grupy zmiennych środowiskowych PROGRAMS wraz z wartością domyślną każdej zmiennej.
 * Grupa obejmuje ścieżkę opcjonalnego pliku konfiguracyjnego, limit czasu nawiązania połączenia
 * wyrażony w milisekundach, limit czasu pojedynczego wywołania wyrażony w milisekundach, wersję
 * protokołu uzgadnianą z serwerem oraz nazwę i wersję klienta zgłaszane podczas inicjalizacji
 * połączenia.
 */
const PROGRAMS = defineGroup("PROGRAMS", {
  CONFIG: { kind: "optional" },
  CONNECT_TIMEOUT_MS: { kind: "number", fallback: 30000 },
  CALL_TIMEOUT_MS: { kind: "number", fallback: 0 },
  PROTOCOL_VERSION: { kind: "string", fallback: "2025-06-18" },
  CLIENT_NAME: { kind: "string", fallback: "danaco-code" },
  CLIENT_VERSION: { kind: "string", fallback: "1.1.0" },
});
export { PROGRAMS };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
