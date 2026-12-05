// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/requests.test.ts
// Responsibility:   Testy menedżera żądań sterujących: wysyłka i dopasowanie odpowiedzi, odmowa klienta, wycofanie po przerwaniu, ponowne użycie identyfikatora oraz odrzucenie oczekujących po zamknięciu wejścia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  RequestAbortError,
  StreamClosedError,
  createControlRequests,
} from "@danaco-code-cli/engine/service/requests.ts";
import type { ControlCancelRow, ControlRequestRow } from "@danaco-code-cli/engine/service/protocol.ts";
import type { OutboundRequestBody } from "@danaco-code-cli/engine/service/protocol.ts";

type Written = ControlRequestRow<OutboundRequestBody> | ControlCancelRow;

function setup() {
  const written: Written[] = [];
  let counter = 0;
  const requests = createControlRequests({
    write: (row) => written.push(row),
    nextId: () => "req-" + ++counter,
  });
  return { written, requests };
}

const TOOL: OutboundRequestBody = {
  subtype: "can_use_tool",
  tool_name: "bash",
  input: { command: "ls" },
  tool_use_id: "tu1",
};

test("a request is written with an id and resolved by the matching success response", async () => {
  const { written, requests } = setup();
  const parse = (value: unknown) => value as { behavior: string };
  const answer = requests.send(TOOL, { parse });
  expect(written).toEqual([{ type: "control_request", request_id: "req-1", request: TOOL }]);
  expect(requests.size).toBe(1);
  const matched = requests.receive({
    type: "control_response",
    response: { subtype: "success", request_id: "req-1", response: { behavior: "allow" } },
  });
  expect(matched).toBe(true);
  expect(await answer).toEqual({ behavior: "allow" });
  expect(requests.size).toBe(0);
});

test("a success response without a parser resolves to an empty object", async () => {
  const { requests } = setup();
  const answer = requests.send(TOOL);
  requests.receive({
    type: "control_response",
    response: { subtype: "success", request_id: "req-1" },
  });
  expect(await answer).toEqual({});
});

test("a failing parser rejects the request with its error", async () => {
  const { requests } = setup();
  const answer = requests.send(TOOL, {
    parse: () => {
      throw new Error("bad shape");
    },
  });
  requests.receive({
    type: "control_response",
    response: { subtype: "success", request_id: "req-1", response: {} },
  });
  await expect(answer).rejects.toThrow("bad shape");
});

test("an error response rejects the request with the client message", async () => {
  const { requests } = setup();
  const answer = requests.send(TOOL);
  requests.receive({
    type: "control_response",
    response: { subtype: "error", request_id: "req-1", error: "denied by user" },
  });
  await expect(answer).rejects.toThrow("denied by user");
});

test("a response for an unknown request id is not matched", () => {
  const { requests } = setup();
  const matched = requests.receive({
    type: "control_response",
    response: { subtype: "success", request_id: "nobody" },
  });
  expect(matched).toBe(false);
});

test("aborting the signal writes a cancel row and rejects the pending request", async () => {
  const { written, requests } = setup();
  const controller = new AbortController();
  const answer = requests.send(TOOL, { signal: controller.signal });
  controller.abort();
  await expect(answer).rejects.toBeInstanceOf(RequestAbortError);
  expect(written.at(-1)).toEqual({ type: "control_cancel_request", request_id: "req-1" });
  expect(requests.has("req-1")).toBe(false);
});

test("aborting the signal after the response was received writes no cancel row", async () => {
  const { written, requests } = setup();
  const controller = new AbortController();
  const answer = requests.send(TOOL, { signal: controller.signal });
  requests.receive({
    type: "control_response",
    response: { subtype: "success", request_id: "req-1" },
  });
  await answer;
  controller.abort();
  expect(written.length).toBe(1);
});

test("a request with an already aborted signal is refused without being written", async () => {
  const { written, requests } = setup();
  const controller = new AbortController();
  controller.abort();
  const refused = requests.send(TOOL, { signal: controller.signal });
  await expect(refused).rejects.toThrow("Request aborted");
  expect(written.length).toBe(0);
});

test("reusing a pending request id is refused", async () => {
  const { requests } = setup();
  void requests.send(TOOL, { requestId: "same" });
  await expect(requests.send(TOOL, { requestId: "same" })).rejects.toThrow(
    "a control request with this request_id is already pending",
  );
});

test("closing the input rejects pending requests and refuses new ones", async () => {
  const { requests } = setup();
  const pending = requests.send(TOOL);
  requests.closeInput();
  await expect(pending).rejects.toBeInstanceOf(StreamClosedError);
  await expect(pending).rejects.toThrow("Tool permission stream closed before response received");
  await expect(requests.send(TOOL)).rejects.toThrow("Stream closed");
  expect(requests.size).toBe(0);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
