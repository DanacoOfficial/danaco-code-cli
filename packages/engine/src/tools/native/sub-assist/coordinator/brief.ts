// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/coordinator/brief.ts
// Responsibility:   Moduł brief.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defaultBrief } from "../guard/assess.ts";
import type { BriefInput } from "../guard/assess.ts";
import type { MainEvent } from "../guard/events.ts";
import { conflictLine, conflictsOf } from "./conflicts.ts";

/** Najwyższa liczba ścieżek w wykazie zmian jednej partii. */
const PATHS_LISTED = 40;
const TASK = "<polecenie>Oceń proces w tej partii zdarzeń. Odpowiedz wyłącznie blokiem <werdykt>; uwaga dla Operatora najwyżej jedno zdanie.</polecenie>";

function cut(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : flat.slice(0, limit) + "…";
}

/** Wiadomości Operatora z partii: jedyne źródło nowych pozycji rejestru (pole `source_seq`). */
function operatorLines(events: readonly MainEvent[], limit: number): string[] {
  return events.filter((event) => event.kind === "operator_message" && (event.text ?? "") !== "").map((event) => "#" + event.seq + ": " + cut(event.text ?? "", limit));
}

/** Ścieżki wywołań zmieniających w partii, bez powtórzeń. */
function changedPaths(events: readonly MainEvent[]): string[] {
  const paths = new Set<string>();
  for (const event of events) {
    if (event.kind !== "tool_call" || event.side_effects === "read" || event.side_effects === "network") continue;
    for (const path of event.paths ?? []) paths.add(path);
  }
  return [...paths];
}

function pathsLine(paths: readonly string[]): string {
  const more = paths.length - PATHS_LISTED;
  return paths.slice(0, PATHS_LISTED).join("\n") + (more > 0 ? "\n… oraz " + more + " dalszych" : "");
}

/** Zlecenie oceny koordynatora: zlecenie wspólne oraz źródła ustaleń, zmieniane ścieżki i sprzeczności rejestru. */
function coordinatorBrief(input: BriefInput): string {
  const events = input.assignment?.batch.events ?? [];
  const parts = [defaultBrief(input)];
  const messages = operatorLines(events, input.eventChars);
  if (messages.length > 0) parts.push("<wiadomosci_operatora>\n" + messages.join("\n") + "\n</wiadomosci_operatora>");
  const paths = changedPaths(events);
  if (paths.length > 0) parts.push("<zmieniane_sciezki>\n" + pathsLine(paths) + "\n</zmieniane_sciezki>");
  const conflicts = conflictsOf(input.agreements);
  if (conflicts.length > 0) parts.push("<sprzecznosci_rejestru>\n" + conflicts.map(conflictLine).join("\n") + "\n</sprzecznosci_rejestru>");
  if (input.question === "") parts.push(TASK);
  return parts.join("\n");
}

export { PATHS_LISTED, changedPaths, coordinatorBrief, operatorLines };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
