// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/ndjson.test.ts
// Responsibility:   Testy wierszy strumienia trybu usługi: kodowanie wyjścia, czytanie wierszy z limitem i oddawaniem sterowania oraz rozbiór wiersza wejścia wraz z błędami krytycznymi.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  InputFatalError,
  createRowWriter,
  describeInputFailure,
  encodeRow,
  normalizeRequestIds,
  oversizeLineMessage,
  parseInputLine,
  quote,
  readInputLines,
  stripBom,
} from "@danaco-code-cli/engine/service/ndjson.ts";
import { readServiceConfig } from "@danaco-code-cli/engine/service/keys.ts";
import type { InputSource } from "@danaco-code-cli/engine/service/ndjson.ts";

const CONFIG = readServiceConfig({});

async function collect(source: InputSource, config = CONFIG): Promise<string[]> {
  const lines: string[] = [];
  for await (const line of readInputLines(source, config)) lines.push(line);
  return lines;
}

async function* chunks(...parts: (string | Uint8Array)[]): AsyncGenerator<string | Uint8Array> {
  for (const part of parts) yield part;
}

test("a row is encoded as one JSON line with line separators escaped", () => {
  const text = encodeRow({ type: "keep_alive" });
  expect(text).toBe('{"type":"keep_alive"}\n');
  const separators = encodeRow({ text: "a\u2028b\u2029c" });
  expect(separators).toBe('{"text":"a\\u2028b\\u2029c"}\n');
  expect(separators.slice(0, -1).includes("\n")).toBe(false);
});

test("a row writer passes each encoded row to the sink", () => {
  const written: string[] = [];
  const writer = createRowWriter((text) => written.push(text));
  writer.write({ type: "keep_alive" });
  writer.write({ type: "keep_alive" });
  expect(written).toEqual(['{"type":"keep_alive"}\n', '{"type":"keep_alive"}\n']);
});

test("a byte order mark at the start of a line is removed", () => {
  expect(stripBom("\uFEFF{}")).toBe("{}");
  expect(stripBom("{}")).toBe("{}");
});

test("the reader splits lines across chunks and returns an unterminated last line", async () => {
  expect(await collect(chunks('{"a":1}\n{"b"', ":2}\n", "tail"))).toEqual([
    '{"a":1}',
    '{"b":2}',
    "tail",
  ]);
});

test("the reader decodes bytes split in the middle of a multibyte character", async () => {
  const bytes = new TextEncoder().encode("zażółć\n");
  const first = bytes.slice(0, 4);
  const second = bytes.slice(4);
  expect(await collect(chunks(first, second))).toEqual(["zażółć"]);
});

test("the reader yields control to the event loop after a burst of lines", async () => {
  let turns = 0;
  const config = { ...CONFIG, READ_BURST_LINES: 2 };
  const lines: string[] = [];
  const reader = readInputLines(chunks("a\nb\nc\nd\ne\n"), config, {
    yieldTurn: async () => {
      turns++;
    },
  });
  for await (const line of reader) lines.push(line);
  expect(lines).toEqual(["a", "b", "c", "d", "e"]);
  expect(turns).toBe(2);
});

test("a line longer than the limit without a newline is a fatal input error", async () => {
  const config = { ...CONFIG, MAX_LINE_CHARS: 10 };
  const reading = collect(chunks("0123456789ab"), config);
  await expect(reading).rejects.toBeInstanceOf(InputFatalError);
  expect(oversizeLineMessage(2 * 1024 * 1024)).toContain("over 2M characters");
});

test("blank lines and keep-alive pulses are ignored", () => {
  expect(parseInputLine("   ", CONFIG)).toEqual({ kind: "ignored" });
  expect(parseInputLine('{"type":"keep_alive"}', CONFIG)).toEqual({ kind: "ignored" });
});

test("a user line with the user role is returned as a row", () => {
  const line = '{"type":"user","message":{"role":"user","content":"hi"},"parent_tool_use_id":null}';
  const parsed = parseInputLine(line, CONFIG);
  expect(parsed.kind).toBe("row");
});

