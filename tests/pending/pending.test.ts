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
import { resolveDistribution } from "../../src/components/distribution.ts";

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

function sshEngineDistribution(): PendingItem {
  const missing = resolveDistribution({}).missing;
  return {
    title: "brak punktu dystrybucji pliku Code CLI dla hostów SSH o innym celu niż to urządzenie",
    parameter: missing.join(" oraz "),
    place: "src/components/distribution.ts: stałe PRODUCT_API_URL i COMPONENTS_PUBLIC_KEY",
    pending: missing.length > 0,
  };
}

function sshDesktopSelection(): PendingItem {
  return {
    title: "aplikacja okienkowa nie wysyła jeszcze wyboru trybu i hosta SSH w protokole usługi",
    parameter: "pole execution żądania initialize i żądanie list_ssh_hosts",
    place: "aplikacja okienkowa Danaco Code: ekran wyboru środowiska; kontrakt opisuje src/ssh-session/selector.ts",
    pending: true,
  };
}

const items: PendingItem[] = [mcpAccessPoint(), sshEngineDistribution(), sshDesktopSelection()].filter((item) => item.pending);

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
