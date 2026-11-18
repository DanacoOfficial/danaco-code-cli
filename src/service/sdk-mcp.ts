// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Serwery MCP hostowane przez klienta nie mają własnego procesu ani gniazda, dlatego silnik
// wysyła im wiadomości JSON-RPC żądaniem `mcp_message`, a klient zwraca odpowiedź serwera w polu
// `mcp_response`. Zestaw takich serwerów klient wymienia w całości żądaniem `mcp_set_servers`.

import type { ControlResult } from "./control.ts";
import type { ControlRequests } from "./requests.ts";
import type { SessionState } from "./state.ts";

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface SdkMcpClient {
  request(server: string, method: string, params?: Record<string, unknown>): Promise<unknown>;
}

// Brak pola `mcp_response` oznacza odpowiedź pustą, bo tak klient odpowiada na powiadomienia.
function createSdkMcpClient(
  requests: ControlRequests,
  signal?: () => AbortSignal | undefined,
): SdkMcpClient {
  let nextId = 0;
  return {
    async request(server, method, params) {
      nextId += 1;
      const message = { jsonrpc: "2.0", id: nextId, method, ...(params ? { params } : {}) };
      const active = signal?.();
      const parse = (value: unknown): JsonRpcResponse =>
        (value as { mcp_response?: JsonRpcResponse } | undefined)?.mcp_response ?? {};
      const body = { subtype: "mcp_message" as const, server_name: server, message };
      const answer = await requests.send(body, { parse, ...(active ? { signal: active } : {}) });
      if (answer.error) throw new Error(`MCP error ${answer.error.code}: ${answer.error.message}`);
      return answer.result;
    },
  };
}

// Kanał sterujący obsługuje tylko serwery typu `sdk`, dlatego inne konfiguracje są odrzucane.
function setSdkServers(state: SessionState, servers: unknown): ControlResult {
  if (typeof servers !== "object" || servers === null || Array.isArray(servers)) {
    const error = "mcp_set_servers: servers must be an object keyed by server name";
    return { ok: false, error };
  }
  const accepted: string[] = [];
  const errors: Record<string, string> = {};
  for (const [name, config] of Object.entries(servers)) {
    const kind = (config as { type?: unknown } | null)?.type;
    if (kind === "sdk") accepted.push(name);
    else errors[name] = `unsupported server type: ${String(kind)}`;
  }
  const before = new Set(state.sdkMcpServers);
  const after = new Set(accepted);
  state.sdkMcpServers = accepted;
  return {
    ok: true,
    response: {
      added: accepted.filter((name) => !before.has(name)),
      removed: [...before].filter((name) => !after.has(name)),
      errors,
    },
  };
}

export { createSdkMcpClient, setSdkServers };
export type { JsonRpcResponse, SdkMcpClient };
