// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy katalogu modeli: kod widoczny dla użytkownika mapuje się na nazwę dostawcy i odwrotnie.

import { expect, test } from "bun:test";
import { modelCatalog, modelCode, resolveModel } from "../../src/config/models.ts";

test("the catalog pairs each short code with a provider model from the configuration", () => {
  const catalog = modelCatalog({ DANACO_MODELS_OPUS: "claude-opus-9" });
  expect(catalog.map((choice) => choice.code)).toEqual(["o1", "s1", "h1", "f1"]);
  expect(catalog[0]).toEqual({ code: "o1", label: "Opus", provider: "claude-opus-9" });
});

test("a code resolves to the provider name and a provider name resolves to the code", () => {
  const env = {};
  expect(resolveModel("h1", env)).toBe("claude-haiku-4-5");
  expect(resolveModel("claude-haiku-4-5", env)).toBe("claude-haiku-4-5");
  expect(resolveModel("claude-unknown", env)).toBe("claude-unknown");
  expect(modelCode("claude-haiku-4-5", env)).toBe("h1");
  expect(modelCode("claude-unknown", env)).toBe("claude-unknown");
});
