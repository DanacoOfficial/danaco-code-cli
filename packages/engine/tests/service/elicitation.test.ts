// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/elicitation.test.ts
// Responsibility:   Testy prośby o dane użytkownika: wysłanie żądania elicitation, odczyt odpowiedzi accept z treścią oraz zamiana nieznanej akcji na anulowanie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { parseElicitationResult, requestElicitation } from "@danaco-code-cli/engine/service/elicitation.ts";
import { createControlRequests } from "@danaco-code-cli/engine/service/requests.ts";
import type { ControlRequestRow } from "@danaco-code-cli/engine/service/protocol.ts";
import type { OutboundRequestBody } from "@danaco-code-cli/engine/service/protocol.ts";

test("the elicitation result keeps content only on accept and falls back to cancel", () => {
  expect(parseElicitationResult({ action: "accept", content: { city: "x" } })).toEqual({
    action: "accept",
    content: { city: "x" },
  });
  expect(parseElicitationResult({ action: "accept" })).toEqual({ action: "accept" });
  expect(parseElicitationResult({ action: "decline" })).toEqual({ action: "decline" });
  expect(parseElicitationResult({ action: "other" })).toEqual({ action: "cancel" });
  expect(parseElicitationResult(null)).toEqual({ action: "cancel" });
});

test("an elicitation request is sent and resolved by the client answer", async () => {
  const written: ControlRequestRow<OutboundRequestBody>[] = [];
  const requests = createControlRequests({
    write: (row) => written.push(row as ControlRequestRow<OutboundRequestBody>),
    nextId: () => "r1",
  });
  const pending = requestElicitation(requests, {
    subtype: "elicitation",
    mcp_server_name: "files",
    message: "Which folder?",
    mode: "form",
  });
  expect((written[0]?.request as { subtype?: string }).subtype).toBe("elicitation");
  requests.receive({
    type: "control_response",
    response: {
      subtype: "success",
      request_id: "r1",
      response: { action: "accept", content: { folder: "/x" } },
    },
  });
  expect(await pending).toEqual({ action: "accept", content: { folder: "/x" } });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
