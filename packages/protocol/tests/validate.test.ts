// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/protocol/tests/validate.test.ts
// Responsibility:   Testy walidacji komunikatów kontraktu desktop–Code CLI na przykładach z contracts/fixtures: poprawne, niepoprawne, parsowanie wierszy NDJSON, serializacja i wersjonowanie kontraktu.
// Dependencies:     bun:test, node:fs, node:path, pakiet protocol.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  CONTRACT_VERSION,
  CODE_CLI_PROTOCOL_VERSION,
  MESSAGE_KINDS,
  classifyMessage,
  isCompatibleContract,
  isMessage,
  isSupportedCodeCliProtocol,
  parseLine,
  parseVersion,
  serializeMessage,
  validateMessage,
} from "@danaco-code-cli/protocol/index.ts";
import type { MessageKind } from "@danaco-code-cli/protocol/index.ts";

/** To katalog przykładów kontraktu. */
const FIXTURES = resolve(import.meta.dir, "..", "..", "..", "contracts", "fixtures");

/** To przykład z pliku: nazwa pliku i wartość. */
function fixture(directory: "valid" | "invalid", name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, directory, `${name}.json`), "utf8"));
}

/** To odwzorowanie nazw plików poprawnych przykładów na rodzaj komunikatu. */
const VALID_KINDS: Record<string, MessageKind> = {
  "initialize-request": "initialize_request",
  "initialize-response": "initialize_response",
  "error-response": "error_response",
  "session-ready": "session_ready",
  "user-message": "user_message",
};

test("every valid fixture is recognised as exactly the kind named by its file", () => {
  const files = readdirSync(join(FIXTURES, "valid")).map((file) => file.replace(/\.json$/, "")).sort();
  expect(files).toEqual(Object.keys(VALID_KINDS).sort());
  for (const [name, kind] of Object.entries(VALID_KINDS)) {
    const value = fixture("valid", name);
    expect(validateMessage(kind, value)).toEqual({ valid: true });
    expect(classifyMessage(value)).toBe(kind);
    expect(isMessage(kind, value)).toBe(true);
  }
});

test("every kind of the contract has a valid fixture", () => {
  expect(Object.values(VALID_KINDS).sort()).toEqual([...MESSAGE_KINDS].sort());
});

test("every invalid fixture is rejected by the kind its name starts with and recognised as no kind", () => {
  const files = readdirSync(join(FIXTURES, "invalid")).map((file) => file.replace(/\.json$/, ""));
  expect(files.length).toBeGreaterThanOrEqual(5);
  for (const name of files) {
    const value = fixture("invalid", name);
    const prefix = Object.keys(VALID_KINDS).find((key) => name.startsWith(key));
    expect(prefix, name).toBeDefined();
    const result = validateMessage(VALID_KINDS[prefix as string] as MessageKind, value);
    expect(result.valid, name).toBe(false);
    expect(classifyMessage(value), name).toBeUndefined();
  }
});

test("the errors name the path of the faulty field", () => {
  const empty = validateMessage("initialize_request", fixture("invalid", "initialize-request-empty-id"));
  expect(empty).toEqual({ valid: false, errors: ["$.request_id: tekst krótszy niż 1 znaków"] });
  const missing = validateMessage("session_ready", fixture("invalid", "session-ready-missing-tools"));
  expect(missing).toEqual({ valid: false, errors: ["$.tools: brak wymaganego pola"] });
  const wrongType = validateMessage("initialize_response", fixture("invalid", "initialize-response-wrong-type"));
  expect(wrongType).toEqual({ valid: false, errors: ["$.response.response.commands: oczekiwano typu array, otrzymano string"] });
  const constant = validateMessage("initialize_request", fixture("invalid", "initialize-request-wrong-subtype"));
  expect(constant).toEqual({ valid: false, errors: ['$.request.subtype: oczekiwano stałej "initialize", otrzymano "interrupt"'] });
});

test("values that are not objects are rejected without an exception", () => {
  for (const value of [null, 42, "tekst", [], true, undefined]) {
    expect(classifyMessage(value)).toBeUndefined();
    expect(validateMessage("session_ready", value).valid).toBe(false);
  }
});

test("a line of NDJSON is parsed into a message with its kind", () => {
  const line = JSON.stringify(fixture("valid", "initialize-request"));
  const parsed = parseLine(`  ${line}  `);
  expect(parsed.ok).toBe(true);
  if (parsed.ok) expect(parsed.kind).toBe("initialize_request");
});

test("a faulty line is reported with the reason", () => {
  expect(parseLine("")).toEqual({ ok: false, error: "pusty wiersz" });
  expect(parseLine("   ")).toEqual({ ok: false, error: "pusty wiersz" });
  const broken = parseLine("{nie json");
  expect(broken.ok).toBe(false);
  if (!broken.ok) expect(broken.error).toStartWith("niepoprawny JSON:");
  expect(parseLine('{"type":"other"}')).toEqual({ ok: false, error: "komunikat nie należy do kontraktu" });
});

test("a message is serialized to one line and a message outside the contract is refused", () => {
  const request = fixture("valid", "initialize-request") as Parameters<typeof serializeMessage<"initialize_request">>[1];
  const line = serializeMessage("initialize_request", request);
  expect(line.endsWith("\n")).toBe(true);
  expect(line.slice(0, -1)).not.toContain("\n");
  expect(JSON.parse(line)).toEqual(request);
  const faulty = { ...request, request_id: "" } as typeof request;
  expect(() => serializeMessage("initialize_request", faulty)).toThrow("niezgodny z kontraktem");
});

test("the version of the contract is a Semantic Versioning triple that the engine protocol version accompanies", () => {
  expect(parseVersion(CONTRACT_VERSION)).toEqual({ major: 1, minor: 0, patch: 0 });
  expect(CODE_CLI_PROTOCOL_VERSION).toBe("1");
  expect(isSupportedCodeCliProtocol("1")).toBe(true);
  expect(isSupportedCodeCliProtocol("2")).toBe(false);
  expect(isSupportedCodeCliProtocol("")).toBe(false);
});

test("contract versions are compatible within the same major version and a not newer minor version", () => {
  expect(isCompatibleContract("1.2.0", "1.0.0")).toBe(true);
  expect(isCompatibleContract("1.2.0", "1.2.9")).toBe(true);
  expect(isCompatibleContract("1.2.0", "1.3.0")).toBe(false);
  expect(isCompatibleContract("1.2.0", "2.0.0")).toBe(false);
  expect(isCompatibleContract("1.2.0", "0.9.0")).toBe(false);
  expect(isCompatibleContract("1.2.0", "abc")).toBe(false);
  expect(parseVersion("1.2")).toBeUndefined();
  expect(parseVersion("1.2.3-beta")).toBeUndefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
