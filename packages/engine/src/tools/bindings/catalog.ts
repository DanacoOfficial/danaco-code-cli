// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bindings/catalog.ts
// Responsibility:   Moduł catalog.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/bindings/catalog — połączenie obszaru „catalog”.
 *
 * Odpowiedzialność: moduł deklaruje połączenie obszaru „catalog”: wykaz startowy narzędzi, definicje
 * na żądanie oraz pluginy i umiejętności narzędzi w mechanizmie Code CLI.
 *
 * Zależności: moduł korzysta z typu połączenia z modułu `index`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { NativeBinding } from "./index.ts";

/**
 * Połączenie obszaru „catalog” bez własnych interfejsów i opcji.
 */
const catalogBinding: NativeBinding = { name: "catalog" };

export { catalogBinding };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
