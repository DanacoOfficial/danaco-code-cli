// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bindings/view.ts
// Responsibility:   Moduł view.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/bindings/view — połączenie obszaru „view”.
 *
 * Odpowiedzialność: moduł deklaruje połączenie obszaru „view”: widoki wyników i zdarzeń, księga
 * kosztów, szyna zdarzeń i dziennik sesji.
 *
 * Zależności: moduł korzysta z typu połączenia z modułu `index`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { NativeBinding } from "./index.ts";

/**
 * Połączenie obszaru „view” bez własnych interfejsów i opcji.
 */
const viewBinding: NativeBinding = { name: "view" };

export { viewBinding };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
