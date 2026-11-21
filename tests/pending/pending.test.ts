// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wykaz pozycji „do dokończenia”. Każda pozycja opisuje wartość produktu, która nie jest jeszcze
// uzupełniona, wraz z nazwą brakującego parametru i miejscem w kodzie, w którym wartość się wpisuje.
// Test wypisuje pozycje na wyjściu błędów w każdym przebiegu i rejestruje je jako testy typu todo, więc
// pozycje są widoczne w podsumowaniu przebiegu, a żadna z nich nie blokuje pozostałych testów. Pozycja
// znika z wykazu, gdy wartość zostanie wpisana.

import { expect, test } from "bun:test";
import { findEntry } from "../../src/config/index.ts";

/** Ten opis zawiera jedną pozycję „do dokończenia”: treść, nazwę parametru, miejsce wpisu oraz warunek obowiązywania. */
interface PendingItem {
  title: string;
  parameter: string;
  place: string;
  pending: boolean;
}

function mcpAccessPoint(): PendingItem {
  const entry = findEntry("DANACO_PROGRAMS_DANACO_MCP_URL");
  return {
    title: "brak punktu dostępu do programów Danaco przez MCP",
    parameter: "DANACO_PROGRAMS_DANACO_MCP_URL",
    place: "src/config/registry-data.ts: pole fallback wpisu DANACO_PROGRAMS_DANACO_MCP_URL",
    pending: entry?.fallback === "" || entry?.fallback === null || entry?.fallback === undefined,
  };
}

const items: PendingItem[] = [mcpAccessPoint()].filter((item) => item.pending);

function line(item: PendingItem): string {
  return `${item.title} (do dokończenia); brakujący parametr: ${item.parameter}; miejsce wpisu: ${item.place}`;
}

for (const item of items) test.todo(line(item));

test("pending items are listed in every run without blocking other tests", () => {
  for (const item of items) process.stderr.write(`[${line(item)}]\n`);
  expect(items.every((item) => item.parameter !== "" && item.place !== "")).toBe(true);
});

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
