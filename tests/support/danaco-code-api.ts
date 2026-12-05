// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/support/danaco-code-api.ts
// Responsibility:   Tymczasowa lokalna usługa zgodna z umową interfejsu danaco-code. Usługa działa tylko przez czas testu na wolnym porcie pętli zwrotnej i odpowiada na żądania logowania urządzenia (/v1/auth/device, /v1/auth/token, /v1/auth/refresh, /v1/auth/logout, /v1/auth/me), na zarządzanie długotrwałymi tokenami (/v1/auth/long-lived-tokens) oraz na żądania modeli (/v1/messages w wariancie zwykłym i strumieniowym, /v1/models). Usługa zapisuje wszystkie żądania wraz z nagłówkiem Authorization, a odpowiedzi o tokenach można konfigurować, aby testy sprawdzały oczekiwanie, spowolnienie, wygaśnięcie i odmowę.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Ten opis zawiera jedno zapisane żądanie: metodę, ścieżkę, nagłówek Authorization i treść JSON. */
interface RecordedRequest {
  method: string;
  path: string;
  authorization: string;
  body: Record<string, unknown>;
}

/** Ten opis zawiera ustawienia usługi: liczbę odpowiedzi „oczekuje”, odpowiedź końcową, ważność tokenów i użytkownika. */
interface ApiOptions {
  pendingPolls?: number;
  slowDownPolls?: number;
  finalError?: "expired_token" | "access_denied";
  expiresIn?: number;
  user?: { id: string; email: string; name: string; plan: string };
  rejectRefresh?: boolean;
}

/** Ten opis zawiera uchwyt usługi: adres bazowy, zapisane żądania i metody sterujące. */
interface DanacoCodeApi {
  url: string;
  requests: RecordedRequest[];
  /** Pole zawiera tokeny dostępu uznawane za ważne przez ścieżki chronione. */
  validTokens: Set<string>;
  longLived: Map<string, { token: string; created_at: string }>;
  issued: { access: string[]; refresh: string[] };
  stop(): void;
}

const USER = { id: "u-1", email: "uzytkownik@example.test", name: "Użytkownik Testowy", plan: "pro" };

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status });
}

function sseMessage(model: string, text: string): string {
  const events: Array<[string, unknown]> = [
    ["message_start", { type: "message_start", message: { id: "msg_test", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 3, output_tokens: 0 } } }],
    ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
    ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }],
    ["content_block_stop", { type: "content_block_stop", index: 0 }],
    ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } }],
    ["message_stop", { type: "message_stop" }],
  ];
  return events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join("");
}

/**
 * Funkcja uruchamia usługę zgodną z umową interfejsu danaco-code na wolnym porcie pętli zwrotnej.
 *
 * @param options Ustawienia odpowiedzi usługi.
 * @returns Uchwyt usługi z adresem bazowym i zapisanymi żądaniami.
 */
function startDanacoCodeApi(options: ApiOptions = {}): DanacoCodeApi {
  const requests: RecordedRequest[] = [];
  const validTokens = new Set<string>();
  const longLived = new Map<string, { token: string; created_at: string }>();
  const issued = { access: [] as string[], refresh: [] as string[] };
  let polls = 0;
  let counter = 0;
  const user = options.user ?? USER;

  const authorized = (request: Request): boolean => {
    const header = request.headers.get("authorization") ?? "";
    return header.startsWith("Bearer ") && (validTokens.has(header.slice(7)) || [...longLived.values()].some((entry) => entry.token === header.slice(7)));
  };

  const issueTokens = (): Record<string, unknown> => {
    counter += 1;
    const access = `acc-${counter}`;
    const refresh = `ref-${counter}`;
    validTokens.add(access);
    issued.access.push(access);
    issued.refresh.push(refresh);
    return { access_token: access, refresh_token: refresh, expires_in: options.expiresIn ?? 3600, user };
  };

  const server: ReturnType<typeof Bun.serve> = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request): Promise<Response> {
      const url = new URL(request.url);
      const text = request.method === "GET" || request.method === "DELETE" ? "" : await request.text();
      const body = text === "" ? {} : (JSON.parse(text) as Record<string, unknown>);
      requests.push({ method: request.method, path: url.pathname, authorization: request.headers.get("authorization") ?? "", body });
      const path = url.pathname;
      if (request.method === "POST" && path === "/v1/auth/device") {
        return json({ device_code: "dev-123", user_code: "ABCD-EFGH", verification_uri: `http://127.0.0.1:${server.port}/activate`, interval: 1, expires_in: 600 });
      }
      if (request.method === "POST" && path === "/v1/auth/token") {
        polls += 1;
        if (body["device_code"] !== "dev-123") return json({ error: "invalid_grant" }, 400);
        if (polls <= (options.slowDownPolls ?? 0)) return json({ error: "slow_down" }, 400);
        if (polls <= (options.slowDownPolls ?? 0) + (options.pendingPolls ?? 0)) return json({ error: "authorization_pending" }, 400);
        if (options.finalError !== undefined) return json({ error: options.finalError }, 400);
        return json(issueTokens());
      }
      if (request.method === "POST" && path === "/v1/auth/refresh") {
        if (options.rejectRefresh === true || !issued.refresh.includes(String(body["refresh_token"]))) return json({ error: "invalid_grant" }, 400);
        return json(issueTokens());
      }
      if (request.method === "POST" && path === "/v1/auth/logout") return authorized(request) ? new Response(null, { status: 204 }) : json({ error: "unauthorized" }, 401);
      if (request.method === "GET" && path === "/v1/auth/me") return authorized(request) ? json(user) : json({ error: "unauthorized" }, 401);
      if (path.startsWith("/v1/auth/long-lived-tokens")) {
        if (!authorized(request)) return json({ error: "unauthorized" }, 401);
        if (request.method === "POST") {
          counter += 1;
          const entry = { token: `ll-${counter}`, created_at: "2026-11-21T10:00:00Z" };
          longLived.set(`id-${counter}`, entry);
          return json({ token: entry.token, id: `id-${counter}`, created_at: entry.created_at }, 201);
        }
        if (request.method === "GET") return json({ tokens: [...longLived.entries()].map(([id, entry]) => ({ id, created_at: entry.created_at })) });
        if (request.method === "DELETE") {
          const id = decodeURIComponent(path.slice("/v1/auth/long-lived-tokens/".length));
          return longLived.delete(id) ? new Response(null, { status: 204 }) : json({ error: "not_found" }, 404);
        }
      }
      if (request.method === "GET" && path === "/v1/models") return authorized(request) ? json({ data: [{ id: "danaco-test", type: "model" }] }) : json({ error: "unauthorized" }, 401);
      if (request.method === "POST" && path === "/v1/messages") {
        if (!authorized(request)) return json({ type: "error", error: { type: "authentication_error", message: "unauthorized" } }, 401);
        const model = String(body["model"] ?? "danaco-test");
        if (body["stream"] === true) return new Response(sseMessage(model, "odpowiedź usługi"), { headers: { "content-type": "text/event-stream" } });
        return json({ id: "msg_test", type: "message", role: "assistant", model, content: [{ type: "text", text: "odpowiedź usługi" }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 3, output_tokens: 5 } });
      }
      return json({ error: "not_found" }, 404);
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, requests, validTokens, longLived, issued, stop: () => void server.stop(true) };
}

export { startDanacoCodeApi };
export type { ApiOptions, DanacoCodeApi, RecordedRequest };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
