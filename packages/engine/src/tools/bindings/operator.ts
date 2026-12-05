// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bindings/operator.ts
// Responsibility:   Moduł operator.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/bindings/operator — połączenie obszaru „operator”.
 *
 * Odpowiedzialność: moduł łączy narzędzia natywne z sesją Operatora: rola Operatora, kolejka
 * promptów, okna asystentów, punkty kontrolne, załączniki i głos.
 *
 * Zależności: moduł korzysta z sesji sektora Operatora oraz z typu połączenia z modułu `index`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { operatorSessions } from "../../operator/session.ts";
import type { NativeBinding } from "./index.ts";

/** Interfejsy okien, załączników, głosu oraz — po podłączeniu pętli i modelu — strumień, sterowanie i klient modelu asystentów. */
const operatorBinding: NativeBinding = {
  name: "operator",
  services: (context) => operatorSessions.for(context.session.dir).services(),
};

export { operatorBinding };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
