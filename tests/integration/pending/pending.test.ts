// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/integration/pending/pending.test.ts
// Responsibility:   Wykaz pozycji „do dokończenia”. Każda pozycja opisuje wartość produktu, która nie jest jeszcze uzupełniona, wraz z nazwą brakującego parametru i miejscem w kodzie, w którym wartość się wpisuje. Test wypisuje pozycje na wyjściu błędów w każdym przebiegu i rejestruje je jako testy typu todo, więc pozycje są widoczne w podsumowaniu przebiegu, a żadna z nich nie blokuje pozostałych testów. Pozycja znika z wykazu, gdy wartość zostanie wpisana.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { MACHINE_RUNNER_DEPLOYED, PENDING_ELEMENTS, PHONE_CLIENT_AVAILABLE } from "@danaco-code-cli/engine/cloud/endpoint.ts";
import { resolveDistribution } from "@danaco-code-cli/engine/components/distribution.ts";
import { API_URL_MISSING_MESSAGE, API_URL_VARIABLE, PRODUCT_API_URL } from "@danaco-code-cli/engine/api/endpoint.ts";

/** Ten opis zawiera jedną pozycję „do dokończenia”: treść, nazwę parametru, miejsce wpisu oraz warunek obowiązywania. */
interface PendingItem {
  title: string;
  parameter: string;
  place: string;
  pending: boolean;
}

function apiAddress(): PendingItem {
  return {
    title: API_URL_MISSING_MESSAGE.replace(/ \(do dokończenia\)$/, ""),
    parameter: API_URL_VARIABLE,
    place: "src/api/endpoint.ts: stała PRODUCT_API_URL (adres bazowy interfejsu danaco-code)",
    pending: PRODUCT_API_URL.trim() === "",
  };
}

function sshEngineDistribution(): PendingItem {
  const missing = resolveDistribution({}).missing;
  return {
    title: "brak punktu dystrybucji pliku Code CLI dla hostów SSH o innym celu niż to urządzenie",
    parameter: missing.join(" oraz "),
    place: "src/api/endpoint.ts: stała PRODUCT_API_URL oraz src/components/distribution.ts: stała COMPONENTS_PUBLIC_KEY",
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

/** Ta funkcja opisuje pozycje Danaco Environments i sterowania zdalnego, które zależą od adresu interfejsu danaco-code albo od elementów poza Code CLI. */
function cloudItems(): PendingItem[] {
  const gatewayPlace = "src/api/endpoint.ts: stała PRODUCT_API_URL; ścieżka po stronie bramy danaco-code";
  const noAddress = PRODUCT_API_URL.trim() === "";
  return [
    { title: `brak elementu: ${PENDING_ELEMENTS.environments}`, parameter: API_URL_VARIABLE, place: gatewayPlace, pending: noAddress },
    { title: `brak elementu: ${PENDING_ELEMENTS.sessions}`, parameter: API_URL_VARIABLE, place: gatewayPlace, pending: noAddress },
    { title: `brak elementu: ${PENDING_ELEMENTS.runners}`, parameter: API_URL_VARIABLE, place: gatewayPlace, pending: noAddress },
    { title: `brak elementu: ${PENDING_ELEMENTS.channels}`, parameter: API_URL_VARIABLE, place: gatewayPlace, pending: noAddress },
    {
      title: `brak elementu: ${PENDING_ELEMENTS.machineRunner}`,
      parameter: "MACHINE_RUNNER_DEPLOYED",
      place: "src/cloud/endpoint.ts: stała MACHINE_RUNNER_DEPLOYED",
      pending: !MACHINE_RUNNER_DEPLOYED,
    },
    {
      title: `brak elementu: ${PENDING_ELEMENTS.phoneClient}`,
      parameter: "PHONE_CLIENT_AVAILABLE",
      place: "src/cloud/endpoint.ts: stała PHONE_CLIENT_AVAILABLE",
      pending: !PHONE_CLIENT_AVAILABLE,
    },
  ];
}

const items: PendingItem[] = [apiAddress(), sshEngineDistribution(), sshDesktopSelection(), ...cloudItems()].filter((item) => item.pending);

function line(item: PendingItem): string {
  return `${item.title} (do dokończenia); brakujący parametr: ${item.parameter}; miejsce wpisu: ${item.place}`;
}

for (const item of items) test.todo(line(item));

test("pending items are listed in every run without blocking other tests", () => {
  for (const item of items) process.stderr.write(`[${line(item)}]\n`);
  expect(items.every((item) => item.parameter !== "" && item.place !== "")).toBe(true);
});

test("the pending message names the interface address and the place where the value is entered", () => {
  expect(items.map(line)[0]).toBe(PRODUCT_API_URL === "" ? "brak adresu interfejsu danaco-code (do dokończenia); brakujący parametr: DANACO_CODE_CLI_CODE_API_URL; miejsce wpisu: src/api/endpoint.ts: stała PRODUCT_API_URL (adres bazowy interfejsu danaco-code)" : undefined);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
