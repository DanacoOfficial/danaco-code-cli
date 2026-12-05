// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bindings/loop.ts
// Responsibility:   Moduł loop.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/bindings/loop — połączenie obszaru „loop”.
 *
 * Odpowiedzialność: moduł łączy narzędzia natywne z pętlą agenta: kanał doręczeń, sygnał końca tury,
 * sterowanie rozmową i zamknięcie sesji narzędzi. Połączenie dotyczy wyłącznie sesji prowadzonej
 * przez pętlę agenta.
 *
 * Zależności: moduł korzysta z rozmowy i sygnałów pętli Code CLI oraz z typu połączenia z modułu
 * `index`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { conversationFor } from "../../engine/conversation.ts";
import { findLoopSignals } from "../../engine/signals.ts";
import type { NativeBinding } from "./index.ts";

/** Dotyczy wyłącznie sesji prowadzonej przez pętlę agenta. */
const loopBinding: NativeBinding = {
  name: "loop",
  services(context) {
    const conversation = conversationFor(context.session.id);
    return conversation === undefined ? {} : { conversation };
  },
  options(context) {
    const signals = findLoopSignals(context.session.id);
    if (signals === undefined) return {};
    return { turnSignal: { onTurnEnd: (listener) => signals.on("turn_end", (signal) => listener({ number: signal.turn })) } };
  },
};

export { loopBinding };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
