// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/classifier-port.ts
// Responsibility:   moduł udostępnia port modelu klasyfikatora działający nad klientem API sesji oraz wariant z opóźnionym podpięciem, który zwraca błąd niedostępności do czasu powiązania klienta.
// Dependencies:     moduł korzysta z funkcji ok i err oraz typu Result modułu shared, typów portu modułu permissions oraz typów komunikatów modułu sdk.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { ClassifierModelPort, ClassifierPortError, ClassifierPortErrorCode } from "../permissions/types.ts";
import type { Message, MessageCreateParams } from "@danaco-code-cli/sdk/types.ts";

/** Funkcja tworząca komunikat modelu na podstawie parametrów żądania oraz sygnału przerwania. */
type CreateMessage = (params: MessageCreateParams, options: { signal: AbortSignal }) => Promise<Message>;

/**
 * Port klasyfikatora z opóźnionym powiązaniem: pole `port` jest udostępniane od razu, a metoda `bind`
 * podpina rzeczywisty port modelu po utworzeniu klienta API sesji.
 */
interface LateClassifierPort {
  port: ClassifierModelPort;
  bind(port: ClassifierModelPort): void;
}

/** Buduje wynik błędu portu klasyfikatora o podanym kodzie oraz komunikacie. */
function failure(code: ClassifierPortErrorCode, message: string): Result<never, ClassifierPortError> {
  return err({ code, message });
}

/** Łączy bloki tekstowe komunikatu modelu w jeden napis, pomijając bloki nietekstowe. */
function textOf(message: Message): string {
  return message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

/**
 * Tworzy port modelu klasyfikatora nad funkcją tworzenia komunikatów klienta API sesji. Puste pole
 * modelu w żądaniu oznacza użycie modelu bieżącej sesji, a odpowiedź pozbawiona tekstu jest traktowana
 * jako błąd portu, a nie jako werdykt klasyfikatora.
 *
 * @param create Funkcja tworząca komunikat modelu dla przekazanych parametrów oraz sygnału przerwania.
 * @param sessionModel Funkcja zwracająca nazwę modelu bieżącej sesji używaną przy pustym polu modelu.
 * @returns Port modelu klasyfikatora gotowy do oceny żądań bezpieczeństwa.
 */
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

/**
 * Tworzy port klasyfikatora z opóźnionym powiązaniem. Do chwili wywołania metody `bind` każde wywołanie
 * portu zwraca błąd niedostępności, co pozwala udostępnić port przed utworzeniem klienta API sesji.
 *
 * @returns Obiekt z gotowym portem oraz metodą `bind` podpinającą rzeczywisty port modelu.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
