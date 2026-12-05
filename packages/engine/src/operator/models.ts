// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/operator/models.ts
// Responsibility:   Moduł models.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: operator/models — klienci modelu dla narzędzi Operatora.
 *
 * Odpowiedzialność: moduł udostępnia klientów modelu dla narzędzi Operatora przez bramę Code CLI:
 * żądania asystentów bocznych oraz odczyt obrazu modelem sesji. Moduł przekształca żądania narzędzi
 * na parametry wywołania modelu i odpowiedzi modelu na odpowiedzi narzędzi.
 *
 * Zależności: moduł korzysta z typów protokołu SDK, z portów mediów i profili asystentów sektora
 * narzędzi natywnych oraz z modułu `signals` sektora Operatora.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { readFile } from "node:fs/promises";
import type { ContentBlockParam, Message, MessageCreateParams, MessageParam } from "@danaco-code-cli/sdk/types.ts";
import type { SessionModelPort } from "../tools/native/media/ports.ts";
import { ModelFailure, PROFILES, requireProfiledRequest } from "../tools/native/sub-assist/index.ts";
import type { AssistantModel, ModelMessage, ModelReply, ModelRequest } from "../tools/native/sub-assist/index.ts";
import type { ModelPort } from "./signals.ts";

type PortSource = () => ModelPort | undefined;

const DEFAULT_QUESTION = "Opisz zawartość obrazu.";

function blocksOf(message: ModelMessage): { role: MessageParam["role"]; blocks: ContentBlockParam[] } {
  if (message.role === "user") return { role: "user", blocks: [{ type: "text", text: message.content }] };
  if (message.role === "tool") return { role: "user", blocks: [{ type: "tool_result", tool_use_id: message.tool_call_id, content: message.content, is_error: message.is_error }] };
  const blocks: ContentBlockParam[] = message.content === "" ? [] : [{ type: "text", text: message.content }];
  for (const call of message.tool_calls) blocks.push({ type: "tool_use", id: call.id, name: call.name, input: call.input });
  return { role: "assistant", blocks };
}

/** Kontekst sesji głównej otwiera rozmowę; sąsiednie wiadomości tej samej roli są łączone. */
function wireMessages(request: ModelRequest): MessageParam[] {
  const messages: Array<{ role: MessageParam["role"]; content: ContentBlockParam[] }> = [];
  const push = (role: MessageParam["role"], blocks: ContentBlockParam[]): void => {
    const last = messages[messages.length - 1];
    if (blocks.length === 0) return;
    if (last !== undefined && last.role === role) last.content.push(...blocks);
    else messages.push({ role, content: [...blocks] });
  };
  if (request.main_context !== "") push("user", [{ type: "text", text: request.main_context }]);
  for (const message of request.messages) {
    const { role, blocks } = blocksOf(message);
    push(role, blocks);
  }
  return messages;
}

/** Model i limit tokenów przechodzą z żądania bez zmiany; żądanie spoza profili asystentów jest odrzucane. */
function wireParams(request: ModelRequest): MessageCreateParams {
  requireProfiledRequest(Object.values(PROFILES), request);
  const messages = wireMessages(request);
  if (messages[0]?.role !== "user") throw new ModelFailure("unavailable", "żądanie bez wiadomości Operatora");
  const params: MessageCreateParams = {
    model: request.model,
    max_tokens: request.max_tokens,
    system: [
      { type: "text", text: request.system },
      { type: "text", text: request.skill },
    ],
    messages,
  };
  if (request.tools.length > 0) params.tools = request.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.input_schema as unknown as Record<string, unknown> }));
  return params;
}

function textOf(message: Message): string {
  return message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

function replyOf(message: Message): ModelReply {
  const calls = message.content.flatMap((block) => (block.type === "tool_use" ? [{ id: block.id, name: block.name, input: block.input }] : []));
  return { text: textOf(message), tool_calls: calls, model: message.model };
}

/** Interfejs `sub_assist_model`: żądanie asystenta przez klienta bramy sesji, bez podagenta i bez wyboru modelu. */
function assistantModel(source: PortSource): AssistantModel {
  return {
    async stream(request, onChunk, signal) {
      const params = wireParams(request);
      const port = source();
      if (port === undefined) throw new ModelFailure("unavailable", "klient modelu sesji nie jest podłączony");
      const stream = port.stream(params, signal);
      for await (const envelope of stream) {
        const event = envelope.event;
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") onChunk(event.delta.text);
      }
      return replyOf(await stream.finalMessage());
    },
  };
}

/** Interfejs `media_model`: obraz jako treść multimodalna żądania do modelu sesji. */
function sessionModel(source: PortSource): SessionModelPort {
  return {
    async describe(request, signal) {
      const port = source();
      if (port === undefined) throw new Error("Klient modelu sesji nie jest podłączony.");
      if (request.kind !== "image") throw new Error("Model sesji przyjmuje jako treść multimodalną wyłącznie obraz.");
      const data = (await readFile(request.path)).toString("base64");
      const params: MessageCreateParams = {
        model: port.sessionModel(),
        max_tokens: port.maxTokens(),
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: request.mime, data } },
              { type: "text", text: request.question === "" ? DEFAULT_QUESTION : request.question },
            ],
          },
        ],
      };
      const stream = port.stream(params, signal);
      for await (const _event of stream) void _event;
      const message = await stream.finalMessage();
      return { text: textOf(message), model: message.model };
    },
  };
}

export { assistantModel, sessionModel, wireParams };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
