// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/elicitation.ts
// Responsibility:   moduł obsługuje żądanie serwera o dane od użytkownika (metoda `elicitation/create`), wymagając zgody operatora przed udostępnieniem użytkownika; bez zgody serwer nie uzyskuje dostępu do użytkownika, a odpowiedź użytkownika albo odmowa jest zwracana do serwera w znormalizowanej postaci.
// Dependencies:     moduł korzysta z funkcji err i ok oraz typu Result modułu shared, z typów protokołu połączenia oraz z typów elicitacji i zgody na żądania serwera modelu połączenia z programem.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { JsonRpcError, McpClient, ServerRequestHandler } from "./transport-types.ts";
import type { ElicitRequestParams, ElicitResult, ServerRequestConsent } from "./mcp-types.ts";

const JSON_RPC_INVALID_PARAMS = -32602;
const CONSENT_SUMMARY_LIMIT = 200;

/** Port zbierania odpowiedzi użytkownika na żądanie elicitacji, wstrzykiwany przez integratora. */
interface ElicitationPort {
  request(params: ElicitRequestParams, signal: AbortSignal): Promise<ElicitResult>;
}

/**
 * Zależności obsługi elicitacji: nazwa serwera używana w prośbie o zgodę, port zgody operatora oraz
 * port zbierania odpowiedzi użytkownika.
 */
interface ElicitationDeps {
  serverName: string;
  consent: ServerRequestConsent;
  port: ElicitationPort;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseElicitParams(value: unknown): ElicitRequestParams | undefined {
  if (!isRecord(value)) return undefined;
  const message = value["message"];
  const requestedSchema = value["requestedSchema"];
  if (typeof message !== "string" || !isRecord(requestedSchema)) return undefined;
  return { message, requestedSchema };
}

function summarize(message: string): string {
  return message.length > CONSENT_SUMMARY_LIMIT ? `${message.slice(0, CONSENT_SUMMARY_LIMIT)}…` : message;
}

function normalizeElicitResult(result: ElicitResult): ElicitResult {
  const action = result.action === "accept" || result.action === "decline" || result.action === "cancel" ? result.action : "cancel";
  if (action === "accept" && isRecord(result.content)) return { action, content: result.content };
  return { action };
}

/**
 * Tworzy procedurę obsługującą żądanie `elicitation/create`. Procedura waliduje parametry żądania,
 * pyta operatora o zgodę na udostępnienie użytkownika, a po uzyskaniu zgody zbiera odpowiedź przez port
 * i zwraca ją w znormalizowanej postaci; odmowa zgody zwraca działanie odrzucenia, a anulowanie albo
 * błąd portu zwraca działanie anulowania.
 *
 * @param deps Zależności obsługi obejmujące nazwę serwera, port zgody oraz port odpowiedzi.
 * @returns Procedura obsługi żądania serwera zwracająca wynik elicitacji.
 */
function elicitationHandler(deps: ElicitationDeps): ServerRequestHandler {
  return async (params: unknown, signal: AbortSignal): Promise<Result<unknown, JsonRpcError>> => {
    const parsed = parseElicitParams(params);
    if (parsed === undefined) return err({ code: JSON_RPC_INVALID_PARAMS, message: "Invalid elicitation/create params." });
    if (signal.aborted) return ok({ action: "cancel" });
    const approved = await deps.consent.confirm("elicitation", deps.serverName, summarize(parsed.message));
    if (!approved) return ok({ action: "decline" });
    try {
      const answer = await deps.port.request(parsed, signal);
      return ok(normalizeElicitResult(answer));
    } catch {
      return ok({ action: "cancel" });
    }
  };
}

/**
 * Rejestruje procedurę obsługi żądania `elicitation/create` w kliencie połączenia z programem.
 *
 * @param client Klient połączenia, w którym rejestrowana jest procedura obsługi.
 * @param deps Zależności obsługi elicitacji przekazywane do procedury.
 * @returns Funkcja wyrejestrowująca procedurę obsługi po jej wywołaniu.
 */
function registerElicitation(client: McpClient, deps: ElicitationDeps): () => void {
  return client.handleServerRequest("elicitation/create", elicitationHandler(deps));
}

export { elicitationHandler, registerElicitation };
export type { ElicitationPort, ElicitationDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
