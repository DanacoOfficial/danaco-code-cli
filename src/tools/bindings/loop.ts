// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Połączenie obszaru „loop”: pętla agenta, kanał doręczeń, sygnał końca tury, sterowanie rozmową i zamknięcie sesji narzędzi.

import { conversationFor } from "../../engine/conversation.ts";
import { findLoopSignals } from "../../engine/signals.ts";
import type { NativeBinding } from "./index.ts";

/** Sesja prowadzona przez pętlę agenta zleca punkt kontrolny po każdej turze i podaje sterowanie rozmową. */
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
