// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Port modelu klasyfikatora bezpieczeństwa nad klientem API sesji, podpinany po utworzeniu klienta.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { ClassifierModelPort, ClassifierPortError, ClassifierPortErrorCode } from "../permissions/types.ts";
import type { Message, MessageCreateParams } from "../sdk/types.ts";

type CreateMessage = (params: MessageCreateParams, options: { signal: AbortSignal }) => Promise<Message>;

interface LateClassifierPort {
  port: ClassifierModelPort;
  bind(port: ClassifierModelPort): void;
}

function failure(code: ClassifierPortErrorCode, message: string): Result<never, ClassifierPortError> {
  return err({ code, message });
}

function textOf(message: Message): string {
  return message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

/** Pusty model żądania oznacza model sesji; odpowiedź bez tekstu jest błędem, a nie werdyktem. */
function classifierModelPort(create: CreateMessage, sessionModel: () => string): ClassifierModelPort {
  return {
    async complete(request, signal) {
      const params: MessageCreateParams = {
        model: request.model === "" ? sessionModel() : request.model,
        max_tokens: request.maxTokens,
        system: request.system,
        messages: [{ role: "user", content: request.prompt }],
      };
      try {
        const text = textOf(await create(params, { signal }));
        return text === "" ? failure("failed", "the classifier model returned no text") : ok(text);
      } catch (cause) {
        return failure(signal.aborted ? "aborted" : "failed", cause instanceof Error ? cause.message : String(cause));
      }
    },
  };
}

/** Przed podpięciem klienta wywołanie zwraca błąd niedostępności. */
function lateClassifierPort(): LateClassifierPort {
  let bound: ClassifierModelPort | undefined;
  return {
    port: {
      complete: async (request, signal) =>
        bound === undefined ? failure("unavailable", "the classifier model is not connected yet") : bound.complete(request, signal),
    },
    bind: (port) => {
      bound = port;
    },
  };
}

export { classifierModelPort, lateClassifierPort };
export type { CreateMessage, LateClassifierPort };
