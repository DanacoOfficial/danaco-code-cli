// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/tests/models.test.ts
// Responsibility:   Testy katalogu modeli: kod widoczny dla użytkownika mapuje się na nazwę dostawcy i odwrotnie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { modelCatalog, modelCode, resolveModel } from "@danaco-code-cli/config/models.ts";

test("the catalog pairs each short code with the client alias of the configured model", () => {
  const catalog = modelCatalog({ DANACO_CODE_CLI_MODELS_OPUS: "claude-opus-9" });
  expect(catalog.map((choice) => choice.code)).toEqual(["o1", "s1", "h1", "f1"]);
  expect(catalog[0]).toEqual({ code: "o1", label: "Opus", provider: "danaco-opus-9" });
});

test("the default catalog holds client aliases only", () => {
  for (const choice of modelCatalog({})) expect(choice.provider.startsWith("danaco-")).toBe(true);
});

test("a code or a provider name resolves to the client alias and the alias resolves to the code", () => {
  const env = {};
  expect(resolveModel("h1", env)).toBe("danaco-haiku-4-5");
  expect(resolveModel("claude-haiku-4-5", env)).toBe("danaco-haiku-4-5");
  expect(resolveModel("claude-unknown", env)).toBe("danaco-unknown");
  expect(resolveModel("other-model", env)).toBe("other-model");
  expect(modelCode("danaco-haiku-4-5", env)).toBe("h1");
  expect(modelCode("claude-haiku-4-5", env)).toBe("h1");
  expect(modelCode("claude-unknown", env)).toBe("danaco-unknown");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
