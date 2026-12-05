// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/integration/ci/contracts-fresh.test.ts
// Responsibility:   Test świeżości kontraktu: plik wygenerowany pakietu protocol zgadza się ze schematem, a generator poprawnie tłumaczy fragmenty schematu i odrzuca konstrukcje nieobsługiwane.
// Dependencies:     bun:test, node:fs, node:path; narzędzie tools/contracts/generate-protocol.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pascalCase, render, typeOf } from "../../../tools/contracts/generate-protocol.ts";

/** Korzeń repozytorium. */
const ROOT = resolve(import.meta.dir, "..", "..", "..");

/** Wczytuje kontrakt z repozytorium. */
function contract(): Parameters<typeof render>[0] {
  return JSON.parse(readFileSync(join(ROOT, "contracts", "schemas", "desktop-engine.schema.json"), "utf8"));
}

test("the generated file of the protocol package is up to date with the contract", () => {
  const current = readFileSync(join(ROOT, "packages", "protocol", "src", "generated", "messages.ts"), "utf8");
  expect(current).toBe(render(contract()));
});

test("the generated file carries the versions of the contract and the generated marker", () => {
  const text = render(contract());
  expect(text.split("\n")[0]).toContain("@generated");
  expect(text).toContain('const CONTRACT_VERSION = "1.0.0";');
  expect(text).toContain('const ENGINE_PROTOCOL_VERSION = "1";');
});

test("every message of the contract becomes an interface and a member of the union", () => {
  const text = render(contract());
  for (const name of Object.keys(contract().$defs)) {
    expect(text).toContain(`interface ${pascalCase(name)} {`);
    expect(text).toContain(`${name}: ${pascalCase(name)};`);
  }
});

test("names are converted from snake_case to PascalCase", () => {
  expect(pascalCase("initialize_request")).toBe("InitializeRequest");
  expect(pascalCase("a")).toBe("A");
});

test("fragments of the schema are translated to types", () => {
  expect(typeOf({ type: "string" }, "")).toBe("string");
  expect(typeOf({ type: "integer" }, "")).toBe("number");
  expect(typeOf({ type: "boolean" }, "")).toBe("boolean");
  expect(typeOf({ type: "null" }, "")).toBe("null");
  expect(typeOf({ const: "x" }, "")).toBe('"x"');
  expect(typeOf({ enum: ["a", 1] }, "")).toBe('"a" | 1');
  expect(typeOf({ type: "array", items: { type: "string" } }, "")).toBe("string[]");
  expect(typeOf({ type: "array" }, "")).toBe("unknown[]");
  expect(typeOf({ type: "object" }, "")).toBe("Record<string, unknown>");
  expect(typeOf({ type: "object", required: ["a"], properties: { a: { type: "string" }, b: { type: "number" } } }, "")).toBe("{\n  a: string;\n  b?: number;\n}");
});

test("a construct outside the supported subset is refused with the fragment in the message", () => {
  expect(() => typeOf({ type: "tuple" }, "")).toThrow("Nieobsługiwany fragment schematu");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
