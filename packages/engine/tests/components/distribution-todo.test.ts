// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/components/distribution-todo.test.ts
// Responsibility:   Pozycja do dokończenia widoczna w każdym przebiegu testów: punkt dystrybucji komponentów jeszcze nie istnieje, więc adres interfejsu produktu i klucz publiczny Danaco do sprawdzania podpisu wykazu mają w kodzie puste wartości. Test nie blokuje pozostałych testów. Pozycja znika, gdy obie stałe dostaną wartości.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { API_URL_VARIABLE, COMPONENTS_PUBLIC_KEY, PRODUCT_API_URL, PUBLIC_KEY_PARAMETER, resolveDistribution } from "@danaco-code-cli/engine/components/distribution.ts";

const MISSING = resolveDistribution({}).missing;

if (MISSING.length > 0) {
  test.todo(`do dokończenia: punkt dystrybucji komponentów (brakujące wartości produktu: ${MISSING.join(", ")})`);
}

describe("wartości produktu dla punktu dystrybucji komponentów", () => {
  test("adres interfejsu i klucz publiczny są stałymi w kodzie, a brakujące wartości są wymienione z nazwy", () => {
    const missing = resolveDistribution({}).missing;
    expect(missing.includes(API_URL_VARIABLE)).toBe(PRODUCT_API_URL === "");
    expect(missing.includes(PUBLIC_KEY_PARAMETER)).toBe(COMPONENTS_PUBLIC_KEY === "");
  });

  test("zmienna środowiska zastępuje wyłącznie adres, a klucz publiczny nie ma zmiennej środowiska", () => {
    expect(resolveDistribution({ [API_URL_VARIABLE]: "https://a.example" }).url).toBe("https://a.example");
    expect(resolveDistribution({ DANACO_COMPONENTS_PUBLIC_KEY: "aa".repeat(32) }).publicKey).toBe(COMPONENTS_PUBLIC_KEY === "" ? undefined : COMPONENTS_PUBLIC_KEY);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
