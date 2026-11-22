// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy adresu bazowego klienta SDK: klient i transport używają wyłącznie adresu interfejsu danaco-code
// przekazanego przez wywołującego, a brak adresu kończy się czytelnym błędem zamiast cichego undefined.

import { expect, test } from "bun:test";
import { createClient } from "../../src/sdk/client.ts";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { Transport } from "../../src/sdk/transport.ts";
import type { AuthSource } from "../../src/sdk/transport.ts";

const source: AuthSource = { usesTokenCache: false, path: async () => ({ kind: "danacoUser", token: "T" }), invalidate() {} };

test("the client takes the base from the address of the credential and builds request URLs from it", async () => {
  const calls: string[] = [];
  const client = await createClient({
    keys: readSectorKeys({}),
    auth: { kind: "accounts", source, url: "https://api.danaco.test" },
    fetch: async (url) => {
      calls.push(String(url));
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  expect(client.baseUrl).toBe("https://api.danaco.test");
  await client.transport.request({ method: "get", path: "/v1/models" });
  expect(calls).toEqual(["https://api.danaco.test/v1/models"]);
});

test("the keys do not carry any default address of a gateway", () => {
  const keys = readSectorKeys({});
  expect(Object.keys(keys).filter((name) => /url|gateway/i.test(name))).toEqual([]);
});

test("the transport reports a missing base address with a clear error", () => {
  expect(() => new Transport({ keys: readSectorKeys({}), auth: source })).toThrow("the address of the danaco-code interface is missing");
});

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
