// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Elicitation MCP: serwer prosi o dane od użytkownika, a żądanie przechodzi przez zgodę operatora;
// bez zgody serwer nie dostaje cichego dostępu do użytkownika, odpowiedź albo odmowa wraca do serwera.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { JsonRpcError, McpClient, ServerRequestHandler } from "./transport-types.ts";
import type { ElicitRequestParams, ElicitResult, ServerRequestConsent } from "./mcp-types.ts";

const JSON_RPC_INVALID_PARAMS = -32602;
const CONSENT_SUMMARY_LIMIT = 200;

interface ElicitationPort {
  request(params: ElicitRequestParams, signal: AbortSignal): Promise<ElicitResult>;
}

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

/** Obsługa `elicitation/create`: walidacja, zgoda operatora, zebranie odpowiedzi przez port. */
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

/** Rejestruje obsługę `elicitation/create` w kliencie; zwraca funkcję wypięcia. */
function registerElicitation(client: McpClient, deps: ElicitationDeps): () => void {
  return client.handleServerRequest("elicitation/create", elicitationHandler(deps));
}

export { elicitationHandler, registerElicitation };
export type { ElicitationPort, ElicitationDeps };