test("a user line with another role is a fatal error naming the role", () => {
  const line = '{"type":"user","message":{"role":"assistant","content":"x"}}';
  const parsed = parseInputLine(line, CONFIG);
  expect(parsed).toEqual({
    kind: "fatal",
    message: "Error: Expected message role 'user', got 'assistant'",
  });
});

test("a control request without a request object is fatal", () => {
  const parsed = parseInputLine('{"type":"control_request","request_id":"r1"}', CONFIG);
  expect(parsed).toEqual({ kind: "fatal", message: "Error: Missing request on control_request" });
});

test("a cancel request needs a string request id, otherwise it is ignored", () => {
  const valid = '{"type":"control_cancel_request","request_id":"r1"}';
  expect(parseInputLine(valid, CONFIG).kind).toBe("row");
  const invalid = '{"type":"control_cancel_request","request_id":5}';
  expect(parseInputLine(invalid, CONFIG)).toEqual({ kind: "ignored" });
});

test("a control response needs an object payload and accepts the camel-case request id", () => {
  const dropped = parseInputLine('{"type":"control_response","response":5}', CONFIG);
  expect(dropped).toEqual({
    kind: "dropped",
    reason: "dropped control_response with malformed response payload",
  });
  const line = '{"type":"control_response","response":{"subtype":"success","requestId":"r9"}}';
  const parsed = parseInputLine(line, CONFIG);
  expect(parsed.kind).toBe("row");
  if (parsed.kind !== "row" || parsed.row.type !== "control_response") return;
  expect(parsed.row.response.request_id).toBe("r9");
});

test("a late-bind request id is dropped while a normal camel-case id is renamed", () => {
  const late = normalizeRequestIds({ requestId: "late-bind-1" }) as Record<string, unknown>;
  expect("request_id" in late).toBe(false);
  expect("requestId" in late).toBe(false);
  const plain = normalizeRequestIds({ requestId: "x" }) as Record<string, unknown>;
  expect(plain.request_id).toBe("x");
});

test("an environment update must be an object of strings and carries its request id", () => {
  const head = '{"type":"update_environment_variables"';
  const ok = parseInputLine(head + ',"variables":{"A":"1"},"request_id":"e1"}', CONFIG);
  expect(ok).toEqual({ kind: "environment", variables: { A: "1" }, requestId: "e1" });
  const bad = parseInputLine(head + ',"variables":{"A":1},"request_id":"e2"}', CONFIG);
  expect(bad).toEqual({
    kind: "invalid-environment",
    requestId: "e2",
    error: "update_environment_variables: variables must be an object of string values",
  });
  const array = parseInputLine(head + ',"variables":[]}', CONFIG);
  expect(array.kind).toBe("invalid-environment");
});

test("an unknown row type is reported for skipping with its quoted name", () => {
  expect(parseInputLine('{"type":"mystery"}', CONFIG)).toEqual({
    kind: "unknown-type",
    description: "mystery",
  });
  expect(parseInputLine("5", CONFIG)).toEqual({
    kind: "unknown-type",
    description: "(a value of JSON type undefined)",
  });
});

test("an unreadable line is fatal with the type, length and error name", () => {
  const line = '{"type":"user", broken';
  const parsed = parseInputLine(line, CONFIG);
  expect(parsed).toEqual({
    kind: "fatal",
    message: `Error parsing streaming input line (type=user, ${line.length} chars): SyntaxError`,
  });
  expect(parseInputLine("null", CONFIG).kind).toBe("fatal");
  expect(describeInputFailure("{", "x", CONFIG)).toBe(
    "Error parsing streaming input line (type=unknown, 1 chars): string",
  );
});

test("quoting escapes control characters and notes the total length of long text", () => {
  expect(quote("a\u0085b", CONFIG)).toBe("a\\u0085b");
  const long = "x".repeat(600);
  const quoted = quote(long, CONFIG);
  expect(quoted.startsWith("x".repeat(512))).toBe(true);
  expect(quoted.endsWith("… [600 chars total]")).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
