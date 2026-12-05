// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/prompt/history.ts
// Responsibility:   Moduł history.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ModelMessage } from "../shared/model.ts";
import type { AssistState, MessageKind, SideMessage } from "./store.ts";

/** Etykiety wiadomości Operatora w rozmowie bocznej; ich znaczenie opisuje prompt systemowy. */
const LABELS: Record<MessageKind, string> = {
  content: "TREŚĆ DO REDAKCJI",
  remarks: "UWAGI DO PROPOZYCJI",
  edit: "ZMIANA RĘCZNA PROPOZYCJI",
  answer: "ODPOWIEDŹ NA PYTANIE",
  decision: "DECYZJA OPERATORA",
  reply: "",
};

function rendered(message: SideMessage): ModelMessage {
  if (message.role === "assistant") return { role: "assistant", content: message.text, tool_calls: [] };
  return { role: "user", content: "[" + message.proposal_id + " · " + LABELS[message.kind] + "]\n" + message.text };
}

/** Indeksy wiadomości zachowanych: źródło bieżącej propozycji, wiadomość ostatnia i najnowsze w granicach budżetu. */
function keptIndexes(messages: readonly SideMessage[], focusId: string, budget: number): Set<number> {
  const kept = new Set<number>();
  let used = 0;
  messages.forEach((message, index) => {
    const pinned = index === messages.length - 1 || (message.proposal_id === focusId && message.kind === "content");
    if (!pinned) return;
    kept.add(index);
    used += message.text.length;
  });
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (kept.has(index)) continue;
    const size = messages[index]?.text.length ?? 0;
    if (used + size > budget) break;
    kept.add(index);
    used += size;
  }
  return kept;
}

/** Rozmowa boczna jako wiadomości żądania, przycięta od najstarszych. */
function sideHistory(state: AssistState, focusId: string, budget: number): ModelMessage[] {
  const kept = keptIndexes(state.messages, focusId, budget);
  const selected = state.messages.filter((_message, index) => kept.has(index)).map(rendered);
  const omitted = state.messages.length - kept.size;
  if (omitted === 0) return selected;
  return [{ role: "user", content: "[pominięto " + omitted + " starszych wiadomości rozmowy bocznej]" }, ...selected];
}

export { LABELS, sideHistory };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
