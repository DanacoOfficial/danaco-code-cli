// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * ============================================================================
 *  Danaco Code — moduł narzędzi dostarczania
 * ----------------------------------------------------------------------------
 *  Moduł:          delivery
 *  Odpowiedzialność:
 *                  Udostępnia samowystarczalny zestaw narzędzi dostarczania
 *                  treści użytkownikowi: SendUserMessage, SendFile oraz
 *                  SendUserFile. Moduł eksportuje definicje narzędzi gotowe
 *                  do rejestracji, konfigurację DANACO_*, interfejs transportu
 *                  plików wraz z implementacją lokalną oraz funkcję
 *                  rejestrującą zestaw w rejestrze narzędzi.
 *  Zależności:     tool (ToolDefinition, ToolRegistry), delivery/config,
 *                  delivery/policy, delivery/transport,
 *                  delivery/send-user-message, delivery/send-file.
 *  Autor:          Danaco Official — Danaco Agent
 *  Wersja:         1.1.0
 *  Licencja:       własnościowa (© Danaco Holding Group Sp. z o.o.)
 * ============================================================================
 */

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { createSendFileTool, createSendUserFileTool } from "./send-file.ts";
import type { SendFileDeps } from "./send-file.ts";
import { createSendUserMessageTool } from "./send-user-message.ts";

/**
 * Tworzy definicje wszystkich narzędzi dostarczania w kolejności rejestracji.
 *
 * @param deps Zależności narzędzi plikowych: opcjonalny transport albo odbiorca zdalny.
 * @returns    Lista definicji: SendUserMessage, SendFile, SendUserFile.
 */
function deliveryTools(deps: SendFileDeps = {}): ToolDefinition[] {
  return [createSendUserMessageTool(), createSendFileTool(deps), createSendUserFileTool(deps)];
}

/**
 * Rejestruje narzędzia dostarczania w rejestrze.
 *
 * @param registry Rejestr narzędzi, do którego dodawane są definicje.
 * @param deps     Zależności narzędzi plikowych.
 * @throws ToolError z kodem `duplicate_tool`, gdy któraś z nazw jest już zarejestrowana.
 */
function registerDelivery(registry: ToolRegistry, deps: SendFileDeps = {}): void {
  for (const tool of deliveryTools(deps)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { deliveryTools, registerDelivery };
export { createSendUserMessageTool, SEND_USER_MESSAGE } from "./send-user-message.ts";
export { createSendFileTool, createSendUserFileTool, SEND_FILE, SEND_USER_FILE } from "./send-file.ts";
export { createLocalFileTransport, createRemoteFileTransport, selectTransport } from "./transport.ts";
export { resolveDeliveryConfig } from "./config.ts";
export { resolveDeliverable, deliveredName } from "./policy.ts";
export type { MessageFormat, MessageSeverity } from "./send-user-message.ts";
export type { SendFileDeps } from "./send-file.ts";
export type { DeliveryReceipt, DeliveryRequest, FileTransport, RemoteUpload, RemoteUploader } from "./transport.ts";
export type { DeliveryConfig, DeliveryMode } from "./config.ts";
export type { Deliverable } from "./policy.ts";

/**
 * ============================================================================
 *  (c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.].
 *  Wszelkie prawa zastrzeżone. Oprogramowanie własnościowe i poufne.
 *  Wsparcie: support@danaco-group.pl
 *  Danaco Code 1.1.0 — koniec pliku.
 * ============================================================================
 */

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
