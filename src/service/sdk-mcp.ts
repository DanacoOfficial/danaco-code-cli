// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/sdk-mcp (sektor service Danaco Code).
// Odpowiedzialność: moduł pośredniczy w komunikacji z serwerami MCP hostowanymi przez klienta, które
//   nie mają własnego procesu ani gniazda. Code CLI wysyła im wiadomości JSON-RPC w żądaniu
//   `mcp_message`, a klient zwraca odpowiedź serwera w polu `mcp_response`. Moduł obsługuje także
//   wymianę całego zestawu takich serwerów żądaniem `mcp_set_servers`.
// Zależności: typ `ControlResult` z modułu sterowania, typ `ControlRequests` z modułu żądań sterujących
//   oraz typ `SessionState` z modułu stanu sesji, wszystkie z sektora service.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ControlResult } from "./control.ts";
import type { ControlRequests } from "./requests.ts";
import type { SessionState } from "./state.ts";

/**
 * Odpowiedź protokołu JSON-RPC zwrócona przez serwer MCP. Pole `result` zawiera wynik wywołania, a
 * pole `error` kod i komunikat błędu wraz z opcjonalnymi danymi dodatkowymi.
 */
interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/**
 * Klient serwerów MCP hostowanych przez klienta. Metoda `request` wysyła wywołanie JSON-RPC do
 * wskazanego serwera i zwraca jego wynik.
 */
interface SdkMcpClient {
  request(server: string, method: string, params?: Record<string, unknown>): Promise<unknown>;
}

/**
 * Tworzy klienta serwerów MCP hostowanych przez klienta.
 *
 * Każde wywołanie otrzymuje kolejny identyfikator JSON-RPC i jest wysyłane żądaniem `mcp_message`.
 * Brak pola `mcp_response` w odpowiedzi jest traktowany jak odpowiedź pusta. Odpowiedź zawierająca
 * błąd skutkuje zgłoszeniem wyjątku z kodem i komunikatem błędu.
 *
 * @param requests Kanał żądań sterujących kierowanych do klienta.
 * @param signal Opcjonalna funkcja dostarczająca sygnał przerwania dla wysyłanego żądania.
 * @returns Klient serwerów MCP hostowanych przez klienta.
 */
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

/**
 * Ustawia zestaw serwerów MCP hostowanych przez klienta w stanie sesji.
 *
 * Kanał sterujący obsługuje wyłącznie serwery typu `sdk`; konfiguracje innego typu są odrzucane i
 * zgłaszane w zbiorze błędów. Wynik zawiera listę serwerów dodanych, usuniętych oraz odrzuconych.
 *
 * @param state Stan sesji, w którym aktualizowana jest lista serwerów.
 * @param servers Zestaw serwerów w postaci obiektu indeksowanego nazwą serwera.
 * @returns Wynik sterowania z podsumowaniem zmian albo komunikatem błędu walidacji.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
