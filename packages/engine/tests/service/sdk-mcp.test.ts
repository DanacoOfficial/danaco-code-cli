// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/sdk-mcp.test.ts
// Responsibility:   Testy sprawdzają, że wiadomości do serwerów MCP klienta są wysyłane żądaniem `mcp_message`, a odpowiedź i błąd JSON-RPC wracają z pola `mcp_response`.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createSdkMcpClient } from "@danaco-code-cli/engine/service/sdk-mcp.ts";
import { createControlRequests } from "@danaco-code-cli/engine/service/requests.ts";

function setup() {
  const written: Record<string, unknown>[] = [];
  const requests = createControlRequests({
    write: (row) => written.push(row as unknown as Record<string, unknown>),
    nextId: () => "r1",
  });
  return { written, requests, client: createSdkMcpClient(requests) };
}

test("a request is sent as mcp_message and resolves with the JSON-RPC result", async () => {
  const { written, requests, client } = setup();
  const pending = client.request("files", "tools/list");
  const request = written[0]?.request as Record<string, unknown>;
  expect(request.subtype).toBe("mcp_message");
  expect(request.server_name).toBe("files");
  expect(request.message).toEqual({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  requests.receive({
    type: "control_response",
    response: {
      subtype: "success",
      request_id: "r1",
      response: { mcp_response: { jsonrpc: "2.0", id: 1, result: { tools: [] } } },
    },
  });
  expect(await pending).toEqual({ tools: [] });
});

test("a JSON-RPC error from the server is raised with its code", async () => {
  const { requests, client } = setup();
  const pending = client.request("files", "tools/call", { name: "x" });
  requests.receive({
    type: "control_response",
    response: {
      subtype: "success",
      request_id: "r1",
      response: { mcp_response: { id: 1, error: { code: -32601, message: "no such tool" } } },
    },
  });
  await expect(pending).rejects.toThrow("MCP error -32601: no such tool");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
