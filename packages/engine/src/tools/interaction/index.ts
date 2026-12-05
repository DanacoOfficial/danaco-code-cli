// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/interaction/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/interaction — rejestracja narzędzi interakcji.
 *
 * Odpowiedzialność: moduł buduje listę narzędzi interakcji z użytkownikiem i rejestruje je w
 * rejestrze narzędzi; błąd rejestracji jest zgłaszany jako wyjątek.
 *
 * Zależności: moduł korzysta z rejestru narzędzi oraz z modułu `ask-user-question`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { INTERACTION_TOOLS, createAskUserQuestionTool } from "./ask-user-question.ts";
import type { AskUserQuestionDeps } from "./ask-user-question.ts";

/**
 * Buduje listę narzędzi interakcji z użytkownikiem.
 *
 * @param deps Zależności narzędzia AskUserQuestion.
 * @returns Lista definicji narzędzi.
 */
function interactionTools(deps: AskUserQuestionDeps = {}): ToolDefinition[] {
  return [createAskUserQuestionTool(deps)];
}

/**
 * Rejestruje narzędzia interakcji w rejestrze narzędzi.
 *
 * @param registry Rejestr narzędzi.
 * @param deps Zależności narzędzia AskUserQuestion.
 * @throws Error rejestracji, gdy rejestr odrzuci narzędzie.
 */
function registerInteraction(registry: ToolRegistry, deps: AskUserQuestionDeps = {}): void {
  for (const tool of interactionTools(deps)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { INTERACTION_TOOLS, interactionTools, registerInteraction };
export { ASK_USER_QUESTION, createAskUserQuestionTool } from "./ask-user-question.ts";
export type { AskOption, AskQuestion, AskAnswer, AskReply, AskHandler, AskUserQuestionDeps } from "./ask-user-question.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
